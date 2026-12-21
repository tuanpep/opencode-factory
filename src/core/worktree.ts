import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, relative } from 'node:path'
import { tryGit } from './git.ts'
import { noteRefMove } from './refs.ts'

// Git plumbing for epic automation: one worktree per child, a reusable integration worktree per epic, and a
// compare-and-swap move of the epic branch. Nothing here touches the main checkout's files or branch.

export interface GitResult {
  ok: boolean
  stdout: string
  stderr: string
}

export function runGit(cwd: string, args: string[], { timeout = 120000 }: { timeout?: number } = {}): GitResult {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', timeout, windowsHide: true })
  return { ok: !result.error && result.status === 0, stdout: result.stdout ?? '', stderr: `${result.stderr ?? ''}${result.error ? result.error.message : ''}` }
}

export function mustGit(cwd: string, args: string[], options?: { timeout?: number }): string {
  const result = runGit(cwd, args, options)
  if (!result.ok) throw new Error(`git ${args.join(' ')} failed: ${(result.stderr || result.stdout).trim().slice(-600)}`)
  return result.stdout
}

export const epicBranch = (epic: string) => `factory/${epic}`
export const childBranch = (issue: string) => `factory-work/${issue}`

export function checkRefName(branch: string): void {
  if (!runGit('.', ['check-ref-format', '--branch', branch]).ok) throw new Error(`${branch} is not a valid Git branch name.`)
}

export function revParse(cwd: string, ref: string): string | undefined {
  return tryGit(cwd, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { timeout: 10000 })?.trim() || undefined
}

// Worktrees live beside the checkout, never inside it, so the project's own globs and tools never see them.
export function worktreeRoot(toplevel: string): string {
  return join(dirname(toplevel), `${basename(toplevel)}-factory`)
}

/** Branches checked out in any worktree of this repository. */
export function checkedOutBranches(cwd: string): string[] {
  return mustGit(cwd, ['worktree', 'list', '--porcelain'])
    .split('\n')
    .filter((line) => line.startsWith('branch '))
    .map((line) => line.slice('branch refs/heads/'.length).trim())
}

function prepareLocation(cwd: string, path: string): void {
  const root = worktreeRoot(cwd)
  if (dirname(path) !== root) throw new Error(`Unexpected Factory worktree path: ${path}`)
  mkdirSync(root, { recursive: true })
  if (relative(join(realpathSync(dirname(root)), basename(root)), realpathSync(root))) throw new Error(`Unexpected worktree root: ${root}`)
}

// Git removes this private marker with the registration. A checkout substituted at the same path lacks it.
function marker(path: string): string {
  return join(mustGit(path, ['rev-parse', '--absolute-git-dir']).trim(), 'factory-owner')
}

export function assertOwned(cwd: string, path: string, branch?: string): void {
  prepareLocation(cwd, path)
  const owner = marker(path)
  const common = mustGit(cwd, ['rev-parse', '--path-format=absolute', '--git-common-dir']).trim()
  if (relative(path, realpathSync(path)) || relative(join(common, 'worktrees'), dirname(dirname(owner))) || !existsSync(owner)
    || readFileSync(owner, 'utf8') !== JSON.stringify([path, branch])) throw new Error(`Cannot verify Factory ownership of ${path}; retained.`)
  const entry = mustGit(cwd, ['worktree', 'list', '--porcelain', '-z']).split('\0\0').find((row) => {
    const registered = row.split('\0')[0]?.slice('worktree '.length)
    return registered && !relative(registered, path)
  })?.split('\0')
  const head = runGit(path, ['symbolic-ref', '--quiet', 'HEAD'])
  if (!entry?.includes(branch ? `branch refs/heads/${branch}` : 'detached')
    || (branch ? !head.ok || head.stdout.trim() !== `refs/heads/${branch}` : head.ok)) throw new Error(`Wrong or unregistered worktree branch at ${path}; retained.`)
  if (entry.some((line) => line.startsWith('locked'))) throw new Error(`Worktree locked at ${path}; retained.`)
}

