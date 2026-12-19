/** Agents at once when neither factory.json nor FACTORY_MAX_RUNS sets a limit; matches the config default. */
export declare const DEFAULT_MAX_RUNS = 2;
export declare const MAX_RUNS_LIMIT = 64;
export interface SlotHolder {
    slot: number;
    pid: number;
    owner: string;
    at: string;
}
export interface RunSlots {
    max: number;
    dir: string;
    /** Takes a free slot without waiting; undefined when every slot is busy. The function frees it. */
    tryAcquire(owner: string): (() => void) | undefined;
    /** Slots held by live processes. */
    holders(): SlotHolder[];
}
export declare function maxRunsFrom(env?: NodeJS.ProcessEnv, configured?: number): number;
export declare function runSlotsDirFrom(env?: NodeJS.ProcessEnv): string;
/** A slot pool kept as `<n>.lock` files. A slot whose process has gone is taken over. */
export declare function runSlotsAt(dir: string, max: number, now?: () => Date): RunSlots;
/** This machine's pool: the limit is `maxRuns` from factory.json unless FACTORY_MAX_RUNS overrides it. */
export declare function machineRunSlots(config: {
    maxRuns: number;
}, env?: NodeJS.ProcessEnv): RunSlots;
export declare function describeRunSlots(slots: RunSlots): string;
export declare class RunSlotsBusyError extends Error {
    constructor(slots: RunSlots);
}
