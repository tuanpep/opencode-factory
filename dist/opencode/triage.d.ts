import { type HostContext } from './host.ts';
export declare const factoryGitHead = "git rev-parse HEAD";
export declare const factoryGitStatus = "git --no-optional-locks -c core.fsmonitor=false status --porcelain=v1 --untracked-files=all";
export declare function assertFactoryTriageAgent(ctx: HostContext): void;
export declare function isFactoryPacketPath(packet: unknown): packet is string;
export declare function openFactoryTriage(ctx: HostContext, { sessionID, packet }: {
    sessionID: string;
    packet: unknown;
}): Promise<string>;
export declare function runFactoryTriage(ctx: HostContext, { sessionID, packet, attachments }: {
    sessionID: string;
    packet: unknown;
    attachments?: boolean;
}): Promise<string>;
export declare function registerFactoryTriage(ctx: HostContext): Promise<void>;
