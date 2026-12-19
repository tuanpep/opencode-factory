import { closeSync, existsSync, openSync, readSync, statSync } from 'node:fs';
import { readRunActivity, runLogPath } from './monitor.js';
import { readTokens } from './activity.js';
import { factoryStatePath } from './state.js';
import { isRecord } from './types.js';
export const MAX_SPANS = 500;
export const PREVIEW_CHARS = 400;
/** Only this much of the events file is read, so a huge run cannot exhaust memory. */
export const MAX_TRACE_BYTES = 8_000_000;
const RUN_ID = /^run-\d{14}-[0-9a-f]{6}$/;
const clip = (text, max) => (text.length > max ? `${text.slice(0, max)}…` : text);
// Keep newlines and tabs, drop other control characters: the preview is text, never markup or terminal codes.
// eslint-disable-next-line no-control-regex
const clean = (text) => text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '');
const preview = (text) => clip(clean(text).trim(), PREVIEW_CHARS);
const str = (value) => (typeof value === 'string' ? value : undefined);
const time = (value) => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined);
const iso = (ms) => (ms === undefined ? undefined : new Date(ms).toISOString());
function inputPreview(input) {
    if (input === undefined || input === null)
        return undefined;
    if (typeof input === 'string')
        return preview(input) || undefined;
    try {
        return preview(JSON.stringify(input)) || undefined;
    }
    catch {
        return undefined;
    }
}
function span(base) {
    const { startMs, endMs, ...rest } = base;
    const out = { ...rest };
    if (startMs !== undefined)
        out.start = iso(startMs);
    if (endMs !== undefined) {
        out.end = iso(endMs);
        if (startMs !== undefined)
            out.durationMs = Math.max(0, endMs - startMs);
    }
    return out;
}
/**
 * Builds the trace from the parsed lines of an events file. Unknown or broken events are skipped. `activity` adds the
 * run's current permission wait and provider retry, which the event file does not hold.
 */
