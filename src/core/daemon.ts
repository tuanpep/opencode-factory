import { rmSync, writeFileSync } from 'node:fs'
import { pendingApprovals } from './approvals.ts'
import { autoManagedIssues, observeEpic, readAutoStates } from './auto.ts'
import { boardBeadsShow, readBeadsIssuesAsync } from './beads.ts'
import { BOARD, PHASES, currentPhase, isPhase } from './board.ts'
import { readFactoryConfig, type FactoryConfig } from './config.ts'
import { describeRunSlots, machineRunSlots, type RunSlots } from './slots.ts'
import { failedAttempts, isWorkingPhase, readRuns, recoverOrphanRuns, retryDelay, runPhase } from './runner.ts'
import { DAEMON_FILE, factoryStatePath, readFactoryEvents } from './state.ts'
import { errorMessage, type Approval, type BeadsClient, type BeadsIssue, type FactoryEvent, type MaybePromise, type Phase, type PhaseKind, type RunRecord } from './types.ts'

export interface Card {
  id: string
  title: string
  status: string | undefined
  phase: Phase
  labels: string[]
  approvals: Approval[]
  attempts: number
  lastEvent: FactoryEvent | undefined
  lastRun: RunRecord | undefined
}

export interface Board {
  columns: Record<Phase, Card[]>
  approvals: Approval[]
  problems: { id: string; error: string }[]
  runs: RunRecord[]
}

export interface CollectOptions {
  show?: BeadsClient['show']
  /** Every card's issue in one read. Used when given, and by default when no `show` is passed either. */
  showMany?: (directory: string, keys: string[]) => MaybePromise<Map<string, BeadsIssue>>
  events?: FactoryEvent[]
  runs?: RunRecord[]
}

const emptyColumns = (): Record<Phase, Card[]> => Object.fromEntries(PHASES.map((phase) => [phase, [] as Card[]])) as Record<Phase, Card[]>

// The board as Factory knows it: every issue in its event log, with its current Beads phase.
export async function collectBoard(directory: string, { show, showMany, events = readFactoryEvents(directory), runs = readRuns(directory) }: CollectOptions = {}): Promise<Board> {
  const ids = [...new Set(events.map((event) => event.issue).filter((id) => typeof id === 'string'))]
  // One `bd show` for every card: Beads answers one process at a time, so a call per card queues them all.
  const bulk = showMany ?? (show ? undefined : readBeadsIssuesAsync)
  let lookup: (id: string) => MaybePromise<BeadsIssue> = (id) => (show ?? boardBeadsShow)(directory, id)
  if (bulk) {
    try {
      const found = await bulk(directory, ids)
      lookup = (id) => {
        const issue = found.get(id)
        if (!issue) throw new Error(`Beads has no issue ${id}.`)
        return issue
      }
    } catch (error) {
      // The whole read failed (most often a busy store): one problem for the board, not the same one per card.
      return { columns: emptyColumns(), approvals: pendingApprovals(directory), problems: [{ id: 'beads', error: errorMessage(error) }], runs: runs.slice(-20).reverse() }
    }
  }
  const approvals = pendingApprovals(directory)
  const columns = emptyColumns()
  const problems: Board['problems'] = []
  const cards = await Promise.all(ids.map(async (id) => {
    try {
      const issue = await lookup(id)
      const phase = currentPhase(issue.labels)?.phase
      if (!isPhase(phase)) return undefined
      const issueEvents = events.filter((event) => event.issue === id)
      const issueRuns = runs.filter((run) => run.issue === id)
      return {
        phase,
        card: {
          id, title: issue.title ?? '', status: issue.status, phase,
          labels: (issue.labels ?? []).filter((label) => !label.startsWith('factory:')),
          approvals: approvals.filter((approval) => approval.report.issue === id),
          attempts: isWorkingPhase(phase) ? failedAttempts(directory, id, phase, { events, runs }) : 0,
          lastEvent: issueEvents.at(-1),
          lastRun: issueRuns.at(-1),
        },
      }
    } catch (error) {
      problems.push({ id, error: errorMessage(error) })
      return undefined
    }
  }))
  for (const entry of cards) {
    if (entry) columns[entry.phase].push(entry.card)
  }
  return { columns, approvals, problems, runs: runs.slice(-20).reverse() }
}

// Issues a daemon tick may run now: working phase, no pending approval, attempts left, not stalled by a person.
export function runnable(board: Board, { maxAttempts }: Pick<FactoryConfig, 'maxAttempts'>): Card[] {
  return PHASES.filter((phase) => isWorkingPhase(phase))
    .flatMap((phase) => board.columns[phase])
    .filter((card) => card.status !== 'closed' && card.approvals.length === 0 && card.attempts < maxAttempts)
}

export interface Job {
  phase: Phase
  promise: Promise<void> | undefined
}

