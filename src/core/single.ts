import { copyFileSync, existsSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tracker } from './tracker.ts'
import { readFactoryConfig, resolvePhaseLimit, type FactoryConfig, type ShipConfig } from './config.ts'
import { isAbsolute } from './git.ts'
import { holdoutFailureCount, holdoutFinding, holdoutLogTail, resolveHoldout } from './holdout.ts'
import { realFiles } from './intake.ts'
import { describeShip, disarmShip, realGitNet, refreshShip, shipDone, shipEpic, type Gh, type GitNet, type ShipInput, type ShipState } from './ship.ts'
import { commandEnv, runCommand } from './stations.ts'
import { sandboxedRun } from './check-sandbox.ts'
import { machineRunSlots, RunSlotsBusyError, type RunSlots } from './slots.ts'
import { appendFactoryEvent, readFactoryEvents } from './state.ts'
import { phaseOf } from './board.ts'
import { checkName, failedCheckSection, failedEvent, passedCheckLine, passedEvent, runCheck, verifiedAt, verifyFailed } from './auto/verify.ts'
import { errorMessage, type BeadsClient, type BeadsIssue, type Clock } from './types.ts'
import { guardReasons, hardGuardHits, hardGuardReason, weakeningFindings } from './auto/guards.ts'
import { applySync, blocksBaseMerge, hasBaseBlock, reopened, syncWithBase, verifiedShipTip } from './auto/ship-watch.ts'
import type { BaseSync } from './auto/epic-state.ts'
import { AUTO_AGENT, autoActor, commandNotFound, readAutoStates, setupWarning } from './auto/epic-state.ts'
import { readSingleState, readSingleStates, saveSingleState, type SingleState } from './single-state.ts'
import { addWorktree, assertOwned, assertOwnedTip, changedFiles, checkRefName, commitAll, epicBranch, mustGit, removeWorktree, revParse, runGit, worktreeRoot } from './worktree.ts'

// A single issue (not an epic child) with `ship` in the committed config builds in its own worktree on factory/<issue>,
// cut from the branch the main checkout is on when its plan is approved. When review approves, Factory runs the same
// guards as an epic child merge, merges the latest base into the branch, pushes it, and opens the pull request with
// the epic ship code (shipEpic). Later passes read the pull request (refreshShip) and close the issue when it merges.
// Without `ship`, none of this runs and the issue builds in the main checkout.

export interface SingleDeps {
  /** The daemon defers checkout changes while another phase is checking refs. */
  checkoutBusy?: () => boolean
  deferCheckout?: (issue: string) => void
  config?: FactoryConfig
  gh?: Gh
  gitNet?: GitNet
  runCommand?: typeof runCommand
  /** The machine's run slots; tests pass their own pool. */
  slots?: RunSlots
  beads?: Pick<BeadsClient, 'show' | 'close'>
  now?: Clock
  log?: (line: string) => void
}

const rerunHint = (issue: string) => `factory run ${issue}`
const releaseHint = (issue: string) => `factory release ${issue}`

/** What approving a single issue's plan lets Factory do, in the text the person approves. */
export function singleShipPromise(ship: ShipConfig, branch: string, base: string): string {
  const pr = `Approving this plan also covers shipping it: Factory builds in its own worktree on ${branch}, cut from ${base}. When review approves, it merges the latest ${base} into ${branch} (only when the result passes the integrate check), pushes ${branch} to ${ship.remote}, and opens a ${ship.pr === 'draft' ? 'draft ' : ''}pull request into ${base}`
  if (!ship.autoMerge) return `${pr}; you merge it. It never pushes ${base} and never touches your current branch.`
  const gate = ship.requireChecks ? `, but only if ${base} requires status checks` : ''
  return `${pr}, and turns on GitHub auto-merge (${ship.autoMerge})${gate}: GitHub merges it once ${base}'s requirements pass. It never pushes ${base} itself and never touches your current branch.`
}

