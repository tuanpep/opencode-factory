import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { appendJsonLine, readJsonLines } from './json.js';
import { factoryStatePath } from './state.js';
// Not worktree.ts's runGit: that module records ref moves through this one.
function runGit(cwd, args, { timeout = 60000 } = {}) {
    const result = spawnSync('git', args, { cwd, encoding: 'utf8', timeout, windowsHide: true });
    return { ok: !result.error && result.status === 0, stdout: result.stdout ?? '' };
}
const WATCHED = ['refs/heads/', 'refs/tags/'];
export const REF_MOVES_LEDGER = 'ref-moves.jsonl';
function commonDir(directory) {
    const result = runGit(directory, ['rev-parse', '--path-format=absolute', '--git-common-dir'], { timeout: 10000 });
    return result.ok ? result.stdout.trim() : undefined;
}
function listRefs(directory) {
    const result = runGit(directory, ['for-each-ref', '--format=%(refname) %(objectname)', ...WATCHED], { timeout: 30000 });
    if (!result.ok)
        return undefined;
    const refs = {};
    for (const line of result.stdout.split('\n')) {
        const at = line.lastIndexOf(' ');
        if (at > 0)
            refs[line.slice(0, at)] = line.slice(at + 1);
    }
    return refs;
}
function readOrEmpty(path) {
    try {
        return readFileSync(path);
    }
    catch {
        return Buffer.alloc(0);
    }
}
function worktreeNames(common) {
    try {
        return readdirSync(join(common, 'worktrees')).sort();
    }
    catch {
        return [];
    }
}
/** What every ref looked like before the run. Undefined when Git cannot say (not a repository). */
export function snapshotRefs(directory) {
    const common = commonDir(directory);
    const refs = common ? listRefs(directory) : undefined;
    if (!common || !refs)
        return undefined;
    return { refs, packedRefs: createHash('sha256').update(readOrEmpty(join(common, 'packed-refs'))).digest('hex'), worktrees: worktreeNames(common), directory: common };
}
/** The branch a checkout has, such as `refs/heads/factory/app-1`, or undefined for a detached HEAD. */
export function currentBranchRef(workdir) {
    const result = runGit(workdir, ['symbolic-ref', '-q', 'HEAD'], { timeout: 10000 });
    const ref = result.ok ? result.stdout.trim() : '';
    return ref || undefined;
}
/** The Git directory of this checkout: `<common>/worktrees/<name>` or the common directory. */
export function ownGitDir(workdir) {
    const result = runGit(workdir, ['rev-parse', '--path-format=absolute', '--git-dir'], { timeout: 10000 });
    return result.ok ? result.stdout.trim() : undefined;
}
export function commonGitDir(workdir) {
    return commonDir(workdir);
}
/** Records that Factory moved the branch `workdir` has checked out (or `ref`) to its current value. */
export function noteRefMove(workdir, ref) {
    try {
        const name = ref ?? currentBranchRef(workdir);
        if (!name)
            return;
        const value = runGit(workdir, ['rev-parse', '--verify', '-q', name], { timeout: 10000 });
        if (!value.ok)
            return;
        appendJsonLine(factoryStatePath(workdir, REF_MOVES_LEDGER), { ref: name, sha: value.stdout.trim(), pid: process.pid });
    }
    catch { }
}
/**
 * Gives every ref that shares a directory with the run's branch a loose file. The sandbox makes each existing entry of
 * that directory read-only, but a ref that lives only in packed-refs has no entry, so a run could create a loose ref
 * over it. Writing the same value as a loose ref closes that. Returns the refs it wrote.
 */
