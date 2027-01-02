import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { appendJsonLine, readJsonLines } from './json.ts'
import { factoryStatePath } from './state.ts'

/*
 * The ref backstop (of-gci.9). The sandbox binds the common Git directory read-only except the run's own branch, but a
 * run with sandbox "none" (or a ref the binds cannot cover) could still move another branch and defeat the merge queue.
 * Before a run, `snapshotRefs` records every branch and tag, the packed-refs hash, and the worktree names. After the
 * run, `findMovedRefs` lists each ref that moved or vanished, other than:
 *
 *  - the run's own branch;
 *  - a branch another unfinished run works on, which that run commits to;
 *  - a ref Factory itself moved: moveBranch, commitAll, and the in-place base merge append the new value to a ledger
 *    (ref-moves.jsonl under .git/factory), and a ref whose value is the last ledger entry is Factory's. A run that
 *    ends adds its own branch there, so a longer run does not blame it on someone else.
 *
 * `restoreRefs` puts `factory/` branches back with `git update-ref`, because the merge queue trusts them. Any other ref
 * may have been moved by a person working in the repository, so it is reported and left alone. New refs are not flagged: a new branch moves nothing. Remote
 * tracking refs and `refs/factory/` are Factory's own fetches and are not watched. A deleted worktree directory is
 * reported, not restored.
 */

interface GitResult {
  ok: boolean
  stdout: string
}

// Not worktree.ts's runGit: that module records ref moves through this one.
function runGit(cwd: string, args: string[], { timeout = 60000 }: { timeout?: number } = {}): GitResult {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', timeout, windowsHide: true })
  return { ok: !result.error && result.status === 0, stdout: result.stdout ?? '' }
}

const WATCHED = ['refs/heads/', 'refs/tags/']
export const REF_MOVES_LEDGER = 'ref-moves.jsonl'

export interface RefSnapshot {
  refs: Record<string, string>
  packedRefs: string
  worktrees: string[]
  /** The Git directory the snapshot was taken in, to read the ledger and packed-refs again. */
  directory: string
}

export interface MovedRef {
  ref: string
  /** The value before the run. */
  before: string
  /** The value after, or undefined when the ref was deleted. */
  after?: string
}

export interface RefProblems {
  moved: MovedRef[]
  /** Worktree metadata directories that vanished. */
  worktrees: string[]
}

function commonDir(directory: string): string | undefined {
  const result = runGit(directory, ['rev-parse', '--path-format=absolute', '--git-common-dir'], { timeout: 10000 })
  return result.ok ? result.stdout.trim() : undefined
}

function listRefs(directory: string): Record<string, string> | undefined {
  const result = runGit(directory, ['for-each-ref', '--format=%(refname) %(objectname)', ...WATCHED], { timeout: 30000 })
  if (!result.ok) return undefined
  const refs: Record<string, string> = {}
  for (const line of result.stdout.split('\n')) {
    const at = line.lastIndexOf(' ')
    if (at > 0) refs[line.slice(0, at)] = line.slice(at + 1)
  }
  return refs
}

function readOrEmpty(path: string): Buffer {
  try {
    return readFileSync(path)
  } catch {
    return Buffer.alloc(0)
  }
}

function worktreeNames(common: string): string[] {
  try {
    return readdirSync(join(common, 'worktrees')).sort()
  } catch {
    return []
  }
}

/** What every ref looked like before the run. Undefined when Git cannot say (not a repository). */
export function snapshotRefs(directory: string): RefSnapshot | undefined {
  const common = commonDir(directory)
  const refs = common ? listRefs(directory) : undefined
  if (!common || !refs) return undefined
  return { refs, packedRefs: createHash('sha256').update(readOrEmpty(join(common, 'packed-refs'))).digest('hex'), worktrees: worktreeNames(common), directory: common }
}

/** The branch a checkout has, such as `refs/heads/factory/app-1`, or undefined for a detached HEAD. */
export function currentBranchRef(workdir: string): string | undefined {
  const result = runGit(workdir, ['symbolic-ref', '-q', 'HEAD'], { timeout: 10000 })
  const ref = result.ok ? result.stdout.trim() : ''
  return ref || undefined
}

/** The Git directory of this checkout: `<common>/worktrees/<name>` or the common directory. */
export function ownGitDir(workdir: string): string | undefined {
  const result = runGit(workdir, ['rev-parse', '--path-format=absolute', '--git-dir'], { timeout: 10000 })
  return result.ok ? result.stdout.trim() : undefined
}

export function commonGitDir(workdir: string): string | undefined {
  return commonDir(workdir)
}

/** Records that Factory moved the branch `workdir` has checked out (or `ref`) to its current value. */
export function noteRefMove(workdir: string, ref?: string): void {
  try {
    const name = ref ?? currentBranchRef(workdir)
    if (!name) return
    const value = runGit(workdir, ['rev-parse', '--verify', '-q', name], { timeout: 10000 })
    if (!value.ok) return
    appendJsonLine(factoryStatePath(workdir, REF_MOVES_LEDGER), { ref: name, sha: value.stdout.trim(), pid: process.pid })
  } catch {}
}

