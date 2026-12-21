import { execFile, spawnSync } from 'node:child_process'
import { linkSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { factoryStatePath } from './state.ts'
import { errorCode, type BeadsClient, type BeadsIssue, type MaybePromise } from './types.ts'

export const issuePattern = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,100}(?:\.[a-zA-Z0-9_-]+)*$/

/** True for a string that can name a Beads issue. */
export function isIssueID(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 200 && issuePattern.test(value)
}

const sleeper = new Int32Array(new SharedArrayBuffer(4))
const LOCK_STALE_MS = 60000

function lockHolderAlive(path: string): boolean {
  try {
    const pid = Number(readFileSync(path, 'utf8'))
    if (Date.now() - statSync(path).mtimeMs > LOCK_STALE_MS) return false
    if (!Number.isInteger(pid) || pid <= 0) return false
    process.kill(pid, 0)
    return true
  } catch (error) {
    return errorCode(error) === 'EPERM'
  }
}

/**
 * Removes a dead holder's lock without racing another process doing the same. A plain delete could remove a lock
 * that a third process created after the holder was judged dead, leaving two writers. Instead the lock is renamed
 * away (atomic: only one process wins), and put back if what was moved is no longer the dead holder's.
 */
export function takeOverStaleLock(path: string): void {
  let before: { text: string; mtimeMs: number }
  try {
    before = { text: readFileSync(path, 'utf8'), mtimeMs: statSync(path).mtimeMs }
  } catch {
    return
  }
  const moved = `${path}.stale.${process.pid}.${Math.random().toString(36).slice(2, 10)}`
  try {
    renameSync(path, moved)
  } catch {
    return
  }
  try {
    const after = { text: readFileSync(moved, 'utf8'), mtimeMs: statSync(moved).mtimeMs }
    if (after.text !== before.text || after.mtimeMs !== before.mtimeMs) {
      // A live holder's lock was moved: put it back unless someone has taken the name meanwhile.
      try {
        linkSync(moved, path)
      } catch {}
    }
  } catch {}
  rmSync(moved, { force: true })
}

// Beads' embedded store takes one writer at a time, and parallel epic children report outcomes from separate
// processes. Every Beads write in this checkout's repository takes this lock first. Reads run unlocked.
export function withBeadsLock<T>(directory: string, fn: () => T, { timeoutMs = 60000 }: { timeoutMs?: number } = {}): T {
  let path: string
  try {
    path = factoryStatePath(directory, 'beads.lock')
  } catch {
    return fn()
  }
  mkdirSync(dirname(path), { recursive: true })
  const deadline = Date.now() + timeoutMs
  for (;;) {
    try {
      writeFileSync(path, String(process.pid), { flag: 'wx' })
      break
    } catch (error) {
      if (errorCode(error) !== 'EEXIST') throw error
      if (!lockHolderAlive(path)) {
        takeOverStaleLock(path)
        continue
      }
      if (Date.now() > deadline) throw new Error('Another Factory process holds the Beads write lock; retry when it finishes.')
      Atomics.wait(sleeper, 0, 0, 50)
    }
  }
  try {
    return fn()
  } finally {
    // Only our own lock: if this call outlived the stale limit, another process may hold it now.
    try {
      if (readFileSync(path, 'utf8') === String(process.pid)) rmSync(path, { force: true })
    } catch {}
  }
}

/** The oldest `bd` this package is tested against: Factory's close on `done` follows 1.3's close-by-assignee rule. */
export const MIN_BEADS_VERSION = '1.3.0'

