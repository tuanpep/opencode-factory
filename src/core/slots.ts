import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { errorCode } from './types.ts'

// Machine-wide run slots. Every phase run (epic automation, the daemon, `factory run`) holds one slot while its agent
// works, so the number of agents on one computer stays under one limit however many epics, daemons, or checkouts
// are running. `autoConcurrency` and `concurrency` still cap each process; this caps their sum.
// The limit is `maxRuns` in factory.json; FACTORY_MAX_RUNS overrides it on one machine. A process uses slots 1 to its
// own limit, so checkouts with different limits share the low slots and the smaller limit still holds for its runs.

/** Agents at once when neither factory.json nor FACTORY_MAX_RUNS sets a limit; matches the config default. */
export const DEFAULT_MAX_RUNS = 2
export const MAX_RUNS_LIMIT = 64

export interface SlotHolder {
  slot: number
  pid: number
  owner: string
  at: string
}

export interface RunSlots {
  max: number
  dir: string
  /** Takes a free slot without waiting; undefined when every slot is busy. The function frees it. */
  tryAcquire(owner: string): (() => void) | undefined
  /** Slots held by live processes. */
  holders(): SlotHolder[]
}

export function maxRunsFrom(env: NodeJS.ProcessEnv = process.env, configured: number = DEFAULT_MAX_RUNS): number {
  const raw = env.FACTORY_MAX_RUNS?.trim()
  if (!raw) return configured
  const value = Number(raw)
  if (!Number.isInteger(value) || value < 1 || value > MAX_RUNS_LIMIT) {
    throw new Error(`FACTORY_MAX_RUNS must be a whole number from 1 to ${MAX_RUNS_LIMIT}; it is ${JSON.stringify(raw)}.`)
  }
  return value
}

export function runSlotsDirFrom(env: NodeJS.ProcessEnv = process.env): string {
  if (env.FACTORY_SLOTS_DIR?.trim()) return env.FACTORY_SLOTS_DIR.trim()
  const state = env.XDG_STATE_HOME?.trim() || join(homedir(), '.local', 'state')
  return join(state, 'opencode-factory', 'run-slots')
}

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return errorCode(error) === 'EPERM'
  }
}

function readHolder(path: string, slot: number): SlotHolder | undefined {
  try {
    const data = JSON.parse(readFileSync(path, 'utf8')) as Partial<SlotHolder>
    const pid = Number(data.pid)
    if (!Number.isInteger(pid) || pid <= 0) return undefined
    return { slot, pid, owner: String(data.owner ?? ''), at: String(data.at ?? '') }
  } catch {
    return undefined
  }
}

function staleUnreadable(path: string): boolean {
  try {
    return Date.now() - statSync(path).mtimeMs > 10_000
  } catch {
    return true
  }
}

/** A slot pool kept as `<n>.lock` files. A slot whose process has gone is taken over. */
export function runSlotsAt(dir: string, max: number, now: () => Date = () => new Date()): RunSlots {
  const pathOf = (slot: number) => join(dir, `${slot}.lock`)
  return {
    max,
    dir,
    tryAcquire(owner) {
      mkdirSync(dir, { recursive: true })
      for (let slot = 1; slot <= max; slot++) {
        const path = pathOf(slot)
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            writeFileSync(path, JSON.stringify({ pid: process.pid, owner, at: now().toISOString() }), { flag: 'wx' })
            let freed = false
            return () => {
              if (freed) return
              freed = true
              // Free only our own claim: a slot taken over after a crash belongs to its new holder.
              const holder = readHolder(path, slot)
              if (holder?.pid === process.pid && holder.owner === owner) rmSync(path, { force: true })
            }
          } catch (error) {
            if (errorCode(error) !== 'EEXIST') throw error
            const holder = readHolder(path, slot)
            // An unreadable file is a claim being written, unless it is old enough to be a crash's leftover.
            if (holder === undefined ? !staleUnreadable(path) : processAlive(holder.pid)) break
            rmSync(path, { force: true })
          }
        }
      }
      return undefined
    },
    holders() {
      let names: string[]
      try {
        names = readdirSync(dir)
      } catch {
        return []
      }
      return names
        .map((name) => /^(\d+)\.lock$/.exec(name))
        .filter((match): match is RegExpExecArray => match !== null)
        .map((match) => readHolder(join(dir, match[0]), Number(match[1])))
        .filter((holder): holder is SlotHolder => holder !== undefined && processAlive(holder.pid))
        .sort((a, b) => a.slot - b.slot)
    },
  }
}

/** This machine's pool: the limit is `maxRuns` from factory.json unless FACTORY_MAX_RUNS overrides it. */
export function machineRunSlots(config: { maxRuns: number }, env: NodeJS.ProcessEnv = process.env): RunSlots {
  return runSlotsAt(runSlotsDirFrom(env), maxRunsFrom(env, config.maxRuns))
}

export interface SlotUsage {
  /** The limit this process applies. */
  limit: number
  /** Live holders in slots 1 to `limit`. */
  used: number
  /** Every live holder, including slots past the limit that another checkout's larger limit uses. */
  holders: SlotHolder[]
  /** Lock files left by a process that has gone: not counted, and the next run takes them over. */
  stale: SlotHolder[]
}

/** A read-only look at the pool: live and stale holders, without taking or clearing a slot. */
export function slotUsage(slots: RunSlots): SlotUsage {
  const live = slots.holders()
  const liveSlots = new Set(live.map((holder) => holder.slot))
  let names: string[] = []
  try {
    names = readdirSync(slots.dir)
  } catch {}
  const stale = names
    .map((name) => /^(\d+)\.lock$/.exec(name))
    .filter((match): match is RegExpExecArray => match !== null && !liveSlots.has(Number(match[1])))
    .map((match) => readHolder(join(slots.dir, match[0]), Number(match[1])))
    .filter((holder): holder is SlotHolder => holder !== undefined)
    .sort((a, b) => a.slot - b.slot)
  return { limit: slots.max, used: live.filter((holder) => holder.slot <= slots.max).length, holders: live, stale }
}

export function describeRunSlots(slots: RunSlots): string {
  const holders = slots.holders()
  const busy = holders.filter((holder) => holder.slot <= slots.max)
  const list = busy.map((holder) => `${holder.owner} (process ${holder.pid})`).join(', ')
  return `Run slots on this machine: ${busy.length} of ${slots.max} busy${list ? `: ${list}` : ''}. Change maxRuns in factory.json (or FACTORY_MAX_RUNS on this machine) to change the limit.`
}

export class RunSlotsBusyError extends Error {
  constructor(slots: RunSlots) {
    super(`Every run slot is busy. ${describeRunSlots(slots)}`)
    this.name = 'RunSlotsBusyError'
  }
}
