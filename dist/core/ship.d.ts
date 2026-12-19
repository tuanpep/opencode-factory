import type { MergeMethod, ShipConfig } from './config.ts';
import { type Clock } from './types.ts';
export type ShipStatus = 'open' | 'auto-merge' | 'waiting' | 'merged' | 'closed' | 'failed';
export type CheckState = 'none' | 'pending' | 'passing' | 'failing';
export interface ShipState {
    /** open: a person merges it; auto-merge: GitHub merges it when checks pass; waiting: it needs a person. */
    status: ShipStatus;
    remote: string;
    branch: string;
    /** The branch the pull request merges into. */
    base: string;
    /** The epic branch commit last pushed. */
    pushed?: string;
    pr?: {
        number: number;
        url: string;
    };
    /** The method auto-merge was turned on with. */
    autoMerge?: MergeMethod;
    checks?: CheckState;
    /** Why it waits or failed, in one or two sentences. */
    note?: string;
    updatedAt: string;
    mergedAt?: string;
    mergeCommit?: string;
}
export interface GhResult {
    exit: number | null;
    stdout: string;
    stderr: string;
}
/** Runs `gh` with arguments, never through a shell. Tests pass a fake. */
export type Gh = (args: string[], options: {
    cwd: string;
}) => Promise<GhResult>;
/** Runs `git` with arguments for the network steps (push, delete), with prompts off. Tests may pass a fake. */
export type GitNet = (args: string[], options: {
    cwd: string;
}) => Promise<GhResult>;
export declare const realGh: Gh;
export declare const realGitNet: GitNet;
export interface ShipInput {
    directory: string;
    toplevel: string;
    epic: string;
    title: string;
    branch: string;
    baseRef: string;
    /** The pull request body. */
    body: string;
    config: ShipConfig;
    previous?: ShipState | undefined;
    gh?: Gh;
    git?: GitNet;
    now?: Clock;
}
export declare const shipDone: (ship: ShipState | undefined) => boolean;
/**
 * Brings the epic's pull request one step forward and returns its new state: push the epic branch if it moved, open
 * the pull request if there is none, turn on auto-merge if the config asks and the gate allows, then read where it
 * stands. Every step is safe to repeat.
 */
export declare function shipEpic(input: ShipInput): Promise<ShipState>;
/** Reads the pull request and records what changed. On merge, cleans up the epic branch if the config says so. */
export declare function refreshShip(input: ShipInput): Promise<ShipState>;
/** The combined state of a pull request's checks, from `statusCheckRollup`. */
export declare function checkState(rollup: unknown): CheckState;
/**
 * True when the base branch requires status checks, through a ruleset or classic branch protection. Without one,
 * `gh pr merge --auto` merges a clean pull request at once, so auto-merge would skip CI.
 */
export declare function requiresChecks(gh: Gh, cwd: string, base: string): Promise<{
    required: boolean;
    error?: string;
}>;
/** One line on where the pull request stands. */
export declare function describeShip(ship: ShipState, epic?: string): string;
