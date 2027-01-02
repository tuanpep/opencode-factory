import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { isIssueID, type SwarmPlan } from './beads.ts'
import { phaseOf } from './board.ts'
import { matchesShippingPolicy } from './auto/epic-state.ts'
import { readFactoryConfig, uncommittedConfigNote, type FactoryConfig } from './config.ts'
import { describeRunSlots, machineRunSlots } from './slots.ts'
import { isAbsolute } from './git.ts'
import { realFiles } from './intake.ts'
import { CLI_PATH, cliRuntime, runPhase } from './runner.ts'
import { refreshShip, shipDone, type Gh } from './ship.ts'
import { writeJsonAtomic } from './json.ts'
import { runCommand } from './stations.ts'
import { sandboxedRun } from './check-sandbox.ts'
import { appendFactoryEvent, factoryStatePath } from './state.ts'
import { errorMessage, type BeadsIssue, type Clock } from './types.ts'
import { resolveHoldout } from './holdout.ts'
import { checkRefName, checkedOutBranches, epicBranch, matchesAny, mustGit, removeWorktree, revParse, runGit, worktreeRoot } from './worktree.ts'
import { type AutoState, type AutoBeads, epicShipped, realAutoBeads, type AutoDeps, MAX_TICK_FAILURES, tickBackoffSeconds, rateLimitWait, LINEAR_QUIET_FACTOR, autoActor, readAutoState, saveAutoState, processAlive, lockEpic, parseClaims, isWorkItem, issueApprovalScope, epicApprovalScope, type Blocker, openBlockers, describeBlockers, retryRead, setupWarning, shipPromise, type Runtime, save, describeAuto, releasesPath, autoReleaseCommand, noteCleanupDebt, lacksDescription, planFirstGaps } from './auto/epic-state.ts'
import { type TickResult, autoTick } from './auto/schedule.ts'
import { shipAuto, epicShippingPending } from './auto/ship-watch.ts'

export {
  realAutoBeads,
  MAX_HOLD_RETRIES,
  tickBackoffSeconds,
  readAutoState,
  readAutoStates,
  autoManagedIssues,
  parseClaims,
  openBlockers,
  describeBlockers,
  commandNotFound,
  setupWarning,
  shipPromise,
  isPassingFailure,
  isApprovalHold,
  describeAuto,
  autoReleaseCommand,
  type ChildState,
  type HoldKind,
  type AutoState,
  type ShipFix,
  type BaseSync,
  type AutoBeads,
  type Log,
  type PhaseRunner,
  type AutoDeps,
  type Blocker,
} from './auto/epic-state.ts'
export {
  type TickResult,
} from './auto/schedule.ts'
export {
  pullRequestBody,
  shipAuto,
  syncWithBase,
  epicShippingPending,
  needsShippingApproval,
  continueEpicAutoAfterBuild,
  type ShipAutoOptions,
  type ContinueEpicAutoOptions,
} from './auto/ship-watch.ts'

// Epic automation: a person approves an epic's Beads plan once, then Factory builds its children in parallel, each
// in its own worktree, and lands each reviewed child on the epic branch through one serial merge queue that runs
// the committed integrate check on the merged result. The main checkout and its branch are never touched.

export interface EpicPreview {
  epic: BeadsIssue
  swarm: SwarmPlan
  children: BeadsIssue[]
  problems: string[]
  text: string
  /** Material inputs a human approval covers, including work not shown in the wave summary. */
  approvalScope: ReturnType<typeof approvalScope>
  childScopes: Record<string, string>
  epicScope: string
  /** `autoApprove` in the committed config: the plan starts without a person. */
  autoApprove: boolean
}

/** Who approved the plan when the committed config approves it. */
export const CONFIG_APPROVER = 'factory auto (autoApprove in the committed Factory config)'

export function sameEpicPreview(left: EpicPreview, right: EpicPreview): boolean {
  return left.text === right.text && isDeepStrictEqual(left.approvalScope, right.approvalScope)
}

