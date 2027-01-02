import { type FactoryConfig, type Runner } from './config.ts';
import { type SpawnResult } from './process.ts';
import { type RunActivity } from './activity.ts';
import type { runCommand } from './stations.ts';
import { type RunSlots } from './slots.ts';
import { type shadowModel } from './runner-shadow.ts';
import { type ContainerProbe } from './container.ts';
import { type LimiterProbe } from './limits.ts';
import { seedStore, type BwrapProbe } from './sandbox.ts';
import { type BeadsClient, type BeadsIssue, type Clock, type FactoryEvent, type RunRecord, type WorkingPhase } from './types.ts';
export declare const PACKAGE_ROOT: string;
export declare const CLI_PATH: string;
export declare const PHASE_SKILLS: Record<WorkingPhase, string[]>;
export declare const PHASE_ROLES: Record<WorkingPhase, string>;
export declare const PHASE_AGENTS: Record<WorkingPhase, string>;
export declare function isWorkingPhase(phase: unknown): phase is WorkingPhase;
export declare function readSkill(name: string, root?: string): string;
export declare function cliRuntime(execPath?: string): string;
export declare function cliCommand(): string;
export interface PromptInput {
    issue: BeadsIssue;
    phase: string;
    directory: string;
    events?: FactoryEvent[];
    /** The plan file's text, for a building or review run. */
    plan?: string | undefined;
    cli?: string;
    /** `opencode`: end the phase with the plugin's tools. `cli` (default): with `factory` shell commands. */
    host?: 'opencode' | 'cli';
    /** `reviewChecks` is on: a native review run is told it may probe. */
    probe?: boolean;
}
export declare function buildPrompt({ issue, phase, directory, events, plan, cli, host, probe }: PromptInput): string;
/** The issue's plan file in a checkout, when it is a regular file there. */
export declare function readPlanFile(workdir: string, issue: string): string | undefined;
/**
 * One run per issue at a time, across processes. A lock whose process has gone is taken over under a recovery guard:
 * without it, two processes that both saw the dead lock could each remove one, the second removing the first's new lock.
 * Undefined means another process holds the lock or is taking it over.
 */
export declare function lockIssue(directory: string, issue: string): (() => void) | undefined;
/** A run in progress, as the monitor sees it before runs.jsonl records the result. */
export interface ActiveRun {
    id: string;
    issue: string;
    phase: string;
    startedAt: string;
    /** Null until the primary starts; absent on active markers written by earlier versions. */
    primaryStartedAt?: string | null;
    log: string;
    workdir: string;
    /** The branch the run started on, which it may move. */
    branch?: string;
    pid: number;
    /** The OpenCode session, once the session runner has seen it. */
    session?: string;
    /** The runner's process group, so a run whose owner died can be stopped instead of left running unrecorded. */
    childPid?: number;
}
/** Runs in progress. `orphans` adds the ones whose Factory process died and that nobody has recorded yet. */
export declare function readActiveRuns(directory: string, { orphans }?: {
    orphans?: boolean;
}): ActiveRun[];
export declare function readRuns(directory: string): RunRecord[];
export interface History {
    events?: FactoryEvent[];
    runs?: RunRecord[];
}
export declare const TRANSIENT_ERROR: RegExp;
/** Transient no-outcome runs tolerated per phase entry before they count as attempts, so an outage still ends. */
export declare const TRANSIENT_ALLOWANCE = 3;
/** A no-outcome run that failed for a passing reason. A timeout is not one: the agent may be stuck on the task. */
export declare function isTransientRun(run: RunRecord): boolean;
export declare function failureCause(run: RunRecord | undefined): 'timeout' | 'interrupted' | 'transient' | 'unknown';
export declare function phaseRuns(issue: string, phase: string, { events, runs }: Required<History>): RunRecord[];
export declare function releasedAdvisoryHold(run: RunRecord, events: FactoryEvent[]): boolean;
export declare function failedAttempts(directory: string, issue: string, phase: string, { events, runs }?: History): number;
/**
 * Milliseconds to wait before the next run of this phase: after transient failures in a row, 30 s doubling up to
 * 10 minutes from the end of the last one; 0 when nothing calls for a wait.
 */
export declare function retryDelay(directory: string, issue: string, phase: string, nowMs: number, { events, runs }?: History): number;
/**
 * True only when `pid` is still this run's runner, so a reused PID is never killed. On Linux the process must carry
 * `FACTORY_RUN=<run>` in its environment; elsewhere the run must have started within the last 6 hours.
 */
