export interface GitResult {
    ok: boolean;
    stdout: string;
    stderr: string;
}
export declare function runGit(cwd: string, args: string[], { timeout }?: {
    timeout?: number;
}): GitResult;
export declare function mustGit(cwd: string, args: string[], options?: {
    timeout?: number;
}): string;
export declare const epicBranch: (epic: string) => string;
export declare const childBranch: (issue: string) => string;
export declare function checkRefName(branch: string): void;
export declare function revParse(cwd: string, ref: string): string | undefined;
export declare function worktreeRoot(toplevel: string): string;
/** Branches checked out in any worktree of this repository. */
export declare function checkedOutBranches(cwd: string): string[];
export declare function assertOwned(cwd: string, path: string, branch?: string): void;
export declare function assertOwnedTip(cwd: string, path: string, branch: string | undefined, tip: string): void;
export declare function addWorktree(cwd: string, path: string, branch: string, start: string): void;
export declare function removeWorktree(cwd: string, path: string, branch?: string, deleteBranch?: boolean, expected?: string): void;
/** Commits everything in a child worktree, finishing a merge in progress. Returns the new HEAD. */
export declare function commitAll(worktree: string, message: string): string;
export interface ChangedFile {
    status: string;
    path: string;
}
/** Files the child changed since it forked from `base` (three-dot diff). */
export declare function changedFiles(cwd: string, base: string, head: string): ChangedFile[];
/** Resets the epic's integration worktree to `tip`, creating it on first use. Ignored files such as dependencies stay. */
export declare function resetIntegration(cwd: string, path: string, tip: string): void;
/** Retain an unusable integration checkout; start the next attempt in a new detached worktree. */
export declare function prepareIntegration(cwd: string, path: string, tip: string, retain: (path: string, error: unknown) => void, expected?: string): string;
export interface MergeAttempt {
    ok: boolean;
    conflicts: string[];
    output: string;
}
export declare function mergeInto(path: string, head: string, message: string): MergeAttempt;
/** Moves a branch only if it still points at `expected`. */
export declare function moveBranch(cwd: string, branch: string, next: string, expected: string): boolean;
export declare function globToRegExp(glob: string): RegExp;
export declare function matchesAny(path: string, globs: readonly string[]): boolean;
/** Conservative overlap test for two claim lists: true when either could touch a file the other claims. */
export declare function claimsOverlap(left: readonly string[], right: readonly string[]): boolean;
export declare const isTestFile: (path: string) => boolean;
