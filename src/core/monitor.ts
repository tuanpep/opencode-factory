import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { ACTIVITY_FILE, HOST_ACTIVITY_FILE, mergeActivity, readActivityFile, type RunActivity } from './activity.ts'
import { pendingApprovals } from './approvals.ts'
import {
  autoManagedIssues,
  autoRunning,
  epicShippingPending,
  previewEpic,
  readAutoState,
  readAutoStates,
  realAutoBeads,
  type AutoBeads,
  type AutoState,
  type ChildState,
  type EpicPreview,
} from './auto.ts'
import { phaseOf } from './board.ts'
import { readFactoryConfig, resolvePhaseLimit, type FactoryConfig } from './config.ts'
import { isWorkingPhase, readActiveRuns, readRuns, type ActiveRun } from './runner.ts'
import { machineRunSlots, slotUsage, type SlotHolder } from './slots.ts'
import { DAEMON_FILE, factoryStatePath, readFactoryEvents } from './state.ts'
import { errorMessage, type Approval, type BeadsIssue, type FactoryEvent, type RunRecord } from './types.ts'
import { runGit } from './worktree.ts'

// What the Factory Console shows about epics, runs, and one issue. Every reader here only reads; a broken source shows
// up as a problem instead of failing it.

export interface MonitorDeps {
  beads?: AutoBeads
  config?: FactoryConfig
  now?: () => Date
}

/** Epic children whose review approval the merge queue settles itself; they are not waiting for a person. */
export function mergeQueueIssues(directory: string): Set<string> {
  const ids = new Set<string>()
  for (const state of readAutoStates(directory)) {
    if (state.status === 'finished') continue
    for (const child of Object.values(state.children)) if (!child.merged && !child.dropped && !child.hold) ids.add(child.issue)
  }
  return ids
}

/**
 * Approvals a person must decide: everything except an automated child's review approval, which the merge queue
 * settles, and, under autoApprove, any approval of an issue an automation owns, which Factory decides itself.
 */
export function personApprovals(approvals: Approval[], queued: Set<string>, owned: Set<string> = new Set()): Approval[] {
  return approvals.filter((approval) => {
    const issue = approval.report?.issue
    if (owned.has(issue)) return false
    return !(queued.has(issue) && approval.report?.phase === 'review' && approval.report?.outcome === 'approve')
  })
}

/** Issues whose approvals Factory decides itself: those an unfinished automation owns, when autoApprove is on. */
export function autoDecidedIssues(directory: string, deps: MonitorDeps = {}): Set<string> {
  try {
    return configFor(directory, deps).autoApprove ? autoManagedIssues(directory) : new Set()
  } catch {
    return new Set()
  }
}

const configFor = (directory: string, deps: MonitorDeps): FactoryConfig => {
  if (deps.config) return deps.config
  try {
    return readFactoryConfig(directory, { requireTest: false })
  } catch {
    return readFactoryConfig('/', { requireTest: false })
  }
}

export interface RunHealth extends ActiveRun {
  idleSeconds: number
  elapsedSeconds: number
  stuck: string | undefined
  /** What the run is doing now, from the session runner and the plugin inside the run. Missing for a `{ command }` runner. */
  activity: RunActivity | undefined
}

/** The live activity of a run: the runner's stream merged with the plugin's host events. */
export function readRunActivity(directory: string, run: string): RunActivity | undefined {
  try {
    return mergeActivity(readActivityFile(factoryStatePath(directory, ACTIVITY_FILE(run))), readActivityFile(factoryStatePath(directory, HOST_ACTIVITY_FILE(run))))
  } catch {
    return undefined
  }
}

