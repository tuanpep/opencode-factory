import { isTestFile, matchesAny, runGit } from '../worktree.js';
import { isTestGuardFile, testGuardFindings } from '../test-guard.js';
/**
 * The reasons a child's change waits for a person before it merges: it touches guarded paths, deletes tests, or
 * changes files outside the paths its issue claims. Empty when the change passes every guard.
 */
export function guardReasons(changed, guardedPaths, claims, findings = []) {
    const guarded = changed.filter((file) => matchesAny(file.path, guardedPaths)).map((file) => file.path);
    const deletedTests = changed.filter((file) => file.status.startsWith('D') && isTestFile(file.path)).map((file) => file.path);
    const weak = [...new Set(findings.filter((finding) => finding.rule !== 'snapshot').map((finding) => `${finding.file}: ${finding.rule}`))];
    const outside = claims.length ? changed.filter((file) => !matchesAny(file.path, claims)).map((file) => file.path) : [];
    return [
        guarded.length ? `changes guarded paths (${guarded.slice(0, 8).join(', ')})` : '',
        deletedTests.length ? `deletes tests (${deletedTests.slice(0, 8).join(', ')})` : '',
        weak.length ? `weakens tests (${weak.slice(0, 8).join(', ')})` : '',
        outside.length ? `changes files outside its claim (${outside.slice(0, 8).join(', ')})` : '',
    ].filter(Boolean);
}
/** The changed files that match a hard guard: they hold for a person even under autoApprove. */
export function hardGuardHits(changed, hardGuardedPaths) {
    return changed.filter((file) => matchesAny(file.path, hardGuardedPaths)).map((file) => file.path);
}
/** The hold reason for hard-guard hits, or '' when there are none. */
export function hardGuardReason(hits) {
    return hits.length ? `hard guard: changes ${hits.slice(0, 8).join(', ')} (CI, Factory config or state; autoApprove does not merge these)` : '';
}
/**
 * Test-weakening findings in the child's diff: fewer assertions, added skips, lowered coverage thresholds, and snapshots
 * rewritten with no source change. Only the test, snapshot, and coverage-config files are diffed.
 */
export function weakeningFindings(cwd, base, head, changed) {
    const files = changed.filter((file) => isTestGuardFile(file.path)).map((file) => file.path);
    if (!files.length)
        return [];
    const diff = runGit(cwd, ['diff', '--unified=0', '--no-renames', '--no-color', `${base}...${head}`, '--', ...files]);
    if (!diff.ok)
        return [];
    return testGuardFindings(diff.stdout, { sourceChanged: changed.some((file) => !isTestGuardFile(file.path)) });
}
