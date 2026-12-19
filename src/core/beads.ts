import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { factoryStatePath } from './state.ts'
import { errorCode, type BeadsClient, type BeadsIssue } from './types.ts'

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
        rmSync(path, { force: true })
        continue
      }
      if (Date.now() > deadline) throw new Error('Another Factory process holds the Beads write lock; retry when it finishes.')
      Atomics.wait(sleeper, 0, 0, 50)
    }
  }
  try {
    return fn()
  } finally {
    rmSync(path, { force: true })
  }
}

const READ_ONLY = new Set(['show', 'ready', 'children', 'list', 'swarm'])

export function runBeads(directory: string, args: string[]): unknown {
  const call = () => spawnSync('bd', args, { cwd: directory, encoding: 'utf8', timeout: 30000, windowsHide: true })
  const result = READ_ONLY.has(args[0] ?? '') ? call() : withBeadsLock(directory, call)
  if (result.error || result.status !== 0) {
    throw new Error('Beads command failed. Check bd, the local repository, issue readiness, and ownership; no claim is forcibly overwritten.')
  }
  try {
    return JSON.parse(result.stdout)
  } catch {
    throw new Error('Beads returned invalid JSON; check issue ownership before retrying.')
  }
}

export function readBeadsIssue(directory: string, key: string): BeadsIssue {
  const data = runBeads(directory, ['show', key, '--json', '--readonly', '--sandbox'])
  const issues = Array.isArray(data) ? data : [data]
  if (issues.length !== 1) throw new Error('Beads did not return exactly one issue.')
  return issues[0] as BeadsIssue
}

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
  const data = runBeads(directory, ['swarm', 'validate', epic, '--json', '--readonly', '--sandbox'])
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

export const realBeads: BeadsClient = {
  show: readBeadsIssue,
  isReady: isBeadsIssueReady,
  claim: claimBeadsIssue,
  addLabel: addBeadsLabel,
  removeLabel: removeBeadsLabel,
  close: closeBeadsIssue,
}