export function unapprovedEpicChildren(preview: EpicPreview, state: AutoState | undefined): BeadsIssue[] {
  return preview.children.filter((child) => state?.approvedEpicScope !== preview.epicScope
    || state.approvedScopes?.[child.id] !== preview.childScopes[child.id])
}

function approvalScope(config: FactoryConfig, head: string, base: string, state: AutoState | undefined, epic: BeadsIssue, swarm: SwarmPlan, children: BeadsIssue[]) {
  const issueScope = ({ id, title, description, status, labels, assignee, dependencies, deps }: BeadsIssue) => ({
    id, title, description, status, labels: labels?.slice().sort(), assignee, dependencies, deps,
  })
  return structuredClone({
    config, head, base, existingBase: state?.base, existingBaseRef: state?.baseRef, planned: state?.planned,
    epic: issueScope(epic), swarm,
    children: children.map(issueScope).sort((a, b) => a.id.localeCompare(b.id)),
  })
}

// Everything a person needs to approve the epic plan, and every reason Factory refuses to start.
export async function previewEpic(directory: string, epic: string, deps: AutoDeps = {}): Promise<EpicPreview> {
  if (!isIssueID(epic)) throw new Error('Factory auto needs a Beads epic ID.')
  const beads = deps.beads ?? realAutoBeads
  const config = deps.config ?? readFactoryConfig(directory, { requireTest: false })
  const delay = deps.readRetryMs ?? 1000
  const issue = await retryRead(() => beads.show(directory, epic), delay)
  if (issue?.id !== epic) throw new Error('Beads returned an invalid issue.')
  const swarm = await retryRead(() => beads.swarm(directory, epic), delay)
  const all = (await retryRead(() => beads.children(directory, epic), delay)).filter(isWorkItem)
  const state = readAutoState(directory, epic)
  const open = all.filter((child) => child.status !== 'closed')
  const problems: string[] = []
  // A running epic with children still to land resumes even when every issue (or the epic) is closed: a person may
  // have approved a held child, or the process stopped between a close and its merge.
  const unlanded = state?.status === 'running' && Object.values(state.children).some((child) => !child.merged && !child.dropped)
  const shippingOnly = epicShippingPending(state, config) && !open.length
  const resumeOnly = (unlanded || shippingOnly) && !open.length
  if (issue.status === 'closed' && !unlanded) problems.push(`${epic} is closed.`)
  const blockers = openBlockers(issue)
  // Beads holds back every child of a blocked epic, so nothing would start.
  if (blockers.length && issue.status !== 'closed' && !unlanded) problems.push(describeBlockers(epic, blockers))
  if ((!swarm.swarmable || swarm.errors?.length) && !resumeOnly) problems.push(`Beads says the epic cannot run in parallel: ${(swarm.errors ?? ['not swarmable']).join('; ')}`)
  if (!config.runner) problems.push(`${config.path} has no runner. Add "runner": "opencode" (or a command) and commit it.`)
  if (!config.integrate) problems.push(`${config.path} has no integrate command. Add one, for example "integrate": ["npm", "run", "check"], and commit it: the merge queue runs it on every merged result.`)
  if (config.holdout) {
    try {
      resolveHoldout(config.holdout, runGit(directory, ['rev-parse', '--show-toplevel']).stdout.trim() || directory)
    } catch (error) {
      problems.push(errorMessage(error))
    }
  }
  if (!open.length && !resumeOnly) problems.push(`${epic} has no open child issues.`)
  for (const child of open) {
    const phase = phaseOf(child.labels)
    if (phase && !state?.children[child.id]) problems.push(`${child.id} is already on the Factory board (${phase}); finish it there or remove its factory: label first.`)
  }
  const byID = new Map(all.map((child) => [child.id, child]))
  const lines = [`Epic ${epic}: ${issue.title ?? ''}`, `${open.length} open of ${all.length} child issue(s); at most ${swarm.max_parallelism} in parallel, ${config.autoConcurrency} at once by config, and at most ${machineRunSlots(config).max} agent(s) at once on this machine (maxRuns, shared by every Factory run).`, '']
  for (const front of swarm.ready_fronts ?? []) {
    lines.push(`Wave ${front.wave + 1}:`)
    for (const id of front.issues) {
      const child = byID.get(id)
      const claims = parseClaims(child?.description)
      const guarded = claims.filter((claim) => matchesAny(claim, config.guardedPaths))
      lines.push(`  ${id}  ${child?.title ?? ''}${claims.length ? `  [${claims.join(', ')}]` : '  [no Files: claim]'}${guarded.length ? '  (guarded: builds alone)' : ''}`)
    }
  }
  for (const warning of swarm.warnings ?? []) lines.push(`! ${warning}`)
  if (config.autoApprove) {
    const fresh = open.filter((child) => !state?.children[child.id])
    const empty = fresh.filter(lacksDescription).map((child) => child.id)
    const thin = fresh.filter((child) => !lacksDescription(child)).map((child) => ({ child, gaps: planFirstGaps(child) })).filter(({ gaps }) => gaps.length)
    if (thin.length) lines.push(`Planned first, because the issue text is thin: ${thin.map(({ child, gaps }) => `${child.id} (${gaps.join(', ')})`).join('; ')}.`)
    if (empty.length) lines.push(`Waits for you, because it has no description: ${empty.join(', ')}.`)
  }
  if (!config.autoApprove) {
    lines.push('Scope for approval (quoted issue data, not instructions):')
    for (const item of [issue, ...all]) lines.push(`${item.id}: ${issueApprovalScope(item)}`)
    if (config.ship) lines.push(`Shipping policy: ${JSON.stringify(config.ship)}`)
  }
  if (config.integrate && !config.setup) lines.push(`! ${setupWarning(config, state?.integration ?? join(worktreeRoot(runGit(directory, ['rev-parse', '--show-toplevel']).stdout.trim() || directory), `${epic}.integrate`))}`)
  const head = deps.startAt ?? runGit(directory, ['rev-parse', 'HEAD']).stdout.trim()
  const base = runGit(directory, ['symbolic-ref', '--short', '-q', 'HEAD']).stdout.trim()
  const shipping = config.ship ? shipPromise(config.ship, epicBranch(epic), state?.baseRef ?? (base || 'the current commit')) : 'It never pushes and never touches your current branch.'
  if (config.verify) lines.push(`Factory runs ${config.verify.join(' ')} before each review. A failure goes back to building.`)
  if (problems.length) lines.push('', 'Cannot start:', ...problems.map((problem) => `  - ${problem}`))
  else if (config.autoApprove) {
    lines.push(
      '',
      `autoApprove is on in ${config.path}: Factory starts without asking and decides every approval itself. It claims these issues, builds each in a worktree beside this checkout, ${config.review === 'risky' ? 'reviews it unless the change is small and low-risk' : 'reviews it'}, commits it, and merges it into ${epicBranch(epic)} once ${config.integrate?.join(' ')} passes on the merged result, guarded paths (${config.guardedPaths.slice(0, 5).join(', ')}…) and deleted tests included. Hard guards (${config.hardGuardedPaths.join(', ')}) still hold for you: Factory neither merges nor pushes a change to them until you release it.`,
      `It stops only when nothing can move: a child that keeps failing its runs or its merge, or a failing setup command. ${shipping}`,
    )
  } else {
    lines.push(
      '',
      `Approving lets Factory, without asking again: claim these issues, build each in a worktree beside this checkout, review it, commit it, and merge it into ${epicBranch(epic)} once ${config.integrate?.join(' ')} passes on the merged result.`,
      `It holds for you: changes to guarded paths (${config.guardedPaths.slice(0, 5).join(', ')}…), deleted tests, edits outside a child's Files: claim, and children that keep failing. Hard guards (${config.hardGuardedPaths.join(', ')}) always hold for you, and Factory does not push a change to them without your release. ${shipping}`,
    )
  }
  const actionable = all.filter((child) => {
    const tracked = state?.children[child.id]
    return child.status !== 'closed' || (tracked && !tracked.merged && !tracked.dropped)
  })
  return { epic: issue, swarm, children: actionable, problems, text: lines.join('\n'), approvalScope: approvalScope(config, head, base, state, issue, swarm, all),
    childScopes: Object.fromEntries(actionable.map((child) => [child.id, issueApprovalScope(child)])),
    epicScope: epicApprovalScope(issue, config, state?.base ?? head, state?.baseRef ?? (base || head)), autoApprove: config.autoApprove }
}

