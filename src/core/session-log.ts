// Reads the JSON event stream of `opencode run --format json`. The raw events go to `<run>.events.jsonl`, a readable
// transcript goes to `<run>.log` (the file the Console tails), and the OpenCode session ID is kept for the run record.
import { appendFileSync, closeSync, constants, fstatSync, lstatSync, openSync, readSync } from 'node:fs'
import { dirname } from 'node:path'
import { isRecord } from './types.ts'

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text)

export function isOpenCodeSession(value: unknown): value is string {
  return typeof value === 'string' && /^ses_[A-Za-z0-9]{1,64}$/.test(value)
}

type SessionStatus = 'ok' | 'error' | 'running' | 'waiting'
type SessionEntry = { at: string } & (
  | { kind: 'step'; status: 'running' | 'ok' | 'error' }
  | { kind: 'tool'; status: SessionStatus; tool?: string }
  | { kind: 'error'; status: 'error' }
)

export type RunSession = { run: string } & (
  | { status: 'unavailable' }
  | { status: 'available'; session: string; entries: SessionEntry[]; truncated: boolean }
)

const MAX_SESSION_BYTES = 1_000_000
const MAX_SESSION_ENTRIES = 500
// Tool names are data too. Unknown tools remain visible as calls, without echoing arbitrary strings.
const SESSION_TOOLS = new Set([
  'read', 'glob', 'grep', 'edit', 'write', 'apply_patch', 'shell', 'bash', 'skill', 'codesearch',
  'factory-repro', 'factory-fix', 'factory_report_outcome', 'submit_plan', 'factory_record_review_verdict', 'factory_probe',
])

function sessionEntry(event: unknown, session: string): SessionEntry | undefined {
  if (!isRecord(event) || event.sessionID !== session || typeof event.timestamp !== 'number'
    || !Number.isSafeInteger(event.timestamp) || event.timestamp < 0 || event.timestamp > 253402300799999) return undefined
  const part = isRecord(event.part) ? event.part : undefined
  if (part && 'sessionID' in part && part.sessionID !== session) return undefined
  const at = new Date(event.timestamp).toISOString()
  switch (event.type) {
    case 'step_start':
      return part?.type === 'step-start' ? { kind: 'step', status: 'running', at } : undefined
    case 'step_finish':
      return part?.type === 'step-finish' ? { kind: 'step', status: part.reason === 'error' ? 'error' : 'ok', at } : undefined
    case 'tool_use': {
      if (part?.type !== 'tool' || !isRecord(part.state)) return undefined
      const state = part.state.status
      if (state !== 'completed' && state !== 'pending' && state !== 'running' && state !== 'error') return undefined
      const status = state === 'completed' ? 'ok' : state === 'pending' ? 'waiting' : state
      const tool = typeof part.tool === 'string' && SESSION_TOOLS.has(part.tool) ? part.tool : undefined
      return { kind: 'tool', status, at, ...(tool ? { tool } : {}) }
    }
    case 'error':
      return { kind: 'error', status: 'error', at }
  }
  return undefined
}

/** Only called with the session already bound by the primary run record; the file cannot choose it. */
export function readSessionTranscript(path: string, run: string, session: string): RunSession {
  const unavailable: RunSession = { run, status: 'unavailable' }
  try {
    if (!lstatSync(dirname(path)).isDirectory()) return unavailable
    const before = lstatSync(path)
    if (!before.isFile() || before.nlink !== 1) return unavailable
    const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
    try {
      const stat = fstatSync(fd)
      if (!stat.isFile() || stat.dev !== before.dev || stat.ino !== before.ino || stat.nlink !== 1) return unavailable
      const buffer = Buffer.alloc(Math.min(stat.size, MAX_SESSION_BYTES))
      const read = readSync(fd, buffer, 0, buffer.length, 0)
      const text = buffer.toString('utf8', 0, read)
      const lines = text.split('\n')
      lines.pop() // Only consume complete events, including while an active run is writing.
      const entries: SessionEntry[] = []
      let truncated = stat.size > read
      for (const line of lines) {
        try {
          const entry = sessionEntry(JSON.parse(line), session)
          if (!entry) continue
          if (entries.length === MAX_SESSION_ENTRIES) {
            truncated = true
            break
          }
          entries.push(entry)
        } catch {
          // A malformed record is not evidence.
        }
      }
      return entries.length ? { run, status: 'available', session, entries, truncated } : unavailable
    } finally {
      closeSync(fd)
    }
  } catch {
    return unavailable
  }
}

