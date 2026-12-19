// Live activity of a phase run: what it is doing now, how far it got, and what it cost so far. Two writers feed it:
// the runner reads the `opencode run --format json` stream into `runs/<run>.activity.json`, and the plugin inside the
// run's OpenCode server reads host events into `runs/<run>.host.json`. The host file adds what the stream does not
// carry: provider retries, permission requests nobody can answer, compaction, and the session's own cost. The monitor
// merges the two. Each file has one writer, so neither needs a lock.
import { readFileSync } from 'node:fs'
import { writeJsonAtomic } from './json.ts'
import { isRecord } from './types.ts'

export interface Tokens {
  input: number
  output: number
  reasoning: number
  cacheRead: number
  cacheWrite: number
}

/** `working` by default; the others name why a run is not making progress, or that it ended. */
export type ActivityState = 'working' | 'retrying' | 'blocked' | 'compacting' | 'finished' | 'failed'

export interface RunActivity {
  run: string
  session?: string
  updatedAt: string
  state: ActivityState
  steps: number
  tools: number
  toolErrors: number
  /** The latest tool call. */
  tool?: { name: string; status: string; detail?: string; at: string; id?: string }
  /** The latest line the agent wrote. */
  text?: string
  /** USD, priced by OpenCode. */
  cost?: number
  tokens?: Tokens
  retry?: { attempt: number; message: string; next?: string }
  permission?: { action: string; resources: string[]; at: string }
  error?: string
}

export const ACTIVITY_FILE = (run: string) => `runs/${run}.activity.json`
export const HOST_ACTIVITY_FILE = (run: string) => `runs/${run}.host.json`

export function emptyActivity(run: string, now: Date): RunActivity {
  return { run, updatedAt: now.toISOString(), state: 'working', steps: 0, tools: 0, toolErrors: 0 }
}

const clip = (text: string, max: number) => {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > max ? `${flat.slice(0, max)}…` : flat
}
const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : 0)
const str = (value: unknown) => (typeof value === 'string' ? value : undefined)

/** Reads both token shapes: `{ cache: { read, write } }` (OpenCode V2) and flat `cacheRead`. */
export function readTokens(value: unknown): Tokens | undefined {
  if (!isRecord(value)) return undefined
  const cache = isRecord(value.cache) ? value.cache : {}
  return {
    input: num(value.input),
    output: num(value.output),
    reasoning: num(value.reasoning),
    cacheRead: num(cache.read ?? value.cacheRead),
    cacheWrite: num(cache.write ?? value.cacheWrite),
  }
}

export function addTokens(a: Tokens | undefined, b: Tokens): Tokens {
  if (!a) return { ...b }
  return { input: a.input + b.input, output: a.output + b.output, reasoning: a.reasoning + b.reasoning, cacheRead: a.cacheRead + b.cacheRead, cacheWrite: a.cacheWrite + b.cacheWrite }
}

function toolDetail(input: unknown): string | undefined {
  if (!isRecord(input)) return undefined
  for (const key of ['command', 'path', 'filePath', 'pattern', 'issue', 'id', 'name']) {
    const value = input[key]
    if (typeof value === 'string' && value) return clip(value, 120)
  }
  return undefined
}

/**
 * Folds one `opencode run --format json` event into the activity. Returns true when the change matters at once (a
 * new state or an error), so the writer skips its throttle.
 */
export function applyRunEvent(activity: RunActivity, event: unknown, now: Date): boolean {
  if (!isRecord(event)) return false
  const at = now.toISOString()
  const part = isRecord(event.part) ? event.part : {}
  if (!activity.session && typeof event.sessionID === 'string' && event.sessionID) activity.session = event.sessionID
  activity.updatedAt = at
  switch (event.type) {
    case 'text': {
      const text = str(part.text)?.trim()
      if (text) activity.text = clip(text.split('\n').filter(Boolean).at(-1) ?? text, 200)
      return false
    }
    case 'tool_use': {
      const state = isRecord(part.state) ? part.state : {}
      const status = str(state.status) ?? 'running'
      const name = str(part.tool) ?? 'tool'
      const detail = toolDetail(state.input)
      const callID = str(part.callID) ?? str(part.id)
      // The stream can repeat a call as it moves from running to done; count each call once.
      const repeat = callID !== undefined && activity.tool?.id === callID
      if (!repeat) activity.tools++
      if (status === 'error') activity.toolErrors++
      activity.tool = { name, status, ...(detail ? { detail } : {}), at, ...(callID ? { id: callID } : {}) }
      return status === 'error'
    }
    case 'step_finish': {
      activity.steps++
      const tokens = readTokens(part.tokens)
      if (tokens) activity.tokens = addTokens(activity.tokens, tokens)
      if (typeof part.cost === 'number' && Number.isFinite(part.cost)) activity.cost = (activity.cost ?? 0) + part.cost
      return false
    }
    case 'error': {
      const error = isRecord(event.error) ? event.error : {}
      const data = isRecord(error.data) ? error.data : {}
      activity.error = clip(str(data.message) ?? str(error.message) ?? 'error', 400)
      return true
    }
    default:
      return false
  }
}

