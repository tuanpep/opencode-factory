import { type SwarmPlan } from './beads.ts';
import { type FactoryConfig } from './config.ts';
import { type RunPhaseOptions } from './runner.ts';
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
    /** Why the child waits for a person; `factory auto release` clears it. */
    hold?: string;
    /** approval: a decision autoApprove makes on its own; failure: something only a fix can move. */
    holdKind?: HoldKind;
    /** A person allowed its guarded or out-of-claim changes to merge. */
    released?: boolean;
    /** Times full auto put it back to building after it left for planning, triage, or intake. */
    autoReturns?: number;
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
}
export interface AutoBeads extends BeadsClient {
    children(directory: string, epic: string): MaybePromise<BeadsIssue[]>;
    ready(directory: string, epic: string): MaybePromise<BeadsIssue[]>;
    claimAs(directory: string, key: string, actor: string): MaybePromise<void>;
    swarm(directory: string, epic: string): MaybePromise<SwarmPlan>;
    reopen(directory: string, key: string, reason: string): MaybePromise<void>;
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
}
export declare function readAutoState(directory: string, epic: string): AutoState | undefined;
export declare function readAutoStates(directory: string): AutoState[];
/** Issues an unfinished epic run owns; the plain daemon leaves them alone. */
export declare function autoManagedIssues(directory: string): Set<string>;
/** Paths a child issue claims, from `Files:` (or `Paths:`) lines, inline or as a bullet list after the label. */
export declare function parseClaims(text: unknown): string[];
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
export interface StartOptions extends AutoDeps {
    approvedBy: string;
}
export declare function startEpic(directory: string, epic: string, { approvedBy, ...deps }: StartOptions): Promise<AutoState>;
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
export declare function describeAuto(state: AutoState, finished?: boolean): string;
export declare function releaseChild(directory: string, epic: string, issueID: string, { by, beads, now }?: {
    by?: string;
    beads?: AutoBeads;
    now?: Clock;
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
