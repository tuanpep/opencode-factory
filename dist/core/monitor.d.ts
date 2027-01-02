import { type RunActivity } from './activity.ts';
import { type AutoBeads, type AutoState, type ChildState, type EpicPreview } from './auto.ts';
import { type FactoryConfig } from './config.ts';
import { type ActiveRun } from './runner.ts';
import { type SlotHolder } from './slots.ts';
import { type Approval, type BeadsIssue, type FactoryEvent, type RunRecord } from './types.ts';
export interface MonitorDeps {
    beads?: AutoBeads;
    config?: FactoryConfig;
    now?: () => Date;
}
/** Epic children whose review approval the merge queue settles itself; they are not waiting for a person. */
export declare function mergeQueueIssues(directory: string): Set<string>;
/**
 * Approvals a person must decide: everything except an automated child's review approval, which the merge queue
 * settles, and, under autoApprove, any approval of an issue an automation owns, which Factory decides itself.
 */
export declare function personApprovals(approvals: Approval[], queued: Set<string>, owned?: Set<string>): Approval[];
/** Issues whose approvals Factory decides itself: those an unfinished automation owns, when autoApprove is on. */
export declare function autoDecidedIssues(directory: string, deps?: MonitorDeps): Set<string>;
export interface RunHealth extends ActiveRun {
    idleSeconds: number;
    elapsedSeconds: number;
    stuck: string | undefined;
    /** What the run is doing now, from the session runner and the plugin inside the run. Missing for a `{ command }` runner. */
    activity: RunActivity | undefined;
}
/** The live activity of a run: the runner's stream merged with the plugin's host events. */
export declare function readRunActivity(directory: string, run: string): RunActivity | undefined;
export declare function runHealth(directory: string, deps?: MonitorDeps): RunHealth[];
export interface EpicSummary {
    state: AutoState;
    running: boolean;
    merged: number;
    held: number;
    started: number;
    planned: number;
    /** The state says running, but no process holds the epic. */
    stopped: boolean;
}
export declare function epicSummaries(directory: string): EpicSummary[];
export type ChildStatus = 'merged' | 'canceled' | 'held' | 'building' | 'review' | 'queued' | 'ready' | 'waiting' | 'closed' | 'not approved';
export interface ChildRow {
    id: string;
    title: string;
    wave: number | undefined;
    status: ChildStatus;
    phase: string | undefined;
    deps: string[];
    child: ChildState | undefined;
    run: RunHealth | undefined;
    attempts: number;
}
export interface EpicView {
    epic: string;
    title: string;
    state: AutoState | undefined;
    running: boolean;
    stopped: boolean;
    rows: ChildRow[];
    waves: number;
    preview: EpicPreview | undefined;
    /** Open children the person has not approved yet. */
    unapproved: string[];
    /** Build finished; push or pull request still needs factory auto. */
    shippingPending: boolean;
    problems: string[];
}
export interface OpenEpic {
    id: string;
    title: string;
    priority: number;
    status: string;
    /** Open (not closed) child issues. */
    openChildren: number;
    totalChildren: number;
    /** True once `factory auto` has a state file for the epic. */
    started: boolean;
    running: boolean;
    stopped: boolean;
}
/** Open Beads epics, with child counts and whether Factory has started them. Uses one `list` read of the tracker. */
export declare function collectOpenEpics(directory: string, deps?: MonitorDeps): Promise<OpenEpic[]>;
export declare function collectEpic(directory: string, epic: string, deps?: MonitorDeps): Promise<EpicView>;
export interface IssueView {
    id: string;
    issue: BeadsIssue | undefined;
    phase: string | undefined;
    events: FactoryEvent[];
    runs: RunRecord[];
    approvals: Approval[];
    /** The merge queue will settle this issue's review approval. */
    queued: boolean;
    run: RunHealth | undefined;
    epic: string | undefined;
    child: ChildState | undefined;
    plan: string | undefined;
    diff: string | undefined;
    untracked: string[];
    problems: string[];
}
export declare function collectIssue(directory: string, id: string, deps?: MonitorDeps): Promise<IssueView>;
/** The log file of a run Factory recorded; any other name is refused. */
export declare function runLogPath(directory: string, run: string): string | undefined;
/** True while the run's active record exists in `root`/runs; reads one small file, no git. */
export declare function runIsActive(root: string, run: string): boolean;
export declare function stateSignature(root: string): string;
/** The Factory state folder, or undefined outside a Git checkout. */
export declare function stateRoot(directory: string): string | undefined;
export declare function cachedBeads(base: AutoBeads, ttlMs?: number, now?: () => number): AutoBeads;
/** One run slot held by a live process. */
export interface CapacityHolder extends SlotHolder {
    /** The active run holding it, when the owner names an issue and phase that a run is active in. */
    run: string | undefined;
    issue: string | undefined;
    /** The epic, when an epic automation holds the slot. */
    epic: string | undefined;
}
export interface Capacity {
    slots: {
        /** The limit: `maxRuns` from factory.json, or FACTORY_MAX_RUNS. */
        limit: number;
        /** Live holders in slots 1 to `limit`. */
        used: number;
        holders: CapacityHolder[];
        /** Lock files of processes that have gone; the next run takes them over. */
        stale: SlotHolder[];
    };
    /** Limits from factory.json the console shows next to counts. */
    limits: {
        maxAttempts: number;
        maxMergeAttempts: number;
        fixAttempts: number;
        phaseLimits?: FactoryConfig['phaseLimits'];
    };
    epics: {
        running: number;
        stopped: number;
        total: number;
    };
    daemon: {
        alive: boolean;
        pid: number | undefined;
    };
}
/** How full the machine is: run slots, epics running or stopped, and whether a daemon process is alive. */
export declare function collectCapacity(directory: string, deps?: MonitorDeps & {
    env?: NodeJS.ProcessEnv;
}): Capacity;
