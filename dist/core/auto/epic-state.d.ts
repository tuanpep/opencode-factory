import type { NewChild, SwarmPlan } from '../beads.ts';
import { type FactoryConfig, type ShipConfig } from '../config.ts';
import { type RunSlots } from '../slots.ts';
import { type RunPhaseOptions } from '../runner.ts';
import { type Gh, type GitNet, type ShipState } from '../ship.ts';
import { runCommand } from '../stations.ts';
import { type BeadsClient, type BeadsIssue, type Clock, type MaybePromise, type RunRecord } from '../types.ts';
export interface ChildState {
    issue: string;
    title: string;
    worktree: string;
    branch: string;
    /** The epic branch tip the child was cut from. */
    base: string;
    slot: number;
    claims: string[];
    /** Claims guarded paths, so it builds alone. */
    exclusive: boolean;
    mergeAttempts: number;
    startedAt: string;
    merged?: string;
    dropped?: string;
    /** Why the child waits for a person; `factory auto <epic> --release <issue>` clears it. */
    hold?: string;
    /** Only approval holds can be cleared by autoApprove. */
    holdKind?: HoldKind;
    advisoryRun?: string;
    /** First event log offset for this child after admission. */
    reviewHistoryStart?: number;
    /** First offset after a review-budget release; prior blockers remain in the prompt history. */
    reviewBudgetStart?: number;
    /** The commit a guard hold stopped (guarded paths, deleted tests, edits outside the claim). */
    guardHead?: string;
    /** The commit a person allowed to merge past the guards; a later build is checked again. */
    releasedHead?: string;
    /** The commit that merges without an independent review (`review: "risky"`). */
    reviewSkipped?: string | undefined;
    /** The commit that passed the `verify` command (as JSON), and when. */
    verified?: {
        head: string;
        command: string;
        at: string;
    } | undefined;
    /** Failed `verify` checks in a row; the building `maxAttempts` bounds them. */
    verifyFailures?: number | undefined;
    /** Before releasedHead: a person allowed its guarded changes. Honoured for the current build only. */
    released?: boolean;
    /** A person released an injection-suspect hold; the scheduler does not hold this child for it again. */
    injectionReleased?: boolean;
    /** Times full auto put it back to building after it left for planning, triage, or intake. */
    autoReturns?: number;
    /** A planning session this child is waiting for or running (autoApprove only). */
    planning?: Planning | undefined;
    /** The plan its own planning session wrote. It replaces the plan generated from the issue text. */
    plan?: string | undefined;
    /** Replans asked for by a builder or reviewer that Factory ran itself. One; a release allows the next. */
    replans?: number;
    /** A person released a hold for a missing description; the scheduler does not hold this child for it again. */
    textReleased?: boolean;
    /** The hold came from a passing failure (Beads busy, a git lock, a setup download): Factory retries it itself. */
    holdRetry?: boolean;
    /** When the current hold began. */
    heldAt?: string;
    /** Retryable holds Factory has cleared by itself for this child. */
    holdRetries?: number;
}
export type HoldKind = 'approval' | 'failure' | 'review-budget';
export declare const NO_DESCRIPTION_HOLD = "no description:";
export interface Planning {
    /** The first plan of a child whose issue text is too thin to build from; it is not a replan. */
    first?: boolean;
    /** Why planning runs: what the builder or reviewer reported, or what the issue text is missing. */
    reason: string;
    /** The last reviewer's blockers, if a review had rejected the change. */
    blocking?: unknown;
    /** The plan that proved wrong. */
    previous?: string | undefined;
}
export interface AutoState {
    epic: string;
    title: string;
    branch: string;
    /** The commit and branch the epic branch started from. */
    base: string;
    baseRef: string;
    approvedBy: string;
    approvedAt: string;
    status: 'running' | 'finished';
    integration: string;
    integrationTip?: string;
    /** Retained worktrees needing operator inspection, independent of delivery status. */
    cleanupDebt?: Record<string, string>;
    /** Child IDs admitted to the plan, including config-approved additions and ship fixes. */
    planned: string[];
    /** Approved material scope per child (including any still queued), and shared epic/config scope. */
    approvedScopes?: Record<string, string> | undefined;
    approvedEpicScope?: string | undefined;
    approvedShipping?: string;
    children: Record<string, ChildState>;
    /** The pull request Factory opened for the finished epic, when the committed config ships it. */
    ship?: ShipState;
    /** Hard-guard files a person released into the epic branch: path to the blob ids (or "deleted") that were released. */
    hardReleased?: Record<string, string[]>;
    /** The serial merge queue's checked commit, not yet acknowledged in epic state. */
    mergeIntent?: MergeIntent;
    /** The fix round in progress: the child that fixes the pull request, and for a conflict the base commit it merges. */
    shipFix?: ShipFix;
    /** A create call may have happened. Only an ID received from that call may be confirmed. */
    shipFixIntent?: ShipFixIntent;
}
export interface MergeIntent {
    issue: string;
    oldTip: string;
    newTip: string;
    childHead: string;
    released: [path: string, blob: string][];
    config: string;
    approval?: string;
    epicScope?: string;
    childScope?: string;
}
export declare function issueApprovalScope(issue: BeadsIssue): string;
export declare function matchesShippingPolicy(approved: string | undefined, config: FactoryConfig): boolean;
export declare const epicApprovalScope: (issue: BeadsIssue, config: FactoryConfig, base: string, baseRef: string) => string;
export declare function noteCleanupDebt(state: AutoState, path: string, error: unknown, log: Log): void;
export interface ShipFix {
    issue: string;
    kind: 'checks' | 'conflict' | 'base-check' | 'review';
    round: number;
    /** The pull request's base branch, fetched; a conflict fix starts with it merged into the child's worktree. */
    baseCommit?: string;
}
export interface ShipFixIntent extends Omit<ShipFix, 'issue'> {
    operation: string;
    pushed: string;
    pr: NonNullable<ShipState['pr']>;
    input: NewChild;
    /** Present only after a direct response from the create call was saved. Never inferred from issue text. */
    receipt?: string;
    reviewThreads?: string[];
    note: string;
}
/** What bringing the epic branch up to date with the pull request's base found. */
export type BaseSync = {
    kind: 'current';
    base: string;
    tip: string;
} | {
    kind: 'merged';
    base: string;
    commit: string;
} | {
    kind: 'conflict';
    base: string;
    files: string[];
} | {
    kind: 'check-failed';
    base: string;
    output: string;
} | {
    kind: 'skipped';
    reason: string;
};
export interface AutoBeads extends BeadsClient {
    children(directory: string, epic: string): MaybePromise<BeadsIssue[]>;
    ready(directory: string, epic: string): MaybePromise<BeadsIssue[]>;
    claimAs(directory: string, key: string, actor: string): MaybePromise<void>;
    swarm(directory: string, epic: string): MaybePromise<SwarmPlan>;
    /** Many issues in one read, for the board. Optional: without it, callers fall back to show per issue. */
    showMany?(directory: string, keys: string[]): MaybePromise<Map<string, BeadsIssue>>;
    /** Every issue, closed included, for the open-epic queue. */
    list?(directory: string): MaybePromise<BeadsIssue[]>;
    reopen(directory: string, key: string, reason: string): MaybePromise<void>;
    /** Creates a task under the epic and returns its id: the child a ship fix round builds. Without it, rounds wait for a person. */
    create?(directory: string, input: NewChild): MaybePromise<string>;
    /** Whether a merged epic is fully recorded, for a tracker whose epic can stay open for other work. */
    shipped?(directory: string, epic: string): MaybePromise<boolean>;
}
/** Whether the tracker has recorded that the epic's pull request merged. */
export declare const epicShipped: (beads: AutoBeads, directory: string, epic: string) => Promise<boolean>;
/** The configured tracker, Beads or Linear. */
export declare const realAutoBeads: AutoBeads;
export type Log = (line: string) => void;
export type PhaseRunner = (directory: string, issue: string, options: RunPhaseOptions) => Promise<RunRecord>;
export interface AutoDeps {
    beads?: AutoBeads;
    config?: FactoryConfig;
    runPhase?: PhaseRunner;
    runCommand?: typeof runCommand;
    now?: Clock;
    log?: Log;
    /** `gh` for the ship step; tests pass a fake. */
    gh?: Gh;
    /** `git` for push and branch delete in the ship step; tests may pass a fake. */
    gitNet?: GitNet;
    /** The machine's run slots, shared with every other Factory process; tests pass their own pool. */
    slots?: RunSlots;
    /** Wait before retrying a failed Beads read at startup, doubled each try; tests pass a few milliseconds. */
    readRetryMs?: number;
    /** The commit a new epic branches from, instead of HEAD. over9 passes the fetched base. */
    startAt?: string;
}
export declare const AUTO_AGENT = "factory-auto";
/** Failed scheduler passes in a row, with nothing running, before the run gives up and waits for a person. */
export declare const MAX_TICK_FAILURES = 8;
/** Retryable holds Factory clears by itself per child, waiting 1, 2, then 4 minutes, before a person must look. */
export declare const MAX_HOLD_RETRIES = 3;
/** The wait after `failures` failed scheduler passes in a row: the interval doubling, at most 5 minutes. */
export declare const tickBackoffSeconds: (intervalSeconds: number, failures: number) => number;
/** Seconds a tracker asked Factory to wait, when the error is its rate limit. That is a wait, not a failure. */
export declare const rateLimitWait: (error: unknown) => number | undefined;
/**
 * How much longer to wait between passes over a Linear plan when only running agents can change anything. A finished
 * agent wakes the scheduler at once, so this delays only edits made in Linear. Linear limits requests per hour.
 */
