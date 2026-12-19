/** One readable line (or block) for an OpenCode run event, or undefined for events with nothing to show. */
export declare function formatSessionEvent(event: unknown): string | undefined;
export interface SessionLog {
    /** Takes raw runner output; whole JSON lines are parsed, anything else is copied to the log as it is. */
    write(chunk: Buffer | string): void;
    /** Writes any partial last line. */
    end(): void;
    /** The OpenCode session ID, once an event has named it. */
    session(): string | undefined;
}
export declare function createSessionLog(logPath: string, eventsPath: string, onSession?: (session: string) => void, onEvent?: (event: unknown) => void): SessionLog;
