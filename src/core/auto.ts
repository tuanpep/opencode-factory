import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { isIssueID, type SwarmPlan } from './beads.ts'
import { phaseOf } from './board.ts'
import { readFactoryConfig, uncommittedConfigNote } from './config.ts'
import { describeRunSlots, machineRunSlots } from './slots.ts'
import { isAbsolute } from './git.ts'
import { realFiles } from './intake.ts'
import { CLI_PATH, cliRuntime, runPhase } from './runner.ts'
import { shipDone } from './ship.ts'
import { runCommand } from './stations.ts'
import { sandboxedRun } from './check-sandbox.ts'
import { appendFactoryEvent, factoryStatePath } from './state.ts'
import { errorMessage, type BeadsIssue, type Clock } from './types.ts'
import { resolveHoldout } from './holdout.ts'
import { checkRefName, checkedOutBranches, epicBranch, matchesAny, mustGit, removeWorktree, revParse, runGit, worktreeRoot } from './worktree.ts'
import { type AutoState, type AutoBeads, realAutoBeads, type AutoDeps, MAX_TICK_FAILURES, tickBackoffSeconds, autoActor, readAutoState, saveAutoState, processAlive, lockEpic, parseClaims, isWorkItem, type Blocker, openBlockers, describeBlockers, retryRead, setupWarning, shipPromise, type Runtime, save, describeAuto, releasesPath, autoReleaseCommand } from './auto/epic-state.ts'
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
  /** `autoApprove` in the committed config: the plan starts without a person. */
  autoApprove: boolean
}

/** Who approved the plan when the committed config approves it. */
export const CONFIG_APPROVER = 'factory auto (autoApprove in the committed Factory config)'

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
  const resumeOnly = unlanded && !open.length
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
  if (!open.length && !unlanded) problems.push(`${epic} has no open child issues.`)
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
  if (config.integrate && !config.setup) lines.push(`! ${setupWarning(config, state?.integration ?? join(worktreeRoot(runGit(directory, ['rev-parse', '--show-toplevel']).stdout.trim() || directory), `${epic}.integrate`))}`)
  const base = runGit(directory, ['symbolic-ref', '--short', '-q', 'HEAD']).stdout.trim() || 'the current commit'
  const shipping = config.ship ? shipPromise(config.ship, epicBranch(epic), base) : 'It never pushes and never touches your current branch.'
  if (problems.length) lines.push('', 'Cannot start:', ...problems.map((problem) => `  - ${problem}`))
  else if (config.autoApprove) {
    lines.push(
      '',
      `autoApprove is on in ${config.path}: Factory starts without asking and decides every approval itself. It claims these issues, builds each in a worktree beside this checkout, reviews it, commits it, and merges it into ${epicBranch(epic)} once ${config.integrate?.join(' ')} passes on the merged result, guarded paths (${config.guardedPaths.slice(0, 5).join(', ')}…) and deleted tests included. Hard guards (${config.hardGuardedPaths.join(', ')}) still hold for you: Factory neither merges nor pushes a change to them until you release it.`,
      `It stops only when nothing can move: a child that keeps failing its runs or its merge, or a failing setup command. ${shipping}`,
    )
  } else {
    lines.push(
      '',
      `Approving lets Factory, without asking again: claim these issues, build each in a worktree beside this checkout, review it, commit it, and merge it into ${epicBranch(epic)} once ${config.integrate?.join(' ')} passes on the merged result.`,
      `It holds for you: changes to guarded paths (${config.guardedPaths.slice(0, 5).join(', ')}…), deleted tests, edits outside a child's Files: claim, and children that keep failing. Hard guards (${config.hardGuardedPaths.join(', ')}) always hold for you, and Factory does not push a change to them without your release. ${shipping}`,
    )
  }
  return { epic: issue, swarm, children: open, problems, text: lines.join('\n'), autoApprove: config.autoApprove }
}

export interface StartOptions extends AutoDeps {
  approvedBy: string
}

