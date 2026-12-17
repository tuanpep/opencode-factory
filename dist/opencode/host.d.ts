import type { MaybePromise } from '../core/types.ts';
export interface PermissionRule {
    action: string;
    resource: string;
    effect: 'allow' | 'ask' | 'deny';
}
export interface HostSession {
    id: string;
    parentID?: string;
    model?: unknown;
    location?: {
        directory?: unknown;
    };
    time?: {
        busy?: unknown;
        idle?: unknown;
        archived?: unknown;
    };
}
/** Who is calling a tool: the host authenticates the agent, message, and call. */
export interface ToolContext {
    sessionID: string;
    agent?: string;
    messageID?: string;
    id?: string;
    signal?: AbortSignal;
}
export interface JsonSchemaProperty {
    type: string;
    description?: string;
    enum?: readonly string[];
    items?: JsonSchemaProperty;
    properties?: Record<string, JsonSchemaProperty>;
    additionalProperties?: boolean;
}
export interface HostTool {
    name: string;
    description: string;
    input: {
        type: 'object';
        properties: Record<string, JsonSchemaProperty>;
        required: string[];
        additionalProperties: false;
    };
    execute(input: Record<string, unknown> | undefined, context: ToolContext | undefined): Promise<{
        content: string;
    }>;
}
export interface CommandPrompt {
    text?: string;
    files?: unknown[];
    agents?: unknown[];
    skills?: unknown[];
}
export interface HostCommand {
    name: string;
    description: string;
    execute(input: {
        sessionID: string;
        prompt: CommandPrompt;
    }): Promise<void>;
}
export interface HostAgent {
    description?: string;
    mode?: string;
    hidden?: boolean;
    steps?: number;
    permissions?: PermissionRule[];
    system?: string;
}
export interface ToolExecuteEvent {
    id: string;
    tool: string;
    agent: string;
    sessionID: string;
    input?: unknown;
    status?: string;
    result?: unknown;
}
export interface ContextEvent {
    agent: string;
    system: {
        type: 'text';
        text: string;
    }[];
}
export interface PermissionCheck {
    sessionID: string;
    agent?: string | undefined;
    source?: {
        type: 'tool';
        messageID: string | undefined;
        id: string | undefined;
    };
    action: string;
    resources: string[];
    save?: string[];
}
export interface HostContext {
    options?: {
        plugins?: string[];
    };
    session: {
        get(input: {
            sessionID: string;
        }): Promise<HostSession>;
        create(input: {
            parentID: string;
            agent: string;
            model: unknown;
            permissions: PermissionRule[];
            title: string;
        }): Promise<{
            id: string;
        }>;
        prompt(input: {
            sessionID: string;
            text: string;
        }): Promise<unknown>;
        synthetic(input: {
            sessionID: string;
            text: string;
        }): Promise<unknown>;
        hook(name: 'context', handler: (event: ContextEvent) => void): Promise<void>;
    };
    tool?: {
        transform?(edit: (editor: {
            add(tool: HostTool): void;
        }) => MaybePromise<void>): Promise<void>;
        hook?(name: 'execute.before' | 'execute.after', handler: (event: ToolExecuteEvent) => MaybePromise<void>): Promise<void>;
    };
    command: {
        transform(edit: (editor: {
            add(command: HostCommand): void;
        }) => MaybePromise<void>): Promise<void>;
    };
    agent: {
        transform(edit: (editor: {
            get?(id: string): unknown;
            update(id: string, change: (agent: HostAgent) => void): void;
        }) => MaybePromise<void>): Promise<void>;
    };
    permission?: {
        assert(check: PermissionCheck): Promise<void>;
    };
}
/** True when the command prompt carries anything besides plain text. */
export declare function hasAttachments(prompt: CommandPrompt): boolean;