export declare function isRunnerOf(pid: number, run: string, startedAt: string, { nowMs, platform, readEnviron }?: {
    nowMs?: number;
    platform?: string;
    readEnviron?: (pid: number) => string;
}): boolean;
/**
 * Records runs whose Factory process ended before they did (a killed `factory auto`, a closed terminal). Their
 * runner is stopped if it still runs, since nobody reads its output, and the run is written to runs.jsonl with the
 * outcome it reported, if any. A run cut off this way is transient: the next one continues the work.
 */
export declare function recoverOrphanRuns(directory: string, { now, kill, isRunner }?: {
    now?: Clock;
    kill?: (pid: number) => boolean;
    isRunner?: (pid: number, run: string, startedAt: string) => boolean;
}): RunRecord[];
interface Slots {
    prompt: string;
    promptFile: string;
    issue: string;
    phase: string;
    directory: string;
    agent: string;
}
/**
 * The session a child's rework may continue: that of its last completed building run, when the child came back for a
 * reviewer's rejection, a failed check or a failed merge, in the same checkout with the same model. Undefined starts
 * fresh: after a replan, with no known session, and when a resumed run ended without an outcome.
 */
export declare function resumableSession(issue: string, workdir: string, model: string | undefined, { events, runs }: Required<History>): string | undefined;
export interface RunnerInvocation extends Slots {
    env: NodeJS.ProcessEnv;
    timeoutSeconds: number;
    logPath: string;
    /** Where the session runner keeps the raw OpenCode events. */
    eventsPath?: string;
    /** Called once the session runner learns the OpenCode session ID. */
    onSession?: (session: string) => void;
    /** Called with the runner's PID once it starts. */
    onSpawn?: (pid: number) => void;
    /** Where the session runner keeps the run's live activity, and the run it belongs to. */
    activity?: {
        path: string;
        run: string;
    };
    /** bwrap arguments: the runner command runs as `bwrap <args> -- <command>`. */
    sandboxArgs?: string[];
    /** Container mode: turns the runner command into the engine's own argv (`docker run ... image command`). */
    wrap?: (command: string[]) => string[];
    /** `systemd-run` or `prlimit` arguments for `limits`; they go outside bwrap, or outside the bare command. */
    limitPrefix?: string[];
}
export interface RunnerResult {
    exit: number | null;
    signal?: SpawnResult['signal'];
    timedOut: boolean;
    error?: string;
    /** The OpenCode session the run used, for the session runner. */
    session?: string;
    /** The last activity the session runner saw. */
    activity?: RunActivity;
}
export declare function spawnRunner(runner: Runner, { env, timeoutSeconds, logPath, eventsPath, onSession, onSpawn, activity, sandboxArgs, wrap, limitPrefix, ...slots }: RunnerInvocation): Promise<RunnerResult>;
export interface RunPhaseOverrides {
    config?: FactoryConfig;
    show?: BeadsClient['show'];
    buildPrompt?: typeof buildPrompt;
    spawn?: typeof spawnRunner;
    /** The checkout's `git status --porcelain` output; tests replace it. */
    gitStatus?: (directory: string) => string;
    /** Tests replace the bwrap probe. */
    sandboxProbe?: () => BwrapProbe;
    /** Tests replace the container engine and image probe. */
    containerProbe?: (config: FactoryConfig['sandbox']) => ContainerProbe;
    /** Tests replace the limiter probe (systemd-run or prlimit). */
    limiterProbe?: () => LimiterProbe;
    /** Tests replace the per-run store seed; it returns a warning, or undefined when the credentials were copied. */
    seedStore?: typeof seedStore;
    /** Tests replace the offline OpenCode agent inspection. */
    shadowModel?: typeof shadowModel;
    /** Tests replace the commands and the tracker of a single issue's check before review. */
    runCommand?: typeof runCommand;
    beads?: Pick<BeadsClient, 'show' | 'addLabel' | 'removeLabel'>;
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
export declare function buildingNotReady(directory: string, issue: string, workdir: string, config: FactoryConfig, gitStatus?: (directory: string) => string): string | undefined;
export declare function runPhase(directory: string, issueID: string, { overrides, now, env, workdir: requestedWorkdir, runEnv: extraEnv, runSlot }?: RunPhaseOptions): Promise<RunRecord>;
export {};
