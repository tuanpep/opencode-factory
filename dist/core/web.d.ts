import { type Server } from 'node:http';
import { type AutoBeads } from './auto.ts';
import { decideApproval } from './board.ts';
import type { FactoryConfig } from './config.ts';
import { type Board } from './daemon.ts';
import { type WebStart } from './monitor.ts';
export { renderBoard } from './web-views.ts';
export interface WebBoardOptions {
    port?: number;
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
    server: Server;
    token: string;
    url: string;
    listen(): Promise<void>;
}
export declare function createWebBoard(directory: string, { port, token, pollSeconds, overrides }?: WebBoardOptions): WebBoard;
