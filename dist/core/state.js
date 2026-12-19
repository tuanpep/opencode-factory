import { statSync } from 'node:fs';
import { join } from 'node:path';
import { isAbsolute, tryGit } from './git.js';
import { appendJsonLine, readJsonLines } from './json.js';
const eventsCache = new Map();
// A checkout's common Git directory does not move while a process runs; epic automation resolves it many times a
// tick, so each process asks git once per directory. Failures are not cached, so a later `git init` is seen.
const commonDirCache = new Map();
function factoryRoot(directory) {
    const hit = commonDirCache.get(directory);
    if (hit !== undefined)
        return hit;
    const output = tryGit(directory, ['rev-parse', '--git-common-dir'], { timeout: 10000 });
    if (output === undefined)
        throw new Error('Factory needs a Git checkout to record its state.');
    const common = output.trim();
    const root = join(isAbsolute(common) ? common : join(directory, common), 'factory');
    commonDirCache.set(directory, root);
    return root;
}
// Factory state lives in the common Git directory, so it never shows up as a change in the checkout, and a run in a
// linked worktree (an epic child) reads and writes the same board as the main checkout.
export function factoryStatePath(directory, name) {
    return join(factoryRoot(directory), name);
}
/** JSON Lines read through a cache keyed on the file's mtime and size, so an unchanged file is parsed once. */
const linesCache = new Map();
export function readJsonLinesCached(path) {
    let stamp;
    try {
        const stat = statSync(path);
        stamp = `${stat.mtimeMs}:${stat.size}`;
    }
    catch {
        return [];
    }
    const hit = linesCache.get(path);
    if (hit && hit.stamp === stamp)
        return hit.items;
    const items = readJsonLines(path);
    linesCache.set(path, { stamp, items });
    return items;
}
export function appendFactoryEvent(directory, event) {
    const path = factoryStatePath(directory, 'events.jsonl');
    appendJsonLine(path, event);
    eventsCache.delete(path);
}
export function readFactoryEvents(directory) {
    const path = factoryStatePath(directory, 'events.jsonl');
    let mtimeMs = -1;
    try {
        mtimeMs = statSync(path).mtimeMs;
    }
    catch {
        return [];
    }
    const hit = eventsCache.get(path);
    if (hit && hit.mtimeMs === mtimeMs)
        return hit.events;
    const events = readJsonLines(path);
    eventsCache.set(path, { mtimeMs, events });
    return events;
}
/** The file `factory daemon` keeps with its process ID, so the monitor can tell whether a daemon is alive. */
export const DAEMON_FILE = 'daemon.pid';