// Gas Town's rule of thumb: a worker that holds work but writes nothing for a while is stuck. The run's activity
// sharpens it: a provider retry is waiting, not stuck, and a permission request in a headless run never gets an answer.
export function runHealth(directory: string, deps: MonitorDeps = {}): RunHealth[] {
  const config = configFor(directory, deps)
  const now = (deps.now ?? (() => new Date()))().getTime()
  return readActiveRuns(directory).map((run) => {
    const primary = run.primaryStartedAt !== null
    const activity = primary ? readRunActivity(directory, run.id) : undefined
    let touched = Date.parse(run.primaryStartedAt ?? run.startedAt)
    try {
      touched = Math.max(touched, statSync(run.log).mtimeMs)
    } catch {}
    const updated = activity ? Date.parse(activity.updatedAt) : NaN
    if (Number.isFinite(updated)) touched = Math.max(touched, updated)
    const idleSeconds = Math.max(0, Math.round((now - touched) / 1000))
    const elapsedSeconds = Math.max(0, Math.round((now - Date.parse(run.startedAt)) / 1000))
    const timeoutSeconds = resolvePhaseLimit(config, isWorkingPhase(run.phase) ? run.phase : undefined, 'phaseTimeoutSeconds')
    const pastTimeout = now - Date.parse(run.primaryStartedAt ?? run.startedAt) > timeoutSeconds * 1000
    const stuck =
      !primary ? undefined : pastTimeout
        ? `running past its ${Math.round(timeoutSeconds / 60)}-minute limit`
        : activity?.state === 'blocked'
          ? `waiting on permission ${activity.permission?.action ?? 'request'}, which nobody can answer in a headless run`
          : activity?.state === 'retrying'
            ? undefined
            : idleSeconds > config.stuckMinutes * 60
              ? `no output for ${Math.round(idleSeconds / 60)} minutes`
              : undefined
    return { ...run, ...(!primary && run.session ? { session: undefined } : {}), idleSeconds, elapsedSeconds, stuck, activity }
  })
}

export interface EpicSummary {
  state: AutoState
  running: boolean
  merged: number
  held: number
  started: number
  planned: number
  /** The state says running, but no process holds the epic. */
  stopped: boolean
}

export function epicSummaries(directory: string): EpicSummary[] {
  return readAutoStates(directory).map((state) => {
    const children = Object.values(state.children)
    const running = safe(() => autoRunning(directory, state.epic), false)
    const open = children.some((child) => !child.merged && !child.dropped && !child.hold)
    return {
      state, running,
      merged: children.filter((child) => child.merged).length,
      held: children.filter((child) => child.hold && !child.merged && !child.dropped).length,
      started: children.length,
      planned: state.planned?.length ?? 0,
      stopped: state.status === 'running' && !running && open,
    }
  })
}

export type ChildStatus = 'merged' | 'canceled' | 'held' | 'building' | 'review' | 'queued' | 'ready' | 'waiting' | 'closed' | 'not approved'

export interface ChildRow {
  id: string
  title: string
  wave: number | undefined
  status: ChildStatus
  phase: string | undefined
  deps: string[]
  child: ChildState | undefined
  run: RunHealth | undefined
  attempts: number
}

export interface EpicView {
  epic: string
  title: string
  state: AutoState | undefined
  running: boolean
  stopped: boolean
  rows: ChildRow[]
  waves: number
  preview: EpicPreview | undefined
  /** Open children the person has not approved yet. */
  unapproved: string[]
  /** Build finished; push or pull request still needs factory auto. */
  shippingPending: boolean
  problems: string[]
}

const depsOf = (issue: BeadsIssue): string[] =>
  (Array.isArray(issue.dependencies) ? issue.dependencies : [])
    .filter((dep: { type?: unknown; depends_on_id?: unknown }) => dep?.type === 'blocks' && typeof dep.depends_on_id === 'string')
    .map((dep: { depends_on_id: string }) => dep.depends_on_id)

export interface OpenEpic {
  id: string
  title: string
  priority: number
  status: string
  /** Open (not closed) child issues. */
  openChildren: number
  totalChildren: number
  /** True once `factory auto` has a state file for the epic. */
  started: boolean
  running: boolean
  stopped: boolean
}

/** Open Beads epics, with child counts and whether Factory has started them. Uses one `bd list` read. */
export async function collectOpenEpics(directory: string, deps: MonitorDeps = {}): Promise<OpenEpic[]> {
  const beads = deps.beads ?? realAutoBeads
  if (!beads.list) throw new Error('Beads list is unavailable.')
  const issues = await beads.list(directory)
  const summaries = new Map(epicSummaries(directory).map((summary) => [summary.state.epic, summary]))
  const counts = new Map<string, { open: number; total: number }>()
  for (const issue of issues) {
    const parent = typeof issue.parent === 'string' ? issue.parent : undefined
    if (!parent || issue.issue_type === 'epic') continue
    const count = counts.get(parent) ?? { open: 0, total: 0 }
    count.total += 1
    if (issue.status !== 'closed') count.open += 1
    counts.set(parent, count)
  }
  return issues
    .filter((issue) => issue.issue_type === 'epic' && issue.status !== 'closed')
    .map((issue) => {
      const summary = summaries.get(issue.id)
      const count = counts.get(issue.id) ?? { open: 0, total: 0 }
      return {
        id: issue.id,
        title: issue.title ?? summary?.state.title ?? '',
        priority: typeof issue.priority === 'number' ? issue.priority : 2,
        status: issue.status ?? 'open',
        openChildren: count.open,
        totalChildren: count.total,
        started: summary !== undefined,
        running: summary?.running ?? false,
        stopped: summary?.stopped ?? false,
      }
    })
    .sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id))
}

