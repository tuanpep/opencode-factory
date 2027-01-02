import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeJsonAtomic } from './json.ts'
import type { ShipState } from './ship.ts'
import { factoryStatePath } from './state.ts'

// A single issue (not an epic child) that builds in its own worktree and ships, when the committed config has `ship`.
// The state lives in the common Git directory beside the epic states, so every checkout and worktree reads one copy.

export interface SingleState {
  issue: string
  title: string
  /** The worktree the issue builds in, and its branch (factory/<issue>). */
  worktree: string
  branch: string
  /** The branch the pull request merges into, and the commit the issue branch was cut from. */
  baseRef: string
  base: string
  createdAt: string
  /** Why a person must look before it ships; cleared by a release or a new build. */
  hold?: string | undefined
  /** `verify`: the check before review holds it, so no phase runs until a release. */
  holdKind?: 'verify' | undefined
  /** The commit that passed the `verify` command (as JSON), and when. */
  verified?: { head: string; command: string; at: string } | undefined
  /** Failed `verify` checks in a row; the building `maxAttempts` bounds them. */
  verifyFailures?: number | undefined
  /** The commit a guard stopped, and the commit a person released past the guards. */
  guardHead?: string
  releasedHead?: string
  /** Hard-guard files a person released: path to the blob ids (or "deleted") that were released. */
  hardReleased?: Record<string, string[]>
  /** Review approved and landed on the branch: it is pushed and the pull request watches it. */
  landed?: string
  ship?: ShipState
}

const statePath = (directory: string, issue: string) => factoryStatePath(directory, `single/${issue}.json`)

export function readSingleState(directory: string, issue: string): SingleState | undefined {
  let path: string
  try {
    path = statePath(directory, issue)
  } catch {
    return undefined
  }
  if (!existsSync(path)) return undefined
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as SingleState
  } catch {
    throw new Error(`${path} is not valid JSON; fix or remove it.`)
  }
}

export function saveSingleState(directory: string, state: SingleState): void {
  writeJsonAtomic(statePath(directory, state.issue), state)
}

export function readSingleStates(directory: string): SingleState[] {
  let dir: string
  try {
    dir = factoryStatePath(directory, 'single')
  } catch {
    return []
  }
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .flatMap((name) => {
      try {
        return [JSON.parse(readFileSync(join(dir, name), 'utf8')) as SingleState]
      } catch {
        return []
      }
    })
}

/** The worktree a single issue builds in, when it has one and it exists on disk. Without one the issue builds in the main checkout. */
export function singleWorkdir(directory: string, issue: string): string | undefined {
  const state = readSingleState(directory, issue)
  return state && !state.landed && existsSync(join(state.worktree, '.git')) ? state.worktree : undefined
}
