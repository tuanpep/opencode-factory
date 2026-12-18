import type { Board } from './daemon.ts';
import type { EpicSummary, EpicView, IssueView, RunHealth } from './monitor.ts';
export declare const escape: (value: unknown) => string;
export interface PageContext {
    token: string;
    nonce: string;
    /** Current path, so forms come back to the same page. */
    path: string;
    flash?: string | undefined;
}
/** The page shown when an action fails. */
export declare function renderError(ctx: PageContext, message: string, back: string): string;
export declare function renderBoard(ctx: PageContext, board: Board, epics?: EpicSummary[], runs?: RunHealth[]): string;
export declare function renderEpic(ctx: PageContext, view: EpicView): string;
export declare function renderIssue(ctx: PageContext, view: IssueView, past?: {
    run: string;
    text: string;
}): string;
