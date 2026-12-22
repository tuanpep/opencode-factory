import type { RunActivity } from './activity.ts'
import type { AutoState, ChildState } from './auto.ts'
import type { Board, Card, boardAttention } from './daemon.ts'
import type { Capacity, CapacityHolder, EpicSummary, EpicView, IssueView, OpenEpic, RunHealth } from './monitor.ts'
import type { ActiveRun } from './runner.ts'
import type { RunSession } from './session-log.ts'
import type { ShipState } from './ship.ts'
import type { Gate, GateWait, RunCounts, Stats, StatsBy, StatsGroup } from './stats.ts'
import type { RunTrace, SpanKind, SpanStatus, TraceSpan } from './trace.ts'
import type { Approval, FactoryEvent, RunRecord } from './types.ts'

// The versioned JSON and SSE API of `factory serve` (/api/v1). A console imports these types from
// `opencode-factory/api`. This file has no side effects: the diff and the ring buffer are pure, so tests need no HTTP.

export const API_VERSION = 1

export type { Gate, GateWait, RunCounts, StatsBy, StatsGroup, CapacityHolder, ActiveRun, Approval, AutoState, Board, Card, ChildState, EpicSummary, EpicView, FactoryEvent, IssueView, OpenEpic, RunActivity, RunHealth, RunRecord, ShipState, SpanKind, SpanStatus, TraceSpan }

/** GET /api/v1/health */
export interface HealthResponse {
  version: typeof API_VERSION
  /** The opencode-factory package version. */
  factory: string
  /** True when the checkout has a Factory state folder. */
  stateDir: boolean
  /** Hash-chain status of the two logs. `broken` means a line was edited; see `factory audit`. */
  audit: { events: 'ok' | 'broken' | 'unchained'; runs: 'ok' | 'broken' | 'unchained' }
  time: string
}

/** Every error answer: the status code carries the kind. */
export interface ErrorResponse {
  error: string
  /** Approver routes: the human reason, and for a refused code the attempts left or the seconds to wait. */
  message?: string
  remaining?: number
  retryAfter?: number
}

/** The error codes of the approver routes (docs/CONSOLE-APPROVALS.md). */
export type ApproverErrorCode =
  | 'not_local' | 'approvals_disabled' | 'bad_request' | 'bad_origin' | 'no_session' | 'session_expired' | 'bad_csrf'
  | 'issue_mismatch' | 'no_approval' | 'already_decided' | 'run_active' | 'rate_limited' | 'apply_failed'
  | 'bad_code' | 'code_expired' | 'locked_out' | 'idempotency_mismatch'

/** GET /api/v1/approver: never reveals the code or the session secret. */
export interface ApproverResponse {
  enabled: boolean
  /** True when approvals are on but no session is active: the person must type the terminal code. */
  locked: boolean
  /** Why approvals are off, when they are. */
  reason?: string
  session?: { expiresAt: string }
  channels: ['code']
}

/** POST /api/v1/approver/session, 200. The session secret travels only in the HttpOnly cookie. */
export interface ApproverSessionResponse {
  csrf: string
  expiresAt: string
  /** `session:` and 8 hex of the session id's hash, as the audit row records it. */
  credential: string
}

/** POST /api/v1/approvals/{id}/decide, body. `issue` is the typed issue ID. */
export interface DecideRequest {
  decision: 'approve' | 'reject'
  issue: string
  note?: string
}

/** POST /api/v1/approvals/{id}/decide, 200. */
export interface DecideResponse {
  approval: Pick<Approval, 'id' | 'status' | 'decidedAt' | 'decidedBy' | 'channel'>
  message: string
}

type BoardAttentionItem = ReturnType<typeof boardAttention>[number]
export type AttentionItem = Pick<BoardAttentionItem, 'issue' | 'phase' | 'reason' | 'action'> &
  Partial<Pick<BoardAttentionItem, 'cause' | 'retryAt'>> & { runId?: string }
/** GET /api/v1/board?attention=1 scopes lastRun to the current phase, except for integrity holds. */
export type BoardResponse = Board & { attention?: AttentionItem[] }
export type ActiveRunsResponse = RunHealth[]
/** Newest first. */
export type RunsResponse = RunRecord[]
export type EpicsResponse = EpicSummary[]
/** GET /api/v1/open-epics: open Beads epics with child counts and whether Factory has started them. */
export type OpenEpicsResponse = OpenEpic[]
export type EpicResponse = EpicView
export type IssueResponse = IssueView
/** GET /api/v1/runs/{id}/trace: the run's model steps and tool calls as spans, oldest first, capped at `MAX_SPANS`. */
export type RunTraceResponse = RunTrace
/** GET /api/v1/runs/{id}/session: redacted event metadata for the primary session, when recorded. */
export type RunSessionResponse = RunSession
/** GET /api/v1/capacity: run slots used and the limit (with the run holding each), epics running or stopped, and the daemon. */
export type CapacityResponse = Capacity
/** GET /api/v1/stats?since=7d&by=phase|day: run counts, durations, cost, attempts, rework, lead time, and flow over a range. */
export type StatsResponse = Stats
/** Oldest first, filtered by `since`, `issue`, and `limit` (the newest `limit` that match). */
export type EventsResponse = FactoryEvent[]

