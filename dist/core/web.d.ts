import { type Server } from 'node:http';
import { type AutoBeads } from './auto.ts';
import { decideApproval } from './board.ts';
import { type FactoryConfig } from './config.ts';
import { type Board } from './daemon.ts';
import { type WebStart } from './monitor.ts';
export { renderBoard } from './web-views.ts';
/**
 * The token kept in `path`: reused when the file holds one of the expected shape, otherwise a new one is written
 * there (parents created, mode 0o600; Windows ignores the mode).
 */
export declare function resolveTokenFile(path: string): {
    token: string;
    created: boolean;
};
export declare class BodyTooLarge extends Error {
}
/** Open live streams per server; past it a new one is refused, so a stuck page cannot exhaust file handles. */
export declare const MAX_STREAMS = 64;
export interface WebBoardOptions {
    port?: number;
    /** Ports to try upward from `port` when it is taken; 1 means only `port`. */
    portAttempts?: number;
    /**
     * Another address to listen on besides loopback, such as 0.0.0.0 when a browser outside WSL cannot reach
     * WSL's localhost. Host headers naming that address (or, for a wildcard, any local interface) are accepted.
     */
    host?: string;
    token?: string;
    /** Seconds between checks for changed state on the live stream. */
    pollSeconds?: number;
    overrides?: {
        collectBoard?: (directory: string) => Promise<Board>;
        decideApproval?: typeof decideApproval;
        beads?: AutoBeads;
        config?: FactoryConfig;
        spawn?: WebStart['spawn'];
    };
}
export interface WebBoard {
    /** The first listener; closing it closes the others too. */
    server: Server;
    token: string;
    url: string;
    /** Every address the board answers on, each with the token. */
    urls: string[];
    listen(): Promise<void>;
}
/** Addresses to listen on, first one primary: loopback over IPv4 and IPv6 (Windows browsers try ::1 first), plus `host`. */
export declare function listenAddresses(host: string | undefined): {
    address: string;
    optional: boolean;
}[];
/** Host names a browser may send for this board (`name:port`, lower case). */
export declare function allowedHosts(port: number, host: string | undefined, interfaces?: NodeJS.Dict<import("os").NetworkInterfaceInfo[]>, name?: string): string[];
export declare function createWebBoard(directory: string, { port, portAttempts, host, token, pollSeconds, overrides }?: WebBoardOptions): WebBoard;
