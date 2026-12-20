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
