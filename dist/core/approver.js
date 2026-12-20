import { createHash } from 'node:crypto';
import { chmodSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { insidePath } from './holdout.js';
import { runGit } from './worktree.js';
/*
 * Where Factory keeps the approver's state (design: docs/CONSOLE-APPROVALS.md). It sits outside every checkout and
 * worktree, and no phase run may see its name in the environment, read it through a profile, or change it.
 */
/** The approver directory: FACTORY_APPROVER_DIR, else the user config directory's `opencode-factory/approver`. */
export function approverDir(env = process.env) {
    if (env.FACTORY_APPROVER_DIR)
        return resolve(env.FACTORY_APPROVER_DIR);
    if (process.platform === 'win32')
        return join(env.APPDATA || join(homedir(), 'AppData', 'Roaming'), 'opencode-factory', 'approver');
    return join(env.XDG_CONFIG_HOME || join(env.HOME || homedir(), '.config'), 'opencode-factory', 'approver');
}
/** Creates the directory with mode 0700 (best effort on Windows) and returns it. */
export function ensureApproverDir(env = process.env) {
    const dir = approverDir(env);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (process.platform !== 'win32')
        chmodSync(dir, 0o700);
    return dir;
}
const real = (path) => {
    try {
        return realpathSync(path);
    }
    catch {
        return resolve(path);
    }
};
/** A reason the directory is unsafe, or undefined when it is fine or does not exist. */
export function checkApproverDir(dir, { repoToplevel, worktreeRoot } = {}) {
    let stat;
    try {
        stat = lstatSync(dir);
    }
    catch {
        return undefined;
    }
    if (stat.isSymbolicLink())
        return `${dir} is a symlink. Use a real directory.`;
    if (!stat.isDirectory())
        return `${dir} is not a directory.`;
    const path = real(dir);
    for (const root of [repoToplevel, worktreeRoot]) {
        if (root && insidePath(path, real(root)))
            return `${dir} is inside ${root}. Move it outside every checkout and worktree.`;
    }
    const top = runGit(path, ['rev-parse', '--show-toplevel']);
    if (top.ok && top.stdout.trim())
        return `${dir} is inside a Git work tree (${top.stdout.trim()}). Move it outside every checkout.`;
    if (process.platform !== 'win32' && (stat.mode & 0o022) !== 0)
        return `${dir} is writable by group or others. Run chmod 700 on it.`;
    return undefined;
}
/** File names and content hashes under the directory (recursive, sorted). Empty when it does not exist. */
export function approverFiles(dir) {
    const out = {};
    const walk = (current, prefix) => {
        let entries;
        try {
            entries = readdirSync(current, { withFileTypes: true });
        }
        catch {
            return;
        }
        for (const entry of entries) {
            const name = `${prefix}${entry.name}`;
            if (entry.isDirectory())
                walk(join(current, entry.name), `${name}/`);
            else {
                try {
                    out[name] = entry.isSymbolicLink() ? 'symlink' : createHash('sha256').update(readFileSync(join(current, entry.name))).digest('hex');
                }
                catch {
                    out[name] = 'unreadable';
                }
            }
        }
    };
    walk(dir, '');
    return Object.fromEntries(Object.entries(out).sort(([a], [b]) => (a < b ? -1 : 1)));
}
/** One hash over the directory's file names and file hashes, for pinning while serving. */
export function approverFingerprint(dir) {
    return createHash('sha256').update(JSON.stringify(approverFiles(dir))).digest('hex');
}
