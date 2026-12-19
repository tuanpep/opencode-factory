import { type RunActivity, type Tokens } from './activity.ts';
export type SpanKind = 'step' | 'tool' | 'retry' | 'permission' | 'error';
export type SpanStatus = 'ok' | 'error' | 'running' | 'waiting';
export interface TraceSpan {
    /** Unique within the trace. */
    id: string;
    kind: SpanKind;
    /** The tool name, `step 3`, the permission action, or `retry 2`. */
    name: string;
    /** The step a tool call ran inside, when known. */
    parent?: string;
    /** ISO time. Missing only when the event carried no time. */
    start?: string;
    /** ISO time. Missing while the span is still running. */
    end?: string;
    durationMs?: number;
    status: SpanStatus;
    /** A step's tokens (from its finish event). */
    tokens?: Tokens;
    /** USD, priced by OpenCode, on a step. */
    cost?: number;
    /** A short preview of the tool input (or the permission resources). Untrusted text. */
    input?: string;
    /** A short preview of the tool output, or the retry message, or the error. Untrusted text. */
    output?: string;
}
export interface RunTrace {
    run: string;
    /** The OpenCode session, once an event named it. */
    session?: string;
    spans: TraceSpan[];
    /** How many spans the file holds; more than `spans.length` when it was capped. */
    total: number;
    truncated: boolean;
}
export declare const MAX_SPANS = 500;
export declare const PREVIEW_CHARS = 400;
/** Only this much of the events file is read, so a huge run cannot exhaust memory. */
export declare const MAX_TRACE_BYTES = 8000000;
/**
 * Builds the trace from the parsed lines of an events file. Unknown or broken events are skipped. `activity` adds the
 * run's current permission wait and provider retry, which the event file does not hold.
 */
export declare function buildTrace(run: string, lines: readonly unknown[], activity?: RunActivity): RunTrace;
/**
 * The trace of one run, or undefined when the run has no events file and no log. An active run's file is read as it
 * grows; a run from a `{ command }` runner has a log but no events, so its trace is empty.
 */
export declare function readRunTrace(directory: string, run: string): RunTrace | undefined;