export function assertOwnedTip(cwd: string, path: string, branch: string | undefined, tip: string): void {
  assertOwned(cwd, path, branch)
  if (revParse(path, 'HEAD') !== tip || (branch && revParse(cwd, `refs/heads/${branch}`) !== tip)) {
    throw new Error(`Worktree tip changed at ${path}; retained.`)
  }
}

function requireClean(path: string): void {
  if (mustGit(path, ['status', '--porcelain', '--untracked-files=normal']).trim()) throw new Error(`Modified worktree retained at ${path}.`)
}

export function addWorktree(cwd: string, path: string, branch: string, start: string): void {
  prepareLocation(cwd, path)
  if (existsSync(path)) throw new Error(`${path} already exists; remove it or release the child.`)
  if (revParse(cwd, `refs/heads/${branch}`)) mustGit(cwd, ['worktree', 'add', path, branch])
  else mustGit(cwd, ['worktree', 'add', '-b', branch, path, start])
  writeFileSync(marker(path), JSON.stringify([path, branch]), { flag: 'wx' })
}

export function removeWorktree(cwd: string, path: string, branch?: string, deleteBranch = true, expected?: string): void {
  if (!existsSync(path)) return
  if (expected) assertOwnedTip(cwd, path, branch, expected)
  else assertOwned(cwd, path, branch)
  requireClean(path)
  if (!branch && mustGit(path, ['status', '--porcelain', '--ignored=matching', '--untracked-files=normal']).trim()) {
    throw new Error(`Integration artifacts retained at ${path}.`)
  }
  const head = mustGit(path, ['rev-parse', 'HEAD']).trim()
  mustGit(cwd, ['worktree', 'remove', path])
  if (branch && deleteBranch) mustGit(cwd, ['update-ref', '-d', `refs/heads/${branch}`, head])
}

/** Commits everything in a child worktree, finishing a merge in progress. Returns the new HEAD. */
export function commitAll(worktree: string, message: string): string {
  mustGit(worktree, ['add', '-A'])
  const markers = runGit(worktree, ['grep', '--cached', '-l', '-E', '^(<{7}|>{7})( |$)'])
  if (markers.ok && markers.stdout.trim()) throw new Error(`Unresolved conflict markers in: ${markers.stdout.trim().split('\n').join(', ')}`)
  const merging = revParse(worktree, 'MERGE_HEAD') !== undefined
  const staged = !runGit(worktree, ['diff', '--cached', '--quiet']).ok
  if (merging) mustGit(worktree, ['commit', '--no-edit'])
  else if (staged) mustGit(worktree, ['commit', '-m', message])
  const head = mustGit(worktree, ['rev-parse', 'HEAD']).trim()
  noteRefMove(worktree)
  return head
}

export interface ChangedFile {
  status: string
  path: string
}

/** Files the child changed since it forked from `base` (three-dot diff). */
export function changedFiles(cwd: string, base: string, head: string): ChangedFile[] {
  const parts = mustGit(cwd, ['diff', '--name-status', '--no-renames', '-z', `${base}...${head}`]).split('\0').filter(Boolean)
  const files: ChangedFile[] = []
  for (let index = 0; index + 1 < parts.length; index += 2) files.push({ status: parts[index] ?? '', path: parts[index + 1] ?? '' })
  return files
}

/** Resets the epic's integration worktree to `tip`, creating it on first use. Ignored files such as dependencies stay. */
export function resetIntegration(cwd: string, path: string, tip: string): void {
  if (!existsSync(path)) {
    prepareLocation(cwd, path)
    mustGit(cwd, ['worktree', 'add', '--detach', path, tip])
    writeFileSync(marker(path), JSON.stringify([path, undefined]), { flag: 'wx' })
    return
  }
  assertOwned(cwd, path)
  requireClean(path)
  mustGit(path, ['checkout', '--detach', '--no-overwrite-ignore', tip])
}

