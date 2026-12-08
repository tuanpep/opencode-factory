/** Each parseable line of a JSON Lines file; a missing file or a torn line reads as nothing. */
export declare function readJsonLines<T>(path: string): T[];
export declare function appendJsonLine(path: string, value: unknown): void;
/** Writes pretty JSON through a temporary file, so a reader never sees half a file. */
export declare function writeJsonAtomic(path: string, value: unknown): void;
export declare function writeJson(path: string, value: unknown): void;
