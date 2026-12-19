import type { HostContext } from './host.ts';
export interface ActivityOverrides {
    env?: NodeJS.ProcessEnv;
    now?: () => Date;
    /** The checkout, when the first event names none. */
    cwd?: string;
    intervalMs?: number;
}
/** Starts the watcher and returns its stop function, or undefined outside a run or on a host without events. */
export declare function watchRunActivity(ctx: HostContext, { env, now, cwd, intervalMs }?: ActivityOverrides): (() => Promise<void>) | undefined;
