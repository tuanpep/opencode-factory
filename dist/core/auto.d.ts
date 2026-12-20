import { type SwarmPlan } from './beads.ts';
import { type BeadsIssue, type Clock } from './types.ts';
import { type AutoState, type AutoBeads, type AutoDeps } from './auto/epic-state.ts';
export { realAutoBeads, MAX_HOLD_RETRIES, tickBackoffSeconds, readAutoState, readAutoStates, autoManagedIssues, parseClaims, openBlockers, describeBlockers, commandNotFound, setupWarning, shipPromise, isPassingFailure, isApprovalHold, describeAuto, autoReleaseCommand, type ChildState, type HoldKind, type AutoState, type ShipFix, type BaseSync, type AutoBeads, type Log, type PhaseRunner, type AutoDeps, type Blocker, } from './auto/epic-state.ts';
export { type TickResult, } from './auto/schedule.ts';
export { pullRequestBody, shipAuto, syncWithBase, epicShippingPending, continueEpicAutoAfterBuild, type ShipAutoOptions, type ContinueEpicAutoOptions, } from './auto/ship-watch.ts';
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
