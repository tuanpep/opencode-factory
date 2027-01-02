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

// Parallel epic children report outcomes from separate processes, and some Factory writes follow a read. Every Beads
// write in this checkout's repository takes this lock first. Reads run unlocked.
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

/** The oldest beads_rust (`br`) this package is tested against: releasing a claim needs `update --if-unchanged`. */
export const MIN_BEADS_VERSION = '0.7.6'

/** A warning when `br --version` output names an untested or missing beads_rust version, else undefined. */
export function beadsVersionWarning(output: string | undefined): string | undefined {
  if (output === undefined) return 'Beads (br) is not installed or did not run. Install beads_rust from https://github.com/Dicklesworthstone/beads_rust to use intake and the board.'
  const match = /^br (\d+)\.(\d+)\.(\d+)/.exec(output.trim())
  if (!match) return `Cannot read the Beads version from "${output.trim()}". Factory is tested with br ${MIN_BEADS_VERSION} or later.`
  const version = match.slice(1).map(Number)
  const minimum = MIN_BEADS_VERSION.split('.').map(Number)
  const at = version.findIndex((part, index) => part !== minimum[index])
  if (at < 0 || version[at]! > minimum[at]!) return undefined
  return `br ${version.join('.')} is older than ${MIN_BEADS_VERSION}, the oldest version Factory is tested with. Upgrade beads_rust before relying on claims and closes.`
}

/** Runs `br --version` and returns its output, or undefined when br is missing or fails. */
export function readBeadsVersion(directory: string): string | undefined {
  const result = spawnSync('br', ['--version'], { cwd: directory, encoding: 'utf8', timeout: 10000, windowsHide: true })
  return result.error || result.status !== 0 ? undefined : result.stdout
}

// A blocking call holds the event loop, so it gives up sooner. A read that does not block may wait longer.
const SYNC_TIMEOUT_MS = 30000
const READ_TIMEOUT_MS = 120000

const BEADS_FAILED = 'Beads command failed. Check br, the local repository, issue readiness, and ownership; no claim is forcibly overwritten.'

interface BeadsFailure {
  error?: (Error & { code?: unknown; killed?: boolean; signal?: unknown }) | null | undefined
  status?: number | null
  signal?: unknown
  stdout?: string | Buffer
  stderr?: string | Buffer
}

