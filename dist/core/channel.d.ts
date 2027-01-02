import { type MoveOptions } from './board.ts';
import { type StationOverrides } from './stations.ts';
import { type Clock } from './types.ts';
export declare const CHANNEL_MAX_BODY: number;
export declare const CHANNEL_ENDPOINTS: readonly ['report', 'submit-plan', 'verdict', 'repro', 'fix', 'probe', 'activity'];
export type ChannelEndpoint = (typeof CHANNEL_ENDPOINTS)[number];
export interface RunChannelOptions {
    /** The checkout the run works in; the CLI acts here too. Factory state is shared across checkouts. */
    directory: string;
    run: string;
    issue: string;
    phase: string;
    role: string;
    now?: Clock;
    /** Test seams for the core functions the endpoints call. */
    move?: MoveOptions;
    stations?: StationOverrides;
}
export interface RunChannel {
    /** The Unix socket (a named pipe on Windows). */
    socketPath: string;
    token: string;
    close(): Promise<void>;
}
/** Serves the channel for one phase run. Close it when the runner exits. */
export declare function startRunChannel(options: RunChannelOptions): Promise<RunChannel>;
export declare const channelEnabled: (env?: NodeJS.ProcessEnv) => boolean;
/** Sends one request through the run's channel and returns the server's text. Throws the server's refusal as an Error. */
export declare function channelRequest(endpoint: ChannelEndpoint, body: unknown, env?: NodeJS.ProcessEnv, signal?: AbortSignal): Promise<string>;
