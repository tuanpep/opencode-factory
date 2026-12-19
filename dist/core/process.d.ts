import { type StdioOptions } from 'node:child_process';
export interface SpawnResult {
    exit: number | null;
    signal: NodeJS.Signals | null;
    timedOut: boolean;
    error?: string;
}
export interface SpawnGroupOptions {
    cwd: string;
    env: NodeJS.ProcessEnv;
    timeoutSeconds: number;
    signal?: AbortSignal | undefined;
    stdio?: StdioOptions;
    /** Called with each stdout or stderr chunk. */
    onOutput?: (chunk: Buffer) => void;
    /** Text written to stdin, which is then closed. Needs `stdio[0]` to be 'pipe'. */
    input?: string;
    /** Called with the child's PID once it starts; on POSIX it also names the process group. */
    onSpawn?: (pid: number) => void;
}
/** Kills a whole process group by its leader's PID. Returns false when nothing was there to kill. */
export declare function killProcessGroup(pid: number): boolean;
/** How long to wait for `close` after the group was killed before settling anyway. */
export declare const KILL_GRACE_MS = 5000;
export declare function spawnGroup(command: string[], options: SpawnGroupOptions & {
    killGraceMs?: number;
}): Promise<SpawnResult>;