/** A warning when `bd --version` output names an untested or missing Beads version, else undefined. */
export function beadsVersionWarning(output: string | undefined): string | undefined {
  if (output === undefined) return 'Beads (bd) is not installed or did not run. Install it from https://github.com/gastownhall/beads to use intake and the board.'
  const match = /(\d+)\.(\d+)\.(\d+)/.exec(output)
  if (!match) return `Cannot read the Beads version from "${output.trim()}". Factory is tested with bd ${MIN_BEADS_VERSION} or later.`
  const [major, minor, patch] = match.slice(1).map(Number) as [number, number, number]
  const version = `${major}.${minor}.${patch}`
  if (major === 1 && minor === 2 && patch < 2) return `bd ${version} was published without release testing and later superseded. Install bd ${MIN_BEADS_VERSION} or later.`
  const [minMajor, minMinor] = MIN_BEADS_VERSION.split('.').map(Number) as [number, number]
  if (major < minMajor || (major === minMajor && minor < minMinor)) return `bd ${version} is older than ${MIN_BEADS_VERSION}, the oldest version Factory is tested with. Upgrade Beads before relying on claims and closes.`
  return undefined
}

/** Runs `bd --version` and returns its output, or undefined when bd is missing or fails. */
export function readBeadsVersion(directory: string): string | undefined {
  const result = spawnSync('bd', ['--version'], { cwd: directory, encoding: 'utf8', timeout: 10000, windowsHide: true })
  return result.error || result.status !== 0 ? undefined : result.stdout
}

// A blocking call holds the event loop, so it gives up sooner. A read that does not block may wait longer: Beads'
// embedded store answers one process at a time, and with several `factory auto` runs and the board polling one
// store, a read spends most of its time queued behind the others (two seconds alone, twenty or more under load).
const SYNC_TIMEOUT_MS = 30000
const READ_TIMEOUT_MS = 120000

const BEADS_FAILED = 'Beads command failed. Check bd, the local repository, issue readiness, and ownership; no claim is forcibly overwritten.'

interface BeadsFailure {
  error?: (Error & { code?: unknown; killed?: boolean; signal?: unknown }) | null | undefined
  status?: number | null
  signal?: unknown
  stderr?: string | Buffer
}

