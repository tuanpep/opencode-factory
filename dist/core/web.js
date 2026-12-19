import { randomBytes, timingSafeEqual } from 'node:crypto';
import { chmodSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { hostname, networkInterfaces } from 'node:os';
import { dirname } from 'node:path';
import { API_VERSION, EventBuffer, diffApi, formatSse, parseLastEventId } from './api.js';
import { readApprovals } from './approvals.js';
import { autoLogPath, autoRunning, readAutoStates, realAutoBeads, releaseChild, requestAutoStop, sendBackWithNote } from './auto.js';
import { isIssueID } from './beads.js';
import { decideApproval } from './board.js';
import { DEFAULT_GUARDED_PATHS } from './config.js';
import { collectBoard } from './daemon.js';
import { approveAndStart, autoDecidedIssues, cachedBeads, collectCapacity, collectEpic, mergeQueueIssues, personApprovals, collectIssue, epicSummaries, runHealth, runIsActive, runLogPath, stateRoot, stateSignature } from './monitor.js';
import { readRuns } from './runner.js';
import { parseSince, readStats } from './stats.js';
import { readRunTrace } from './trace.js';
import { readSettings, saveSettings, settingsFromForm } from './settings.js';
import { readFactoryEvents } from './state.js';
import { errorCode, errorMessage } from './types.js';
import { escape, renderBoard, renderEpic, renderError, renderIssue, renderSettings } from './web-views.js';
export { renderBoard } from './web-views.js';
const TOKEN_SHAPE = /^[A-Za-z0-9_-]{16,128}$/;
/**
 * The token kept in `path`: reused when the file holds one of the expected shape, otherwise a new one is written
 * there (parents created, mode 0o600; Windows ignores the mode).
 */
export function resolveTokenFile(path) {
    try {
        const existing = readFileSync(path, 'utf8').trim();
        if (TOKEN_SHAPE.test(existing))
            return { token: existing, created: false };
    }
    catch { }
    const token = randomBytes(18).toString('base64url');
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `${token}\n`, { mode: 0o600 });
    try {
        chmodSync(path, 0o600);
    }
    catch { }
    return { token, created: true };
}
const packageVersion = (() => {
    try {
        const parsed = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
        return parsed && typeof parsed === 'object' && 'version' in parsed && typeof parsed.version === 'string' ? parsed.version : 'unknown';
    }
    catch {
        return 'unknown';
    }
})();
const RUN_ID = /^run-\d{14}-[0-9a-f]{6}$/;
const safeRead = (fn, fallback) => {
    try {
        return fn();
    }
    catch {
        return fallback;
    }
};
function sameToken(given, token) {
    const a = Buffer.from(String(given ?? ''));
    const b = Buffer.from(token);
    return a.length === b.length && timingSafeEqual(a, b);
}
export class BodyTooLarge extends Error {
}
/** A form body of at most `limit` bytes, counted in bytes so a multi-byte body cannot slip past the limit. */
function readBody(request, limit = 8192) {
    return new Promise((resolve, reject) => {
        const declared = Number(request.headers['content-length']);
        if (Number.isFinite(declared) && declared > limit)
            return reject(new BodyTooLarge('Body too large'));
        const chunks = [];
        let size = 0;
        let done = false;
        request.on('data', (chunk) => {
            if (done)
                return;
            size += chunk.length;
            if (size > limit) {
                done = true;
                request.pause();
                return reject(new BodyTooLarge('Body too large'));
            }
            chunks.push(chunk);
        });
        request.on('end', () => {
            if (done)
                return;
            done = true;
            resolve(new URLSearchParams(Buffer.concat(chunks).toString('utf8')));
        });
        request.on('error', (error) => {
            if (done)
                return;
            done = true;
            reject(error);
        });
    });
}
/** Open live streams per server; past it a new one is refused, so a stuck page cannot exhaust file handles. */
export const MAX_STREAMS = 64;
/** Reads at most `limit` bytes of a file from `start`. */
function readRange(path, start, limit) {
    const fd = openSync(path, 'r');
    try {
        const buffer = Buffer.alloc(limit);
        const read = readSync(fd, buffer, 0, limit, start);
        return buffer.subarray(0, read).toString('utf8');
    }
    finally {
        closeSync(fd);
    }
}
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
const WILDCARD = new Set(['0.0.0.0', '::', '[::]']);
const bracket = (address) => (address.includes(':') && !address.startsWith('[') ? `[${address}]` : address);
const unbracket = (address) => address.replace(/^\[|\]$/g, '');
/** Addresses to listen on, first one primary: loopback over IPv4 and IPv6 (Windows browsers try ::1 first), plus `host`. */
export function listenAddresses(host) {
    const bare = host ? unbracket(host.trim().toLowerCase()) : undefined;
    if (bare === '::')
        return [{ address: '::', optional: false }];
    const v4 = bare === '0.0.0.0' ? '0.0.0.0' : '127.0.0.1';
    const list = [{ address: v4, optional: false }, { address: '::1', optional: true }];
    if (bare && bare !== '0.0.0.0' && !LOOPBACK.has(bare))
        list.push({ address: bare, optional: false });
    return list;
}
/** Host names a browser may send for this board (`name:port`, lower case). */
export function allowedHosts(port, host, interfaces = networkInterfaces(), name = hostname()) {
    const names = new Set(['127.0.0.1', 'localhost', '[::1]']);
    const bare = host ? unbracket(host.trim().toLowerCase()) : undefined;
    if (bare && WILDCARD.has(bare)) {
        for (const list of Object.values(interfaces))
            for (const item of list ?? [])
                if (!item.address.startsWith('fe80:'))
                    names.add(bracket(item.address.toLowerCase()));
        if (name)
            names.add(name.toLowerCase());
    }
    else if (bare && !LOOPBACK.has(bare))
        names.add(bracket(bare));
    return [...names].map((value) => `${value}:${port}`);
}
function listenOn(server, port, address) {
    return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, address, () => {
            server.off('error', reject);
            resolve();
        });
    });
}
const BY = 'person (web board)';
const saved = ({ path, commit, changed }) => (changed ? `Saved ${path} in commit ${commit}.` : `Nothing changed in ${path}.`);
export function createWebBoard(directory, { port = 4477, portAttempts = 1, host, token = randomBytes(18).toString('base64url'), pollSeconds = 2, overrides = {} } = {}) {
    const beads = cachedBeads(overrides.beads ?? realAutoBeads);
    const loadBoard = overrides.collectBoard ?? ((dir) => collectBoard(dir, { show: beads.show, ...(beads.showMany ? { showMany: beads.showMany } : {}) }));
    const deps = { beads, ...(overrides.config ? { config: overrides.config } : {}) };
    const streams = new Set();
    let root;
    const stateDir = () => (root ??= stateRoot(directory));
    // Port 0 asks the system for a free port, known once the server listens.
    const boundPort = () => {
        const address = server.address();
        return address && typeof address === 'object' ? address.port : port;
    };
    let accepted;
    const hosts = () => (accepted ??= allowedHosts(boundPort(), host));
    const extras = [];
    const handler = async (request, response) => {
        const nonce = randomBytes(16).toString('base64');
        const send = (status, body, type = 'text/html; charset=utf-8', headers = {}) => {
            response.writeHead(status, {
                'content-type': type,
                'cache-control': 'no-store',
                'x-frame-options': 'DENY',
                'x-content-type-options': 'nosniff',
                'cross-origin-opener-policy': 'same-origin',
                'cross-origin-resource-policy': 'same-origin',
                'referrer-policy': 'same-origin',
                'content-security-policy': `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,
                ...headers,
            });
            response.end(body);
        };
        try {
            const requestHost = request.headers.host?.toLowerCase();
            // A local board only: other host names (DNS rebinding) and other origins (cross-site forms) are refused.
            if (!requestHost || !hosts().includes(requestHost)) {
                return send(403, `Forbidden host ${request.headers.host ?? '(none)'}. Open one of: ${hosts().map((value) => `http://${value}/`).join(', ')}. From another machine or a WSL setup where localhost does not reach WSL, restart with factory serve --host 0.0.0.0.`, 'text/plain');
            }
            const url = new URL(request.url ?? '/', `http://${requestHost}`);
            const ctx = (flash) => ({ token, nonce, path: url.pathname, flash });
            const flash = url.searchParams.get('flash')?.slice(0, 2000) || undefined;
            if (url.pathname.startsWith('/api/v1/') || url.pathname === '/api/v1')
                return await v1(request, response, url, send);
            if (request.method === 'GET') {
                if (!sameToken(url.searchParams.get('token'), token))
                    return send(403, 'Open the address that `factory serve` printed.', 'text/plain');
                if (url.pathname === '/' || url.pathname === '/api/board') {
                    const board = await loadBoard(directory);
                    if (url.pathname === '/api/board')
                        return send(200, JSON.stringify(board), 'application/json');
                    const queued = mergeQueueIssues(directory);
                    const owned = autoDecidedIssues(directory, deps);
                    const columns = Object.fromEntries(Object.entries(board.columns).map(([phase, cards]) => [phase, cards.map((card) => ({ ...card, approvals: personApprovals(card.approvals, queued, owned) }))]));
                    const shown = { ...board, columns, approvals: personApprovals(board.approvals, queued, owned) };
                    return send(200, renderBoard(ctx(flash), shown, epicSummaries(directory), runHealth(directory, deps)));
                }
                if (url.pathname === '/epic') {
                    const id = url.searchParams.get('id')?.trim() ?? '';
                    if (!isIssueID(id))
                        return send(400, 'Give an epic ID.', 'text/plain');
                    return send(303, '', 'text/plain', { location: `/epic/${encodeURIComponent(id)}?token=${encodeURIComponent(token)}` });
                }
                const page = /^\/(epic|issue)\/([^/]+)$/.exec(url.pathname);
                if (page) {
                    const id = safeRead(() => decodeURIComponent(page[2] ?? ''), '');
                    if (!isIssueID(id))
                        return send(400, 'Not a Beads issue ID.', 'text/plain');
                    if (page[1] === 'epic')
                        return send(200, renderEpic(ctx(flash), await collectEpic(directory, id, deps)));
                    const view = await collectIssue(directory, id, deps);
                    const run = url.searchParams.get('run');
                    const path = run ? runLogPath(directory, run) : undefined;
                    const past = run && path ? { run, text: readRange(path, Math.max(0, statSync(path).size - 200_000), 200_000) } : undefined;
                    return send(200, renderIssue(ctx(flash), view, past));
                }
                if (url.pathname === '/settings')
                    return send(200, renderSettings(ctx(flash), readSettings(directory), { guardedPaths: DEFAULT_GUARDED_PATHS }));
                if (url.pathname === '/api/stream')
                    return openStreams() >= MAX_STREAMS ? send(503, 'Too many open streams.', 'text/plain') : stream(response);
                if (url.pathname === '/api/log') {
                    const run = url.searchParams.get('run') ?? '';
                    const path = runLogPath(directory, run);
                    if (!path)
                        return send(404, 'No such run log.', 'text/plain');
                    if (openStreams() >= MAX_STREAMS)
                        return send(503, 'Too many open streams.', 'text/plain');
                    return tailLog(response, path, () => runIsActive(stateDir() ?? '', run));
                }
                return send(404, 'Not found', 'text/plain');
            }
            if (request.method === 'POST') {
                const origin = request.headers.origin;
                if (origin && !hosts().map((value) => `http://${value}`).includes(origin.toLowerCase()))
                    return send(403, 'Cross-origin request refused', 'text/plain');
                if (request.headers['sec-fetch-site'] === 'cross-site')
                    return send(403, 'Cross-site request refused', 'text/plain');
                // The settings form carries the whole config; other forms are small.
                let body;
                try {
                    body = await readBody(request, url.pathname.startsWith('/settings') ? 65536 : 8192);
                }
                catch (error) {
                    if (!(error instanceof BodyTooLarge))
                        throw error;
                    response.setHeader('connection', 'close');
                    return send(413, 'Request body too large.', 'text/plain');
                }
                if (!sameToken(body.get('token'), token))
                    return send(403, 'Bad token', 'text/plain');
                const backPath = body.get('back') ?? '/';
                const back = /^\/(?:(?:epic|issue)\/[A-Za-z0-9_.-]+|settings)?$/.test(backPath) ? backPath : '/';
                const done = (message) => send(303, '', 'text/plain', { location: `${back}?token=${encodeURIComponent(token)}${message ? `&flash=${encodeURIComponent(message.slice(0, 1500))}` : ''}` });
                const id = (name) => {
                    const value = body.get(name) ?? '';
                    if (!isIssueID(value))
                        throw new Error(`${name} must be a Beads issue ID.`);
                    return value;
                };
                try {
                    switch (url.pathname) {
                        case '/decide':
                            await (overrides.decideApproval ?? decideApproval)(directory, body.get('id') ?? '', body.get('decision'), { by: 'web board', note: body.get('note')?.slice(0, 500) || undefined });
                            return done();
                        case '/epic/start':
                            return done(await approveAndStart(directory, id('epic'), { ...deps, ...(overrides.spawn ? { spawn: overrides.spawn } : {}) }));
                        case '/epic/stop':
                            return done(requestAutoStop(directory, id('epic')));
                        case '/child/release':
                            return done(await releaseChild(directory, id('epic'), id('issue'), { by: BY, beads }));
                        case '/child/send-back':
                            return done(await sendBackWithNote(directory, id('issue'), body.get('note') ?? '', { by: BY, beads }));
                        case '/settings':
                            return done(saved(saveSettings(directory, JSON.stringify(settingsFromForm(body, readSettings(directory).raw)), { base: body.get('base') ?? '' })));
                        case '/settings/json':
                            return done(saved(saveSettings(directory, body.get('json') ?? '', { base: body.get('base') ?? '' })));
                        default:
                            return send(404, 'Not found', 'text/plain');
                    }
                }
                catch (error) {
                    return send(409, renderError(ctx(), errorMessage(error), back));
                }
            }
            return send(405, 'Method not allowed', 'text/plain');
        }
        catch (error) {
            if (!response.headersSent)
                return send(500, escape(errorMessage(error)), 'text/plain');
            response.end();
        }
    };
    const server = createServer(handler);
    server.on('close', () => {
        stopPoller();
        for (const extra of extras)
            extra.close();
    });
    async function v1(request, response, url, send) {
        const json = (status, body) => send(status, JSON.stringify(body), 'application/json; charset=utf-8');
        const fail = (status, error) => json(status, { error });
        try {
            const bearer = /^Bearer\s+(.+)$/i.exec(request.headers.authorization ?? '')?.[1]?.trim();
            if (!sameToken(bearer, token) && !sameToken(url.searchParams.get('token'), token))
                return fail(403, 'Missing or bad token. Send Authorization: Bearer <token>, or ?token=<token>.');
            if (request.method !== 'GET')
                return fail(405, 'The v1 API only reads.');
            const path = url.pathname.replace(/^\/api\/v1\/?/, '').replace(/\/$/, '');
            const parts = path.split('/');
            const idOf = (raw) => {
                try {
                    return decodeURIComponent(raw ?? '');
                }
                catch {
                    return '';
                }
            };
            const number = (name, fallback, max) => {
                const raw = url.searchParams.get(name);
                if (raw === null || raw === '')
                    return fallback;
                if (!/^\d+$/.test(raw) || Number(raw) < 1)
                    return undefined;
                return Math.min(Number(raw), max);
            };
            const issueFilter = url.searchParams.get('issue');
            if (issueFilter && !isIssueID(issueFilter))
                return fail(400, 'issue must be a Beads issue ID.');
            switch (parts[0]) {
                case 'health':
                    if (parts.length !== 1)
                        break;
                    return json(200, { version: API_VERSION, factory: packageVersion, stateDir: stateDir() !== undefined, time: new Date().toISOString() });
                case 'board':
                    if (parts.length !== 1)
                        break;
                    return json(200, await loadBoard(directory));
                case 'capacity':
                    if (parts.length !== 1)
                        break;
                    return json(200, collectCapacity(directory, deps));
                case 'stats': {
                    if (parts.length !== 1)
                        break;
                    const by = url.searchParams.get('by') ?? 'phase';
                    if (by !== 'phase' && by !== 'day')
                        return fail(400, 'by must be phase or day.');
                    let since;
                    try {
                        since = parseSince(url.searchParams.get('since') ?? undefined);
                    }
                    catch (error) {
                        return fail(400, errorMessage(error));
                    }
                    return json(200, readStats(directory, { since, by }));
                }
                case 'stream':
                    if (parts.length !== 1)
                        break;
                    if (openStreams() >= MAX_STREAMS)
                        return fail(503, 'Too many open streams.');
                    return v1Stream(request, response, url);
                case 'epics': {
                    if (parts.length === 1)
                        return json(200, epicSummaries(directory));
                    const id = idOf(parts[1]);
                    if (parts.length !== 2 && !(parts.length === 3 && parts[2] === 'log'))
                        break;
                    if (!isIssueID(id))
                        return fail(400, 'Not a Beads issue ID.');
                    if (parts.length === 3) {
                        const file = autoLogPath(directory, id);
                        if (!existsSync(file))
                            return fail(404, `No log for epic ${id}.`);
                        if (String(request.headers.accept ?? '').includes('text/event-stream')) {
                            if (openStreams() >= MAX_STREAMS)
                                return fail(503, 'Too many open streams.');
                            return tailLog(response, file, () => autoRunning(directory, id));
                        }
                        return send(200, readRange(file, Math.max(0, statSync(file).size - 200_000), 200_000), 'text/plain; charset=utf-8');
                    }
                    if (parts.length !== 2)
                        break;
                    const view = await collectEpic(directory, id, deps);
                    if (!view.state && !view.title)
                        return fail(404, `No epic ${id}.`);
                    return json(200, view);
                }
                case 'issues': {
                    const id = idOf(parts[1]);
                    if (parts.length !== 2)
                        break;
                    if (!isIssueID(id))
                        return fail(400, 'Not a Beads issue ID.');
                    const view = await collectIssue(directory, id, deps);
                    if (!view.issue && !view.events.length && !view.runs.length && !view.child)
                        return fail(404, `No issue ${id}.`);
                    return json(200, view);
                }
                case 'events': {
                    if (parts.length !== 1)
                        break;
                    const limit = number('limit', 200, 1000);
                    if (limit === undefined)
                        return fail(400, 'limit must be a positive integer.');
                    const sinceRaw = url.searchParams.get('since');
                    const since = sinceRaw ? Date.parse(sinceRaw) : undefined;
                    if (since !== undefined && !Number.isFinite(since))
                        return fail(400, 'since must be an ISO time.');
                    const list = safeRead(() => readFactoryEvents(directory), []).filter((event) => {
                        if (issueFilter && event.issue !== issueFilter)
                            return false;
                        if (since === undefined)
                            return true;
                        const at = Date.parse(String(event.at ?? event.ts ?? ''));
                        return Number.isFinite(at) && at > since;
                    });
                    return json(200, list.slice(-limit));
                }
                case 'runs': {
                    if (parts[1] === 'active' && parts.length === 2)
                        return json(200, runHealth(directory, deps));
                    if (parts.length === 1) {
                        const limit = number('limit', 50, 500);
                        if (limit === undefined)
                            return fail(400, 'limit must be a positive integer.');
                        const list = safeRead(() => readRuns(directory), []).filter((run) => !issueFilter || run.issue === issueFilter);
                        return json(200, list.reverse().slice(0, limit));
                    }
                    if (parts.length === 3 && parts[2] === 'trace') {
                        const run = idOf(parts[1]);
                        if (!RUN_ID.test(run))
                            return fail(400, 'Not a run ID.');
                        const trace = readRunTrace(directory, run);
                        return trace ? json(200, trace) : fail(404, `No trace for run ${run}.`);
                    }
                    if (parts.length === 3 && parts[2] === 'log') {
                        const run = idOf(parts[1]);
                        if (!RUN_ID.test(run))
                            return fail(400, 'Not a run ID.');
                        const file = runLogPath(directory, run);
                        if (!file)
                            return fail(404, `No log for run ${run}.`);
                        if (String(request.headers.accept ?? '').includes('text/event-stream')) {
                            if (openStreams() >= MAX_STREAMS)
                                return fail(503, 'Too many open streams.');
                            return tailLog(response, file, () => runIsActive(stateDir() ?? '', run));
                        }
                        return send(200, readRange(file, Math.max(0, statSync(file).size - 200_000), 200_000), 'text/plain; charset=utf-8');
                    }
                    break;
                }
            }
            return fail(404, 'Not found.');
        }
        catch (error) {
            if (response.headersSent)
                return void response.end();
            return fail(500, errorMessage(error));
        }
    }
    // One poller feeds every v1 stream: it diffs a small snapshot of the state files and keeps the last 500 events.
    const buffer = new EventBuffer(500);
    const clients = new Set();
    const openStreams = () => streams.size + clients.size;
    let pollTimer;
    let beatTimer;
    let snapshot;
    let lastSignature;
    const readInput = () => ({
        events: safeRead(() => readFactoryEvents(directory), []),
        approvals: safeRead(() => readApprovals(directory), []),
        active: safeRead(() => runHealth(directory, deps), []),
        runs: safeRead(() => readRuns(directory), []),
        epics: safeRead(() => readAutoStates(directory), []),
    });
    function poll() {
        const dir = stateDir();
        if (!dir)
            return;
        const signature = stateSignature(dir);
        // Idle and stuck time pass without a file changing, so a run in flight keeps the poll going.
        if (signature === lastSignature && !(snapshot && Object.keys(snapshot.runs).length))
            return;
        lastSignature = signature;
        try {
            const { events, next } = diffApi(snapshot, readInput());
            snapshot = next;
            if (!events.length)
                return;
            for (const event of buffer.push(events))
                for (const client of clients)
                    client.write(formatSse(event));
        }
        catch { }
    }
    function startPoller() {
        if (pollTimer)
            return;
        poll();
        pollTimer = setInterval(poll, Math.max(0.01, pollSeconds) * 1000);
        pollTimer.unref();
        beatTimer = setInterval(() => {
            for (const client of clients)
                client.write(': keep-alive\n\n');
        }, 16_000);
        beatTimer.unref();
    }
    function stopPoller() {
        clearInterval(pollTimer);
        clearInterval(beatTimer);
        pollTimer = beatTimer = undefined;
        for (const client of clients)
            client.end();
        clients.clear();
    }
    function v1Stream(request, response, url) {
        response.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', connection: 'keep-alive', 'x-accel-buffering': 'no' });
        response.write('retry: 3000\n\n');
        const given = parseLastEventId(request.headers['last-event-id']) ?? parseLastEventId(url.searchParams.get('lastEventId'));
        if (given !== undefined) {
            const replay = buffer.since(given);
            if (replay.kind === 'resync')
                response.write(`id: ${buffer.lastId}\nevent: resync\ndata: {}\n\n`);
            else
                for (const event of replay.events)
                    response.write(formatSse(event));
        }
        clients.add(response);
        response.on('close', () => clients.delete(response));
    }
    const sse = (response) => {
        response.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', connection: 'keep-alive', 'x-accel-buffering': 'no' });
        response.write('retry: 3000\n\n');
        streams.add(response);
        response.on('close', () => streams.delete(response));
    };
    // Tells the page when any state file moved, so it refetches itself.
    function stream(response) {
        sse(response);
        const dir = stateDir();
        const signature = () => (dir ? stateSignature(dir) : '');
        let last = signature();
        let beats = 0;
        const timer = setInterval(() => {
            const next = signature();
            if (next !== last) {
                last = next;
                response.write(`event: change\ndata: ${Date.now()}\n\n`);
            }
            else if (++beats % 8 === 0)
                response.write(': keep-alive\n\n');
        }, pollSeconds * 1000);
        response.on('close', () => clearInterval(timer));
    }
    // Streams a log: the last 64 KB, then whatever it appends, until `active` says its writer has ended.
    function tailLog(response, path, active) {
        sse(response);
        let offset = Math.max(0, statSync(path).size - 65536);
        let idle = 0;
        const pump = () => {
            let size;
            try {
                size = statSync(path).size;
            }
            catch {
                return finish();
            }
            if (size < offset)
                offset = 0;
            if (size > offset) {
                const chunk = readRange(path, offset, Math.min(size - offset, 262144));
                offset += Buffer.byteLength(chunk);
                response.write(`data: ${JSON.stringify(chunk)}\n\n`);
                idle = 0;
            }
            else if (!active() && ++idle > 1)
                finish();
        };
        const timer = setInterval(pump, 1000);
        const finish = () => {
            clearInterval(timer);
            response.write('event: end\ndata: done\n\n');
            response.end();
        };
        response.on('close', () => clearInterval(timer));
        pump();
    }
    return {
        server,
        token,
        get url() {
            return `http://127.0.0.1:${boundPort()}/?token=${token}`;
        },
        get urls() {
            // Loopback first; then, for --host, the addresses another machine (or Windows, outside WSL) would use. IPv6
            // loopback and internal interfaces still answer but are not shown: Windows cannot reach WSL's [::1].
            const shown = [`127.0.0.1:${boundPort()}`, `localhost:${boundPort()}`];
            const bare = host ? unbracket(host.trim().toLowerCase()) : undefined;
            if (bare && WILDCARD.has(bare)) {
                for (const list of Object.values(networkInterfaces())) {
                    for (const item of list ?? [])
                        if (!item.internal && item.family === 'IPv4')
                            shown.push(`${item.address}:${boundPort()}`);
                }
                shown.push(`${hostname().toLowerCase()}:${boundPort()}`);
            }
            else if (bare && !LOOPBACK.has(bare))
                shown.push(`${bracket(bare)}:${boundPort()}`);
            return [...new Set(shown)].map((value) => `http://${value}/?token=${token}`);
        },
        async listen() {
            const [primary, ...rest] = listenAddresses(host);
            if (!primary)
                throw new Error('No address to listen on.');
            const attempts = port === 0 ? 1 : Math.max(1, portAttempts);
            for (let attempt = 0;; attempt++) {
                try {
                    await listenOn(server, port === 0 ? 0 : port + attempt, primary.address);
                    break;
                }
                catch (error) {
                    if (errorCode(error) !== 'EADDRINUSE')
                        throw error;
                    if (attempt + 1 >= attempts) {
                        const tried = attempts > 1 ? `Ports ${port}–${port + attempts - 1} are` : `Port ${port} is`;
                        throw new Error(`${tried} taken on ${primary.address}: another factory serve, or (WSL shares ports with Windows) a Windows program. Stop it, or pass --port.`);
                    }
                }
            }
            accepted = undefined;
            startPoller();
            for (const { address, optional } of rest) {
                const extra = createServer(handler);
                try {
                    await listenOn(extra, boundPort(), address);
                    extras.push(extra);
                }
                catch (error) {
                    // No IPv6 loopback here (or something else holds it): the IPv4 address still works.
                    if (optional)
                        continue;
                    server.close();
                    throw new Error(`Could not listen on ${address}:${boundPort()}: ${errorMessage(error)}`);
                }
            }
        },
    };
}
