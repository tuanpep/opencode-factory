import { type SpawnSyncReturns } from 'node:child_process';
import type { SandboxConfig } from './sandbox.ts';
export type ContainerEngine = 'docker' | 'podman';
export interface ContainerOptions {
    engine: ContainerEngine;
    image: string;
    network?: 'full' | 'none';
    /** The run's checkout, mounted read-write at the same path. */
    worktree: string;
    gitCommonDir: string;
    /** The checkout's own Git directory (`<common>/worktrees/<name>`), or the common directory for the main checkout. */
    gitDir?: string | undefined;
    /** The branch the run commits on, such as `refs/heads/factory/app-1`. Its ref is the only one the run can move. */
    branch?: string | undefined;
    /** The directory holding the channel socket, mounted read-write at the same path. */
    channelDir?: string | undefined;
    /** The per-run OpenCode store, mounted over the data directory the container uses. */
    store?: string | undefined;
    /** The OpenCode config directory, mounted read-only. */
    configDir?: string | undefined;
    /** Paths the agent must never see. Nothing is mounted at or above them. */
    holdout?: string | undefined;
    approverDir?: string | undefined;
    readOnly?: readonly string[];
    readWrite?: readonly string[];
    /** Names of host variables passed through with `-e NAME`. The values never appear in the argv. */
    envNames?: readonly string[];
    /** Fixed values that are not secrets, such as HOME. */
    fixedEnv?: Readonly<Record<string, string>>;
    uid?: number;
    gid?: number;
    pidsLimit?: number;
    /** Memory in MiB (`--memory <n>m`) and CPUs (`--cpus <n>`) from `limits`. */
    memoryMB?: number;
    cpus?: number;
    exists?: (path: string) => boolean;
    list?: (path: string) => string[];
}
/** Where the per-run store and the config appear inside the container. */
export declare const CONTAINER_DATA_HOME = "/factory/data";
export declare const CONTAINER_CONFIG_HOME = "/factory/config";
export declare const CONTAINER_HOME = "/tmp/home";
/** The names that pass through with `-e NAME`: the run's environment without the host-path variables. */
export declare function containerEnvNames(env: NodeJS.ProcessEnv): string[];
/**
 * The arguments after `<engine> run`, ending with the image. Docker and Podman sort mounts by destination, so the
 * order here is for the reader: read-only mounts of the common Git directory, then the writable parts of it.
 */
export declare function containerArgs(options: ContainerOptions): string[];
/** The program a container runs: an absolute host path becomes the bare name, found on the image's PATH. */
export declare function containerCommand(command: readonly string[]): string[];
/** The argv that runs `command` in a container with the given arguments. */
export declare function wrapContainer(engine: ContainerEngine, args: readonly string[], command: readonly string[]): string[];
export type ContainerState = 'ready' | 'no-engine' | 'no-image';
export interface ContainerProbe {
    state: ContainerState;
    engine?: ContainerEngine;
    version?: string;
    /** Why it is not ready. */
    detail?: string;
}
export interface ContainerProbeOptions {
    engine?: ContainerEngine | undefined;
    image: string;
    spawn?: (command: string, args: string[], options: {
        encoding: 'utf8';
        timeout: number;
    }) => Pick<SpawnSyncReturns<string>, 'status' | 'stdout' | 'stderr' | 'error'>;
}
/**
 * Whether an engine answers and has the image: `<engine> version` and `<engine> image inspect <image>`. Without a
 * named engine, Podman is tried first, then Docker. Nothing is pulled; a missing image is a finding, not a download.
 */
export declare function probeContainer({ engine, image, spawn }: ContainerProbeOptions): ContainerProbe;
export interface ContainerDecision {
    mode: 'none' | 'container';
    engine?: ContainerEngine;
    reason?: string;
    /** Set when `required` and the container cannot start: the run must not start. */
    refuse?: string;
}
/** What a run does with a `container` setting and what the host can do. Other modes are not this file's business. */
export declare function decideContainer(config: SandboxConfig, probe: (config: SandboxConfig) => ContainerProbe): ContainerDecision;
