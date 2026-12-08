import { type Server } from 'node:http';
import { decideApproval } from './board.ts';
import { type Board } from './daemon.ts';
export declare function renderBoard(board: Board, token: string): string;
export interface WebBoardOptions {
    port?: number;
    token?: string;
    overrides?: {
        collectBoard?: (directory: string) => Promise<Board>;
        decideApproval?: typeof decideApproval;
    };
}
export interface WebBoard {
    server: Server;
    token: string;
    url: string;
    listen(): Promise<void>;
}
export declare function createWebBoard(directory: string, { port, token, overrides }?: WebBoardOptions): WebBoard;