export function looseSiblings(directory, branch) {
    if (!branch?.startsWith('refs/'))
        return [];
    const prefix = `${branch.split('/').slice(0, -1).join('/')}/`;
    const refs = listRefs(directory);
    const common = commonDir(directory);
    if (!refs || !common)
        return [];
    const wrote = [];
    for (const [ref, value] of Object.entries(refs)) {
        if (ref === branch || !ref.startsWith(prefix))
            continue;
        // Only the entry directly in the directory, or its first sub-directory, is an entry of that directory.
        const entry = ref.slice(prefix.length).split('/')[0];
        if (existsSync(join(common, prefix, entry)))
            continue;
        // git skips an update that changes nothing, so the loose file is written the way git writes one.
        try {
            mkdirSync(dirname(join(common, ref)), { recursive: true });
            writeFileSync(join(common, ref), `${value}\n`, { flag: 'wx' });
            wrote.push(ref);
        }
        catch { }
    }
    return wrote;
}
function ledgerLast(directory) {
    const last = new Map();
    for (const entry of readJsonLines(factoryStatePath(directory, REF_MOVES_LEDGER))) {
        if (typeof entry.ref === 'string' && typeof entry.sha === 'string')
            last.set(entry.ref, entry.sha);
    }
    return last;
}
/** The refs that moved or vanished during the run, apart from the ones that may. */
export function findMovedRefs(directory, before, { own, excuse = [], advanceBaseline = false } = {}) {
    const now = listRefs(directory);
    if (!now) {
        if (advanceBaseline)
            throw new Error('Cannot verify Git refs before primary review.');
        return { moved: [], worktrees: [] };
    }
    const ledger = ledgerLast(directory);
    const allowed = new Set([...excuse, ...(own ? [own] : [])]);
    const moved = [];
    for (const [ref, value] of Object.entries(before.refs)) {
        if (allowed.has(ref) || now[ref] === value || (now[ref] !== undefined && ledger.get(ref) === now[ref]))
            continue;
        moved.push({ ref, before: value, ...(now[ref] ? { after: now[ref] } : {}) });
    }
    const nowNames = new Set(worktreeNames(before.directory));
    const worktrees = before.worktrees.filter((name) => !nowNames.has(name));
    if (advanceBaseline && !moved.length && !worktrees.length) {
        before.refs = now;
        before.worktrees = [...nowNames];
    }
    return { moved, worktrees };
}
/** A branch Factory owns (`factory/<epic>` or `factory/<issue>`). Only these may be put back after a run. */
export const isFactoryBranch = (ref) => ref.startsWith('refs/heads/factory/');
/**
 * Puts Factory's own moved branches back, leaves every other ref alone, and says for each what happened and which
 * commit it had, so no work is lost.
 */
export function settleMovedRefs(directory, problems) {
    const failed = new Set(restoreRefs(directory, problems.moved.filter(({ ref }) => isFactoryBranch(ref))));
    const short = (sha) => sha?.slice(0, 12);
    const lines = describeProblems(problems);
    // describeProblems lists the moved refs first, in order.
    return lines.map((line, index) => {
        const item = problems.moved[index];
        if (!item)
            return line;
        if (!isFactoryBranch(item.ref))
            return `${line} left as it is; it was at ${short(item.before)}`;
        if (failed.has(item.ref))
            return `${line} NOT RESTORED; it was at ${short(item.before)}`;
        return `${line} put back${item.after ? `; it had ${short(item.after)}` : ''}`;
    });
}
/** Puts the moved refs back at their snapshot values. Returns the refs it could not restore. */
export function restoreRefs(directory, moved) {
    const failed = [];
    for (const { ref, before, after } of moved) {
        const result = runGit(directory, after ? ['update-ref', ref, before, after] : ['update-ref', ref, before]);
        if (!result.ok)
            failed.push(ref);
        else
            noteRefMove(directory, ref);
    }
    return failed;
}
/** Report lines such as `refs/heads/main (moved)`, for the tamper event. */
export function describeProblems({ moved, worktrees }) {
    return [...moved.map((item) => `${item.ref} (${item.after ? 'moved' : 'deleted'})`), ...worktrees.map((name) => `worktrees/${name} (deleted)`)];
}