/**
 * Gives every ref that shares a directory with the run's branch a loose file. The sandbox makes each existing entry of
 * that directory read-only, but a ref that lives only in packed-refs has no entry, so a run could create a loose ref
 * over it. Writing the same value as a loose ref closes that. Returns the refs it wrote.
 */
export function looseSiblings(directory: string, branch: string | undefined): string[] {
  if (!branch?.startsWith('refs/')) return []
  const prefix = `${branch.split('/').slice(0, -1).join('/')}/`
  const refs = listRefs(directory)
  const common = commonDir(directory)
  if (!refs || !common) return []
  const wrote: string[] = []
  for (const [ref, value] of Object.entries(refs)) {
    if (ref === branch || !ref.startsWith(prefix)) continue
    // Only the entry directly in the directory, or its first sub-directory, is an entry of that directory.
    const entry = ref.slice(prefix.length).split('/')[0] as string
    if (existsSync(join(common, prefix, entry))) continue
    // git skips an update that changes nothing, so the loose file is written the way git writes one.
    try {
      mkdirSync(dirname(join(common, ref)), { recursive: true })
      writeFileSync(join(common, ref), `${value}\n`, { flag: 'wx' })
      wrote.push(ref)
    } catch {}
  }
  return wrote
}

function ledgerLast(directory: string): Map<string, string> {
  const last = new Map<string, string>()
  for (const entry of readJsonLines<{ ref?: string; sha?: string }>(factoryStatePath(directory, REF_MOVES_LEDGER))) {
    if (typeof entry.ref === 'string' && typeof entry.sha === 'string') last.set(entry.ref, entry.sha)
  }
  return last
}

export interface FindOptions {
  /** Compare and start the next interval from this exact read, including authorized moves. */
  advanceBaseline?: boolean
  /** The run's own branch, `refs/heads/...`. */
  own?: string | undefined
  /** Other refs allowed to move, such as the branches of other active runs. */
  excuse?: readonly string[]
}

/** The refs that moved or vanished during the run, apart from the ones that may. */
export function findMovedRefs(directory: string, before: RefSnapshot, { own, excuse = [], advanceBaseline = false }: FindOptions = {}): RefProblems {
  const now = listRefs(directory)
  if (!now) {
    if (advanceBaseline) throw new Error('Cannot verify Git refs before primary review.')
    return { moved: [], worktrees: [] }
  }
  const ledger = ledgerLast(directory)
  const allowed = new Set([...excuse, ...(own ? [own] : [])])
  const moved: MovedRef[] = []
  for (const [ref, value] of Object.entries(before.refs)) {
    if (allowed.has(ref) || now[ref] === value || (now[ref] !== undefined && ledger.get(ref) === now[ref])) continue
    moved.push({ ref, before: value, ...(now[ref] ? { after: now[ref] } : {}) })
  }
  const nowNames = new Set(worktreeNames(before.directory))
  const worktrees = before.worktrees.filter((name) => !nowNames.has(name))
  if (advanceBaseline && !moved.length && !worktrees.length) {
    before.refs = now
    before.worktrees = [...nowNames]
  }
  return { moved, worktrees }
}

/** A branch Factory owns (`factory/<epic>` or `factory/<issue>`). Only these may be put back after a run. */
export const isFactoryBranch = (ref: string): boolean => ref.startsWith('refs/heads/factory/')

/**
 * Puts Factory's own moved branches back, leaves every other ref alone, and says for each what happened and which
 * commit it had, so no work is lost.
 */
export function settleMovedRefs(directory: string, problems: RefProblems): string[] {
  const failed = new Set(restoreRefs(directory, problems.moved.filter(({ ref }) => isFactoryBranch(ref))))
  const short = (sha: string | undefined) => sha?.slice(0, 12)
  const lines = describeProblems(problems)
  // describeProblems lists the moved refs first, in order.
  return lines.map((line, index) => {
    const item = problems.moved[index]
    if (!item) return line
    if (!isFactoryBranch(item.ref)) return `${line} left as it is; it was at ${short(item.before)}`
    if (failed.has(item.ref)) return `${line} NOT RESTORED; it was at ${short(item.before)}`
    return `${line} put back${item.after ? `; it had ${short(item.after)}` : ''}`
  })
}

/** Puts the moved refs back at their snapshot values. Returns the refs it could not restore. */
export function restoreRefs(directory: string, moved: readonly MovedRef[]): string[] {
  const failed: string[] = []
  for (const { ref, before, after } of moved) {
    const result = runGit(directory, after ? ['update-ref', ref, before, after] : ['update-ref', ref, before])
    if (!result.ok) failed.push(ref)
    else noteRefMove(directory, ref)
  }
  return failed
}

/** Report lines such as `refs/heads/main (moved)`, for the tamper event. */
export function describeProblems({ moved, worktrees }: RefProblems): string[] {
  return [...moved.map((item) => `${item.ref} (${item.after ? 'moved' : 'deleted'})`), ...worktrees.map((name) => `worktrees/${name} (deleted)`)]
}