/** Folds one OpenCode V2 bus event (`{ type, data }`) into the host activity. Returns true when the state changed. */
export function applyHostEvent(activity: RunActivity, event: unknown, now: Date): boolean {
  if (!isRecord(event) || typeof event.type !== 'string') return false
  const data = isRecord(event.data) ? event.data : {}
  const at = now.toISOString()
  const before = activity.state
  if (!activity.session && typeof data.sessionID === 'string' && data.sessionID) activity.session = data.sessionID
  activity.updatedAt = at
  const working = () => {
    activity.state = 'working'
    delete activity.retry
  }
  switch (event.type) {
    case 'session.execution.started':
    case 'session.compaction.ended':
    case 'session.compaction.failed':
      working()
      break
    case 'session.step.ended':
      activity.steps++
      if (activity.state === 'retrying') working()
      break
    case 'session.status': {
      const status = isRecord(data.status) ? data.status : {}
      if (status.type === 'retry') {
        activity.state = 'retrying'
        const next = typeof status.next === 'number' ? new Date(status.next).toISOString() : undefined
        activity.retry = { attempt: num(status.attempt), message: clip(str(status.message) ?? '', 300), ...(next ? { next } : {}) }
      } else if (status.type === 'busy' && activity.state === 'retrying') working()
      break
    }
    case 'session.retry.scheduled': {
      const error = isRecord(data.error) ? data.error : {}
      activity.state = 'retrying'
      const next = typeof data.at === 'number' ? new Date(data.at).toISOString() : undefined
      activity.retry = { attempt: num(data.attempt), message: clip(str(error.message) ?? '', 300), ...(next ? { next } : {}) }
      break
    }
    case 'permission.asked':
      activity.state = 'blocked'
      activity.permission = {
        action: str(data.action) ?? 'unknown',
        resources: Array.isArray(data.resources) ? data.resources.filter((item): item is string => typeof item === 'string').slice(0, 5).map((item) => clip(item, 160)) : [],
        at,
      }
      break
    case 'permission.replied':
      delete activity.permission
      if (activity.state === 'blocked') activity.state = 'working'
      break
    case 'session.compaction.started':
      activity.state = 'compacting'
      break
    case 'session.usage.updated': {
      if (typeof data.cost === 'number' && Number.isFinite(data.cost)) activity.cost = data.cost
      const tokens = readTokens(data.tokens)
      if (tokens) activity.tokens = tokens
      break
    }
    case 'session.execution.succeeded':
      activity.state = 'finished'
      delete activity.retry
      delete activity.permission
      break
    case 'session.execution.failed':
    case 'session.execution.interrupted': {
      const error = isRecord(data.error) ? data.error : {}
      activity.state = 'failed'
      activity.error = clip(str(error.message) ?? (event.type === 'session.execution.interrupted' ? 'interrupted' : 'failed'), 400)
      break
    }
    default:
      return false
  }
  return activity.state !== before
}

/** The host event types the plugin subscribes to inside a run. */
export const HOST_EVENT_TYPES = [
  'session.execution.started',
  'session.execution.succeeded',
  'session.execution.failed',
  'session.execution.interrupted',
  'session.status',
  'session.retry.scheduled',
  'session.step.ended',
  'session.usage.updated',
  'session.compaction.started',
  'session.compaction.ended',
  'session.compaction.failed',
  'permission.asked',
  'permission.replied',
] as const

