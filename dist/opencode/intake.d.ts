import { type IntakeOverrides } from '../core/intake.ts';
import { type HostContext } from './host.ts';
export interface IntakeCall {
    sessionID: string;
    text: unknown;
    attachments?: boolean;
    overrides?: IntakeOverrides;
}
export declare function runFactoryIntake(ctx: HostContext, { sessionID, text, attachments, overrides }: IntakeCall): Promise<string>;
export declare function registerFactoryIntake(ctx: HostContext, overrides?: IntakeOverrides): Promise<void>;
