import { type ChangedFile } from '../worktree.ts';
/**
 * The reasons a child's change waits for a person before it merges: it touches guarded paths, deletes tests, or
 * changes files outside the paths its issue claims. Empty when the change passes every guard.
 */
export declare function guardReasons(changed: ChangedFile[], guardedPaths: string[], claims: string[]): string[];
