import { type FactoryConfig, type Runner } from './config.ts';
import { type BeadsClient, type BeadsIssue, type Clock, type FactoryEvent, type RunRecord, type WorkingPhase } from './types.ts';
export declare const PACKAGE_ROOT: string;
export declare const CLI_PATH: string;
export declare const PHASE_SKILLS: Record<WorkingPhase, string[]>;
export declare const PHASE_ROLES: Record<WorkingPhase, string>;
export declare function isWorkingPhase(phase: unknown): phase is WorkingPhase;
export declare function readSkill(name: string, root?: string): string;
export declare function cliCommand(): string;
export interface PromptInput {
    issue: BeadsIssue;
    phase: string;
    directory: string;
    events?: FactoryEvent[];
    cli?: string;
}
export declare function buildPrompt({ issue, phase, directory, events, cli }: PromptInput): string;
export declare function lockIssue(directory: string, issue: string): (() => void) | undefined;
/** A run in progress, as the monitor sees it before runs.jsonl records the result. */
export interface ActiveRun {
    id: string;
    issue: string;
    phase: string;
    startedAt: string;
    log: string;
    workdir: string;
    pid: number;
}
export declare function readActiveRuns(directory: string): ActiveRun[];
export declare function readRuns(directory: string): RunRecord[];
export interface History {
    events?: FactoryEvent[];
    runs?: RunRecord[];
}
export declare function failedAttempts(directory: string, issue: string, phase: string, { events, runs }?: History): number;
interface Slots {
    prompt: string;
    promptFile: string;
    issue: string;
    phase: string;
    directory: string;
}
export interface RunnerInvocation extends Slots {
    env: NodeJS.ProcessEnv;
    timeoutSeconds: number;
    logPath: string;
}
export interface RunnerResult {
    exit: number | null;
    timedOut: boolean;
    error?: string;
}
export declare function spawnRunner(runner: Runner, { env, timeoutSeconds, logPath, ...slots }: RunnerInvocation): Promise<RunnerResult>;
export interface RunPhaseOverrides {
    config?: FactoryConfig;
    show?: BeadsClient['show'];
    buildPrompt?: typeof buildPrompt;
    spawn?: typeof spawnRunner;
}
export interface RunPhaseOptions {
    overrides?: RunPhaseOverrides;
    now?: Clock;
    env?: NodeJS.ProcessEnv;
    /** The checkout the agent works in, such as an epic child's worktree. Factory state stays shared. */
    workdir?: string;
    /** Extra variables for this run, such as FACTORY_SLOT. */
    runEnv?: Record<string, string>;
}
export declare function runPhase(directory: string, issueID: string, { overrides, now, env, workdir, runEnv: extraEnv }?: RunPhaseOptions): Promise<RunRecord>;
export {};