export declare const LINEAR_QUIET_FACTOR = 4;
export declare const autoActor: {
    session: string;
    agent: string;
};
export declare function readAutoState(directory: string, epic: string): AutoState | undefined;
export declare function saveAutoState(directory: string, state: AutoState): void;
export declare function readAutoStates(directory: string): AutoState[];
/** Issues an unfinished epic run owns; the plain daemon leaves them alone. */
export declare function autoManagedIssues(directory: string): Set<string>;
export declare function processAlive(pid: number): boolean;
export declare function lockEpic(directory: string, epic: string): () => void;
/** Paths a child issue claims, from `Files:` (or `Paths:`) lines, inline or as a bullet list after the label. */
export declare function parseClaims(text: unknown): string[];
/**
 * What an issue is missing for an unattended build. Epic children have no planning phase, so this text is the plan.
 * Plain text rules that only warn: they read English headings and can be wrong either way.
 */
export declare function issueGaps(issue: BeadsIssue): string[];
/** Nothing to plan from: under autoApprove such a child waits for a person before any agent runs. */
export declare const lacksDescription: (issue: BeadsIssue) => boolean;
/** The gaps that get a child a planning session before its first build under autoApprove. A missing claim does not. */
export declare const planFirstGaps: (issue: BeadsIssue) => string[];
export declare const isWorkItem: (issue: BeadsIssue) => boolean;
export interface Blocker {
    id: string;
    title: string;
    status: string;
}
/** Open issues that block this one through a Beads `blocks` dependency, as `br show --json` lists them. */
export declare function openBlockers(issue: BeadsIssue | undefined): Blocker[];
export declare const describeBlockers: (issue: string, blockers: Blocker[]) => string;
/** A missing program: the shell's exit 127, or a spawn that found no executable. */
export declare const commandNotFound: (result: {
    exit: number | null;
    error?: string | undefined;
}) => boolean;
/** Retries a Beads read that may fail for a moment (a busy or locked database), as the scheduler does during a run. */
export declare function retryRead<T>(read: () => MaybePromise<T>, delayMs: number, attempts?: number): Promise<T>;
/** Why `integrate` without `setup` fails: the merge check runs in a worktree with nothing installed. */
export declare function setupWarning(config: Pick<FactoryConfig, 'path' | 'integrate'>, integration: string): string;
/** What approving the plan lets Factory do once every child lands, in the plan text the person approves. */
export declare function shipPromise(ship: ShipConfig, branch: string, base: string): string;
export interface Runtime {
    /** The one in-memory copy of the epic's state; every change saves it whole. */
    state: AutoState;
    directory: string;
    toplevel: string;
    epic: string;
    config: FactoryConfig;
    currentConfig?: () => FactoryConfig;
    beads: AutoBeads;
    runPhase: PhaseRunner;
    runCommand: typeof runCommand;
    now: Clock;
    log: Log;
    running: Map<string, Promise<void>>;
    queue: string[];
    merging: Promise<void> | undefined;
    noted: Set<string>;
    wake: () => void;
    slots: RunSlots;
    /** Set by a pass that had work to start but no free machine slot; the epic keeps polling instead of stopping. */
    slotWait: boolean;
    /** Set by a pass that has a run or a hold waiting out a retry backoff; the epic keeps polling for it. */
    retryWait: boolean;
}
export declare function takeSlot(rt: Runtime, issue: string, phase: string): (() => void) | undefined;
export declare function note(rt: Runtime, key: string, line: string): void;
export declare const save: (rt: Runtime) => void;
export declare function hold(rt: Runtime, child: ChildState, reason: string, kind?: HoldKind, { retry }?: {
    retry?: boolean;
}): void;
/** True when a hold's cause is worth retrying without a person. */
export declare const isPassingFailure: (text: string) => boolean;
export declare function clearHold(child: ChildState): void;
/** A retryable hold whose backoff has passed is cleared; one still waiting keeps the epic polling. */
export declare function retryHold(rt: Runtime, child: ChildState): void;
/** A hold autoApprove decides by itself: an approval, a guard, or a child that left building. */
export declare function isApprovalHold(child: ChildState): boolean;
export declare function describeEpicShip(ship: NonNullable<AutoState['ship']>, epic: string): string;
export declare function describeAuto(state: AutoState, finished?: boolean, blockers?: Blocker[]): string;
export declare const releasesPath: (directory: string, epic: string) => string;
export declare function applyReleases(rt: Runtime): void;
/** CLI form for clearing a held child under epic automation. */
export declare const autoReleaseCommand: (epic: string, issue: string) => string;
