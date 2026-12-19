import { statSync } from 'node:fs'
import { join } from 'node:path'
import { isAbsolute, tryGit } from './git.ts'
import { appendJsonLine, readJsonLines } from './json.ts'
import type { FactoryEvent } from './types.ts'

const eventsCache = new Map<string, { mtimeMs: number; events: FactoryEvent[] }>()

// Factory state lives in the common Git directory, so it never shows up as a change in the checkout, and a run in a
// linked worktree (an epic child) reads and writes the same board as the main checkout.
export function factoryStatePath(directory: string, name: string): string {
  const output = tryGit(directory, ['rev-parse', '--git-common-dir'], { timeout: 10000 })
  if (output === undefined) throw new Error('Factory needs a Git checkout to record its state.')
  const common = output.trim()
  return join(isAbsolute(common) ? common : join(directory, common), 'factory', name)
}

export function appendFactoryEvent(directory: string, event: FactoryEvent): void {
  const path = factoryStatePath(directory, 'events.jsonl')
  appendJsonLine(path, event)
  eventsCache.delete(path)
}

export function readFactoryEvents(directory: string): FactoryEvent[] {
  const path = factoryStatePath(directory, 'events.jsonl')
  let mtimeMs = -1
  try {
    mtimeMs = statSync(path).mtimeMs
  } catch {
    return []
  }
  const hit = eventsCache.get(path)
  if (hit && hit.mtimeMs === mtimeMs) return hit.events
  const events = readJsonLines<FactoryEvent>(path)
  eventsCache.set(path, { mtimeMs, events })
  return events
}