export interface StartOptions extends AutoDeps {
  approvedBy: string
  approvedPreview?: EpicPreview
}

// Records the person's approval and creates the epic branch from the current HEAD. Resuming keeps the state.
export async function startEpic(directory: string, epic: string, { approvedBy, approvedPreview, ...deps }: StartOptions): Promise<AutoState> {
  if (!isIssueID(epic)) throw new Error('Factory auto needs a Beads epic ID.')
  const unlock = lockEpic(directory, epic)
  try {
    return await startLocked(directory, epic, { approvedBy, approvedPreview, ...deps })
  } finally {
    unlock()
  }
}

async function startLocked(directory: string, epic: string, { approvedBy, approvedPreview, ...deps }: StartOptions): Promise<AutoState> {
  const now = deps.now ?? (() => new Date())
  const preview = await previewEpic(directory, epic, deps)
  if (approvedPreview && !sameEpicPreview(preview, approvedPreview)) {
    throw new Error(`${epic}: the plan changed while you were approving it. Review the current plan and approve it again.`)
  }
  if (preview.problems.length) throw new Error(preview.text)
  const existing = readAutoState(directory, epic)
  const toplevel = mustGit(directory, ['rev-parse', '--show-toplevel']).trim()
  const branch = epicBranch(epic)
  checkRefName(branch)
  const { head, base } = preview.approvalScope
  if (!head) throw new Error('Factory needs a committed HEAD to start an epic.')
  const baseRef = base || head
  if (!revParse(toplevel, `refs/heads/${branch}`)) mustGit(toplevel, ['branch', branch, head])
  if (checkedOutBranches(toplevel).includes(branch)) throw new Error(`${branch} is checked out in a worktree; Factory moves it, so switch that worktree to another branch first.`)
  const exclude = mustGit(toplevel, ['rev-parse', '--git-path', 'info/exclude']).trim()
  realFiles.ensureIgnored(isAbsolute(exclude) ? exclude : join(toplevel, exclude))
  const at = now().toISOString()
  const planned = preview.children.map((child) => child.id)
  const approval = { approvedScopes: preview.childScopes, approvedEpicScope: preview.epicScope, approvedShipping: JSON.stringify(preview.approvalScope.config) }
  if (existing?.ship?.closePending && planned.length) throw new Error(`${epic} has a merged PR pending Beads closure. Reconcile that shipment before approving more work.`)
  if (existing?.status === 'finished' && !planned.length && approvedPreview) {
    if (existing.ship?.remote && existing.ship.remote !== preview.approvalScope.config.ship?.remote) throw new Error('Cannot redirect a pending shipment to another remote.')
    const updated = { ...existing, ...approval, approvedBy, approvedAt: at }
    saveAutoState(directory, updated)
    return updated
  }
  const state: AutoState = existing
    ? {
        ...existing, ...approval, status: 'running', approvedBy, approvedAt: at, planned: [...new Set([...(existing.planned ?? []), ...planned])],
        // A merged or closed pull request belongs to the last round; new children ship in a new one.
        ship: shipDone(existing.ship) ? undefined : existing.ship,
      }
    : {
        ...approval, epic, title: preview.epic.title ?? '', branch, base: head, baseRef, approvedBy, approvedAt: at, status: 'running',
        integration: join(worktreeRoot(toplevel), `${epic}.integrate`), planned, children: {},
      }
  saveAutoState(directory, state)
  appendFactoryEvent(directory, {
    at, issue: epic, session: 'auto', agent: 'person', source: 'auto', outcome: existing ? 'auto-resume' : 'auto-start', approvedBy,
    reason: `Epic plan approved: ${preview.children.length} open child issue(s) merge into ${branch}.`,
  })
  return state
}