export async function collectEpic(directory: string, epic: string, deps: MonitorDeps = {}): Promise<EpicView> {
  const beads = deps.beads ?? realAutoBeads
  const state = readAutoState(directory, epic)
  const problems: string[] = []
  const running = safe(() => autoRunning(directory, epic), false)
  let issue: BeadsIssue | undefined
  let children: BeadsIssue[] = []
  const waveOf = new Map<string, number>()
  try {
    issue = await beads.show(directory, epic)
    children = (await beads.children(directory, epic)).filter((child) => child.issue_type !== 'epic')
    const swarm = await beads.swarm(directory, epic)
    for (const front of swarm.ready_fronts ?? []) for (const id of front.issues) waveOf.set(id, front.wave + 1)
  } catch (error) {
    problems.push(`Beads: ${errorMessage(error)}`)
  }
  const approvals = safe(() => pendingApprovals(directory), [] as Approval[])
  const health = runHealth(directory, deps)
  const events = safe(() => readFactoryEvents(directory), [] as FactoryEvent[])
  const closed = new Set(children.filter((child) => child.status === 'closed').map((child) => child.id))
  const rows: ChildRow[] = children.map((child) => {
    const managed = state?.children[child.id]
    const run = health.find((item) => item.issue === child.id)
    const phase = phaseOf(child.labels)
    const childDeps = depsOf(child)
    const status: ChildStatus = managed?.merged
      ? 'merged'
      : managed?.dropped
        ? 'canceled'
        : managed?.hold
          ? 'held'
          : run
            ? (run.phase === 'review' ? 'review' : 'building')
            : managed && approvals.some((item) => item.report.issue === child.id && item.report.phase === 'review' && item.report.outcome === 'approve')
              ? 'queued'
              : managed && (phase === 'building' || phase === 'review')
                ? phase
                : managed
                  ? (child.status === 'closed' || phase === 'done' ? 'closed' : 'waiting')
                : child.status === 'closed'
                  ? 'closed'
                  : state && !state.planned?.includes(child.id)
                    ? 'not approved'
                    : childDeps.every((id) => closed.has(id))
                      ? 'ready'
                      : 'waiting'
    const attempts = events.filter((event) => event.issue === child.id && event.outcome === 'no-outcome').length
    return { id: child.id, title: child.title ?? '', wave: waveOf.get(child.id), status, phase, deps: childDeps, child: managed, run, attempts }
  })
  rows.sort((a, b) => (a.wave ?? 99) - (b.wave ?? 99) || a.id.localeCompare(b.id))
  const unapproved = rows.filter((row) => row.status !== 'closed' && row.status !== 'merged' && !row.child && !state?.planned?.includes(row.id)).map((row) => row.id)
  let preview: EpicPreview | undefined
  if (!state || state.status === 'finished' || unapproved.length) {
    try {
      preview = await previewEpic(directory, epic, { beads, ...(deps.config ? { config: deps.config } : {}) })
    } catch (error) {
      problems.push(errorMessage(error))
    }
  }
  const open = Object.values(state?.children ?? {}).some((child) => !child.merged && !child.dropped && !child.hold)
  const config = deps.config ?? readFactoryConfig(directory, { requireTest: false })
  const shippingPending = epicShippingPending(state, config)
  return {
    epic, title: issue?.title ?? state?.title ?? '', state, running, stopped: state?.status === 'running' && !running && open,
    rows, waves: Math.max(0, ...rows.map((row) => row.wave ?? 0)), preview, unapproved, shippingPending, problems,
  }
}

export interface IssueView {
  id: string
  issue: BeadsIssue | undefined
  phase: string | undefined
  events: FactoryEvent[]
  runs: RunRecord[]
  approvals: Approval[]
  /** The merge queue will settle this issue's review approval. */
  queued: boolean
  run: RunHealth | undefined
  epic: string | undefined
  child: ChildState | undefined
  plan: string | undefined
  diff: string | undefined
  untracked: string[]
  problems: string[]
}

const LIMIT = 200_000

function readCapped(path: string, limit = 40_000): string | undefined {
  try {
    const text = readFileSync(path, 'utf8')
    return text.length > limit ? `${text.slice(0, limit)}\n… (cut at ${limit} characters)` : text
  } catch {
    return undefined
  }
}

