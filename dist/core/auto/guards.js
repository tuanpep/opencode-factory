import { isTestFile, matchesAny } from '../worktree.js';
/**
 * The reasons a child's change waits for a person before it merges: it touches guarded paths, deletes tests, or
 * changes files outside the paths its issue claims. Empty when the change passes every guard.
 */
export function guardReasons(changed, guardedPaths, claims) {
    const guarded = changed.filter((file) => matchesAny(file.path, guardedPaths)).map((file) => file.path);
    const deletedTests = changed.filter((file) => file.status.startsWith('D') && isTestFile(file.path)).map((file) => file.path);
    const outside = claims.length ? changed.filter((file) => !matchesAny(file.path, claims)).map((file) => file.path) : [];
    return [
        guarded.length ? `changes guarded paths (${guarded.slice(0, 8).join(', ')})` : '',
        deletedTests.length ? `deletes tests (${deletedTests.slice(0, 8).join(', ')})` : '',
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
