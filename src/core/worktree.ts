import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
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

export function addWorktree(cwd: string, path: string, branch: string, start: string): void {
  mkdirSync(dirname(path), { recursive: true })
  if (existsSync(path)) throw new Error(`${path} already exists; remove it or release the child.`)
  if (revParse(cwd, `refs/heads/${branch}`)) mustGit(cwd, ['worktree', 'add', path, branch])
  else mustGit(cwd, ['worktree', 'add', '-b', branch, path, start])
}

export function removeWorktree(cwd: string, path: string, branch?: string): void {
  if (existsSync(path) && !runGit(cwd, ['worktree', 'remove', '--force', path]).ok) rmSync(path, { recursive: true, force: true })
  runGit(cwd, ['worktree', 'prune'])
  if (branch) runGit(cwd, ['branch', '-D', branch])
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
    mkdirSync(dirname(path), { recursive: true })
    runGit(cwd, ['worktree', 'prune'])
    mustGit(cwd, ['worktree', 'add', '--detach', path, tip])
    return
  }
  if (revParse(path, 'MERGE_HEAD')) runGit(path, ['merge', '--abort'])
  mustGit(path, ['checkout', '--detach', '--force', tip])
  mustGit(path, ['clean', '-fdq'])
}

export interface MergeAttempt {
  ok: boolean
  conflicts: string[]
  output: string
}

export function mergeInto(path: string, head: string, message: string): MergeAttempt {
  const result = runGit(path, ['merge', '--no-ff', '--no-edit', '-m', message, head])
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