export async function collectIssue(directory: string, id: string, deps: MonitorDeps = {}): Promise<IssueView> {
  const beads = deps.beads ?? realAutoBeads
  const problems: string[] = []
  let issue: BeadsIssue | undefined
  try {
    issue = await beads.show(directory, id)
  } catch (error) {
    problems.push(`Beads: ${errorMessage(error)}`)
  }
  const owner = readAutoStates(directory).find((state) => state.children[id])
  const child = owner?.children[id]
  const toplevel = runGit(directory, ['rev-parse', '--show-toplevel']).stdout.trim() || directory
  const plan = (child && readCapped(join(child.worktree, '.factory', 'plans', `${id}.md`))) ?? readCapped(join(toplevel, '.factory', 'plans', `${id}.md`))
  let diff: string | undefined
  let untracked: string[] = []
  if (child && child.base && existsSync(child.worktree)) {
    diff = runGit(child.worktree, ['diff', '--no-color', child.base]).stdout
    untracked = runGit(child.worktree, ['ls-files', '--others', '--exclude-standard']).stdout.split('\n').filter(Boolean)
  } else if (child?.merged) {
    diff = runGit(toplevel, ['diff', '--no-color', `${child.merged}^1`, child.merged]).stdout
  }
  if (diff && diff.length > LIMIT) diff = `${diff.slice(0, LIMIT)}\n… (diff cut at ${LIMIT} characters)`
  return {
    id, issue, phase: phaseOf(issue?.labels),
    events: safe(() => readFactoryEvents(directory), [] as FactoryEvent[]).filter((event) => event.issue === id),
    runs: safe(() => readRuns(directory), [] as RunRecord[]).filter((run) => run.issue === id).reverse(),
    ...(() => {
      const mine = safe(() => pendingApprovals(directory), [] as Approval[]).filter((approval) => approval.report.issue === id)
      const approvals = personApprovals(mine, mergeQueueIssues(directory), autoDecidedIssues(directory, deps))
      return { approvals, queued: approvals.length < mine.length }
    })(),
    run: runHealth(directory, deps).find((run) => run.issue === id),
    epic: owner?.epic, child, plan, diff, untracked, problems,
  }
}

const RUN_ID = /^run-\d{14}-[0-9a-f]{6}$/

/** The log file of a run Factory recorded; any other name is refused. */
export function runLogPath(directory: string, run: string): string | undefined {
  if (!RUN_ID.test(run)) return undefined
  const path = factoryStatePath(directory, `runs/${run}.log`)
  return existsSync(path) ? path : undefined
}

/** True while the run's active record exists in `root`/runs; reads one small file, no git. */
export function runIsActive(root: string, run: string): boolean {
  const dir = join(root, 'runs')
  try {
    return readdirSync(dir).some((name) => name.endsWith('.active.json') && readFileSync(join(dir, name), 'utf8').includes(`"${run}"`))
  } catch {
    return false
  }
}

// Active runs refresh every poll, so only their start/end markers need fingerprinting.
export function stateSignature(root: string): string {
  const parts: string[] = []
  const add = (path: string) => {
    try {
      const stat = statSync(path)
      parts.push(`${path}:${stat.size}:${stat.mtimeMs}`)
    } catch {}
  }
  for (const name of ['events.jsonl', 'runs.jsonl', 'approvals.json']) add(join(root, name))
  for (const sub of ['auto', 'runs']) {
    const dir = join(root, sub)
    try {
      for (const name of readdirSync(dir)) {
        if (sub === 'runs' ? name.endsWith('.active.json') : name.endsWith('.json') || name.endsWith('.lock')) add(join(dir, name))
      }
    } catch {}
  }
  return parts.join('|')
}

/** The Factory state folder, or undefined outside a Git checkout. */
export function stateRoot(directory: string): string | undefined {
  try {
    return factoryStatePath(directory, '.')
  } catch {
    return undefined
  }
}

function safe<T>(fn: () => T, fallback: T): T {
  try {
    return fn()
  } catch {
    return fallback
  }
}

