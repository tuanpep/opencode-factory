import type { MergeMethod, ShipConfig } from './config.ts';
import { type Clock } from './types.ts';
export type ShipStatus = 'open' | 'auto-merge' | 'waiting' | 'fixing' | 'merged' | 'closed' | 'failed';
export type CheckState = 'none' | 'pending' | 'passing' | 'failing';
export interface ShipState {
    /**
     * open: a person merges it; auto-merge: GitHub merges it when checks pass; waiting: it needs a person; fixing: full
     * auto sent the epic back to building to fix a failing check or a conflict, and pushes again once the fix lands.
     */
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
    /** The failing checks at the last read, with their details links. */
    failing?: FailingCheck[];
    /** The pull request conflicted with its base at the last read. */
    conflict?: boolean;
    /** The pull request was behind its base at the last read; GitHub merges it only once it is brought up to date. */
    behind?: boolean;
    /**
     * The base merged into the epic branch without a conflict, but `integrate` failed on the result: the output tail.
     * Full auto fixes it in a fix round, like a conflict.
     */
    baseCheck?: string;
    /** A local base sync failed; ancestry alone does not clear it. */
    baseBlocked?: true;
    /** The pull request's head commit at the last read; a fix round runs only when it is the commit Factory pushed. */
    head?: string;
    /** Fix rounds full auto has started for this pull request; `ship.fixAttempts` bounds them. */
    fixRounds?: number;
    /** The issue the last fix round created. */
    fixIssue?: string;
    /** Review thread ids already handled (a fix child took them, or they were flagged); a thread is acted on once. */
    reviewThreads?: string[];
    /** Unresolved review threads last reported while waiting for a person (without autoApprove); reported again only when it changes. */
    reviewWaiting?: number;
    /** Why it waits or failed, in one or two sentences. */
    note?: string;
    updatedAt: string;
    mergedAt?: string;
    mergeCommit?: string;
    /** True until Beads closure is confirmed; absent on historical shipments. */
    closePending?: boolean;
}
export interface FailingCheck {
    name: string;
    url?: string;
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
    /** Local base sync found a conflict or failed a check that GitHub may not know about. */
    mergeBlocked?: boolean;
    /** The exact branch tip verified by the base sync. */
    verifiedTip?: string | undefined;
    gh?: Gh;
    git?: GitNet;
    now?: Clock;
    /**
     * Hard guards: a push is refused when the epic branch's diff against `against` touches `paths` at content no person
     * released (`released` maps a path to the blob ids released into the epic; "deleted" is a released deletion).
     */
    hardGuard?: {
        paths: string[];
        released: Record<string, string[]>;
        against: string;
    };
    /** The commands notes name for a person: the default is epic automation's; a single issue passes its own. */
    hints?: {
        rerun: string;
        release: string;
    };
    /** How long to wait before reading again while GitHub has not worked out whether the pull request merges. */
    settleMs?: number;
    /** Persist the PR before any merge request and the merge before branch cleanup. */
    persist?: (ship: ShipState) => void;
    /** Return the merge observation without recording or cleaning up the branch. */
    deferMerge?: boolean;
}
/** Hard-guard files the epic branch changes against `against` that no person released at their current content. */
export declare function unreleasedHardGuards(toplevel: string, tip: string, guard: NonNullable<ShipInput['hardGuard']>): string[];
export declare const shipDone: (ship: ShipState | undefined) => boolean;
/**
 * Brings the epic's pull request one step forward and returns its new state: push the epic branch if it moved, open
 * the pull request if there is none, turn on auto-merge if the config asks and the gate allows, then read where it
 * stands. Every step is safe to repeat.
 */
export declare function shipEpic(input: ShipInput): Promise<ShipState>;
/** Check the remote request even when the local record never captured it. */
export declare function disarmShip(input: ShipInput, state: ShipState): Promise<ShipState>;
/**
 * Reads the pull request and records what changed. On merge, cleans up the epic branch if the config says so. With
 * `settle`, reads a few more times while GitHub still reports the mergeability of an open pull request as unknown.
 */
export declare function refreshShip(input: ShipInput, settle?: boolean): Promise<ShipState>;
/** The combined state of a pull request's checks, from `statusCheckRollup`. */
export declare function checkState(rollup: unknown): CheckState;
/**
 * True when the pull request needs a fix round: a failing check, a conflict, or a base merge that fails `integrate`,
 * on the commit Factory pushed.
 */
export declare function shipNeedsFix(ship: ShipState | undefined): boolean;
/**
 * The tail of the failed steps' logs for failing GitHub Actions checks, through `gh run view --log-failed`, at most
 * `max` characters. Checks from other CI systems have no log here; their names and links still reach the fix.
 */
export declare function failedCheckLogs(gh: Gh, cwd: string, failing: FailingCheck[], max?: number): Promise<string>;
export interface ReviewThread {
    id: string;
    path?: string;
    line?: number;
    url?: string;
    author: string;
    association: string;
    body: string;
}
export interface ReviewThreads {
    /** Unresolved, current threads a person with write access started: the ones full auto acts on. */
    qualifying: ReviewThread[];
    /** Unresolved, current threads from bots or people without write access: listed, never acted on. */
    others: ReviewThread[];
    error?: string;
}
/**
 * The pull request's unresolved review threads, through `gh api graphql`. A thread counts only when it is unresolved,
 * not outdated, and its first comment is from a human (not a bot) whose association is OWNER, MEMBER, or COLLABORATOR.
 * Only that first comment is read, so a later reply from someone else never reaches a prompt.
 */
export declare function readReviewThreads(gh: Gh, cwd: string, number: number): Promise<ReviewThreads>;
/**
 * True when the base branch requires status checks, through a ruleset or classic branch protection. Without one,
 * `gh pr merge --auto` merges a clean pull request at once, so auto-merge would skip CI.
 */
export declare function requiresChecks(gh: Gh, cwd: string, base: string): Promise<{
    required: boolean;
    error?: string;
}>;
/** One line on where the pull request stands. */
export declare function describeShip(ship: ShipState, epic?: string, rerun?: string): string;