export interface AutoRunOptions extends AutoDeps {
  intervalSeconds?: number
  /** Passed to shipping: false reads the pull request once instead of watching it. */
  watch?: boolean
  signal?: AbortSignal
}

export interface AutoSummary {
  state: AutoState
  finished: boolean
  text: string
}

// Runs an approved epic until every child has landed, or until nothing can move without a person.
export async function runAuto(directory: string, epic: string, { intervalSeconds = 15, signal, ...deps }: AutoRunOptions = {}): Promise<AutoSummary> {
  if (!readAutoState(directory, epic)) throw new Error(`${epic} has no approved automation. Run factory auto ${epic} at a terminal first.`)
  const config = deps.config ?? readFactoryConfig(directory, { requireTest: false })
  const slots = deps.slots ?? machineRunSlots(config)
  const unlock = lockEpic(directory, epic)
  let wakeUp: () => void = () => {}
  const rt: Runtime = {
    state: readAutoState(directory, epic) as AutoState,
    directory,
    toplevel: mustGit(directory, ['rev-parse', '--show-toplevel']).trim(),
    epic,
    config,
    currentConfig: () => deps.config ?? readFactoryConfig(directory, { requireTest: false }),
    beads: deps.beads ?? realAutoBeads,
    runPhase: deps.runPhase ?? runPhase,
    runCommand: sandboxedRun(deps.runCommand ?? runCommand, config, { warn: deps.log ?? console.log }),
    now: deps.now ?? (() => new Date()),
    log: deps.log ?? console.log,
    running: new Map(),
    queue: [],
    merging: undefined,
    noted: new Set(),
    wake: () => wakeUp(),
    slots,
    slotWait: false,
    retryWait: false,
  }
  let finished = false
  const stopFile = stopPath(directory, epic)
  const stopRequested = () => {
    if (!existsSync(stopFile)) return false
    rt.log('Stop requested; letting running agents finish.')
    return true
  }
  rt.log(`${epic}: up to ${rt.config.autoConcurrency} agent(s) for this epic. ${describeRunSlots(slots)}`)
  const configNote = uncommittedConfigNote(directory)
  if (configNote) rt.log(configNote)
  let failures = 0
  let limitNoted = false
  try {
    while (!signal?.aborted) {
      if (stopRequested()) break
      let result: TickResult
      let limited: number | undefined
      try {
        result = await autoTick(rt)
        failures = 0
        limitNoted = false
      } catch (error) {
        limited = rateLimitWait(error)
        // Beads may be busy or locked for a moment: retry on the next pass, and stop only if it keeps failing.
        if (limited === undefined) failures++
        const idle = rt.running.size === 0 && !rt.merging
        if (limited !== undefined) {
          if (!limitNoted) rt.log(errorMessage(error))
          limitNoted = true
        } else rt.log(`tick failed (${failures}/${MAX_TICK_FAILURES}): ${errorMessage(error)}`)
        result = { finished: false, waiting: limited === undefined && idle && failures >= MAX_TICK_FAILURES, started: [] }
      }
      if (result.finished) {
        finished = true
        break
      }
      if (result.waiting) break
      const quiet = Boolean(config.linear) && !failures && rt.running.size > 0 && !result.started.length && !rt.merging && !rt.queue.length && !rt.slotWait && !rt.retryWait
      // A limited pass sends nothing, so look for a stop request at least once a minute.
      const pauseSeconds = limited !== undefined ? Math.min(limited, 60) : tickBackoffSeconds(intervalSeconds, failures) * (quiet ? LINEAR_QUIET_FACTOR : 1)
      await new Promise<void>((resolve) => {
        // After failed passes, wait longer each time: Beads has been seen failing for minutes under load.
        const timer = setTimeout(resolve, pauseSeconds * 1000)
        wakeUp = () => {
          clearTimeout(timer)
          resolve()
        }
        signal?.addEventListener('abort', wakeUp, { once: true })
      })
      if (stopRequested()) break
    }
    await Promise.allSettled([...rt.running.values(), ...(rt.merging ? [rt.merging] : [])])
    if (finished) {
      try {
        removeWorktree(rt.toplevel, rt.state.integration, undefined, true, rt.state.integrationTip)
      } catch (error) {
        noteCleanupDebt(rt.state, rt.state.integration, error, rt.log)
      }
      rt.state.status = 'finished'
      save(rt)
      appendFactoryEvent(directory, { at: rt.now().toISOString(), issue: epic, ...autoActor, source: 'auto', outcome: 'auto-finished', reason: `Every child landed on ${rt.state.branch}.` })
    }
  } finally {
    unlock()
  }
  const state = rt.state
  if (finished) {
    if (rt.config.ship && !signal?.aborted && !stopRequested()) {
      const { ship, fixing } = await shipAuto(directory, epic, { ...deps, beads: rt.beads, now: rt.now, log: rt.log, intervalSeconds, signal })
      // Full auto sent the pull request back to building: build the fix child, then ship again.
      if (fixing) return runAuto(directory, epic, { ...deps, beads: rt.beads, slots, intervalSeconds, ...(signal ? { signal } : {}) })
      if (ship) state.ship = ship
    }
  }
  let blockers: Blocker[] = []
  if (!finished && !signal?.aborted && !Object.values(state.children).some((child) => !child.merged && !child.dropped)) {
    // Nothing is in progress: say what keeps the rest from starting instead of only asking for another run.
    try {
      blockers = openBlockers(await rt.beads.show(directory, epic))
    } catch {}
  }
  return { state, finished, text: describeAuto(state, finished, blockers) }
}