// Records the person's approval and creates the epic branch from the current HEAD. Resuming keeps the state.
export async function startEpic(directory: string, epic: string, { approvedBy, ...deps }: StartOptions): Promise<AutoState> {
  const now = deps.now ?? (() => new Date())
  const existing = readAutoState(directory, epic)
  const preview = await previewEpic(directory, epic, deps)
  if (preview.problems.length) throw new Error(preview.text)
  const toplevel = mustGit(directory, ['rev-parse', '--show-toplevel']).trim()
  const branch = epicBranch(epic)
  checkRefName(branch)
  const head = mustGit(toplevel, ['rev-parse', 'HEAD']).trim()
  const baseRef = runGit(toplevel, ['symbolic-ref', '--short', '-q', 'HEAD']).stdout.trim() || head
  if (!revParse(toplevel, `refs/heads/${branch}`)) mustGit(toplevel, ['branch', branch, head])
  if (checkedOutBranches(toplevel).includes(branch)) throw new Error(`${branch} is checked out in a worktree; Factory moves it, so switch that worktree to another branch first.`)
  const exclude = mustGit(toplevel, ['rev-parse', '--git-path', 'info/exclude']).trim()
  realFiles.ensureIgnored(isAbsolute(exclude) ? exclude : join(toplevel, exclude))
  const at = now().toISOString()
  const planned = preview.children.map((child) => child.id)
  const state: AutoState = existing
    ? {
        ...existing, status: 'running', approvedBy, approvedAt: at, planned: [...new Set([...(existing.planned ?? []), ...planned])],
        // A merged or closed pull request belongs to the last round; new children ship in a new one.
        ship: shipDone(existing.ship) ? undefined : existing.ship,
      }
    : {
        epic, title: preview.epic.title ?? '', branch, base: head, baseRef, approvedBy, approvedAt: at, status: 'running',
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
  rmSync(stopFile, { force: true })
  const stopRequested = () => {
    if (!existsSync(stopFile)) return false
    rmSync(stopFile, { force: true })
    rt.log('Stop requested; letting running agents finish.')
    return true
  }
  rt.log(`${epic}: up to ${rt.config.autoConcurrency} agent(s) for this epic. ${describeRunSlots(slots)}`)
  const configNote = uncommittedConfigNote(directory)
  if (configNote) rt.log(configNote)
  let failures = 0
  try {
    while (!signal?.aborted) {
      if (stopRequested()) break
      let result: TickResult
      try {
        result = await autoTick(rt)
        failures = 0
      } catch (error) {
        // Beads may be busy or locked for a moment: retry on the next pass, and stop only if it keeps failing.
        failures++
        const idle = rt.running.size === 0 && !rt.merging
        rt.log(`tick failed (${failures}/${MAX_TICK_FAILURES}): ${errorMessage(error)}`)
        result = { finished: false, waiting: idle && failures >= MAX_TICK_FAILURES, started: [] }
      }
      if (result.finished) {
        finished = true
        break
      }
      if (result.waiting) break
      await new Promise<void>((resolve) => {
        // After failed passes, wait longer each time: Beads has been seen failing for minutes under load.
        const timer = setTimeout(resolve, tickBackoffSeconds(intervalSeconds, failures) * 1000)
        wakeUp = () => {
          clearTimeout(timer)
          resolve()
        }
        signal?.addEventListener('abort', wakeUp, { once: true })
      })
      if (stopRequested()) break
    }
    await Promise.allSettled([...rt.running.values(), ...(rt.merging ? [rt.merging] : [])])
  } finally {
    unlock()
  }
  const state = rt.state
  if (finished) {
    state.status = 'finished'
    removeWorktree(rt.toplevel, state.integration)
    save(rt)
    appendFactoryEvent(directory, { at: rt.now().toISOString(), issue: epic, ...autoActor, source: 'auto', outcome: 'auto-finished', reason: `Every child landed on ${state.branch}.` })
    if (rt.config.ship && !signal?.aborted) {
      const { ship, fixing } = await shipAuto(directory, epic, { ...deps, config: rt.config, beads: rt.beads, now: rt.now, log: rt.log, intervalSeconds, signal })
      // Full auto sent the pull request back to building: build the fix child, then ship again.
      if (fixing) return runAuto(directory, epic, { ...deps, config: rt.config, beads: rt.beads, slots, intervalSeconds, ...(signal ? { signal } : {}) })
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
  if (issue.status !== 'closed' && (phase === 'planning' || phase === 'intake' || phase === 'triage') && current) {
    await beads.addLabel(directory, issueID, 'factory:building')
    await beads.removeLabel(directory, issueID, current)
  }
  appendFactoryEvent(directory, {
    at: now().toISOString(), issue: issueID, session: 'auto', agent: by, source: 'auto', phase: phase ?? 'none', outcome: 'release',
    to: phase === 'review' ? 'review' : 'building', approvedBy: by, reason: `Released from hold: ${was ?? 'no hold'}`.slice(0, 1000),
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
