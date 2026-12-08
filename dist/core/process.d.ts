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
}
export declare function spawnGroup(command: string[], options: SpawnGroupOptions): Promise<SpawnResult>;