/** True when the issue is not an epic and not a child an epic run owns: it builds alone. */
export function isSingleIssue(directory: string, issue: BeadsIssue): boolean {
  if (issue.issue_type === 'epic') return false
  try {
    return !readAutoStates(directory).some((state) => state.epic === issue.id || issue.id in state.children || state.planned?.includes(issue.id))
  } catch {
    return false
  }
}

const toplevelOf = (directory: string) => mustGit(directory, ['rev-parse', '--show-toplevel']).trim()
const baseBranch = (toplevel: string) => runGit(toplevel, ['symbolic-ref', '--short', '-q', 'HEAD']).stdout.trim()

function copyPlan(directory: string, worktree: string, issue: string): void {
  const from = join(directory, '.factory', 'plans', `${issue}.md`)
  if (!existsSync(from)) return
  const to = join(worktree, '.factory', 'plans', `${issue}.md`)
  mkdirSync(dirname(to), { recursive: true })
  copyFileSync(from, to)
}

/**
 * The plan-approval text for a single issue when the config ships, or undefined. A person approving the plan reads
 * what shipping means before saying yes.
 */
export async function singlePlanNote(directory: string, issue: BeadsIssue, deps: SingleDeps = {}): Promise<string | undefined> {
  try {
    const config = deps.config ?? readFactoryConfig(directory, { requireTest: false })
    if (!config.ship || !isSingleIssue(directory, issue)) return undefined
    const toplevel = toplevelOf(directory)
    const base = baseBranch(toplevel)
    return base ? singleShipPromise(config.ship, epicBranch(issue.id), base) : undefined
  } catch {
    return undefined
  }
}

/**
 * Creates the issue's worktree on factory/<issue> off the base branch, or returns the one it has. Called when the
 * plan is approved, and again by the runner for an issue approved before this ran. Undefined when nothing ships.
 */
export async function prepareSingle(directory: string, issue: BeadsIssue, deps: SingleDeps = {}): Promise<SingleState | undefined> {
  const config = deps.config ?? readFactoryConfig(directory, { requireTest: false })
  if (!config.ship || !isSingleIssue(directory, issue)) return undefined
  const now = deps.now ?? (() => new Date())
  const toplevel = toplevelOf(directory)
  const existing = readSingleState(directory, issue.id)
  if (existing && !existing.landed) {
    if (!existsSync(join(existing.worktree, '.git'))) {
      if (existsSync(existing.worktree)) throw new Error(`${existing.worktree} exists but is not a Git worktree. Remove it, then run the issue again.`)
      addWorktree(toplevel, existing.worktree, existing.branch, existing.base)
    }
    assertOwned(toplevel, existing.worktree, existing.branch)
    copyPlan(directory, existing.worktree, issue.id)
    return existing
  }
  if (existing?.ship && !shipDone(existing.ship)) return undefined
  const baseRef = baseBranch(toplevel)
  if (!baseRef) {
    // A detached HEAD has no branch to open a pull request into: the issue builds in the main checkout as before.
    appendFactoryEvent(directory, {
      at: now().toISOString(), issue: issue.id, ...autoActor, source: 'ship', outcome: 'ship-skipped',
      reason: 'The checkout is on a detached HEAD, so there is no branch to open a pull request into. The issue builds in the main checkout and is not shipped.',
    })
    return undefined
  }
  const branch = epicBranch(issue.id)
  checkRefName(branch)
  const base = mustGit(toplevel, ['rev-parse', 'HEAD']).trim()
  const worktree = join(worktreeRoot(toplevel), issue.id)
  const exclude = mustGit(toplevel, ['rev-parse', '--git-path', 'info/exclude']).trim()
  realFiles.ensureIgnored(isAbsolute(exclude) ? exclude : join(toplevel, exclude))
  addWorktree(toplevel, worktree, branch, base)
  copyPlan(directory, worktree, issue.id)
  const state: SingleState = {
    issue: issue.id, title: (issue.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 200), worktree, branch, baseRef, base, createdAt: now().toISOString(),
  }
  saveSingleState(directory, state)
  appendFactoryEvent(directory, {
    at: now().toISOString(), issue: issue.id, ...autoActor, source: 'ship', outcome: 'single-worktree',
    reason: `${issue.id} builds in ${worktree} on ${branch}, cut from ${baseRef} at ${base.slice(0, 12)}.`,
  })
  return state
}