function toolInput(input: unknown): string {
  if (!isRecord(input)) return ''
  for (const key of ['command', 'path', 'pattern', 'issue', 'id', 'name']) {
    const value = input[key]
    if (typeof value === 'string' && value) return ` ${clip(value.replace(/\s+/g, ' '), 160)}`
  }
  return ''
}

/** One readable line (or block) for an OpenCode run event, or undefined for events with nothing to show. */
export function formatSessionEvent(event: unknown): string | undefined {
  if (!isRecord(event)) return undefined
  const part = isRecord(event.part) ? event.part : {}
  switch (event.type) {
    case 'text': {
      const text = typeof part.text === 'string' ? part.text.trim() : ''
      return text ? `${text}\n` : undefined
    }
    case 'tool_use': {
      const state = isRecord(part.state) ? part.state : {}
      const status = typeof state.status === 'string' ? state.status : 'running'
      const tool = typeof part.tool === 'string' ? part.tool : 'tool'
      const head = `→ ${tool}${toolInput(state.input)} [${status}]`
      const error = typeof state.error === 'string' ? state.error : undefined
      if (error) return `${head}\n  ${clip(error, 400)}\n`
      const output = typeof state.output === 'string' ? state.output.trim() : ''
      return output ? `${head}\n  ${clip(output.replace(/\n/g, '\n  '), 600)}\n` : `${head}\n`
    }
    case 'step_finish': {
      const tokens = isRecord(part.tokens) ? part.tokens : {}
      const input = typeof tokens.input === 'number' ? tokens.input : undefined
      const output = typeof tokens.output === 'number' ? tokens.output : undefined
      return input === undefined && output === undefined ? undefined : `· step done (${input ?? 0} in, ${output ?? 0} out)\n`
    }
    case 'error': {
      const error = isRecord(event.error) ? event.error : {}
      const data = isRecord(error.data) ? error.data : {}
      const message = typeof data.message === 'string' ? data.message : typeof error.message === 'string' ? error.message : JSON.stringify(event.error ?? event)
      return `✖ ${clip(message, 600)}\n`
    }
    default:
      return undefined
  }
}

export interface SessionLog {
  /** Takes raw runner output; whole JSON lines are parsed, anything else is copied to the log as it is. */
  write(chunk: Buffer | string): void
  /** Writes any partial last line. */
  end(): void
  /** The OpenCode session ID, once an event has named it. */
  session(): string | undefined
}

export function createSessionLog(logPath: string, eventsPath: string, onSession?: (session: string) => void, onEvent?: (event: unknown) => void): SessionLog {
  let buffer = ''
  let session: string | undefined
  const append = (path: string, text: string) => {
    try {
      appendFileSync(path, text)
    } catch {}
  }
  const line = (text: string) => {
    if (!text.trim()) return
    let event: unknown
    try {
      event = JSON.parse(text)
    } catch {
      append(logPath, `${text}\n`)
      return
    }
    append(eventsPath, `${text}\n`)
    if (!session && isRecord(event) && typeof event.sessionID === 'string' && event.sessionID) {
      session = event.sessionID
      onSession?.(session)
    }
    onEvent?.(event)
    const readable = formatSessionEvent(event)
    if (readable) append(logPath, readable)
  }
  return {
    write(chunk) {
      buffer += chunk.toString()
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      for (const text of lines) line(text)
    },
    end() {
      line(buffer)
      buffer = ''
    },
    session: () => session,
  }
}
