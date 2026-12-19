import { statSync } from 'node:fs'
import { join } from 'node:path'
import { isAbsolute, tryGit } from './git.ts'
import { appendJsonLine, readJsonLines } from './json.ts'
import type { FactoryEvent } from './types.ts'

const eventsCache = new Map<string, { mtimeMs: number; events: FactoryEvent[] }>()
// A checkout's common Git directory does not move while a process runs; epic automation resolves it many times a
// tick, so each process asks git once per directory. Failures are not cached, so a later `git init` is seen.
const commonDirCache = new Map<string, string>()

function factoryRoot(directory: string): string {
  const hit = commonDirCache.get(directory)
  if (hit !== undefined) return hit
  const output = tryGit(directory, ['rev-parse', '--git-common-dir'], { timeout: 10000 })
  if (output === undefined) throw new Error('Factory needs a Git checkout to record its state.')
  const common = output.trim()
  const root = join(isAbsolute(common) ? common : join(directory, common), 'factory')
  commonDirCache.set(directory, root)
  return root
}

// Factory state lives in the common Git directory, so it never shows up as a change in the checkout, and a run in a
// linked worktree (an epic child) reads and writes the same board as the main checkout.
export function factoryStatePath(directory: string, name: string): string {
  return join(factoryRoot(directory), name)
}

/** JSON Lines read through a cache keyed on the file's mtime and size, so an unchanged file is parsed once. */
const linesCache = new Map<string, { stamp: string; items: unknown[] }>()
export function readJsonLinesCached<T>(path: string): T[] {
  let stamp: string
  try {
    const stat = statSync(path)
    stamp = `${stat.mtimeMs}:${stat.size}`
  } catch {
    return []
  }
  const hit = linesCache.get(path)
  if (hit && hit.stamp === stamp) return hit.items as T[]
  const items = readJsonLines<T>(path)
  linesCache.set(path, { stamp, items })
  return items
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

/** The file `factory daemon` keeps with its process ID, so the monitor can tell whether a daemon is alive. */
export const DAEMON_FILE = 'daemon.pid'
