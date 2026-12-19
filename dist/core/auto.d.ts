import { type NewChild, type SwarmPlan } from './beads.ts';
import { type FactoryConfig, type ShipConfig } from './config.ts';
import { type RunSlots } from './slots.ts';
import { type RunPhaseOptions } from './runner.ts';
import { type Gh, type GitNet, type ShipState } from './ship.ts';
import { runCommand } from './stations.ts';
import { type BeadsClient, type BeadsIssue, type Clock, type MaybePromise, type RunRecord } from './types.ts';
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
    /** approval: a decision autoApprove makes on its own; failure: something only a fix can move. */
    holdKind?: HoldKind;
    /** The commit a guard hold stopped (guarded paths, deleted tests, edits outside the claim). */
    guardHead?: string;
    /** The commit a person allowed to merge past the guards; a later build is checked again. */
    releasedHead?: string;
    /** Before releasedHead: a person allowed its guarded changes. Honoured for the current build only. */
    released?: boolean;
    /** Times full auto put it back to building after it left for planning, triage, or intake. */
    autoReturns?: number;
    /** The hold came from a passing failure (Beads busy, a git lock, a setup download): Factory retries it itself. */
    holdRetry?: boolean;
    /** When the current hold began. */
    heldAt?: string;
    /** Retryable holds Factory has cleared by itself for this child. */
    holdRetries?: number;
}
export type HoldKind = 'approval' | 'failure';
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
    /** The open children the person approved; a child added later needs a new approval. */
    planned: string[];
    children: Record<string, ChildState>;
    /** The pull request Factory opened for the finished epic, when the committed config ships it. */
    ship?: ShipState;
    /** The fix round in progress: the child that fixes the pull request, and for a conflict the base commit it merges. */
    shipFix?: ShipFix;
}
export interface ShipFix {
    issue: string;
    kind: 'checks' | 'conflict' | 'base-check';
    round: number;
    /** The pull request's base branch, fetched; a conflict fix starts with it merged into the child's worktree. */
    baseCommit?: string;
}
/** What bringing the epic branch up to date with the pull request's base found. */
export type BaseSync = {
    kind: 'current';
    base: string;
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
    reopen(directory: string, key: string, reason: string): MaybePromise<void>;
    /** Creates a task under the epic and returns its id: the child a ship fix round builds. Without it, rounds wait for a person. */
    create?(directory: string, input: NewChild): MaybePromise<string>;
}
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
}
/** Retryable holds Factory clears by itself per child, waiting 1, 2, then 4 minutes, before a person must look. */
export declare const MAX_HOLD_RETRIES = 3;
/** The wait after `failures` failed scheduler passes in a row: the interval doubling, at most 5 minutes. */
export declare const tickBackoffSeconds: (intervalSeconds: number, failures: number) => number;
export declare function readAutoState(directory: string, epic: string): AutoState | undefined;
export declare function readAutoStates(directory: string): AutoState[];
/** Issues an unfinished epic run owns; the plain daemon leaves them alone. */
export declare function autoManagedIssues(directory: string): Set<string>;
/** Paths a child issue claims, from `Files:` (or `Paths:`) lines, inline or as a bullet list after the label. */
export declare function parseClaims(text: unknown): string[];
export interface Blocker {
    id: string;
    title: string;
    status: string;
}
/** Open issues that block this one through a Beads `blocks` dependency, as `bd show --json` lists them. */
export declare function openBlockers(issue: BeadsIssue | undefined): Blocker[];
export declare const describeBlockers: (issue: string, blockers: Blocker[]) => string;
/** A missing program: the shell's exit 127, or a spawn that found no executable. */
export declare const commandNotFound: (result: {
    exit: number | null;
    error?: string | undefined;
}) => boolean;
export interface EpicPreview {
    epic: BeadsIssue;
    swarm: SwarmPlan;
    children: BeadsIssue[];
    problems: string[];
    text: string;
    /** `autoApprove` in the committed config: the plan starts without a person. */
    autoApprove: boolean;
}
/** Who approved the plan when the committed config approves it. */
export declare const CONFIG_APPROVER = "factory auto (autoApprove in the committed Factory config)";
export declare function previewEpic(directory: string, epic: string, deps?: AutoDeps): Promise<EpicPreview>;
/** Why `integrate` without `setup` fails: the merge check runs in a worktree with nothing installed. */
export declare function setupWarning(config: Pick<FactoryConfig, 'path' | 'integrate'>, integration: string): string;
/** What approving the plan lets Factory do once every child lands, in the plan text the person approves. */
export declare function shipPromise(ship: ShipConfig, branch: string, base: string): string;
export interface StartOptions extends AutoDeps {
    approvedBy: string;
}
export declare function startEpic(directory: string, epic: string, { approvedBy, ...deps }: StartOptions): Promise<AutoState>;
/** True when a hold's cause is worth retrying without a person. */
export declare const isPassingFailure: (text: string) => boolean;
/** A hold autoApprove decides by itself: an approval, a guard, or a child that left building. */
export declare function isApprovalHold(child: ChildState): boolean;
export interface TickResult {
    finished: boolean;
    waiting: boolean;
    started: string[];
}
export interface AutoRunOptions extends AutoDeps {
    intervalSeconds?: number;
    signal?: AbortSignal;
}
export interface AutoSummary {
    state: AutoState;
    finished: boolean;
    text: string;
}
export declare function runAuto(directory: string, epic: string, { intervalSeconds, signal, ...deps }?: AutoRunOptions): Promise<AutoSummary>;
export interface ShipAutoOptions extends AutoDeps {
    intervalSeconds?: number;
    signal?: AbortSignal | undefined;
    /** Keep reading the pull request while auto-merge is on, up to the config's watchMinutes. Default true. */
    watch?: boolean;
}
/** The pull request body: the epic, each child and the commit it landed as, and the check that gated every merge. */
export declare function pullRequestBody(state: AutoState, config: FactoryConfig): string;
/**
 * Ships a finished epic: pushes its branch, opens the pull request, turns on auto-merge when the committed config asks
 * and the gate allows, then watches it while auto-merge is on. When the pull request merges, the epic closes in
 * Beads. Safe to run again: each step picks up where the last one stopped.
 */
