import { type SpawnSyncReturns } from 'node:child_process';
export interface LimitsConfig {
    /** Memory cap in MiB. Absent: no cap. */
    memoryMB?: number;
    /** CPUs, such as 1.5. Absent: no cap. */
    cpus?: number;
    /** Tasks (processes and threads) at once. Absent: no cap. */
    pids?: number;
    /** Refuse to start a run that the host cannot limit, instead of running it unlimited with a warning. */
    required: boolean;
}
export declare const NO_LIMITS: LimitsConfig;
export declare const hasLimits: (limits: LimitsConfig) => boolean;
export type Limiter = 'systemd-run' | 'prlimit' | 'none';
export interface LimiterProbe {
    limiter: Limiter;
    /** Why the better tools are not used. */
    detail?: string;
}
type Spawn = (command: string, args: string[], options: {
    encoding: 'utf8';
    timeout: number;
}) => Pick<SpawnSyncReturns<string>, 'status' | 'stdout' | 'stderr' | 'error'>;
export interface LimiterProbeOptions {
    platform?: string;
    spawn?: Spawn;
}
/** The tool that can limit a run on this host: `systemd-run --user --scope --quiet true` works, else `prlimit`. Probed once per process. */
export declare function probeLimiter({ platform, spawn }?: LimiterProbeOptions): LimiterProbe;
/** Forgets the probe; tests only. */
export declare function resetLimiterProbe(): void;
/** `systemd-run` arguments that apply the limits to the scope that holds the command. */
export declare function systemdPrefix(limits: LimitsConfig): string[];
/** `prlimit` arguments. Only memory maps: address space. `nproc` counts every process of the user, so it is not used. */
export declare function prlimitPrefix(limits: LimitsConfig): string[];
export interface LimitsDecision {
    limiter: Limiter;
    /** The argv prefix, absent when nothing is limited or the container engine does it. */
    prefix?: string[];
    /** What this run is not limited on, and why. */
    warning?: string;
    /** Set when `required` and the host cannot enforce every limit: the run must not start. */
    refuse?: string;
}
/** What a run does with its limits and what the host can do. Container mode does not use this: the engine takes the numbers. */
export declare function decideLimits(limits: LimitsConfig, probe?: () => LimiterProbe): LimitsDecision;
/** The command under the limit prefix. */
export declare function wrapLimits(prefix: readonly string[] | undefined, command: readonly string[]): string[];
/** The engine flags for the same limits. */
export declare function containerLimitArgs(limits: LimitsConfig): string[];
export {};
