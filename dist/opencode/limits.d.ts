import type { HostContext } from './host.ts';
export declare const limits: Readonly<{
    total: 4;
    agents: Readonly<Record<string, number>>;
}>;
export declare function reserveChildCapacity(ctx: HostContext, parentID: string, agent: string): Promise<(childID?: string) => void>;
export declare function childSessionID(result: unknown): string | undefined;
export declare function registerFactoryLimits(ctx: HostContext): Promise<void>;
