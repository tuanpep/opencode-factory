import { join } from 'node:path'
import { isAbsolute, tryGit } from './git.ts'
import { appendJsonLine, readJsonLines } from './json.ts'
import type { FactoryEvent } from './types.ts'

// Factory state lives in the Git directory, so it never shows up as a change in the checkout.
export function factoryStatePath(directory: string, name: string): string {
  const output = tryGit(directory, ['rev-parse', '--git-path', `factory/${name}`], { timeout: 10000 })
  if (output === undefined) throw new Error('Factory needs a Git checkout to record its state.')
  const path = output.trim()
  return isAbsolute(path) ? path : join(directory, path)
}

export function appendFactoryEvent(directory: string, event: FactoryEvent): void {
  appendJsonLine(factoryStatePath(directory, 'events.jsonl'), event)
}

export function readFactoryEvents(directory: string): FactoryEvent[] {
  return readJsonLines<FactoryEvent>(factoryStatePath(directory, 'events.jsonl'))
}
