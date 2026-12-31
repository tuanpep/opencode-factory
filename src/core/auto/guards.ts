import type { FactoryConfig } from '../config.ts'
import type { BeadsIssue } from '../types.ts'
import { isTestFile, matchesAny, runGit, type ChangedFile } from '../worktree.ts'
import { isTestGuardFile, testGuardFindings, type TestFinding } from '../test-guard.ts'

/**
 * The reasons a child's change waits for a person before it merges: it touches guarded paths, deletes tests, or
 * changes files outside the paths its issue claims. Empty when the change passes every guard.
 */
export function guardReasons(changed: ChangedFile[], guardedPaths: string[], claims: string[], findings: TestFinding[] = []): string[] {
  const guarded = changed.filter((file) => matchesAny(file.path, guardedPaths)).map((file) => file.path)
  const deletedTests = changed.filter((file) => file.status.startsWith('D') && isTestFile(file.path)).map((file) => file.path)
  const weak = [...new Set(findings.filter((finding) => finding.rule !== 'snapshot').map((finding) => `${finding.file}: ${finding.rule}`))]
  const outside = claims.length ? changed.filter((file) => !matchesAny(file.path, claims)).map((file) => file.path) : []
  return [
    guarded.length ? `changes guarded paths (${guarded.slice(0, 8).join(', ')})` : '',
    deletedTests.length ? `deletes tests (${deletedTests.slice(0, 8).join(', ')})` : '',
    weak.length ? `weakens tests (${weak.slice(0, 8).join(', ')})` : '',
    outside.length ? `changes files outside its claim (${outside.slice(0, 8).join(', ')})` : '',
  ].filter(Boolean)
}

/** The changed files that match a hard guard: they hold for a person even under autoApprove. */
export function hardGuardHits(changed: ChangedFile[], hardGuardedPaths: string[]): string[] {
  return changed.filter((file) => matchesAny(file.path, hardGuardedPaths)).map((file) => file.path)
}

/** The hold reason for hard-guard hits, or '' when there are none. */
export function hardGuardReason(hits: string[]): string {
  return hits.length ? `hard guard: changes ${hits.slice(0, 8).join(', ')} (CI, Factory config or state; autoApprove does not merge these)` : ''
}

/**
 * Test-weakening findings in the child's diff: fewer assertions, added skips, lowered coverage thresholds, and snapshots
 * rewritten with no source change. Only the test, snapshot, and coverage-config files are diffed.
 */
export function weakeningFindings(cwd: string, base: string, head: string, changed: ChangedFile[]): TestFinding[] {
  const files = changed.filter((file) => isTestGuardFile(file.path)).map((file) => file.path)
  if (!files.length) return []
  const diff = runGit(cwd, ['diff', '--unified=0', '--no-renames', '--no-color', `${base}...${head}`, '--', ...files])
  if (!diff.ok) return []
  return testGuardFindings(diff.stdout, { sourceChanged: changed.some((file) => !isTestGuardFile(file.path)) })
}

// Files whose small changes can still do a lot: what gets installed or run, schemas, and access control.
const RISKY_FILE = /(?:^|\/)(?:package\.json|\.npmrc|pyproject\.toml|setup\.(?:py|cfg)|requirements[^/]*\.txt|Cargo\.toml|build\.rs|go\.mod|Gemfile|pom\.xml|build\.gradle[^/]*|Makefile|Dockerfile[^/]*|docker-compose[^/]*|\.env[^/]*|\.gitmodules)$|\.(?:sql|sh|bash|ps1|tf)$/i
const RISKY_NAME = /auth|login|session|token|secret|credential|password|crypt|permission|security|payment|billing|migrat/i
export const DOC_FILE = /\.(?:md|mdx|txt|rst|adoc)$/i
const REVIEW_MAX_FILES = 5
const REVIEW_MAX_LINES = 200

/**
 * Why a child's committed change still needs an independent review under `review: "risky"`. Empty means it may land
 * once `integrate` passes. Anything this cannot read counts as a reason.
 */
export function reviewReasons(cwd: string, base: string, head: string, changed: ChangedFile[], issue: BeadsIssue, config: Pick<FactoryConfig, 'guardedPaths' | 'hardGuardedPaths' | 'qualification'>, claims: string[]): string[] {
  const diff = (...args: string[]) => runGit(cwd, ['diff', '--no-renames', ...args, `${base}...${head}`])
  const stat = diff('--numstat', '-z')
  const raw = diff('--raw', '-z')
  if (!stat.ok || !raw.ok || !changed.length) return ['its diff is empty or unreadable']
  let lines = 0
  for (const row of stat.stdout.split('\0').filter(Boolean)) {
    const [added, removed, path = ''] = row.split('\t')
    // Git prints "-" for a binary file.
    if (!isTestFile(path)) lines += added === '-' ? Infinity : Number(added) + Number(removed)
  }
  const risky = changed.filter((file) => RISKY_FILE.test(file.path) || RISKY_NAME.test(file.path)).map((file) => file.path)
  const code = changed.some((file) => !DOC_FILE.test(file.path) && !isTestFile(file.path))
  return [
    ...guardReasons(changed, config.guardedPaths, claims, weakeningFindings(cwd, base, head, changed)),
    hardGuardReason(hardGuardHits(changed, config.hardGuardedPaths)),
    issue.issue_type === 'bug' && config.qualification !== 'enforce' ? 'it fixes a bug, and only a review checks the proof unless qualification is "enforce"' : '',
    changed.length > REVIEW_MAX_FILES ? `it changes ${changed.length} files` : '',
    lines > REVIEW_MAX_LINES ? 'it changes more than 200 lines or a binary file' : '',
    risky.length ? `it touches sensitive files (${risky.slice(0, 8).join(', ')})` : '',
    code && !changed.some((file) => isTestFile(file.path) && !file.status.startsWith('D')) ? 'it changes code without changing a test' : '',
    // Symbolic links, submodules, and mode changes.
    raw.stdout.split('\0').some((row) => row.startsWith(':') && !/^:(?:000000 100644|100644 100644|100644 000000|100755 100755) /.test(row)) ? 'it adds a link, submodule, or executable file' : '',
  ].filter(Boolean)
}
