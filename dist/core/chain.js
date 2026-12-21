import { createHash } from 'node:crypto';
import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, rmSync, statSync, writeSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { takeOverStaleLock } from './beads.js';
import { errorCode } from './types.js';
const GENESIS = 'genesis';
const sha = (text) => createHash('sha256').update(text).digest('hex');
const sleeper = new Int32Array(new SharedArrayBuffer(4));
const LOCK_STALE_MS = 10000;
function prevOf(line) {
    try {
        const value = JSON.parse(line);
        return value && typeof value === 'object' && typeof value.prev === 'string' ? value.prev : undefined;
    }
    catch {
        return undefined;
    }
}
/** Checks the chain of a log's text. Legacy unchained lines before the first genesis line are allowed. */
export function verifyChain(text) {
    const lines = text.split('\n');
    let before;
    let beforeChained = false;
    let chained = false;
    for (let index = 0; index < lines.length; index++) {
        const line = lines[index];
        if (!line.trim())
            continue;
        const prev = prevOf(line);
        if (prev !== undefined) {
            chained = true;
            const expected = before === undefined || !beforeChained ? GENESIS : sha(before);
            if (prev !== expected)
                return { status: 'broken', line: index + 1 };
        }
        before = line;
        beforeChained = prev !== undefined;
    }
    return { status: chained ? 'ok' : 'unchained' };
}
/** The last non-empty line, read from the tail of the file. Also whether the file ends with a newline. */
function readLastLine(fd) {
    const size = fstatSync(fd).size;
    if (size === 0)
        return { line: '', endsWithNewline: true };
    const chunks = [];
    let end = size;
    let total = 0;
    let endsWithNewline = true;
    let first = true;
    while (end > 0) {
        const start = Math.max(0, end - 65536);
        const chunk = Buffer.alloc(end - start);
        readSync(fd, chunk, 0, chunk.length, start);
        if (first) {
            endsWithNewline = chunk[chunk.length - 1] === 0x0a;
            first = false;
        }
        chunks.unshift(chunk);
        total += chunk.length;
        end = start;
        const joined = Buffer.concat(chunks, total);
        let stop = joined.length;
        while (stop > 0 && (joined[stop - 1] === 0x0a || joined[stop - 1] === 0x0d))
            stop--;
        const newline = joined.lastIndexOf(0x0a, stop - 1);
        if ((newline >= 0 && stop > 0) || end === 0) {
            return { line: joined.subarray(newline + 1, stop).toString('utf8'), endsWithNewline };
        }
    }
    return { line: '', endsWithNewline };
}
function lockHolderAlive(path) {
    try {
        const text = readFileSync(path, 'utf8');
        if (Date.now() - statSync(path).mtimeMs > LOCK_STALE_MS)
            return false;
        // A lock just created may not hold its pid yet: treat it as held until it is old.
        if (!text)
            return true;
        const pid = Number(text);
        if (!Number.isInteger(pid) || pid <= 0)
            return false;
        process.kill(pid, 0);
        return true;
    }
    catch (error) {
        // A lock that vanished while it was read is not stale: the caller retries.
        return errorCode(error) === 'EPERM' || errorCode(error) === 'ENOENT';
    }
}
/** Holds a short O_EXCL lock file next to the log. A lock whose process is gone, or that is old, is taken over. */
function withLogLock(path, fn) {
    const lock = `${path}.lock`;
    const deadline = Date.now() + 15000;
    for (;;) {
        try {
            writeFileSync(lock, String(process.pid), { flag: 'wx' });
            break;
        }
        catch (error) {
            // Windows may deny an exclusive open briefly while the prior writer's lock is being deleted.
            if (process.platform === 'win32' && errorCode(error) === 'EPERM' && Date.now() < deadline) {
                Atomics.wait(sleeper, 0, 0, 5);
                continue;
            }
            if (errorCode(error) !== 'EEXIST')
                throw error;
            if (!lockHolderAlive(lock)) {
                takeOverStaleLock(lock);
                continue;
            }
            if (Date.now() > deadline)
                throw new Error(`Another Factory process holds the lock on ${path}.`);
            Atomics.wait(sleeper, 0, 0, 5);
        }
    }
    try {
        return fn();
    }
    finally {
        rmSync(lock, { force: true });
    }
}
/** Appends one chained JSON line. Reading the last line and appending happen under a lock. */
export function appendChained(path, value) {
    mkdirSync(dirname(path), { recursive: true });
    withLogLock(path, () => {
        const fd = openSync(path, 'a+');
        try {
            const { line, endsWithNewline } = readLastLine(fd);
            const prev = line && prevOf(line) !== undefined ? sha(line) : GENESIS;
            writeSync(fd, `${endsWithNewline ? '' : '\n'}${JSON.stringify({ ...value, prev })}\n`);
        }
        finally {
            closeSync(fd);
        }
    });
}
const auditCache = new Map();
/** The chain status of a log file, cached by size and mtime. A missing file is unchained. */
export function auditFile(path) {
    let stamp;
    try {
        const stat = statSync(path);
        stamp = `${stat.size}:${stat.mtimeMs}`;
    }
    catch {
        return { status: 'unchained' };
    }
    const hit = auditCache.get(path);
    if (hit && hit.stamp === stamp)
        return hit.result;
    const result = existsSync(path) ? verifyChain(readFileSync(path, 'utf8')) : { status: 'unchained' };
    auditCache.set(path, { stamp, result });
    return result;
}