/** A board move that happened (not a pending or rejected approval). */
export interface PhaseMoved {
  issue: string
  /** The phase the issue left. */
  from: string | undefined
  to: string
  outcome: string | undefined
  reason: string | undefined
  at: string | undefined
  session: string | undefined
  agent: string | undefined
  source: string | undefined
  approvedBy: string | undefined
}

export interface RunEnded {
  run: string
  issue: string
  /** The finished record, when runs.jsonl has it. */
  record: RunRecord | undefined
}

export interface RunActivityChanged {
  run: string
  issue: string
  activity: RunActivity
}

export interface RunStuck {
  run: string
  issue: string
  reason: string
}

/** A run started waiting on a permission request, or the request changed. A headless run never gets an answer. */
export interface RunPermission {
  run: string
  issue: string
  permission: NonNullable<RunActivity['permission']>
}

/** A run started retrying a failed model call, or moved to its next attempt. */
export interface RunRetry {
  run: string
  issue: string
  retry: NonNullable<RunActivity['retry']>
}

export interface EpicChildChanged {
  epic: string
  issue: string
  child: ChildState
}

export interface EpicShipChanged {
  epic: string
  ship: ShipState
}

/** Event name to payload. `resync` has no payload: the client refetches every snapshot. */
export interface ApiEventMap {
  'phase.moved': PhaseMoved
  'approval.requested': Approval
  'approval.decided': Approval
  'run.started': ActiveRun
  'run.ended': RunEnded
  'run.activity': RunActivityChanged
  'run.stuck': RunStuck
  'run.permission': RunPermission
  'run.retry': RunRetry
  'epic.child': EpicChildChanged
  'epic.ship': EpicShipChanged
  resync: undefined
}

export type ApiEventName = keyof ApiEventMap

/** One SSE message as the server sends it: `id:`, `event:`, and `data:` (JSON). */
export type ApiEvent = { [K in ApiEventName]: { id: number; event: K; data: ApiEventMap[K] } }[ApiEventName]

/** An event before it has an id. */
export type ApiEventDraft = { [K in ApiEventName]: { event: K; data: ApiEventMap[K] } }[ApiEventName]

/** What one poll reads. Every field comes from a reader that already exists. */
export interface ApiInput {
  events: FactoryEvent[]
  approvals: Approval[]
  /** Active runs with their health and activity. */
  active: RunHealth[]
  runs: RunRecord[]
  epics: AutoState[]
}

/** The small fingerprint kept between polls. */
export interface ApiSnapshot {
  /** Lines of events.jsonl already seen. */
  eventCount: number
  approvals: Record<string, string>
  runs: Record<string, string>
  activity: Record<string, string>
  stuck: Record<string, string>
  /** Run to its current permission request (action, resources, time); absent in snapshots from before `run.permission`. */
  permissions?: Record<string, string>
  /** Run to its current retry attempt; absent in snapshots from before `run.retry`. */
  retries?: Record<string, string>
  children: Record<string, string>
  /** Epic to its pull request state, without the time it was last read. */
  ships?: Record<string, string>
}

export function snapshotOf(input: ApiInput): ApiSnapshot {
  const snapshot: ApiSnapshot = { eventCount: input.events.length, approvals: {}, runs: {}, activity: {}, stuck: {}, children: {}, ships: {} }
  for (const approval of input.approvals) snapshot.approvals[approval.id] = approval.status
  for (const run of input.active) {
    snapshot.runs[run.id] = run.issue
    if (run.activity) snapshot.activity[run.id] = run.activity.updatedAt
    if (run.stuck) snapshot.stuck[run.id] = run.stuck
    if (run.activity?.permission) (snapshot.permissions ??= {})[run.id] = JSON.stringify(run.activity.permission)
    if (run.activity?.retry) (snapshot.retries ??= {})[run.id] = String(run.activity.retry.attempt)
  }
  for (const state of input.epics) for (const child of Object.values(state.children)) snapshot.children[`${state.epic}/${child.issue}`] = JSON.stringify(child)
  for (const state of input.epics) if (state.ship) (snapshot.ships ??= {})[state.epic] = JSON.stringify({ ...state.ship, updatedAt: undefined })
  return snapshot
}

const text = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined)

/** A board move: it names the phase it ends in and is not an approval request or a rejection. */
export function isPhaseMove(event: FactoryEvent): boolean {
  return typeof event.to === 'string' && event.status !== 'pending' && event.status !== 'rejected'
}

export function phaseMoved(event: FactoryEvent): PhaseMoved {
  return {
    issue: event.issue, from: event.phase, to: String(event.to), outcome: event.outcome, reason: event.reason,
    at: event.at ?? event.ts, session: event.session, agent: event.agent, source: event.source, approvedBy: text(event.approvedBy),
  }
}