/** The worktree a building or review run uses, creating it when the issue is a single one that ships. */
export async function singleWorkdirFor(directory: string, issue: BeadsIssue, phase: string, deps: SingleDeps = {}): Promise<string | undefined> {
  const existing = readSingleState(directory, issue.id)
  if (existing && !existing.landed) return (await prepareSingle(directory, issue, deps))?.worktree
  if (phase !== 'building' || existing) return undefined
  return (await prepareSingle(directory, issue, deps))?.worktree
}

export interface GateDeps {
  config: FactoryConfig
  runCommand?: typeof runCommand | undefined
  beads?: Pick<BeadsClient, 'show' | 'addLabel' | 'removeLabel'> | undefined
  now?: Clock | undefined
  warn?: ((message: string) => void) | undefined
}

/**
 * The `verify` check of a single issue that ships, called before a phase run that holds a run slot. Returns what to add
 * to the phase prompt. Throws, so that nothing starts, while the check holds the issue, and when a review's check fails:
 * the issue then goes back to building.
 */
export async function gateSingle(directory: string, issue: BeadsIssue, phase: string, { config, runCommand: run = runCommand, beads = tracker, now = () => new Date(), warn }: GateDeps): Promise<string> {
  const state = readSingleState(directory, issue.id)
  if (!state || state.landed) return ''
  if (state.holdKind === 'verify' && state.hold) throw new Error(`${issue.id} is held: ${state.hold} Nothing started.`)
  if (!config.verify) return ''
  if (phase === 'building') {
    const latest = readFactoryEvents(directory).findLast((event) => event.issue === issue.id && event.to === 'building' && event.status === undefined && event.outcome !== 'release')
    return latest && verifyFailed(latest) ? failedCheckSection(latest) : ''
  }
  if (state.verified && verifiedAt(config, state.worktree, state.verified)) return passedCheckLine(config, state.verified)

  const holdForPerson = (reason: string): never => {
    state.hold = reason
    state.holdKind = 'verify'
    saveSingleState(directory, state)
    singleEvent(directory, state, now, 'single-hold', reason)
    throw new Error(`${issue.id} is held: ${reason} No review started.`)
  }
  const result = await runCheck({
    toplevel: toplevelOf(directory), worktree: state.worktree, branch: state.branch, config, runCommand: sandboxedRun(run, config, { ...(warn ? { warn } : {}) }),
    message: `${issue.id}: ${state.title}\n\nBuilt by Factory.`, release: `Then run ${releaseHint(issue.id)}.`,
  })
  if (result.kind === 'hold') return holdForPerson(result.reason)
  if (result.kind === 'passed') {
    state.verified = passedEvent(directory, issue.id, config, result.head, now().toISOString())
    state.verifyFailures = undefined
    saveSingleState(directory, state)
    return passedCheckLine(config, state.verified)
  }
  // The check can take minutes. A person may have canceled, closed or moved the issue meanwhile; that stands.
  const latest = await beads.show(directory, issue.id)
  if (latest.status === 'closed' || phaseOf(latest.labels) !== 'review') throw new Error(`${issue.id} changed during its check; no review started.`)
  const failures = (state.verifyFailures ?? 0) + 1
  const limit = resolvePhaseLimit(config, 'building', 'maxAttempts')
  await beads.addLabel(directory, issue.id, 'factory:building')
  await beads.removeLabel(directory, issue.id, 'factory:review')
  state.verifyFailures = failures
  state.verified = undefined
  saveSingleState(directory, state)
  failedEvent(directory, issue.id, result, failures, limit, now().toISOString())
  if (failures >= limit) return holdForPerson(`failed ${checkName(config)} ${failures} time(s) before review. Inspect ${state.worktree}, then run ${releaseHint(issue.id)} to build again.`)
  throw new Error(`${issue.id} went back to building without a review: ${result.finding.split('\n')[0]}`)
}

