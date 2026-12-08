import type { HostContext } from './host.ts';
export declare const limits: Readonly<{
    total: 4;
    agents: Readonly<Record<string, number>>;
}>;
export declare function assertChildCapacity(ctx: HostContext, parentID: string, agent: string): Promise<void>;
export declare function trackChildSession(ctx: HostContext, parentID: string, childID: unknown, agent: string): void;
export declare function childSessionID(result: unknown): string | undefined;
export declare function registerFactoryLimits(ctx: HostContext): Promise<void>;