/** With `--json`, `br` prints a failure to stdout as `{ "error": { "message" } }`, sometimes after a partial result. */
function errorText(stdout: string, stderr: string): string {
  const start = stdout.search(/^\{\s*"error"/m)
  if (start < 0) return stderr
  try {
    const { error } = JSON.parse(stdout.slice(start)) as { error?: { message?: unknown } }
    return typeof error?.message === 'string' ? error.message : stderr
  } catch {
    return stderr
  }
}

/** Why a `br` call failed, in one line: a timeout, a missing program, or the first lines of its error. */
export function beadsFailureCause(args: string[], { error, status, signal, stdout, stderr }: BeadsFailure, timeoutMs = SYNC_TIMEOUT_MS): string {
  const command = `br ${args[0] ?? ''}`.trim()
  const text = errorText(String(stdout ?? ''), String(stderr ?? '')).split(/\r?\n/).map((line) => line.trim()).filter(Boolean).slice(0, 3).join(' | ')
  const detail = text.length > 300 ? `${text.slice(0, 300)}…` : text
  if (error && errorCode(error) === 'ENOENT') return `${command}: br is not installed or not on PATH`
  if ((error && (errorCode(error) === 'ETIMEDOUT' || error.killed)) || signal === 'SIGTERM') {
    return `${command} timed out after ${Math.round(timeoutMs / 1000)}s; the Beads store is busy${detail ? `: ${detail}` : ''}`
  }
  const code = typeof status === 'number' ? status : typeof error?.code === 'number' ? error.code : undefined
  const head = code === undefined ? command : `${command} exited ${code}`
  if (detail) return `${head}: ${detail}`
  return error ? `${head}: ${error.message.split('\n')[0]}` : head
}

function beadsFailed(args: string[], failure: BeadsFailure, timeoutMs = SYNC_TIMEOUT_MS): Error {
  return new Error(`${BEADS_FAILED} (${beadsFailureCause(args, failure, timeoutMs)})`)
}

const READ_ONLY = new Set(['show', 'ready', 'list'])

// Writes keep `br` from exporting to .beads/issues.jsonl. A project may commit that file, and a claim must not make the
// checkout dirty. The database has every change; a person's next `br` write or `br sync --flush-only` exports them.
export function runBeads(directory: string, args: string[]): unknown {
  const read = READ_ONLY.has(args[0] ?? '')
  const call = () => spawnSync('br', read ? args : [...args, '--no-auto-flush'], { cwd: directory, encoding: 'utf8', timeout: SYNC_TIMEOUT_MS, windowsHide: true })
  const result = read ? call() : withBeadsLock(directory, call)
  if (result.error || result.status !== 0) {
    throw beadsFailed(args, result)
  }
  try {
    return JSON.parse(result.stdout)
  } catch {
    throw new Error('Beads returned invalid JSON; check issue ownership before retrying.')
  }
}

// A read-only `br` call that does not block the event loop: epic automation reads every tick while agents stream
// output.
export function runBeadsRead(directory: string, args: string[]): Promise<unknown> {
  if (!READ_ONLY.has(args[0] ?? '')) return Promise.reject(new Error(`br ${args[0] ?? ''} is not a read.`))
  return new Promise((resolve, reject) => {
    execFile('br', args, { cwd: directory, encoding: 'utf8', timeout: READ_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024, windowsHide: true }, (error, stdout, stderr) => {
      if (error) return reject(beadsFailed(args, { error, stdout, stderr }, READ_TIMEOUT_MS))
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
  const data = await runBeadsRead(directory, ['show', key, '--json'])
  const issues = Array.isArray(data) ? data : [data]
  if (issues.length !== 1) throw new Error('Beads did not return exactly one issue.')
  return issues[0] as BeadsIssue
}

const BATCH = 200

function batches(ids: string[]): string[][] {
  const out: string[][] = []
  for (let start = 0; start < ids.length; start += BATCH) out.push(ids.slice(start, start + BATCH))
  return out
}

function listed(data: unknown): BeadsIssue[] {
  const issues = (data as { issues?: unknown } | null)?.issues
  if (!Array.isArray(issues)) throw new Error('Beads returned an invalid issue list.')
  return issues as BeadsIssue[]
}

/** Many issues in as few `br list --id` calls as possible. An unknown ID is left out of the map. */
export async function readBeadsIssuesAsync(directory: string, keys: string[]): Promise<Map<string, BeadsIssue>> {
  const found = new Map<string, BeadsIssue>()
  for (const ids of batches([...new Set(keys)].filter(isIssueID))) {
    for (const issue of listed(await runBeadsRead(directory, ['list', '--all', '--limit', '0', ...ids.flatMap((id) => ['--id', id]), '--json']))) found.set(issue.id, issue)
  }
  return found
}

/** `br show` for many issues: unlike `list`, it returns each one's parent and dependencies. An unknown ID fails the read. */
async function showAll(directory: string, ids: string[]): Promise<BeadsIssue[]> {
  const found: BeadsIssue[] = []
  for (const batch of batches(ids)) {
    const data = await runBeadsRead(directory, ['show', ...batch, '--json'])
    if (!Array.isArray(data)) throw new Error('Beads returned an invalid issue list.')
    found.push(...(data as BeadsIssue[]))
  }
  return found
}

/** Every issue, closed ones included, each with its parent, without blocking the event loop. */
export async function listBeadsIssuesAsync(directory: string): Promise<BeadsIssue[]> {
  const issues = listed(await runBeadsRead(directory, ['list', '--all', '--limit', '0', '--json']))
  // `list` only counts dependencies, and a parent link is one of them.
  const linked = await showAll(directory, issues.filter((issue) => Number(issue.dependency_count) > 0).map((issue) => issue.id))
  const parents = new Map(linked.map((issue) => [issue.id, issue.parent]))
  return issues.map((issue) => {
    const parent = parents.get(issue.id)
    return typeof parent === 'string' ? { ...issue, parent } : issue
  })
}

interface Linked {
  id: string
  status?: unknown
  dependency_type?: unknown
}

function links(value: unknown): Linked[] {
  return Array.isArray(value) ? value.filter((item): item is Linked => typeof item?.id === 'string') : []
}

async function readEpic(directory: string, epic: string): Promise<{ issue: BeadsIssue; children: BeadsIssue[] }> {
  const issue = await readBeadsIssueAsync(directory, epic)
  const ids = links(issue.dependents).filter((item) => item.dependency_type === 'parent-child').map((item) => item.id)
  const children = await showAll(directory, ids.sort((a, b) => a.localeCompare(b, 'en', { numeric: true })))
  return { issue, children }
}

/** An epic's direct children, closed ones included, without blocking the event loop. Their dependencies are bare edges. */
export async function listBeadsChildrenAsync(directory: string, epic: string): Promise<BeadsIssue[]> {
  const { children } = await readEpic(directory, epic)
  // `show` copies each blocker's title and status into the dependency. An approval compares the children it saw with the
  // current ones, and a blocker that closes meanwhile must not void it.
  return children.map((child) => ({
    ...child,
    dependencies: links(child.dependencies).map((dep) => ({ issue_id: child.id, depends_on_id: dep.id, type: dep.dependency_type })),
  }))
}

/** The epic's ready descendants, without blocking the event loop. */
export async function listReadyChildrenAsync(directory: string, epic: string): Promise<BeadsIssue[]> {
  const data = await runBeadsRead(directory, ['ready', '--epic', epic, '--json', '--limit', '0'])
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
  const data = runBeads(directory, ['show', key, '--json'])
  const issues = Array.isArray(data) ? data : [data]
  if (issues.length !== 1) throw new Error('Beads did not return exactly one issue.')
  return issues[0] as BeadsIssue
}

export const boardBeadsShow = cachedBeadsShow(readBeadsIssue)

export function isBeadsIssueReady(directory: string, key: string): boolean {
  const issues = runBeads(directory, ['ready', '--json', '--limit', '0'])
  if (!Array.isArray(issues)) throw new Error('Beads returned an invalid ready queue.')
  return issues.some((issue: { id?: unknown } | null) => issue?.id === key)
}

export function claimBeadsIssue(directory: string, key: string, sessionID: string): void {
  if (!/^ses_[a-zA-Z0-9_-]+$/.test(sessionID)) throw new Error('Factory needs a valid session ID to claim Beads work.')
  runBeads(directory, ['update', key, '--claim', '--actor', `factory-${sessionID}`, '--json'])
}

// Claims an issue for a named Factory actor, such as the epic automation.
export function claimBeadsIssueAs(directory: string, key: string, actor: string): void {
  if (!/^factory-[a-zA-Z0-9_.-]+$/.test(actor)) throw new Error('Factory claims Beads work only as a factory-<name> actor.')
  runBeads(directory, ['update', key, '--claim', '--actor', actor, '--json'])
}

/** The issue's blocking dependencies that are not closed, from a `br show` read. Parent links and related links do not block. */
export function openBlockers(issue: BeadsIssue): string[] {
  const deps = (issue as { dependencies?: unknown }).dependencies
  if (!Array.isArray(deps)) return []
  return deps
    .filter((dep): dep is { id: string; status?: unknown; dependency_type?: unknown } => typeof dep?.id === 'string' && (dep.dependency_type === undefined || dep.dependency_type === 'blocks'))
    .filter((dep) => dep.status !== 'closed')
    .map((dep) => dep.id)
}

// Gives a claim back: open and unassigned again, only while the named actor still holds it. `--if-unchanged` refuses the
// write when anyone changed the issue after this read.
export function releaseBeadsClaim(directory: string, key: string, actor: string): void {
  if (!/^factory-[a-zA-Z0-9_.-]+$/.test(actor)) throw new Error('Factory releases Beads claims only for a factory-<name> actor.')
  const issue = readBeadsIssue(directory, key)
  if (issue.assignee !== actor) throw new Error(`${actor} no longer holds ${key}; Factory left its claim alone.`)
  runBeads(directory, ['update', key, '--status', 'open', '--assignee', '', '--if-unchanged', String(issue.updated_at), '--json'])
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

/** The waves that can run in parallel, from each open issue's blockers among them, and the issues left in a cycle. */
export function dependencyWaves(blockers: Map<string, string[]>): { fronts: NonNullable<SwarmPlan['ready_fronts']>; cycle: string[] } {
  const waiting = new Map(blockers)
  const fronts: NonNullable<SwarmPlan['ready_fronts']> = []
  while (waiting.size) {
    const issues = [...waiting].filter(([, deps]) => !deps.some((id) => waiting.has(id))).map(([id]) => id)
    if (!issues.length) break
    for (const id of issues) waiting.delete(id)
    fronts.push({ wave: fronts.length, issues })
  }
  return { fronts, cycle: [...waiting.keys()] }
}

/** The waves of parallel work in an epic, its dependency cycles, and blockers outside it. `br` has no command for this. */
export async function validateSwarmAsync(directory: string, epic: string): Promise<SwarmPlan> {
  const { issue, children } = await readEpic(directory, epic)
  const inside = new Set(children.map((child) => child.id))
  const open = children.filter((child) => child.status !== 'closed')
  const blockers = new Map(open.map((child) => [child.id, openBlockers(child)]))
  const { fronts, cycle } = dependencyWaves(blockers)
  const warnings = [...blockers].flatMap(([id, deps]) => deps.filter((dep) => !inside.has(dep)).map((dep) => `${id} depends on ${dep} (outside epic)`))
  return {
    epic_id: epic, ...(issue.title === undefined ? {} : { epic_title: issue.title }), swarmable: !cycle.length,
    errors: cycle.length ? [`dependencies form a cycle: ${cycle.join(', ')}`] : null, warnings: warnings.length ? warnings : null,
    total_issues: children.length, closed_issues: children.length - open.length,
    max_parallelism: Math.max(0, ...fronts.map((front) => front.issues.length)), ready_fronts: fronts,
  }
}

export function addBeadsLabel(directory: string, key: string, label: string): void {
  runBeads(directory, ['label', 'add', key, label, '--json'])
}

export function removeBeadsLabel(directory: string, key: string, label: string): void {
  runBeads(directory, ['label', 'remove', key, label, '--json'])
}

/** The names `br` may have recorded for the person at this computer. */
function ownNames(directory: string): string[] {
  const git = spawnSync('git', ['config', 'user.name'], { cwd: directory, encoding: 'utf8', timeout: 10000, windowsHide: true })
  return [process.env.BEADS_ACTOR, process.env.USER, process.env.USERNAME, git.stdout?.trim()].filter((name): name is string => Boolean(name))
}

// `br` lets anyone close a claimed issue, so Factory checks the claim itself. When Factory holds it, close as that
// claim's actor. A claim by anyone but the person running Factory is never overridden.
export function closeBeadsIssue(directory: string, key: string, reason: string): void {
  const { assignee, status } = readBeadsIssue(directory, key)
  // `br close` fails on a closed issue, and callers retry a close that may already have happened.
  if (status === 'closed') return
  const held = typeof assignee === 'string' && assignee !== ''
  const factory = held && /^factory-[a-zA-Z0-9_.-]+$/.test(assignee)
  if (held && !factory && !ownNames(directory).includes(assignee)) throw new Error(`${BEADS_FAILED} (${key} is claimed by ${assignee})`)
  runBeads(directory, ['close', key, '--reason', reason, ...(factory ? ['--actor', assignee] : []), '--json'])
}

// Reopens a closed issue as the actor that claimed it, as closing does.
export function reopenBeadsIssue(directory: string, key: string, reason: string): void {
  const assignee = readBeadsIssue(directory, key).assignee
  const actor = typeof assignee === 'string' && /^factory-[a-zA-Z0-9_.-]+$/.test(assignee) ? ['--actor', assignee] : []
  runBeads(directory, ['reopen', key, '--reason', reason, ...actor, '--json'])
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
  const created = runBeads(directory, ['create', '--title', title, '--parent', parent, '--type', 'task', '--priority', String(priority), '--description', description, '--json'])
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
