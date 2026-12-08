import type { HostContext, JsonSchemaProperty, ToolContext } from './host.ts';
export interface FactoryTool {
    name: string;
    description: string;
    /** Agents allowed to call the tool; `factory` when omitted. */
    agents?: string[];
    properties: Record<string, JsonSchemaProperty>;
    required: string[];
    /** Runs before `run`; throws to refuse. Defaults to a station start check. */
    authorize?: (context: ToolContext, input: Record<string, unknown>) => Promise<void>;
    run(sessionID: string, input: Record<string, unknown>, context: ToolContext): Promise<string>;
}
export declare function addFactoryTool(ctx: HostContext, tool: FactoryTool): Promise<void>;
export interface ActionCheck {
    sessionID: string;
    context?: ToolContext | undefined;
    action: string;
    resource: string;
    save?: boolean;
}
export declare function assertAction(ctx: HostContext, { sessionID, context, action, resource, save }: ActionCheck): Promise<void>;
export declare function authorizeFactory(ctx: HostContext, sessionID: string, action: string, context?: ToolContext): Promise<void>;
export declare function toolSource(context: ToolContext | undefined): {
    agent: string | undefined;
    source: {
        type: 'tool';
        messageID: string | undefined;
        id: string | undefined;
    };
} | {
    agent?: undefined;
    source?: undefined;
};
