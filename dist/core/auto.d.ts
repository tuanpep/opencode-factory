import { type SwarmPlan } from './beads.ts';
import { type FactoryConfig } from './config.ts';
import { type Gh } from './ship.ts';
import { type BeadsIssue, type Clock } from './types.ts';
import { type AutoState, type AutoBeads, type AutoDeps } from './auto/epic-state.ts';
export { realAutoBeads, MAX_HOLD_RETRIES, tickBackoffSeconds, readAutoState, readAutoStates, autoManagedIssues, parseClaims, openBlockers, describeBlockers, commandNotFound, setupWarning, shipPromise, isPassingFailure, isApprovalHold, describeAuto, autoReleaseCommand, type ChildState, type HoldKind, type AutoState, type ShipFix, type BaseSync, type AutoBeads, type Log, type PhaseRunner, type AutoDeps, type Blocker, } from './auto/epic-state.ts';
export { type TickResult, } from './auto/schedule.ts';
export { pullRequestBody, shipAuto, syncWithBase, epicShippingPending, needsShippingApproval, continueEpicAutoAfterBuild, type ShipAutoOptions, type ContinueEpicAutoOptions, } from './auto/ship-watch.ts';
export interface EpicPreview {
    epic: BeadsIssue;
    swarm: SwarmPlan;
    children: BeadsIssue[];
    problems: string[];
    text: string;
    /** Material inputs a human approval covers, including work not shown in the wave summary. */
    approvalScope: ReturnType<typeof approvalScope>;
    childScopes: Record<string, string>;
    epicScope: string;
    /** `autoApprove` in the committed config: the plan starts without a person. */
    autoApprove: boolean;
}
/** Who approved the plan when the committed config approves it. */
export declare const CONFIG_APPROVER = "factory auto (autoApprove in the committed Factory config)";
export declare function sameEpicPreview(left: EpicPreview, right: EpicPreview): boolean;
export declare function unapprovedEpicChildren(preview: EpicPreview, state: AutoState | undefined): BeadsIssue[];
declare function approvalScope(config: FactoryConfig, head: string, base: string, state: AutoState | undefined, epic: BeadsIssue, swarm: SwarmPlan, children: BeadsIssue[]): {
    config: FactoryConfig;
    head: string;
    base: string;
    existingBase: string | undefined;
    existingBaseRef: string | undefined;
    planned: string[] | undefined;
    epic: {
        id: string;
        title: string | undefined;
        description: string | undefined;
        status: string | undefined;
        labels: string[] | undefined;
        assignee: string | undefined;
        dependencies: unknown;
        deps: unknown;
    };
    swarm: SwarmPlan;
    children: {
        id: string;
        title: string | undefined;
        description: string | undefined;
        status: string | undefined;
        labels: string[] | undefined;
        assignee: string | undefined;
        dependencies: unknown;
        deps: unknown;
    }[];
};
export declare function previewEpic(directory: string, epic: string, deps?: AutoDeps): Promise<EpicPreview>;
export interface StartOptions extends AutoDeps {
    approvedBy: string;
    approvedPreview?: EpicPreview;
}
export declare function startEpic(directory: string, epic: string, { approvedBy, approvedPreview, ...deps }: StartOptions): Promise<AutoState>;
export interface AutoRunOptions extends AutoDeps {
    intervalSeconds?: number;
    /** Passed to shipping: false reads the pull request once instead of watching it. */
    watch?: boolean;
    signal?: AbortSignal;
}
export interface AutoSummary {
    state: AutoState;
    finished: boolean;
    text: string;
}
export declare function runAuto(directory: string, epic: string, { intervalSeconds, signal, ...deps }?: AutoRunOptions): Promise<AutoSummary>;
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
/** True while an operator's `factory auto-stop` stands. */
export declare const autoStopped: (directory: string, epic: string) => boolean;
export declare function setEpicWatch(directory: string, epic: string, minutes: number, now?: number): string;
export declare function observeEpic(directory: string, epic: string, config: FactoryConfig, { now, gh, beads }?: {
    now?: number;
    gh?: Gh;
    beads?: AutoBeads;
}): Promise<boolean>;
