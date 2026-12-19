import type { MaybePromise } from '../core/types.ts';
export interface PermissionRule {
    action: string;
    resource: string;
    effect: 'allow' | 'ask' | 'deny';
}
export interface HostSession {
    id: string;
    parentID?: string;
    model?: ModelRef;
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
    /** Aborted when the call is interrupted; reading it opts into cooperative stop. */
    signal?: AbortSignal;
    progress?(update: Record<string, unknown>): Promise<void>;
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
    options?: {
        namespace?: string;
        codemode?: boolean;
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
/** Inbox delivery for a slash command; OpenCode 2.5 passes this on every command invocation. */
export type CommandDelivery = 'steer' | 'queue';
export interface HostCommand {
    name: string;
    description: string;
    execute(input: {
        sessionID: string;
        prompt: CommandPrompt;
        delivery: CommandDelivery;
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
    sessionID?: string;
    agent: string;
    model?: unknown;
    system: {
        type: 'text';
        text: string;
    }[];
    messages?: unknown[];
    tools?: Record<string, {
        description: string;
        input: unknown;
    }>;
    options?: Record<string, unknown>;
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
export interface ModelRef {
    id: string;
    providerID: string;
    variant?: string;
}
export interface SessionCreateInput {
    id?: string | null;
    parentID?: string | null;
    agent?: string | null;
    model?: ModelRef | null;
    permissions?: readonly PermissionRule[] | null;
    title?: string | null;
    location?: {
        directory: string;
    } | null;
    metadata?: Record<string, unknown> | null;
}
/** A host bus event: `{ type, data, location? }`. Adapters read it defensively. */
export interface HostEvent {
    type: string;
    data?: unknown;
    location?: {
        directory?: unknown;
    };
}
export interface HostContext {
    options?: {
        plugins?: string[];
    } & Record<string, unknown>;
    event?: {
        subscribe(options?: {
            types?: readonly string[];
            signal?: AbortSignal;
        }): AsyncIterable<HostEvent>;
    };
    session: {
        get(input: {
            sessionID: string;
        }): Promise<HostSession>;
        create(input?: SessionCreateInput): Promise<{
            id: string;
        }>;
        prompt(input: {
            sessionID: string;
            text: string;
            delivery?: CommandDelivery | null;
        }): Promise<unknown>;
        synthetic(input: {
            sessionID: string;
            text: string;
        }): Promise<unknown>;
        hook(name: 'context', handler: (event: ContextEvent) => MaybePromise<void>): Promise<unknown>;
    };
    tool?: {
        transform?(edit: (editor: {
            add(tool: HostTool): void;
        }) => MaybePromise<void>): Promise<unknown>;
        hook?(name: 'execute.before' | 'execute.after', handler: (event: ToolExecuteEvent) => MaybePromise<void>): Promise<unknown>;
    };
    command: {
        transform(edit: (editor: {
            add(command: HostCommand): void;
        }) => MaybePromise<void>): Promise<unknown>;
    };
    agent: {
        transform(edit: (editor: {
            get?(id: string): unknown;
            update(id: string, change: (agent: HostAgent) => void): void;
        }) => MaybePromise<void>): Promise<unknown>;
    };
    permission?: {
        assert(check: PermissionCheck): Promise<void>;
    };
}
/** True when the command prompt carries anything besides plain text. */
export declare function hasAttachments(prompt: CommandPrompt): boolean;
