import { type IncomingMessage, type Server } from 'node:http';
import { ApproverGate, type GateOptions } from './approver-session.ts';
import { type AutoBeads } from './auto.ts';
import { type FactoryConfig } from './config.ts';
import { type Board } from './daemon.ts';
/**
 * The token kept in `path`: reused when the file holds one of the expected shape, otherwise a new one is written
 * there (parents created, mode 0o600; Windows ignores the mode).
 */
export declare function resolveTokenFile(path: string): {
    token: string;
    created: boolean;
};
/** Open live streams per server; past it a new one is refused, so a stuck page cannot exhaust file handles. */
export declare const MAX_STREAMS = 64;
/** Console approvals (docs/CONSOLE-APPROVALS.md). Without this option the approver routes answer 503 approvals_disabled. */
export interface ApprovalsOptions extends GateOptions {
    enabled: boolean;
    /** Why approvals are off, shown by GET /api/v1/approver. */
    reason?: string;
    /** A reason approvals must stop now (the approver directory became unsafe or changed), or undefined. Asked on every approver request. */
    check?: () => string | undefined;
    /** Exact client addresses allowed besides loopback (`--approve-from`). */
    approveFrom?: string[];
    /** Origins besides the API's own that may send session and decide requests (the Console). */
    consoleOrigins?: string[];
    /** Test hook: the client address of a request. */
    remoteAddress?: (request: IncomingMessage) => string | undefined;
}
export interface ApiServerOptions {
    port?: number;
    /** Ports to try upward from `port` when it is taken; 1 means only `port`. */
    portAttempts?: number;
    /**
     * Another address to listen on besides loopback, such as 0.0.0.0 when the Console runs on another machine.
     * Host headers naming that address (or, for a wildcard, any local interface) are accepted.
     */
    host?: string;
    token?: string;
    approvals?: ApprovalsOptions;
    /** Seconds between checks for changed state on the live stream. */
    pollSeconds?: number;
    overrides?: {
        collectBoard?: (directory: string) => Promise<Board>;
        beads?: AutoBeads;
        config?: FactoryConfig;
    };
}
export interface FactoryApi {
    /** The first listener; closing it closes the others too. */
    server: Server;
    token: string;
    url: string;
    /** Every address the API answers on. */
    urls: string[];
    /** The one-time code and session store, when approvals are enabled. */
    approver?: ApproverGate;
    listen(): Promise<void>;
}
/** Addresses to listen on, first one primary: loopback over IPv4 and IPv6 (Windows browsers try ::1 first), plus `host`. */
export declare function listenAddresses(host: string | undefined): {
    address: string;
    optional: boolean;
}[];
/** Host names a client may send for this API (`name:port`, lower case). */
export declare function allowedHosts(port: number, host: string | undefined, interfaces?: NodeJS.Dict<import("os").NetworkInterfaceInfo[]>, name?: string): string[];
/** The Factory API server: the read-only `/api/v1` JSON and SSE API that the Factory Console reads. */
export declare function createApiServer(directory: string, { port, portAttempts, host, token, approvals, pollSeconds, overrides }?: ApiServerOptions): FactoryApi;