export declare function shipAuto(directory: string, epic: string, { intervalSeconds, signal, watch, ...deps }?: ShipAutoOptions): Promise<{
    ship: ShipState | undefined;
    text: string;
    fixing?: boolean;
}>;
interface SyncDeps {
    directory: string;
    toplevel: string;
    state: AutoState;
    config: FactoryConfig;
    git: GitNet;
    runCommand: typeof runCommand;
    now: Clock;
    log: Log;
}
/**
 * Brings the epic branch up to date with the pull request's base before a push: fetch the base, and when the epic
 * branch lacks it, merge it in the integration worktree, run `setup` and `integrate` on the result, and move the epic
 * branch with compare-and-swap. A clean merge that passes ships without an agent; a conflict or a failing check goes
 * to a fix round. Factory never pushes or moves the base itself.
 */
export declare function syncWithBase({ directory, toplevel, state, config, git, runCommand: run, now, log }: SyncDeps): Promise<BaseSync>;
export interface ContinueEpicAutoOptions extends AutoDeps {
    intervalSeconds?: number;
    signal?: AbortSignal;
    watch?: boolean;
    log?: (line: string) => void;
}
/** True when the epic build finished but push, pull request, or auto-merge is still in progress. */
export declare function epicShippingPending(state: AutoState | undefined, config: FactoryConfig): boolean;
/**
 * After every child lands, `factory auto` ships when the committed config asks. Rerunning it resumes shipping.
 * Returns a summary when the build is done; undefined when the build loop should run.
 */
export declare function continueEpicAutoAfterBuild(directory: string, epic: string, { intervalSeconds, signal, watch, log, ...deps }?: ContinueEpicAutoOptions): Promise<string | undefined>;
export declare function describeAuto(state: AutoState, finished?: boolean, blockers?: Blocker[]): string;
/** CLI form for clearing a held child under epic automation. */
export declare const autoReleaseCommand: (epic: string, issue: string) => string;
export declare function releaseChild(directory: string, epic: string, issueID: string, { by, beads, now, resume, env }?: {
    by?: string;
    beads?: AutoBeads;
    now?: Clock;
    resume?: boolean;
    env?: NodeJS.ProcessEnv;
}): Promise<string>;
/** True while an automation process holds the epic's lock. */
export declare function autoRunning(directory: string, epic: string): boolean;
export declare const autoLogPath: (directory: string, epic: string) => string;
export declare function spawnAutoDetached(directory: string, epic: string, env?: NodeJS.ProcessEnv): {
    pid: number | undefined;
    log: string;
};
export declare function requestAutoStop(directory: string, epic: string): string;
export declare function sendBackWithNote(directory: string, issueID: string, note: string, { by, beads }?: {
    by?: string;
    beads?: AutoBeads;
}): Promise<string>;
export {};
