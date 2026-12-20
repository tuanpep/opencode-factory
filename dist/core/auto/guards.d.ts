import { type ChangedFile } from '../worktree.ts';
/**
 * The reasons a child's change waits for a person before it merges: it touches guarded paths, deletes tests, or
 * changes files outside the paths its issue claims. Empty when the change passes every guard.
 */
export declare function guardReasons(changed: ChangedFile[], guardedPaths: string[], claims: string[]): string[];
/** The changed files that match a hard guard: they hold for a person even under autoApprove. */
export declare function hardGuardHits(changed: ChangedFile[], hardGuardedPaths: string[]): string[];
/** The hold reason for hard-guard hits, or '' when there are none. */
export declare function hardGuardReason(hits: string[]): string;