// Beads reads spawn `bd`, which is slow and blocks the server; pages and live refreshes share answers for a few
// seconds. Any write clears the cache.
export function cachedBeads(base: AutoBeads, ttlMs = 3000, now: () => number = Date.now): AutoBeads {
  const cache = new Map<string, { at: number; value: unknown }>()
  const read = <A extends unknown[], R>(name: string, fn: (...args: A) => R) => (...args: A): R => {
    const key = `${name}\0${args.slice(1).join('\0')}`
    const hit = cache.get(key)
    // A read still in flight is shared, however long Beads takes, so a slow store does not pile up `bd` processes.
    // An answer is kept for ttlMs after it arrives.
    if (hit && (hit.value instanceof Promise || now() - hit.at < ttlMs)) return hit.value as R
    const value = fn(...args)
    cache.set(key, { at: now(), value })
    if (value instanceof Promise) {
      value.then(
        (resolved) => {
          if (cache.get(key)?.value === value) cache.set(key, { at: now(), value: resolved })
        },
        () => {
          if (cache.get(key)?.value === value) cache.delete(key)
        },
      )
    }
    return value
  }
  const write = <A extends unknown[], R>(fn: (...args: A) => R) => (...args: A): R => {
    cache.clear()
    return fn(...args)
  }
  return {
    show: read('show', base.show.bind(base)),
    children: read('children', base.children.bind(base)),
    swarm: read('swarm', base.swarm.bind(base)),
    ready: read('ready', base.ready.bind(base)),
    ...(base.showMany ? { showMany: read('showMany', base.showMany.bind(base)) } : {}),
    ...(base.list ? { list: read('list', base.list.bind(base)) } : {}),
    isReady: base.isReady.bind(base),
    claim: write(base.claim.bind(base)),
    claimAs: write(base.claimAs.bind(base)),
    addLabel: write(base.addLabel.bind(base)),
    removeLabel: write(base.removeLabel.bind(base)),
    close: write(base.close.bind(base)),
    reopen: write(base.reopen.bind(base)),
  }
}


/** One run slot held by a live process. */
export interface CapacityHolder extends SlotHolder {
  /** The active run holding it, when the owner names an issue and phase that a run is active in. */
  run: string | undefined
  issue: string | undefined
  /** The epic, when an epic automation holds the slot. */
  epic: string | undefined
}

export interface Capacity {
  slots: {
    /** The limit: `maxRuns` from factory.json, or FACTORY_MAX_RUNS. */
    limit: number
    /** Live holders in slots 1 to `limit`. */
    used: number
    holders: CapacityHolder[]
    /** Lock files of processes that have gone; the next run takes them over. */
    stale: SlotHolder[]
  }
  /** Limits from factory.json the console shows next to counts. */
  limits: { maxAttempts: number; maxMergeAttempts: number; fixAttempts: number; phaseLimits?: FactoryConfig['phaseLimits'] }
  epics: { running: number; stopped: number; total: number }
  daemon: { alive: boolean; pid: number | undefined }
}

// Slot owners are `<issue> <phase>` (daemon, manual run) or `<epic>/<issue> <phase>` (epic automation).
const OWNER = /^(?:(\S+)\/)?(\S+) (\S+)$/

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/** How full the machine is: run slots, epics running or stopped, and whether a daemon process is alive. */
export function collectCapacity(directory: string, deps: MonitorDeps & { env?: NodeJS.ProcessEnv } = {}): Capacity {
  const config = configFor(directory, deps)
  const usage = slotUsage(machineRunSlots(config, deps.env ?? process.env))
  const active = safe(() => readActiveRuns(directory), [] as ActiveRun[])
  const holders = usage.holders.map((holder): CapacityHolder => {
    const match = OWNER.exec(holder.owner)
    const issue = match?.[2]
    const run = active.find((item) => item.issue === issue && item.phase === match?.[3])
    return { ...holder, run: run?.id, issue, epic: match?.[1] }
  })
  const summaries = safe(() => epicSummaries(directory), [] as EpicSummary[])
  let pid: number | undefined
  try {
    const value = Number(readFileSync(factoryStatePath(directory, DAEMON_FILE), 'utf8'))
    if (Number.isInteger(value) && value > 0) pid = value
  } catch {}
  const alive = pid !== undefined && pidAlive(pid)
  return {
    slots: { limit: usage.limit, used: usage.used, holders, stale: usage.stale },
    limits: {
      maxAttempts: config.maxAttempts, maxMergeAttempts: config.maxMergeAttempts, fixAttempts: config.ship?.fixAttempts ?? 0,
      ...(config.phaseLimits ? { phaseLimits: config.phaseLimits } : {}),
    },
    epics: { running: summaries.filter((item) => item.running).length, stopped: summaries.filter((item) => item.stopped).length, total: summaries.length },
    daemon: { alive, pid: alive ? pid : undefined },
  }
}