/**
 * Compares the last snapshot with a fresh read and returns the events in between, plus the new snapshot. With no
 * previous snapshot it only baselines: a client fetches the snapshots first, so nothing needs replaying.
 */
export function diffApi(prev: ApiSnapshot | undefined, input: ApiInput): { events: ApiEventDraft[]; next: ApiSnapshot } {
  const next = snapshotOf(input)
  if (!prev) return { events: [], next }
  const events: ApiEventDraft[] = []

  // The log shrank (someone reset it): nothing new to report; the count restarts.
  if (input.events.length > prev.eventCount) {
    for (const event of input.events.slice(prev.eventCount)) if (isPhaseMove(event)) events.push({ event: 'phase.moved', data: phaseMoved(event) })
  }

  for (const approval of input.approvals) {
    const before = prev.approvals[approval.id]
    if (before === undefined) events.push(approval.status === 'pending' ? { event: 'approval.requested', data: approval } : { event: 'approval.decided', data: approval })
    else if (before === 'pending' && approval.status !== 'pending') events.push({ event: 'approval.decided', data: approval })
  }

  const active = new Map(input.active.map((run) => [run.id, run]))
  for (const run of input.active) if (!(run.id in prev.runs)) events.push({ event: 'run.started', data: toActiveRun(run) })
  for (const [id, issue] of Object.entries(prev.runs)) {
    if (!active.has(id)) events.push({ event: 'run.ended', data: { run: id, issue, record: input.runs.find((run) => run.id === id) } })
  }
  for (const run of input.active) {
    if (run.activity && prev.activity[run.id] !== run.activity.updatedAt) events.push({ event: 'run.activity', data: { run: run.id, issue: run.issue, activity: run.activity } })
    // A snapshot built without these maps reads as empty.
    const permission = run.activity?.permission
    if (permission && prev.permissions?.[run.id] !== next.permissions?.[run.id]) events.push({ event: 'run.permission', data: { run: run.id, issue: run.issue, permission } })
    const retry = run.activity?.retry
    if (retry && prev.retries?.[run.id] !== next.retries?.[run.id]) events.push({ event: 'run.retry', data: { run: run.id, issue: run.issue, retry } })
    if (run.stuck && prev.stuck[run.id] !== run.stuck) events.push({ event: 'run.stuck', data: { run: run.id, issue: run.issue, reason: run.stuck } })
  }

  for (const state of input.epics) {
    for (const child of Object.values(state.children)) {
      const before = prev.children[`${state.epic}/${child.issue}`]
      if (before !== next.children[`${state.epic}/${child.issue}`]) events.push({ event: 'epic.child', data: { epic: state.epic, issue: child.issue, child } })
    }
    if (state.ship && prev.ships?.[state.epic] !== next.ships?.[state.epic]) events.push({ event: 'epic.ship', data: { epic: state.epic, ship: state.ship } })
  }
  return { events, next }
}

function toActiveRun(run: RunHealth): ActiveRun {
  const { id, issue, phase, startedAt, log, workdir, pid, session } = run
  return { id, issue, phase, startedAt, log, workdir, pid, ...(session ? { session } : {}) }
}

export type ReplayResult = { kind: 'events'; events: ApiEvent[] } | { kind: 'resync' }

/** The last events, each with an id that rises by one. Ids restart at 1 with the server process. */
export class EventBuffer {
  private items: ApiEvent[] = []
  private last = 0

  private readonly capacity: number

  constructor(capacity = 500) {
    this.capacity = capacity
  }

  /** The id of the newest event, or 0 when there has been none. */
  get lastId(): number {
    return this.last
  }

  push(drafts: ApiEventDraft[]): ApiEvent[] {
    const added = drafts.map((draft) => ({ ...draft, id: ++this.last }) as ApiEvent)
    this.items.push(...added)
    if (this.items.length > this.capacity) this.items.splice(0, this.items.length - this.capacity)
    return added
  }

  /** The events after `lastEventId`, or a resync when that id fell out of the buffer or comes from another process. */
  since(lastEventId: number): ReplayResult {
    if (lastEventId > this.last) return { kind: 'resync' }
    if (lastEventId === this.last) return { kind: 'events', events: [] }
    const oldest = this.items[0]
    if (!oldest || lastEventId < oldest.id - 1) return { kind: 'resync' }
    return { kind: 'events', events: this.items.filter((item) => item.id > lastEventId) }
  }
}

/** One SSE message. */
export function formatSse(event: ApiEvent): string {
  return `id: ${event.id}\nevent: ${event.event}\ndata: ${JSON.stringify(event.data ?? {})}\n\n`
}

/** A client's `Last-Event-ID` header or `lastEventId` query value as a number, or undefined when absent or not one. */
export function parseLastEventId(value: string | string[] | null | undefined): number | undefined {
  const raw = Array.isArray(value) ? value[0] : value
  if (raw === undefined || raw === null || !/^\d{1,15}$/.test(raw.trim())) return undefined
  return Number(raw.trim())
}
