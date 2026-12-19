import { type FactoryConfig, type Runner } from './config.ts';
import { type RunActivity } from './activity.ts';
import { type RunSlots } from './slots.ts';
import { type BeadsClient, type BeadsIssue, type Clock, type FactoryEvent, type RunRecord, type WorkingPhase } from './types.ts';
export declare const PACKAGE_ROOT: string;
export declare const CLI_PATH: string;
export declare const PHASE_SKILLS: Record<WorkingPhase, string[]>;
export declare const PHASE_ROLES: Record<WorkingPhase, string>;
export declare const PHASE_AGENTS: Record<WorkingPhase, string>;
export declare function isWorkingPhase(phase: unknown): phase is WorkingPhase;
export declare function readSkill(name: string, root?: string): string;
export declare function cliCommand(): string;
export interface PromptInput {
    issue: BeadsIssue;
    phase: string;
    directory: string;
    events?: FactoryEvent[];
    cli?: string;
    /** `opencode`: end the phase with the plugin's tools. `cli` (default): with `factory` shell commands. */
    host?: 'opencode' | 'cli';
}
export declare function buildPrompt({ issue, phase, directory, events, cli, host }: PromptInput): string;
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
    /** The OpenCode session, once the session runner has seen it. */
    session?: string;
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
    agent: string;
}
export interface RunnerInvocation extends Slots {
    env: NodeJS.ProcessEnv;
    timeoutSeconds: number;
    logPath: string;
    /** Where the session runner keeps the raw OpenCode events. */
    eventsPath?: string;
    /** Called once the session runner learns the OpenCode session ID. */
    onSession?: (session: string) => void;
    /** Where the session runner keeps the run's live activity, and the run it belongs to. */
    activity?: {
        path: string;
        run: string;
    };
}
export interface RunnerResult {
    exit: number | null;
    timedOut: boolean;
    error?: string;
    /** The OpenCode session the run used, for the session runner. */
    session?: string;
    /** The last activity the session runner saw. */
    activity?: RunActivity;
}
export declare function spawnRunner(runner: Runner, { env, timeoutSeconds, logPath, eventsPath, onSession, activity, ...slots }: RunnerInvocation): Promise<RunnerResult>;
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
    /** The machine's run slots. A caller that already holds a slot for this run passes 'held'. */
    runSlot?: RunSlots | 'held';
}
export declare function runPhase(directory: string, issueID: string, { overrides, now, env, workdir, runEnv: extraEnv, runSlot }?: RunPhaseOptions): Promise<RunRecord>;
export {};