/** Retain an unusable integration checkout; start the next attempt in a new detached worktree. */
export function prepareIntegration(cwd: string, path: string, tip: string, retain: (path: string, error: unknown) => void, expected?: string): string {
  try {
    if (existsSync(path)) {
      if (expected) assertOwnedTip(cwd, path, undefined, expected)
      if (mustGit(path, ['status', '--porcelain', '--ignored=matching', '--untracked-files=normal']).trim()) throw new Error(`Integration artifacts or edits retained at ${path}.`)
    }
    resetIntegration(cwd, path, tip)
    return path
  } catch (error) {
    if (!existsSync(path)) throw error
    retain(path, error)
    const fresh = join(worktreeRoot(cwd), `integrate.${randomBytes(6).toString('hex')}`)
    resetIntegration(cwd, fresh, tip)
    return fresh
  }
}

export interface MergeAttempt {
  ok: boolean
  conflicts: string[]
  output: string
}

export function mergeInto(path: string, head: string, message: string): MergeAttempt {
  const result = runGit(path, ['merge', '--no-ff', '--no-edit', '--no-overwrite-ignore', '-m', message, head])
  if (result.ok) return { ok: true, conflicts: [], output: result.stdout }
  const conflicts = runGit(path, ['diff', '--name-only', '--diff-filter=U']).stdout.split('\n').map((line) => line.trim()).filter(Boolean)
  runGit(path, ['merge', '--abort'])
  return { ok: false, conflicts, output: (result.stderr || result.stdout).trim().slice(-1500) }
}

/** Moves a branch only if it still points at `expected`. */
export function moveBranch(cwd: string, branch: string, next: string, expected: string): boolean {
  const moved = runGit(cwd, ['update-ref', `refs/heads/${branch}`, next, expected]).ok
  if (moved) noteRefMove(cwd, `refs/heads/${branch}`)
  return moved
}

// Path globs: `**` crosses folders, `*` and `?` stay inside one. A glob without a slash matches at any depth.
export function globToRegExp(glob: string): RegExp {
  const pattern = glob.replace(/\\/g, '/').replace(/^\.\//, '')
  let source = ''
  for (let index = 0; index < pattern.length; index++) {
    const char = pattern[index] ?? ''
    if (char === '*' && pattern[index + 1] === '*') {
      const slash = pattern[index + 2] === '/'
      source += slash ? '(?:.*/)?' : '.*'
      index += slash ? 2 : 1
    } else if (char === '*') source += '[^/]*'
    else if (char === '?') source += '[^/]'
    else source += char.replace(/[.+^${}()|[\]\\]/g, '\\$&')
  }
  if (pattern.endsWith('/')) source += '.*'
  return new RegExp(pattern.includes('/') ? `^${source}$` : `^(?:.*/)?${source}$`)
}

export function matchesAny(path: string, globs: readonly string[]): boolean {
  return globs.some((glob) => globToRegExp(glob).test(path))
}

const staticPrefix = (glob: string) => glob.replace(/\\/g, '/').replace(/^\.\//, '').split(/[*?]/)[0] ?? ''

/** Conservative overlap test for two claim lists: true when either could touch a file the other claims. */
export function claimsOverlap(left: readonly string[], right: readonly string[]): boolean {
  for (const a of left) {
    for (const b of right) {
      const pa = staticPrefix(a)
      const pb = staticPrefix(b)
      if (!pa || !pb || pa.startsWith(pb) || pb.startsWith(pa)) return true
      if (globToRegExp(a).test(pb) || globToRegExp(b).test(pa)) return true
    }
  }
  return false
}

const TEST_FILE = /(?:^|\/)(?:tests?|__tests__|spec)\/|\.(?:test|spec)\.[a-z0-9]+$|_test\.[a-z0-9]+$/i
export const isTestFile = (path: string) => TEST_FILE.test(path)