export type LandResult =
  | { kind: 'none' }
  | { kind: 'empty' }
  | { kind: 'shipped'; ship: ShipState; text: string }

function singleEvent(directory: string, state: SingleState, now: Clock, outcome: string, reason: string, extra: Record<string, unknown> = {}): void {
  appendFactoryEvent(directory, { at: now().toISOString(), issue: state.issue, ...autoActor, source: 'ship', outcome, reason: reason.slice(0, 1000), ...extra })
}

export function singleBody(state: SingleState, config: FactoryConfig, approvedBy: string): string {
  return [
    `Factory built \`${state.issue}\` (${state.title}) on \`${state.branch}\`, from \`${state.baseRef}\` at \`${state.base.slice(0, 12)}\`. Review approved it${approvedBy ? ` and ${approvedBy} approved the move` : ''}.`,
    '',
    config.integrate ? `The change passed \`${config.integrate.join(' ')}\` before it was pushed.` : '',
    '',
    '_Opened by opencode-factory._',
  ].join('\n')
}

// A hold: the issue stays in review, the reason is recorded, and the approval fails with it. A person inspects the
// worktree and runs `factory release` (guards) or fixes it and approves again.
function hold(directory: string, state: SingleState, now: Clock, reason: string, head?: string): never {
  state.hold = reason
  state.holdKind = undefined
  if (head) state.guardHead = head
  saveSingleState(directory, state)
  singleEvent(directory, state, now, 'single-hold', reason)
  throw new Error(`${state.issue} is held and stays in review: ${reason}`)
}

/**
 * Review approved a single issue that ships: commit its worktree, run the epic child merge guards, merge the latest
 * base into the branch, push, and open the pull request. Throws, leaving the issue in review, when a guard holds it
 * or a step fails. `none` when the issue does not ship; `empty` when the branch changes nothing.
 */