export interface ActivityWriter {
  /** Changes the activity; a change that returns true writes at once instead of waiting out the throttle. */
  update(change: (activity: RunActivity, now: Date) => boolean | void): void
  /** Writes any change the throttle held back. */
  flush(): void
  current(): RunActivity
}

/** Keeps one activity file current, writing at most once per `intervalMs` unless a change is urgent. */
export function createActivityWriter(path: string, run: string, { now = () => new Date(), intervalMs = 2000 }: { now?: () => Date; intervalMs?: number } = {}): ActivityWriter {
  const activity = emptyActivity(run, now())
  let written = 0
  let dirty = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const write = () => {
    if (timer) clearTimeout(timer)
    timer = undefined
    try {
      writeJsonAtomic(path, activity)
    } catch {}
    written = now().getTime()
    dirty = false
  }
  write()
  return {
    update(change) {
      const at = now()
      const urgent = change(activity, at) === true
      dirty = true
      if (urgent || at.getTime() - written >= intervalMs) return write()
      // A held-back change is still written once the interval passes, even if no event follows it.
      if (!timer) {
        timer = setTimeout(() => {
          if (dirty) write()
        }, intervalMs)
        timer.unref?.()
      }
    },
    flush() {
      if (dirty) write()
      else if (timer) clearTimeout(timer)
    },
    current: () => activity,
  }
}

export function readActivityFile(path: string): RunActivity | undefined {
  try {
    const value = JSON.parse(readFileSync(path, 'utf8')) as unknown
    return isRecord(value) && typeof value.run === 'string' && typeof value.updatedAt === 'string' ? (value as unknown as RunActivity) : undefined
  } catch {
    return undefined
  }
}

/**
 * One view of a run from both files. The host knows the state (retries, permission requests) and the session's cost;
 * the runner stream knows tools and text. Either can be missing.
 */
export function mergeActivity(runner: RunActivity | undefined, host: RunActivity | undefined): RunActivity | undefined {
  if (!runner) return host
  if (!host) return runner
  const merged: RunActivity = {
    ...runner,
    updatedAt: runner.updatedAt > host.updatedAt ? runner.updatedAt : host.updatedAt,
    state: host.state,
    steps: Math.max(runner.steps, host.steps),
  }
  if (host.cost !== undefined) merged.cost = host.cost
  if (host.tokens) merged.tokens = host.tokens
  if (host.retry) merged.retry = host.retry
  if (host.permission) merged.permission = host.permission
  if (host.error) merged.error = host.error
  if (!merged.session && host.session) merged.session = host.session
  return merged
}

/** A short line for a person: the state, then the latest tool or text, then steps and cost. */
export function describeActivity(activity: RunActivity, now: Date = new Date()): string {
  const parts: string[] = []
  if (activity.state === 'blocked' && activity.permission) {
    parts.push(`blocked on permission ${activity.permission.action}${activity.permission.resources.length ? ` (${activity.permission.resources.join(', ')})` : ''}`)
  } else if (activity.state === 'retrying' && activity.retry) {
    const wait = activity.retry.next ? Math.max(0, Math.round((Date.parse(activity.retry.next) - now.getTime()) / 1000)) : undefined
    parts.push(`retrying (attempt ${activity.retry.attempt}${wait !== undefined ? `, next in ${wait}s` : ''})${activity.retry.message ? `: ${activity.retry.message}` : ''}`)
  } else if (activity.state === 'compacting') {
    parts.push('compacting context')
  } else if (activity.state === 'failed') {
    parts.push(`failed${activity.error ? `: ${activity.error}` : ''}`)
  } else if (activity.tool) {
    parts.push(`${activity.tool.name}${activity.tool.detail ? ` ${activity.tool.detail}` : ''} [${activity.tool.status}]`)
  } else if (activity.text) {
    parts.push(activity.text)
  }
  const counts = [`${activity.steps} step${activity.steps === 1 ? '' : 's'}`, `${activity.tools} tool call${activity.tools === 1 ? '' : 's'}`]
  if (activity.toolErrors) counts.push(`${activity.toolErrors} failed`)
  if (activity.cost !== undefined) counts.push(formatCost(activity.cost))
  parts.push(counts.join(', '))
  return parts.join(' · ')
}

export function formatCost(usd: number): string {
  return usd < 0.01 && usd > 0 ? `$${usd.toFixed(4)}` : `$${usd.toFixed(2)}`
}
