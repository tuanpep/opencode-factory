import { runCommand, type StationOverrides, type StationRun } from './stations.ts';
/** Probes one review run may start. */
export declare const PROBE_LIMIT = 5;
export interface ProbeRun extends StationRun {
    /** The checkout whose committed config decides; the reviewed worktree's own copy is the builder's to change. */
    project?: string | undefined;
    overrides?: StationOverrides & {
        runCommand?: typeof runCommand;
    };
}
export declare function runProbe(directory: string, { session, input, signal, project, overrides }: ProbeRun): Promise<string>;