export async function landSingle(directory: string, issue: BeadsIssue, approvedBy: string, deps: SingleDeps = {}): Promise<LandResult> {
  const state = readSingleState(directory, issue.id)
  if (!state) return { kind: 'none' }
  const config = deps.config ?? readFactoryConfig(directory, { requireTest: false })
  if (!config.ship) return { kind: 'none' }
  const now = deps.now ?? (() => new Date())
  const log = deps.log ?? (() => {})
  const run = sandboxedRun(deps.runCommand ?? runCommand, config, { warn: log })
  const toplevel = toplevelOf(directory)
  if (state.landed && state.ship?.pr && state.ship.status !== 'closed') return { kind: 'shipped', ship: state.ship, text: describeShip(state.ship, state.issue, rerunHint(state.issue)) }

  let head: string
  try {
    if (existsSync(state.worktree)) assertOwned(toplevel, state.worktree, state.branch)
    head = existsSync(join(state.worktree, '.git'))
      ? commitAll(state.worktree, `${issue.id}: ${state.title}\n\nBuilt by Factory.`)
      : (revParse(toplevel, `refs/heads/${state.branch}`) ?? state.base)
  } catch (error) {
    return hold(directory, state, now, `Factory could not commit the change: ${errorMessage(error)}`)
  }
  const changed = changedFiles(toplevel, state.base, head)
  if (!changed.length && runGit(toplevel, ['merge-base', '--is-ancestor', head, state.base]).ok) {
    removeWorktree(toplevel, state.worktree, state.branch, true, head)
    state.landed = head
    saveSingleState(directory, state)
    singleEvent(directory, state, now, 'single-empty', `${state.branch} changes nothing against ${state.baseRef}, so there is nothing to ship.`)
    return { kind: 'empty' }
  }

  // The guards an epic child faces. A person's release covers only the commit they inspected.
  const waived = state.releasedHead === head
  const hard = hardGuardHits(changed, config.hardGuardedPaths)
  if (!waived && hard.length) return hold(directory, state, now, `${hardGuardReason(hard)}. Inspect ${state.worktree}, then run ${releaseHint(state.issue)}.`, head)
  if (!waived) {
    const findings = weakeningFindings(toplevel, state.base, head, changed)
    const reasons = guardReasons(changed, config.guardedPaths, [], findings)
    if (reasons.length && config.autoApprove) {
      log(`${issue.id} ${reasons.join('; ')}; shipping anyway (autoApprove).`)
      appendFactoryEvent(directory, {
        at: now().toISOString(), issue: issue.id, ...autoActor, source: 'auto', outcome: 'auto-approve-merge', approvedBy: `${AUTO_AGENT} (autoApprove)`,
        reason: `Shipped without a person: ${reasons.join('; ')}`.slice(0, 1000),
      })
    } else if (reasons.length) return hold(directory, state, now, `${reasons.join('; ')}. Inspect ${state.worktree}, then run ${releaseHint(state.issue)}.`, head)
  }

  // integrate and holdout on the result, in the issue's worktree. They run agent-written code, so they take a run slot
  // like a phase run; with every slot busy this throws, as a phase run does, and the issue stays in review.
  const slots = deps.slots ?? machineRunSlots(config)
  const release = config.setup || config.integrate?.length || config.holdout ? slots.tryAcquire(`${issue.id} integrate`) : () => {}
  if (!release) throw new RunSlotsBusyError(slots)
  const checked = await (async (): Promise<LandResult | undefined> => {
    const options = { cwd: state.worktree, env: commandEnv(config.env), timeoutSeconds: config.timeoutSeconds }
    if (config.setup) {
      const setup = await run(config.setup, options)
      if (setup.exit !== 0) return hold(directory, state, now, `the setup command failed in ${state.worktree}: ${setup.output.slice(-600)}`)
    }
    const integrate = config.integrate ?? []
    const check = integrate.length ? await run(integrate, options) : undefined
    if (check && !check.timedOut && commandNotFound(check)) {
      return hold(directory, state, now, `\`${integrate.join(' ')}\` could not find a program in ${state.worktree}: ${(check.error ?? check.output).slice(-600)}${config.setup ? '' : ` ${setupWarning(config, state.worktree)}`}`)
    }
    if (check && check.exit !== 0) {
      return hold(directory, state, now, `the change fails \`${integrate.join(' ')}\`${check.timedOut ? ' (timed out)' : ` (exit ${check.exit ?? 'none'})`}. Fix it in ${state.worktree}, then approve the review again. Output tail:\n${check.output.slice(-1500)}`)
    }
    if (config.holdout) {
      let holdout
      try {
        holdout = resolveHoldout(config.holdout, toplevel)
      } catch (error) {
        return hold(directory, state, now, errorMessage(error))
      }
      const result = await run(holdout.command, { ...options, env: { ...options.env, ...holdout.env } })
      if (!result.timedOut && commandNotFound(result)) return hold(directory, state, now, `the holdout command could not find a program in ${state.worktree}.`)
      if (result.exit !== 0) {
        log(`${issue.id}: holdout exit ${result.exit ?? 'none'}${result.timedOut ? ' (timed out)' : ''}. Last lines:\n${holdoutLogTail(result.output)}`)
        return hold(directory, state, now, holdoutFinding(holdoutFailureCount(result.output)))
      }
    }
    return undefined
  })().finally(release)
  if (checked) return checked
  try {
    assertOwnedTip(toplevel, state.worktree, state.branch, head)
    if (!runGit(state.worktree, ['diff', '--quiet', 'HEAD', '--']).ok) throw new Error('Tracked files changed during verification; retained.')
  } catch (error) {
    return hold(directory, state, now, errorMessage(error))
  }

  // The same base-merge gate as an epic, in the worktree that has the branch checked out.
  const git = deps.gitNet ?? realGitNet
  const sync = await syncWithBase({ directory, toplevel, state: { epic: issue.id, branch: state.branch, baseRef: state.baseRef, integration: state.worktree, ship: state.ship }, config, git, runCommand: run, now, log, inPlace: state.worktree, expectedTip: head })
  if (blocksBaseMerge(state.ship, sync)) {
    await blockSingleShip(directory, state, config, { ...deps, gitNet: git, now }, sync)
    if (sync.kind === 'conflict') return hold(directory, state, now, `merging ${state.baseRef} into ${state.branch} conflicts in: ${sync.files.slice(0, 8).join(', ')}. Resolve it in ${state.worktree}, commit, then approve the review again.`)
    if (sync.kind === 'check-failed') return hold(directory, state, now, `${state.baseRef} merges into ${state.branch} without a conflict, but the result fails: ${sync.output}`)
    if (sync.kind === 'skipped') return hold(directory, state, now, `the previous base failure still blocks shipping: ${sync.reason}`)
  }
  if (sync.kind === 'skipped') {
    try { assertOwnedTip(toplevel, state.worktree, state.branch, head) } catch (error) { return hold(directory, state, now, errorMessage(error)) }
  }

  const pushed = await shipSingle(directory, state, config, { ...deps, gitNet: git, now }, approvedBy, reopened(state.ship), sync)
  if (pushed.status === 'failed' || !pushed.pr) return hold(directory, state, now, pushed.note ?? `${state.branch} was not pushed.`)
  state.landed = head
  state.hold = undefined
  state.guardHead = undefined
  state.ship = applySync(pushed, sync)
  saveSingleState(directory, state)
  return { kind: 'shipped', ship: state.ship, text: describeShip(state.ship, state.issue, rerunHint(state.issue)) }
}