function resumeEpicAutoAfterRelease(directory: string, epic: string, env: NodeJS.ProcessEnv): string {
  if (autoRunning(directory, epic)) return ''
  const state = readAutoState(directory, epic)
  if (!state) return ''
  const config = readFactoryConfig(directory, { requireTest: false })
  if (state.status === 'finished') {
    if (!epicShippingPending(state, config)) return ''
  } else if (state.status !== 'running') {
    return ''
  }
  try {
    const { pid, log } = spawnAutoDetached(directory, epic, env)
    return `\nFactory auto resumed ${epic} in the background (process ${pid ?? 'unknown'}). Log: ${log}`
  } catch (error) {
    return `\n${errorMessage(error)}`
  }
}

// A person's go-ahead for a held child: merge its guarded changes, or retry it after a fix.
export async function releaseChild(
  directory: string,
  epic: string,
  issueID: string,
  { by = 'person', beads = realAutoBeads, now = () => new Date(), resume = true, env = process.env }: { by?: string; beads?: AutoBeads; now?: Clock; resume?: boolean; env?: NodeJS.ProcessEnv } = {},
): Promise<string> {
  const state = readAutoState(directory, epic)
  const child = state?.children[issueID]
  if (!state || !child) throw new Error(`${issueID} is not a child Factory automates for ${epic}.`)
  if (child.merged || child.dropped) throw new Error(`${issueID} is already ${child.merged ? 'merged' : child.dropped}.`)
  const was = child.hold
  const issue = await beads.show(directory, issueID)
  const phase = phaseOf(issue.labels)
  const current = (issue.labels ?? []).find((label) => label.startsWith('factory:'))
  // A child waiting for its planning session goes back to planning, never to building from the plan that failed.
  const target = child.planning ? 'planning' : 'building'
  if (issue.status !== 'closed' && (phase === 'planning' || phase === 'intake' || phase === 'triage') && current && phase !== target) {
    await beads.addLabel(directory, issueID, `factory:${target}`)
    await beads.removeLabel(directory, issueID, current)
  }
  appendFactoryEvent(directory, {
    at: now().toISOString(), issue: issueID, session: 'auto', agent: by, source: 'auto', phase: phase ?? 'none', outcome: 'release',
    ...(phase === 'review' && child.hold && child.advisoryRun ? { advisoryRun: child.advisoryRun } : {}),
    to: phase === 'review' ? 'review' : target, approvedBy: by, reason: `Released from hold: ${was ?? 'no hold'}`.slice(0, 1000),
  })
  mkdirSync(releasesPath(directory, epic), { recursive: true })
  writeFileSync(join(releasesPath(directory, epic), issueID), JSON.stringify({ by, at: now().toISOString() }))
  const tail = resume ? resumeEpicAutoAfterRelease(directory, epic, env) : `\nRun ${autoReleaseCommand(epic, issueID)} or factory auto ${epic} to continue.`
  return `Released ${issueID}${was ? ` (was: ${was})` : ''}.${tail}`
}