export function buildTrace(run, lines, activity) {
    const spans = [];
    const toolAt = new Map();
    let session;
    let openStep;
    let steps = 0;
    let errors = 0;
    for (const event of lines) {
        if (!isRecord(event))
            continue;
        if (!session && typeof event.sessionID === 'string' && event.sessionID)
            session = event.sessionID;
        const part = isRecord(event.part) ? event.part : {};
        const stamp = time(event.timestamp);
        switch (event.type) {
            case 'step_start': {
                steps++;
                const id = `step-${steps}`;
                openStep = { id, startMs: stamp, index: spans.length };
                spans.push(span({ id, kind: 'step', name: `step ${steps}`, status: 'running', startMs: stamp }));
                break;
            }
            case 'step_finish': {
                const tokens = readTokens(part.tokens);
                const cost = typeof part.cost === 'number' && Number.isFinite(part.cost) ? part.cost : undefined;
                const failed = part.reason === 'error';
                if (openStep) {
                    const done = span({ id: openStep.id, kind: 'step', name: `step ${steps}`, status: failed ? 'error' : 'ok', startMs: openStep.startMs, endMs: stamp });
                    if (tokens)
                        done.tokens = tokens;
                    if (cost !== undefined)
                        done.cost = cost;
                    spans[openStep.index] = done;
                    openStep = undefined;
                }
                else {
                    // A finish with no start in the file (it was cut off): keep the numbers.
                    steps++;
                    const done = span({ id: `step-${steps}`, kind: 'step', name: `step ${steps}`, status: failed ? 'error' : 'ok', endMs: stamp });
                    if (tokens)
                        done.tokens = tokens;
                    if (cost !== undefined)
                        done.cost = cost;
                    spans.push(done);
                }
                break;
            }
            case 'tool_use': {
                const state = isRecord(part.state) ? part.state : {};
                const when = isRecord(state.time) ? state.time : {};
                const status = str(state.status);
                const callId = str(part.callID) ?? str(part.id) ?? str(part.partID) ?? `tool-${spans.length}`;
                const startMs = time(when.start) ?? stamp;
                const finished = status === 'completed' || status === 'error';
                const endMs = finished ? (time(when.end) ?? stamp) : undefined;
                const error = str(state.error);
                const output = error ?? str(state.output);
                const tool = span({
                    id: `tool-${callId}`,
                    kind: 'tool',
                    name: str(part.tool) ?? 'tool',
                    status: status === 'error' ? 'error' : finished ? 'ok' : 'running',
                    startMs,
                    endMs,
                });
                if (openStep)
                    tool.parent = openStep.id;
                const input = inputPreview(state.input);
                if (input)
                    tool.input = input;
                if (output)
                    tool.output = preview(output);
                // The stream repeats a call as it moves from running to done; the last copy wins.
                const seen = toolAt.get(tool.id);
                if (seen === undefined) {
                    toolAt.set(tool.id, spans.length);
                    spans.push(tool);
                }
                else
                    spans[seen] = tool;
                break;
            }
            case 'error': {
                errors++;
                const error = isRecord(event.error) ? event.error : {};
                const data = isRecord(error.data) ? error.data : {};
                const message = str(data.message) ?? str(error.message) ?? 'error';
                const failed = span({ id: `error-${errors}`, kind: 'error', name: str(error.name) ?? 'error', status: 'error', startMs: stamp, output: preview(message) });
                if (openStep)
                    failed.parent = openStep.id;
                spans.push(failed);
                break;
            }
        }
    }
    if (activity?.permission) {
        const at = Date.parse(activity.permission.at);
        spans.push(span({ id: 'permission-now', kind: 'permission', name: activity.permission.action, status: 'waiting', startMs: Number.isFinite(at) ? at : undefined, input: preview(activity.permission.resources.join('\n')) || undefined }));
    }
    if (activity?.retry) {
        const updated = Date.parse(activity.updatedAt);
        const next = activity.retry.next ? Date.parse(activity.retry.next) : NaN;
        spans.push(span({ id: 'retry-now', kind: 'retry', name: `retry ${activity.retry.attempt}`, status: 'waiting', startMs: Number.isFinite(updated) ? updated : undefined, endMs: Number.isFinite(next) ? next : undefined, output: preview(activity.retry.message) || undefined }));
    }
    const total = spans.length;
    const trace = { run, spans: spans.slice(0, MAX_SPANS), total, truncated: total > MAX_SPANS };
    if (session)
        trace.session = session;
    return trace;
}
function readHead(path, limit) {
    const size = statSync(path).size;
    const fd = openSync(path, 'r');
    try {
        const buffer = Buffer.alloc(Math.min(size, limit));
        const read = readSync(fd, buffer, 0, buffer.length, 0);
        return buffer.subarray(0, read).toString('utf8');
    }
    finally {
        closeSync(fd);
    }
}
function parseLines(text) {
    const lines = [];
    for (const line of text.split('\n')) {
        if (!line.trim())
            continue;
        try {
            lines.push(JSON.parse(line));
        }
        catch {
            // A line cut off at the byte limit, or one that is not JSON.
        }
    }
    return lines;
}
/**
 * The trace of one run, or undefined when the run has no events file and no log. An active run's file is read as it
 * grows; a run from a `{ command }` runner has a log but no events, so its trace is empty.
 */
export function readRunTrace(directory, run) {
    if (!RUN_ID.test(run))
        return undefined;
    const events = factoryStatePath(directory, `runs/${run}.events.jsonl`);
    const hasEvents = existsSync(events);
    if (!hasEvents && !runLogPath(directory, run))
        return undefined;
    const lines = hasEvents ? parseLines(readHead(events, MAX_TRACE_BYTES)) : [];
    return buildTrace(run, lines, readRunActivity(directory, run));
}
