import { type ChainResult, type ChainStatus } from './chain.ts';
import type { FactoryEvent } from './types.ts';
export declare function factoryStatePath(directory: string, name: string): string;
export declare function readJsonLinesCached<T>(path: string): T[];
export declare function appendFactoryEvent(directory: string, event: FactoryEvent): void;
/** Factory's write ledger: one line per state file a Factory writer wrote, with the hash it left. See tamper.ts. */
export declare const WRITES_LEDGER = "writes.jsonl";
/** SHA-256 of a state file, or `missing` when it does not exist. */
export declare function stateFileHash(path: string): string;
/** Call after Factory writes approvals.json or a receipt: records the file and the hash the write left. */
export declare function recordStateWrite(directory: string, name: string): void;
export declare function readFactoryEvents(directory: string): FactoryEvent[];
/** The file `factory daemon` keeps with its process ID, so the monitor can tell whether a daemon is alive. */
export declare const DAEMON_FILE = "daemon.pid";
/** The chain status of events.jsonl and runs.jsonl (cached by size and mtime). */
export declare function auditLogs(directory: string): {
    events: ChainResult;
    runs: ChainResult;
};
export type { ChainStatus };
