import { existsSync, realpathSync } from 'node:fs'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { runGit, worktreeRoot } from './worktree.ts'

// Holdout checks: tests that live outside the repository and every worktree, so the building agent never sees them.
// Factory runs them on each merged result and keeps only pass or fail (and a failure count) in anything an agent reads.

export interface HoldoutConfig {
  command: string[]
  /** As written in factory.json, resolved against the checkout's toplevel. */
  path: string
}

export interface ResolvedHoldout {
  /** The command with `{holdout}` replaced by the absolute path. */
  command: string[]
  path: string
  /** Set for the holdout process only, never for a phase run. */
  env: { FACTORY_HOLDOUT: string }
}

const real = (path: string): string => {
  let current = resolve(path)
  const tail: string[] = []
  // The deepest existing ancestor resolves symlinks; the missing rest is appended unchanged.
  while (!existsSync(current)) {
    const parent = resolve(current, '..')
    if (parent === current) return resolve(path)
    tail.unshift(current.slice(parent.length + 1))
    current = parent
  }
  return resolve(realpathSync(current), ...tail)
}

/** True when `inner` is `outer` or sits under it. */
export const insidePath = (inner: string, outer: string): boolean => {
  const rel = relative(outer, inner)
  return rel === '' || (!rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel))
}

/** The absolute holdout path, or throws when it sits inside the repository or the worktree root (or contains them). */
export function resolveHoldoutPath(holdout: HoldoutConfig, toplevel: string): string {
  const path = real(resolve(toplevel, holdout.path))
  const repository = real(toplevel)
  const worktrees = real(worktreeRoot(toplevel))
  if (insidePath(path, repository)) throw new Error(`holdout.path (${holdout.path}) is inside the repository. Move it outside the checkout so the building agent cannot read it.`)
  if (insidePath(path, worktrees)) throw new Error(`holdout.path (${holdout.path}) is inside the worktree root. Move it outside every Factory worktree.`)
  if (insidePath(repository, path) || insidePath(worktrees, path)) throw new Error(`holdout.path (${holdout.path}) contains the repository or its worktrees. Use a separate directory.`)
  return path
}

export function resolveHoldout(holdout: HoldoutConfig, toplevel: string): ResolvedHoldout {
  const path = resolveHoldoutPath(holdout, toplevel)
  return { command: holdout.command.map((part) => part.replaceAll('{holdout}', path)), path, env: { FACTORY_HOLDOUT: path } }
}

const FAILING_LINE = /^\s*(?:not ok\b|FAIL\b|✖|✗|×)/

/** How many failing checks the output names; at least 1. Names are never kept. */
export function holdoutFailureCount(output: string): number {
  return Math.max(1, output.split('\n').filter((line) => FAILING_LINE.test(line)).length)
}

/** What a review or fix child may read about a failure: the count and nothing from the holdout. */
export const holdoutFinding = (count: number): string => `holdout checks failed (${count}). The holdout tests are hidden from you; make the change correct for its stated behavior, not for the visible tests alone.`

/** The last 20 lines of output, for the auto log only. */
export const holdoutLogTail = (output: string): string => output.trimEnd().split('\n').slice(-20).join('\n')

/**
 * The reason a phase must not start: the workdir sits inside the holdout, or a tracked symlink in it resolves there.
 * Only tracked symlinks are checked; an absolute path typed into the agent's shell is not stopped here.
 */
export function holdoutReach(holdout: HoldoutConfig, toplevel: string, workdir: string): string | undefined {
  const path = resolveHoldoutPath(holdout, toplevel)
  if (insidePath(real(workdir), path)) return 'the working directory is inside the holdout path.'
  const listed = runGit(workdir, ['ls-files', '-s', '-z'])
  if (!listed.ok) return undefined
  for (const entry of listed.stdout.split('\0')) {
    const match = /^120000 \S+ \d\t(.+)$/.exec(entry)
    if (match && insidePath(real(resolve(workdir, match[1] as string)), path)) return `${match[1]} is a symlink into the holdout path.`
  }
  return undefined
}
