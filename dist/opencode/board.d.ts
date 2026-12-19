import { type Approver, type ReadText } from '../core/board.ts';
import type { AppendEvent, BeadsClient, Clock, Report } from '../core/types.ts';
import type { HostContext, ToolContext } from './host.ts';
export interface BoardOverrides {
    env?: NodeJS.ProcessEnv;
    beads?: Partial<BeadsClient>;
    now?: Clock;
    appendEvent?: AppendEvent;
    readPlan?: ReadText;
}
export declare function hostApprover(ctx: HostContext, sessionID: string, context: ToolContext | undefined, env?: NodeJS.ProcessEnv): Approver | undefined;
interface OutcomeCall {
    sessionID: string;
    context: ToolContext | undefined;
    report: Report;
    extra?: Record<string, unknown>;
    overrides?: BoardOverrides;
}
export declare function headlessActor(sessionID: string, issue: string, agent: string, env?: NodeJS.ProcessEnv, phase?: string): {
    session: string;
    agent: string;
    extra: Record<string, unknown>;
};
export declare function applyOutcome(ctx: HostContext, { sessionID, context, report, extra, overrides }: OutcomeCall): Promise<string>;
export declare function reportFactoryOutcome(ctx: HostContext, { sessionID, context, input, overrides }: {
    sessionID: string;
    context: ToolContext | undefined;
    input: unknown;
    overrides?: BoardOverrides;
}): Promise<string>;
export declare function sessionDirectory(ctx: HostContext, sessionID: string): Promise<string>;
/** The hidden agents `factory run` uses for each phase under the OpenCode session runner. */
export declare const RUN_AGENTS: string[];
export declare function registerFactoryBoard(ctx: HostContext, overrides?: BoardOverrides): Promise<void>;
export {};