function shipInput(directory: string, state: SingleState, config: FactoryConfig, deps: SingleDeps, approvedBy: string, previous: ShipState | undefined): ShipInput {
  const toplevel = toplevelOf(directory)
  const fetched = revParse(toplevel, `refs/factory/ship-base/${state.issue}`)
  return {
    directory, toplevel, epic: state.issue, title: state.title, branch: state.branch, baseRef: state.baseRef, body: singleBody(state, config, approvedBy),
    config: config.ship as ShipConfig, previous, gh: deps.gh, git: deps.gitNet, now: deps.now ?? (() => new Date()), settleMs: 1000,
    hints: { rerun: rerunHint(state.issue), release: releaseHint(state.issue) },
    persist: (ship) => {
      state.ship = ship
      if (ship.status === 'merged') state.landed ??= ship.pushed
      saveSingleState(directory, state)
    },
    hardGuard: { paths: config.hardGuardedPaths, released: state.hardReleased ?? {}, against: fetched ?? state.base },
  }
}

async function blockSingleShip(directory: string, state: SingleState, config: FactoryConfig, deps: SingleDeps, sync: BaseSync): Promise<ShipState> {
  const input = shipInput(directory, state, config, deps, '', state.ship)
  const blocked = applySync(state.ship ?? {
    status: 'waiting', remote: input.config.remote, branch: state.branch, base: state.baseRef, updatedAt: (deps.now ?? (() => new Date()))().toISOString(),
  }, sync, state.ship)
  state.ship = blocked
  saveSingleState(directory, state)
  const disarmed = await disarmShip(input, blocked)
  state.ship = disarmed
  saveSingleState(directory, state)
  return disarmed
}

async function shipSingle(directory: string, state: SingleState, config: FactoryConfig, deps: SingleDeps, approvedBy: string, previous: ShipState | undefined, sync: BaseSync): Promise<ShipState> {
  const input = { ...shipInput(directory, state, config, deps, approvedBy, previous), verifiedTip: verifiedShipTip(sync) }
  let ship = await shipEpic(input)
  if (ship.status === 'open' && config.ship?.autoMerge && !ship.autoMerge) ship = await shipEpic({ ...input, previous: ship })
  return ship
}

