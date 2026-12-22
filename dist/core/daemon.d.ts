import { observeEpic } from './auto.ts';
import { type FactoryConfig } from './config.ts';
import { type RunSlots } from './slots.ts';
import { failureCause } from './runner.ts';
import { type Approval, type BeadsClient, type BeadsIssue, type FactoryEvent, type MaybePromise, type Phase, type PhaseKind, type RunRecord } from './types.ts';
export interface Card {
    id: string;
    title: string;
    status: string | undefined;
    phase: Phase;
    labels: string[];
    approvals: Approval[];
    attempts: number;
    lastEvent: FactoryEvent | undefined;
    lastRun: RunRecord | undefined;
}
export interface Board {
    columns: Record<Phase, Card[]>;
    approvals: Approval[];
    problems: {
        id: string;
        error: string;
    }[];
    runs: RunRecord[];
}
export interface CollectOptions {
    /** Limit lastRun to evidence for the current phase entry, except unresolved integrity holds. */
    runScope?: 'issue' | 'phase';
    show?: BeadsClient['show'];
    /** Every card's issue in one read. Used when given, and by default when no `show` is passed either. */
    showMany?: (directory: string, keys: string[]) => MaybePromise<Map<string, BeadsIssue>>;
    events?: FactoryEvent[];
    runs?: RunRecord[];
    nowMs?: number;
}
export declare function collectBoard(directory: string, { show, showMany, runScope, events, runs, nowMs }?: CollectOptions): Promise<Board>;
export type AttentionCause = 'integrity' | 'timeout' | 'interrupted' | 'transient' | 'unknown';
type PrimaryFailure = ReturnType<typeof failureCause>;
type BoardAttentionItem = {
    issue: string;
    phase: Phase;
    attempts: number;
    maxAttempts: number;
} & ({
    reason: 'tampered';
    cause: 'integrity';
    action: 'inspect' | 'inspect-epic';
    evidence: RunRecord;
    retryAt?: never;
} | {
    reason: 'backoff';
    cause: 'interrupted' | 'transient';
    action: 'wait';
    evidence: RunRecord;
    retryAt: string;
} | {
    reason: 'retry-limit';
    cause: PrimaryFailure;
    action: 'retry' | 'inspect-epic';
    evidence: RunRecord | undefined;
    retryAt?: never;
});
/** Use a phase-scoped board for primary evidence and transient deadlines. */
export declare function boardAttention(board: Board, active: ReadonlySet<string>, config: Pick<FactoryConfig, 'maxAttempts' | 'phaseLimits'>, managed: ReadonlySet<string>, nowMs?: number): BoardAttentionItem[];
export declare function runnable(board: Board, config: Pick<FactoryConfig, 'maxAttempts' | 'phaseLimits'>): Card[];
export interface Job {
    phase: Phase;
    promise: Promise<void> | undefined;
}
export interface DaemonOverrides {
    epicWatch?: Parameters<typeof observeEpic>[3];
    config?: FactoryConfig;
    collectBoard?: (directory: string) => Promise<Board>;
    runPhase?: (directory: string, issue: string, options: {
        overrides: {
            config: FactoryConfig;
        };
        runSlot: 'held';
    }) => Promise<RunRecord>;
    slots?: RunSlots;
    /** `gh`, `git`, and Beads for reading the pull requests of single issues that shipped; tests pass fakes. */
    ship?: import('./single.ts').SingleDeps;
}
export type Log = (line: string) => void;
export interface TickOptions {
    running?: Map<string, Job>;
    overrides?: DaemonOverrides;
    log?: Log;
}
export declare function tick(directory: string, { running, overrides, log }?: TickOptions): Promise<{
    started: string[];
    board: Board;
}>;
export interface DaemonOptions {
    intervalSeconds?: number;
    once?: boolean | undefined;
    signal?: AbortSignal;
    log?: Log;
    overrides?: DaemonOverrides;
}
export declare function runDaemon(directory: string, { intervalSeconds, once, signal, log, overrides }?: DaemonOptions): Promise<void>;
export declare const BOARD_PHASES: {
    phase: Phase;
    name: string;
    kind: PhaseKind;
}[];
export {};