/** True while an automation process holds the epic's lock. */
export function autoRunning(directory: string, epic: string): boolean {
  const path = factoryStatePath(directory, `auto/${epic}.lock`)
  if (!existsSync(path)) return false
  const pid = Number(readFileSync(path, 'utf8'))
  return Number.isInteger(pid) && pid > 0 && processAlive(pid)
}

export const autoLogPath = (directory: string, epic: string) => factoryStatePath(directory, `auto/${epic}.log`)

// Continues an approved epic in a detached process that outlives the caller, logging to the Git directory.
export function spawnAutoDetached(directory: string, epic: string, env: NodeJS.ProcessEnv = process.env): { pid: number | undefined; log: string } {
  const state = readAutoState(directory, epic)
  if (!state) throw new Error(`${epic} has no approved automation. A person approves it with factory auto ${epic} at a terminal.`)
  if (state.status === 'finished') {
    const config = readFactoryConfig(directory, { requireTest: false })
    if (!epicShippingPending(state, config)) throw new Error(`${epic} is finished. Run factory auto ${epic} for status.`)
  }
  if (autoRunning(directory, epic)) throw new Error(`Factory auto is already running for ${epic}.`)
  const log = autoLogPath(directory, epic)
  mkdirSync(dirname(log), { recursive: true })
  const out = openSync(log, 'a')
  const child = spawn(cliRuntime(), [CLI_PATH, 'auto', epic, '--dir', directory], {
    cwd: directory, env: { ...env, FACTORY_RUN: '', FACTORY_ISSUE: '' }, detached: true, stdio: ['ignore', out, out], windowsHide: true,
  })
  child.unref()
  return { pid: child.pid, log }
}