/**
 * Called when a person (or autoApprove) approves a review: lands a single issue that ships. Returns undefined when
 * the issue does not ship, so the move is the one that exists today.
 */
export async function landIfSingle(directory: string, issue: BeadsIssue, approvedBy: string, deps: SingleDeps = {}): Promise<LandResult | undefined> {
  let state: SingleState | undefined
  try {
    state = readSingleState(directory, issue.id)
  } catch {
    return undefined
  }
  if (!state) return undefined
  const result = await landSingle(directory, issue, approvedBy, deps)
  return result.kind === 'none' ? undefined : result
}

/** A person releases a guard hold: the commit they inspected may ship. The next approval of the review ships it. */
export function releaseSingle(directory: string, issue: string, by: string, deps: SingleDeps = {}): string {
  const state = readSingleState(directory, issue)
  if (!state || !state.hold) throw new Error(`${issue} has no hold to release.`)
  const now = deps.now ?? (() => new Date())
  // A hold from the check before review waives no guard: the issue is built or reviewed again.
  if (state.holdKind === 'verify') {
    state.hold = undefined
    state.holdKind = undefined
    state.verifyFailures = undefined
    saveSingleState(directory, state)
    singleEvent(directory, state, now, 'single-release', `${by} released ${issue} from its check hold.`, { approvedBy: by })
    return `Released ${issue}. Run factory run ${issue} to continue.`
  }
  const toplevel = toplevelOf(directory)
  const config = deps.config ?? readFactoryConfig(directory, { requireTest: false })
  const tip = revParse(toplevel, `refs/heads/${state.branch}`)
  if (existsSync(state.worktree)) {
    if (!tip) throw new Error(`${state.branch} is missing.`)
    assertOwnedTip(toplevel, state.worktree, state.branch, state.guardHead ?? tip)
    if (state.guardHead && mustGit(state.worktree, ['status', '--porcelain', '--untracked-files=normal']).trim()) {
      throw new Error(`${issue} changed since the guard held it; inspect it again, then approve the review again.`)
    }
  }
  const head = existsSync(state.worktree) ? commitAll(state.worktree, `${issue}: ${state.title}\n\nBuilt by Factory.`) : tip
  if (!head) throw new Error(`${state.branch} is missing.`)
  if (state.guardHead && state.guardHead !== head) throw new Error(`${issue} changed since the guard held it (${state.guardHead.slice(0, 12)}, now ${head.slice(0, 12)}). Inspect it again, then approve the review again.`)
  state.releasedHead = head
  state.hold = undefined
  const hits = hardGuardHits(changedFiles(toplevel, state.base, head), config.hardGuardedPaths)
  if (hits.length) {
    const released = (state.hardReleased ??= {})
    for (const path of hits) {
      const blob = runGit(toplevel, ['rev-parse', '--verify', '-q', `${head}:${path}`])
      const id = blob.ok ? blob.stdout.trim() : 'deleted'
      released[path] = [...new Set([...(released[path] ?? []), id])]
    }
  }
  saveSingleState(directory, state)
  singleEvent(directory, state, now, 'single-release', `${by} released ${issue} at ${head.slice(0, 12)}.`, { approvedBy: by })
  return `Released ${issue} at ${head.slice(0, 12)}.`
}

export interface WatchResult {
  issue: string
  text: string
  merged?: boolean
}

export function pendingSingles(directory: string): SingleState[] {
  return readSingleStates(directory).filter((state) => state.landed && state.ship?.pr && (!shipDone(state.ship) || state.ship.closePending))
}

