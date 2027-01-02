import type { ShipState } from './ship.ts';
export interface SingleState {
    issue: string;
    title: string;
    /** The worktree the issue builds in, and its branch (factory/<issue>). */
    worktree: string;
    branch: string;
    /** The branch the pull request merges into, and the commit the issue branch was cut from. */
    baseRef: string;
    base: string;
    createdAt: string;
    /** Why a person must look before it ships; cleared by a release or a new build. */
    hold?: string | undefined;
    /** `verify`: the check before review holds it, so no phase runs until a release. */
    holdKind?: 'verify' | undefined;
    /** The commit that passed the `verify` command (as JSON), and when. */
    verified?: {
        head: string;
        command: string;
        at: string;
    } | undefined;
    /** Failed `verify` checks in a row; the building `maxAttempts` bounds them. */
    verifyFailures?: number | undefined;
    /** The commit a guard stopped, and the commit a person released past the guards. */
    guardHead?: string;
    releasedHead?: string;
    /** Hard-guard files a person released: path to the blob ids (or "deleted") that were released. */
    hardReleased?: Record<string, string[]>;
    /** Review approved and landed on the branch: it is pushed and the pull request watches it. */
    landed?: string;
    ship?: ShipState;
}
export declare function readSingleState(directory: string, issue: string): SingleState | undefined;
export declare function saveSingleState(directory: string, state: SingleState): void;
export declare function readSingleStates(directory: string): SingleState[];
/** The worktree a single issue builds in, when it has one and it exists on disk. Without one the issue builds in the main checkout. */
export declare function singleWorkdir(directory: string, issue: string): string | undefined;
