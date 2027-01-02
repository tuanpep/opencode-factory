export declare const REF_MOVES_LEDGER = "ref-moves.jsonl";
export interface RefSnapshot {
    refs: Record<string, string>;
    packedRefs: string;
    worktrees: string[];
    /** The Git directory the snapshot was taken in, to read the ledger and packed-refs again. */
    directory: string;
}
export interface MovedRef {
    ref: string;
    /** The value before the run. */
    before: string;
    /** The value after, or undefined when the ref was deleted. */
    after?: string;
}
export interface RefProblems {
    moved: MovedRef[];
    /** Worktree metadata directories that vanished. */
    worktrees: string[];
}
/** What every ref looked like before the run. Undefined when Git cannot say (not a repository). */
export declare function snapshotRefs(directory: string): RefSnapshot | undefined;
/** The branch a checkout has, such as `refs/heads/factory/app-1`, or undefined for a detached HEAD. */
export declare function currentBranchRef(workdir: string): string | undefined;
/** The Git directory of this checkout: `<common>/worktrees/<name>` or the common directory. */
export declare function ownGitDir(workdir: string): string | undefined;
export declare function commonGitDir(workdir: string): string | undefined;
/** Records that Factory moved the branch `workdir` has checked out (or `ref`) to its current value. */
export declare function noteRefMove(workdir: string, ref?: string): void;
/**
 * Gives every ref that shares a directory with the run's branch a loose file. The sandbox makes each existing entry of
 * that directory read-only, but a ref that lives only in packed-refs has no entry, so a run could create a loose ref
 * over it. Writing the same value as a loose ref closes that. Returns the refs it wrote.
 */
export declare function looseSiblings(directory: string, branch: string | undefined): string[];
export interface FindOptions {
    /** Compare and start the next interval from this exact read, including authorized moves. */
    advanceBaseline?: boolean;
    /** The run's own branch, `refs/heads/...`. */
    own?: string | undefined;
    /** Other refs allowed to move, such as the branches of other active runs. */
    excuse?: readonly string[];
}
/** The refs that moved or vanished during the run, apart from the ones that may. */
export declare function findMovedRefs(directory: string, before: RefSnapshot, { own, excuse, advanceBaseline }?: FindOptions): RefProblems;
/** A branch Factory owns (`factory/<epic>` or `factory/<issue>`). Only these may be put back after a run. */
export declare const isFactoryBranch: (ref: string) => boolean;
/**
 * Puts Factory's own moved branches back, leaves every other ref alone, and says for each what happened and which
 * commit it had, so no work is lost.
 */
export declare function settleMovedRefs(directory: string, problems: RefProblems): string[];
/** Puts the moved refs back at their snapshot values. Returns the refs it could not restore. */
export declare function restoreRefs(directory: string, moved: readonly MovedRef[]): string[];
/** Report lines such as `refs/heads/main (moved)`, for the tamper event. */
export declare function describeProblems({ moved, worktrees }: RefProblems): string[];