export interface DaemonOverrides {
  epicWatch?: Parameters<typeof observeEpic>[3]
  config?: FactoryConfig
  collectBoard?: (directory: string) => Promise<Board>
  runPhase?: (directory: string, issue: string, options: { overrides: { config: FactoryConfig }; runSlot: 'held' }) => Promise<RunRecord>
  slots?: RunSlots
  /** `gh`, `git`, and Beads for reading the pull requests of single issues that shipped; tests pass fakes. */
  ship?: import('./single.ts').SingleDeps
}

export type Log = (line: string) => void

export interface TickOptions {
  running?: Map<string, Job>
  overrides?: DaemonOverrides
  log?: Log
}

// One scheduling pass. Building edits the checkout, so at most one building run at a time; other phases run in
// parallel up to the configured concurrency.
export async function tick(directory: string, { running = new Map(), overrides = {}, log = () => {} }: TickOptions = {}): Promise<{ started: string[]; board: Board }> {
  const config = overrides.config ?? readFactoryConfig(directory, { requireTest: false })
  for (const run of recoverOrphanRuns(directory)) log(`${run.issue} ${run.phase}: recorded run ${run.id}, cut off when its Factory process ended (${run.result}).`)
  // A recorded merge can still need local closure after shipping is disabled.
  for (const state of readAutoStates(directory)) {
    try {
      await observeEpic(directory, state.epic, config, overrides.epicWatch)
    } catch (error) {
      log(`Epic watch ${state.epic}: ${errorMessage(error)}`)
    }
  }
  if (config.ship) {
    try {
      await (await import('./single.ts')).watchSingles(directory, { config, log, ...overrides.ship })
    } catch (error) {
      log(`watching shipped issues failed: ${errorMessage(error)}`)
    }
  }
  const board = await (overrides.collectBoard ?? collectBoard)(directory)
  const started: string[] = []
  // Children of an epic run build in their own worktrees under `factory auto`; never in this checkout.
  const managed = autoManagedIssues(directory)
  const slots = overrides.slots ?? machineRunSlots(config)
  for (const card of runnable(board, config)) {
    if (running.size >= config.concurrency) break
    if (running.has(card.id) || managed.has(card.id)) continue
    if (card.phase === 'building' && [...running.values()].some((job) => job.phase === 'building')) continue
    // After a transient failure (a locked store, the network, a provider limit) the next run waits out a backoff.
    let wait = 0
    try {
      wait = retryDelay(directory, card.id, card.phase, Date.now())
    } catch {}
    if (wait > 0) {
      log(`${card.id} ${card.phase} retries in ${Math.ceil(wait / 1000)}s after a transient failure.`)
      continue
    }
    // The machine's slots are shared with epic automation and manual runs; a full pool waits for the next pass.
    const release = slots.tryAcquire(`${card.id} ${card.phase}`)
    if (!release) {
      log(`${card.id} waits for a run slot. ${describeRunSlots(slots)}`)
      break
    }
    const job: Job = { phase: card.phase, promise: undefined }
    running.set(card.id, job)
    log(`run ${card.id} (${card.phase})`)
    job.promise = (overrides.runPhase ?? runPhase)(directory, card.id, { overrides: { config }, runSlot: 'held' })
      .then((run) => log(`${card.id} ${card.phase}: ${run.result}${run.outcome ? ` (${run.outcome} → ${run.to})` : ''}`))
      .catch((error: unknown) => log(`${card.id} ${card.phase}: ${errorMessage(error)}`))
      .finally(() => {
        release()
        running.delete(card.id)
      })
    started.push(card.id)
  }
  return { started, board }
}

export interface DaemonOptions {
  intervalSeconds?: number
  once?: boolean | undefined
  signal?: AbortSignal
  log?: Log
  overrides?: DaemonOverrides
}

export async function runDaemon(directory: string, { intervalSeconds = 30, once = false, signal, log = console.log, overrides = {} }: DaemonOptions = {}): Promise<void> {
  const running = new Map<string, Job>()
  // A pid file lets the console say whether a daemon is alive. A `--once` pass is not a daemon.
  let pidFile: string | undefined
  if (!once) {
    try {
      pidFile = factoryStatePath(directory, DAEMON_FILE)
      writeFileSync(pidFile, `${process.pid}\n`)
    } catch {
      pidFile = undefined
    }
  }
  try {
    do {
      try {
        await tick(directory, { running, overrides, log })
      } catch (error) {
        log(`tick failed: ${errorMessage(error)}`)
      }
      if (once || signal?.aborted) break
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, intervalSeconds * 1000)
        signal?.addEventListener('abort', () => { clearTimeout(timer); resolve() }, { once: true })
      })
    } while (!signal?.aborted)
    await Promise.allSettled([...running.values()].map((job) => job.promise))
  } finally {
    if (pidFile) rmSync(pidFile, { force: true })
  }
}

export const BOARD_PHASES: { phase: Phase; name: string; kind: PhaseKind }[] = PHASES.map((phase) => ({ phase, name: BOARD[phase].name, kind: BOARD[phase].kind }))

