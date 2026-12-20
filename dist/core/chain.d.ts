export type ChainStatus = 'ok' | 'broken' | 'unchained';
export interface ChainResult {
    status: ChainStatus;
    /** The first line (1-based) whose link does not match, when broken. */
    line?: number;
}
/** Checks the chain of a log's text. Legacy unchained lines before the first genesis line are allowed. */
export declare function verifyChain(text: string): ChainResult;
/** Appends one chained JSON line. Reading the last line and appending happen under a lock. */
export declare function appendChained(path: string, value: object): void;
/** The chain status of a log file, cached by size and mtime. A missing file is unchained. */
export declare function auditFile(path: string): ChainResult;