/** Reconcile shipped issues, including base sync and post-merge closure and cleanup. */
export async function watchSingles(directory: string, deps: SingleDeps = {}, only?: string): Promise<WatchResult[]> {
  const pending = pendingSingles(directory).filter((state) => !only || state.issue === only)
  if (!pending.length) return []
  const config = deps.config ?? readFactoryConfig(directory, { requireTest: false })
  if (!config.ship) return []
  const now = deps.now ?? (() => new Date())
  const log = deps.log ?? (() => {})
  const toplevel = toplevelOf(directory)
  const beads = deps.beads ?? tracker
  const results: WatchResult[] = []
  for (const state of pending) {
    try {
      // During a local phase, observe only. A later idle tick rereads the PR before cleanup or base sync.
      const input = shipInput(directory, state, config, deps, '', state.ship)
      const busy = deps.checkoutBusy?.()
      if (busy && state.ship?.closePending) {
        deps.deferCheckout?.(state.issue)
        continue
      }
      if (busy) input.deferMerge = true
      let ship = await refreshShip(input)
      if (busy && (ship.status === 'merged' || ship.behind || hasBaseBlock(ship) || hasBaseBlock(state.ship))) {
        deps.deferCheckout?.(state.issue)
        continue
      }
      // A PR read can replace `conflict` with GitHub's view; retain a local block until sync verifies the tip.
      if (!shipDone(ship) && hasBaseBlock(state.ship)) {
        ship = { ...ship, baseBlocked: true, conflict: state.ship?.conflict || ship.conflict }
      }
      if ((ship.behind || hasBaseBlock(ship)) && !shipDone(ship)) {
        const sync: BaseSync = existsSync(join(state.worktree, '.git'))
          ? await syncWithBase({ directory, toplevel, state: { epic: state.issue, branch: state.branch, baseRef: state.baseRef, integration: state.worktree, ship }, config, git: deps.gitNet ?? realGitNet, runCommand: sandboxedRun(deps.runCommand ?? runCommand, config, { warn: log }), now, log, inPlace: state.worktree, expectedTip: hasBaseBlock(ship) ? undefined : ship.pushed })
          : { kind: 'skipped', reason: 'the issue worktree is missing' }
        if (blocksBaseMerge(ship, sync)) {
          state.ship = ship
          ship = await blockSingleShip(directory, state, config, { ...deps, now }, sync)
        } else if (sync.kind === 'merged' || (sync.kind === 'current' && hasBaseBlock(ship))) {
          const pushed = await shipSingle(directory, state, config, deps, '', reopened(ship), sync)
          ship = pushed.status === 'failed' && hasBaseBlock(ship) ? { ...ship, note: pushed.note } : applySync(pushed, sync)
        }
      }
      const changed = JSON.stringify({ ...state.ship, updatedAt: '' }) !== JSON.stringify({ ...ship, updatedAt: '' })
      state.ship = ship
      saveSingleState(directory, state)
      const text = describeShip(ship, state.issue, rerunHint(state.issue))
      if (changed) log(`${state.issue}: ${text}`)
      if (ship.status === 'merged') {
        try {
          const current = await beads.show(directory, state.issue)
          if (current.status !== 'closed') {
            await beads.close(directory, state.issue, `Shipped: ${ship.pr?.url ?? state.branch} merged into ${ship.base}.`)
            if ((await beads.show(directory, state.issue)).status !== 'closed') throw new Error(`${state.issue} is still open in Beads.`)
          }
          ship.closePending = false
          saveSingleState(directory, state)
        } catch (error) {
          log(`The pull request merged, but closing ${state.issue} in Beads failed: ${errorMessage(error)}`)
        }
        try {
          if (!ship.pushed) throw new Error('The pushed tip was not recorded.')
          removeWorktree(toplevel, state.worktree, state.branch, config.ship.deleteBranch, ship.pushed)
        } catch (error) {
          ship.note = `Cleanup pending: ${errorMessage(error)}`
          saveSingleState(directory, state)
          log(`${state.issue}: ${ship.note}`)
        }
      }
      results.push({ issue: state.issue, text, merged: ship.status === 'merged' })
    } catch (error) {
      log(`${state.issue}: could not read its pull request: ${errorMessage(error)}`)
    }
  }
  return results
}
