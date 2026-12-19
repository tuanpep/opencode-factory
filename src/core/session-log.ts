// Reads the JSON event stream of `opencode run --format json`. The raw events go to `<run>.events.jsonl`, a readable
// transcript goes to `<run>.log` (the file the web board tails), and the OpenCode session ID is kept for the run record.
import { appendFileSync } from 'node:fs'
import { isRecord } from './types.ts'

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text)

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