/** Why a `bd` call failed, in one line: a timeout, a missing program, or the first lines of its stderr. */
export function beadsFailureCause(args: string[], { error, status, signal, stderr }: BeadsFailure, timeoutMs = SYNC_TIMEOUT_MS): string {
  const command = `bd ${args[0] ?? ''}`.trim()
  const text = String(stderr ?? '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean).slice(0, 3).join(' | ')
  const detail = text.length > 300 ? `${text.slice(0, 300)}…` : text
  if (error && errorCode(error) === 'ENOENT') return `${command}: bd is not installed or not on PATH`
  if ((error && (errorCode(error) === 'ETIMEDOUT' || error.killed)) || signal === 'SIGTERM') {
    return `${command} timed out after ${Math.round(timeoutMs / 1000)}s; the Beads store is busy (it answers one process at a time)${detail ? `: ${detail}` : ''}`
  }
  const code = typeof status === 'number' ? status : typeof error?.code === 'number' ? error.code : undefined
  const head = code === undefined ? command : `${command} exited ${code}`
  if (detail) return `${head}: ${detail}`
  return error ? `${head}: ${error.message.split('\n')[0]}` : head
}

function beadsFailed(args: string[], failure: BeadsFailure, timeoutMs = SYNC_TIMEOUT_MS): Error {
  return new Error(`${BEADS_FAILED} (${beadsFailureCause(args, failure, timeoutMs)})`)
}

const READ_ONLY = new Set(['show', 'ready', 'children', 'list', 'swarm'])

export function runBeads(directory: string, args: string[]): unknown {
  const call = () => spawnSync('bd', args, { cwd: directory, encoding: 'utf8', timeout: SYNC_TIMEOUT_MS, windowsHide: true })
  const result = READ_ONLY.has(args[0] ?? '') ? call() : withBeadsLock(directory, call)
  if (result.error || result.status !== 0) {
    throw beadsFailed(args, result)
  }
  try {
    return JSON.parse(result.stdout)
  } catch {
    throw new Error('Beads returned invalid JSON; check issue ownership before retrying.')
  }
}

// A read-only `bd` call that does not block the event loop: epic automation reads every tick while agents stream
// output, and `bd` takes a few hundred milliseconds to start.
export function runBeadsRead(directory: string, args: string[]): Promise<unknown> {
  if (!READ_ONLY.has(args[0] ?? '')) return Promise.reject(new Error(`bd ${args[0] ?? ''} is not a read.`))
  return new Promise((resolve, reject) => {
    execFile('bd', args, { cwd: directory, encoding: 'utf8', timeout: READ_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024, windowsHide: true }, (error, stdout, stderr) => {
      if (error) return reject(beadsFailed(args, { error, stderr }, READ_TIMEOUT_MS))
      try {
        resolve(JSON.parse(stdout))
      } catch {
        reject(new Error('Beads returned invalid JSON; check issue ownership before retrying.'))
      }
    })
  })
}

/** `show` without blocking the event loop. */
export async function readBeadsIssueAsync(directory: string, key: string): Promise<BeadsIssue> {
  const data = await runBeadsRead(directory, ['show', key, '--json', '--readonly', '--sandbox'])
  const issues = Array.isArray(data) ? data : [data]
  if (issues.length !== 1) throw new Error('Beads did not return exactly one issue.')
  return issues[0] as BeadsIssue
}

const SHOW_BATCH = 200

/**
 * Many issues in as few `bd list --id` calls as possible, without blocking the event loop. Beads' embedded store
 * answers one process at a time, so a call per board card queues them all, and `bd show` loads dependencies and
 * comments (about a third of a second an issue) where `list` returns id, title, status, and labels at once.
 * An unknown ID is left out of the map.
 */
export async function readBeadsIssuesAsync(directory: string, keys: string[]): Promise<Map<string, BeadsIssue>> {
  const unique = [...new Set(keys)].filter(isIssueID)
  const found = new Map<string, BeadsIssue>()
  for (let start = 0; start < unique.length; start += SHOW_BATCH) {
    const data = await runBeadsRead(directory, ['list', '--all', '--limit', '0', '--id', unique.slice(start, start + SHOW_BATCH).join(','), '--json', '--readonly', '--sandbox'])
    for (const issue of Array.isArray(data) ? data : [data]) {
      if (issue && typeof issue === 'object' && typeof (issue as BeadsIssue).id === 'string') found.set((issue as BeadsIssue).id, issue as BeadsIssue)
    }
  }
  return found
}

/** Every issue, closed ones included, in one read without blocking the event loop. */
export async function listBeadsIssuesAsync(directory: string): Promise<BeadsIssue[]> {
  const data = await runBeadsRead(directory, ['list', '--all', '--limit', '0', '--brief', '--json', '--readonly', '--sandbox'])
  if (!Array.isArray(data)) throw new Error('Beads returned an invalid issue list.')
  return data as BeadsIssue[]
}

/** An epic's children, closed ones included, without blocking the event loop. */
export async function listBeadsChildrenAsync(directory: string, epic: string): Promise<BeadsIssue[]> {
  const data = await runBeadsRead(directory, ['children', epic, '--json', '--readonly', '--sandbox'])
  if (!Array.isArray(data)) throw new Error('Beads returned an invalid child list.')
  return data as BeadsIssue[]
}

/** The epic's ready descendants, without blocking the event loop. */
export async function listReadyChildrenAsync(directory: string, epic: string): Promise<BeadsIssue[]> {
  const data = await runBeadsRead(directory, ['ready', '--parent', epic, '--json', '--readonly', '--sandbox', '--limit', '0'])
  if (!Array.isArray(data)) throw new Error('Beads returned an invalid ready queue.')
  return data as BeadsIssue[]
}

/** Reuses `show` answers for a few seconds; cleared on process restart. Writes are not cached here. */
export function cachedBeadsShow(show: BeadsClient['show'], ttlMs = 3000, now: () => number = Date.now): BeadsClient['show'] {
  const cache = new Map<string, { at: number; value: MaybePromise<BeadsIssue> }>()
  return (directory: string, key: string): MaybePromise<BeadsIssue> => {
    const cacheKey = `${directory}\0${key}`
    const hit = cache.get(cacheKey)
    // A call still in flight is shared, however long Beads takes; an answer is kept for ttlMs after it arrives.
    if (hit && (hit.value instanceof Promise || now() - hit.at < ttlMs)) return hit.value
    const value = show(directory, key)
    if (value instanceof Promise) cache.set(cacheKey, { at: now(), value })
    const remember = (resolved: BeadsIssue) => {
      cache.set(cacheKey, { at: now(), value: resolved })
      return resolved
    }
    if (value instanceof Promise) {
      return value.then(remember, (error) => {
        cache.delete(cacheKey)
        throw error
      })
    }
    return remember(value)
  }
}

export function readBeadsIssue(directory: string, key: string): BeadsIssue {
  const data = runBeads(directory, ['show', key, '--json', '--readonly', '--sandbox'])
  const issues = Array.isArray(data) ? data : [data]
  if (issues.length !== 1) throw new Error('Beads did not return exactly one issue.')
  return issues[0] as BeadsIssue
}

export const boardBeadsShow = cachedBeadsShow(readBeadsIssue)

export function isBeadsIssueReady(directory: string, key: string): boolean {
  const issues = runBeads(directory, ['ready', '--json', '--readonly', '--sandbox', '--limit', '0'])
  if (!Array.isArray(issues)) throw new Error('Beads returned an invalid ready queue.')
  return issues.some((issue: { id?: unknown } | null) => issue?.id === key)
}

export function claimBeadsIssue(directory: string, key: string, sessionID: string): void {
  if (!/^ses_[a-zA-Z0-9_-]+$/.test(sessionID)) throw new Error('Factory needs a valid session ID to claim Beads work.')
  runBeads(directory, ['update', key, '--claim', '--actor', `factory-${sessionID}`, '--json', '--sandbox'])
}

// Claims an issue for a named Factory actor, such as the epic automation.
export function claimBeadsIssueAs(directory: string, key: string, actor: string): void {
  if (!/^factory-[a-zA-Z0-9_.-]+$/.test(actor)) throw new Error('Factory claims Beads work only as a factory-<name> actor.')
  runBeads(directory, ['update', key, '--claim', '--actor', actor, '--json', '--sandbox'])
}

/** The issue's blocking dependencies that are not closed, from a `bd show` read. Parent links and related links do not block. */
export function openBlockers(issue: BeadsIssue): string[] {
  const deps = (issue as { dependencies?: unknown }).dependencies
  if (!Array.isArray(deps)) return []
  return deps
    .filter((dep): dep is { id: string; status?: unknown; dependency_type?: unknown } => typeof dep?.id === 'string' && (dep.dependency_type === undefined || dep.dependency_type === 'blocks'))
    .filter((dep) => dep.status !== 'closed')
    .map((dep) => dep.id)
}

// Gives a claim back: open and unassigned again, only while the named actor still holds it.
export function releaseBeadsClaim(directory: string, key: string, actor: string): void {
  if (!/^factory-[a-zA-Z0-9_.-]+$/.test(actor)) throw new Error('Factory releases Beads claims only for a factory-<name> actor.')
  runBeads(directory, ['update', key, '--status', 'open', '--assignee', '', '--if-assignee', actor, '--json', '--sandbox'])
}

/** An epic's children, closed ones included. */
export function listBeadsChildren(directory: string, epic: string): BeadsIssue[] {
  const data = runBeads(directory, ['children', epic, '--json', '--readonly', '--sandbox'])
  if (!Array.isArray(data)) throw new Error('Beads returned an invalid child list.')
  return data as BeadsIssue[]
}

/** The epic's descendants that are open with no open blocker. */
export function listReadyChildren(directory: string, epic: string): BeadsIssue[] {
  const data = runBeads(directory, ['ready', '--parent', epic, '--json', '--readonly', '--sandbox', '--limit', '0'])
  if (!Array.isArray(data)) throw new Error('Beads returned an invalid ready queue.')
  return data as BeadsIssue[]
}

export interface SwarmPlan {
  epic_id: string
  epic_title?: string
  swarmable: boolean
  errors: string[] | null
  warnings: string[] | null
  total_issues: number
  closed_issues: number
  max_parallelism: number
  estimated_sessions?: number
  ready_fronts: { wave: number; issues: string[]; titles?: string[] }[] | null
}

/** `bd swarm validate`: cycles, orphans, and the waves of parallel work in an epic. */
export function validateSwarm(directory: string, epic: string): SwarmPlan {
  return swarmPlan(runBeads(directory, ['swarm', 'validate', epic, '--json', '--readonly', '--sandbox']))
}

/** `bd swarm validate` without blocking the event loop: it can take seconds on a busy store. */
export async function validateSwarmAsync(directory: string, epic: string): Promise<SwarmPlan> {
  return swarmPlan(await runBeadsRead(directory, ['swarm', 'validate', epic, '--json', '--readonly', '--sandbox']))
}

function swarmPlan(data: unknown): SwarmPlan {
  if (!data || typeof data !== 'object' || !('swarmable' in data)) throw new Error('Beads returned an invalid swarm plan.')
  return data as SwarmPlan
}

export function addBeadsLabel(directory: string, key: string, label: string): void {
  runBeads(directory, ['label', 'add', key, label, '--json', '--sandbox'])
}

export function removeBeadsLabel(directory: string, key: string, label: string): void {
  runBeads(directory, ['label', 'remove', key, label, '--json', '--sandbox'])
}

// Beads lets only the assignee close a claimed issue. When Factory holds the claim, close as that claim's actor;
// a claim by anyone else is never overridden.
export function closeBeadsIssue(directory: string, key: string, reason: string): void {
  const assignee = readBeadsIssue(directory, key).assignee
  const actor = typeof assignee === 'string' && /^factory-[a-zA-Z0-9_.-]+$/.test(assignee) ? ['--actor', assignee] : []
  runBeads(directory, ['close', key, '--reason', reason, ...actor, '--json', '--sandbox'])
}

// Reopens a closed issue as the actor that claimed it, as closing does.
export function reopenBeadsIssue(directory: string, key: string, reason: string): void {
  const assignee = readBeadsIssue(directory, key).assignee
  const actor = typeof assignee === 'string' && /^factory-[a-zA-Z0-9_.-]+$/.test(assignee) ? ['--actor', assignee] : []
  runBeads(directory, ['reopen', key, '--reason', reason, ...actor, '--json', '--sandbox'])
}

export interface NewChild {
  parent: string
  title: string
  description: string
  /** 0 (highest) to 4. */
  priority?: number
}

/** Creates a task under a parent issue and returns its id. */
export function createBeadsChild(directory: string, { parent, title, description, priority = 2 }: NewChild): string {
  const created = runBeads(directory, ['create', '--title', title, '--parent', parent, '--type', 'task', '--priority', String(priority), '--description', description, '--json', '--sandbox'])
  const id = created && typeof created === 'object' && 'id' in created ? created.id : undefined
  if (!isIssueID(id)) throw new Error('Beads did not return the new issue id.')
  return id
}

export const realBeads: BeadsClient = {
  show: readBeadsIssue,
  isReady: isBeadsIssueReady,
  claim: claimBeadsIssue,
  addLabel: addBeadsLabel,
  removeLabel: removeBeadsLabel,
  close: closeBeadsIssue,
}