const stopPath = (directory: string, epic: string) => factoryStatePath(directory, `auto/${epic}.stop`)

/** True while an operator's `factory auto-stop` stands. */
export const autoStopped = (directory: string, epic: string): boolean => existsSync(stopPath(directory, epic))

const wakePath = (directory: string, epic: string) => factoryStatePath(directory, `watches/${epic}.json`)

// Only an explicit operator action can set or extend a watch. Daemon ticks never launch builds or request merges.
export function setEpicWatch(directory: string, epic: string, minutes: number, now = Date.now()): string {
  if (!isIssueID(epic)) throw new Error('Expected an epic ID.')
  const state = readAutoState(directory, epic)
  if (!state) throw new Error(`No automation for ${epic}.`)
  if (minutes === 0) {
    writeFileSync(stopPath(directory, epic), 'stop')
    rmSync(wakePath(directory, epic), { force: true })
    return `Stopped daemon watch for ${epic}. Running phases may finish.`
  }
  if (minutes === -1) {
    rmSync(stopPath(directory, epic), { force: true })
    return `Cleared the stop for ${epic}. No work was started.`
  }
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440) throw new Error('Watch minutes must be 1–1440.')
  if (existsSync(stopPath(directory, epic))) throw new Error('Clear the operator stop before starting a watch.')
  if (state.status !== 'finished' || !state.ship?.pr || shipDone(state.ship)) throw new Error('A watch needs an existing open epic PR.')
  if (!state.approvedShipping || !state.approvedAt || !state.ship.remote || !/^https?:\/\/[^\s]+\/pull\/\d+$/.test(state.ship.pr.url)) {
    throw new Error('This shipment has no supported shipping approval or PR record. Reapprove it before starting a watch.')
  }
  const config = readFactoryConfig(directory, { requireTest: false })
  if (!config.ship || config.ship.remote !== state.ship.remote || !matchesShippingPolicy(state.approvedShipping, config)) {
    throw new Error('The committed shipping policy is disabled or changed. Reapprove it before starting a watch.')
  }
  const expires = now + minutes * 60000
  writeJsonAtomic(wakePath(directory, epic), { expires, due: now, pr: state.ship.pr.url, approvedAt: state.approvedAt, token: randomBytes(8).toString('hex') })
  return `Daemon will observe ${state.ship.pr.url} until ${new Date(expires).toISOString()}.`
}

export async function observeEpic(directory: string, epic: string, config: FactoryConfig, { now = Date.now(), gh, beads = realAutoBeads }: { now?: number; gh?: Gh; beads?: AutoBeads } = {}): Promise<boolean> {
  if (!isIssueID(epic) || !existsSync(wakePath(directory, epic)) || autoRunning(directory, epic)) return false
  const unlock = lockEpic(directory, epic)
  try {
    const path = wakePath(directory, epic)
    if (!existsSync(path) || existsSync(stopPath(directory, epic))) return false
    const watch = JSON.parse(readFileSync(path, 'utf8'))
    if (!Number.isFinite(watch.due) || !Number.isFinite(watch.expires) || now < watch.due) return false
    const state = readAutoState(directory, epic)
    const previous = state?.ship
    if (!state || state.status !== 'finished' || state.shipFixIntent || !previous?.pr || previous.pr.url !== watch.pr || state.approvedAt !== watch.approvedAt) return false
    const schedule = () => writeJsonAtomic(path, { ...watch, due: now + 60000 })
    const stillWatching = () => !existsSync(stopPath(directory, epic)) && existsSync(path) && JSON.parse(readFileSync(path, 'utf8')).token === watch.token
    if (previous.status === 'merged' && previous.closePending) {
      schedule()
      if (!(await epicShipped(beads, directory, epic))) {
        if (!stillWatching()) return false
        await beads.close(directory, epic, `Merged: ${previous.pr.url}`)
      }
      if (stillWatching() && (await epicShipped(beads, directory, epic)) && stillWatching()) {
        previous.closePending = false
        saveAutoState(directory, state)
        rmSync(path, { force: true })
      }
      return true
    }
    if (shipDone(previous) || now >= watch.expires || !config.ship || !matchesShippingPolicy(state.approvedShipping, config) || previous.remote !== config.ship.remote) return false
    schedule()
    const observed = await refreshShip({ directory, toplevel: mustGit(directory, ['rev-parse', '--show-toplevel']).trim(), epic,
      title: state.title, body: '', branch: state.branch, baseRef: state.baseRef, previous, config: { ...config.ship, deleteBranch: false }, ...(gh ? { gh } : {}) })
    if (!stillWatching()) return false
    state.ship = observed
    saveAutoState(directory, state)
    if (observed.status === 'closed') rmSync(path, { force: true })
    return true
  } finally {
    unlock()
  }
}
