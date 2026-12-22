import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from 'node:fs';
import { join } from 'node:path';
const TEXT_LIMIT = 20_000;
const FILE_LIMIT = 8 * 1024 * 1024;
const SCAN_LIMIT = 64 * 1024 * 1024;
const DECODER = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
// Read bytes, not a Git working diff: diff/add can consult candidate attributes and run clean filters.
// Linux opens each directory relative to its open parent; neither a symlink nor swapping a parent
// for a symlink can redirect the file read. The portable path is for offline tests; bwrap is Linux-only.
function readRegular(root, name) {
    const flags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
    const dirs = [];
    let file;
    try {
        let path = root;
        const parts = name.split('/');
        const leaf = parts.pop() ?? '';
        if (process.platform === 'linux') {
            for (const part of ['.', ...parts]) {
                const fd = openSync(part === '.' ? path : join(path, part), flags | constants.O_DIRECTORY);
                dirs.push(fd);
                path = `/proc/self/fd/${fd}/`;
            }
        }
        else {
            for (const part of parts) {
                path = join(path, part);
                if (!lstatSync(path).isDirectory())
                    throw new Error('Non-directory in candidate path.');
            }
        }
        const target = join(path, leaf);
        const before = lstatSync(target);
        if (!before.isFile() || before.nlink !== 1)
            throw new Error('Candidate file is not a regular, single-link file.');
        file = openSync(target, flags);
        const stat = fstatSync(file);
        if (!stat.isFile() || stat.nlink !== 1 || stat.dev !== before.dev || stat.ino !== before.ino || stat.size > FILE_LIMIT) {
            throw new Error('Candidate file changed during capture or exceeds the file limit.');
        }
        const data = Buffer.alloc(stat.size + 1);
        let length = 0;
        while (length < data.length) {
            const count = readSync(file, data, length, data.length - length, null);
            if (!count)
                break;
            length += count;
        }
        const after = fstatSync(file);
        if (length !== stat.size || after.mtimeMs !== stat.mtimeMs || after.ctimeMs !== stat.ctimeMs)
            throw new Error('Candidate file changed during capture.');
        return { data: data.subarray(0, length), executable: Boolean(stat.mode & 0o100) };
    }
    catch (error) {
        if (typeof error === 'object' && error && 'code' in error && error.code === 'ENOENT')
            return undefined;
        throw error;
    }
    finally {
        if (file !== undefined)
            closeSync(file);
        for (const fd of dirs)
            closeSync(fd);
    }
}
function entries(data) {
    return DECODER.decode(data).split('\0').slice(0, -1);
}
function safeName(name) {
    if (name.includes('\\') || name.split('/').some(part => !part || part === '.' || part === '..' || part.toLowerCase() === '.git'))
        throw new Error('Unsafe candidate path.');
    return name;
}
function text(data) {
    if (data.length > TEXT_LIMIT || data.includes(0))
        throw new Error('Candidate contains a binary or oversized change.');
    return DECODER.decode(data);
}
export function captureShadowCandidate(directory, base) {
    if (!/^(?:[\da-f]{40}|[\da-f]{64})$/.test(base))
        throw new Error('Invalid candidate base.');
    const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE,
        // Also deny every transport on Git versions predating the lazy-fetch switch.
        XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME, GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '' };
    // These plumbing operations read the index, tree and raw objects. They never clean, diff, or stage a worktree file.
    const git = (...args) => execFileSync('git', ['--no-optional-locks', '--no-replace-objects', '-c', 'core.fsmonitor=false', ...args], {
        cwd: directory, env, timeout: 10000, maxBuffer: 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'],
    });
    const head = git('rev-parse', 'HEAD').toString().trim();
    if (entries(git('ls-files', '--unmerged', '-z')).length)
        throw new Error('Candidate index has unmerged entries.');
    const baseFiles = new Map(entries(git('ls-tree', '-rz', base)).map(entry => {
        const tab = entry.indexOf('\t');
        const [mode, , oid] = entry.slice(0, tab).split(' ');
        if (!oid || !mode)
            throw new Error('Invalid candidate base tree.');
        return [safeName(entry.slice(tab + 1)), { mode, oid }];
    }));
    const index = new Map(entries(git('ls-files', '--stage', '-z')).map(entry => {
        const tab = entry.indexOf('\t');
        const [mode, , stage] = entry.slice(0, tab).split(' ');
        if (!mode || stage !== '0')
            throw new Error('Candidate index has unmerged entries.');
        return [safeName(entry.slice(tab + 1)), mode];
    }));
    const untracked = new Set(entries(git('ls-files', '--others', '--exclude-standard', '-z')).map(safeName));
    const names = [...new Set([...baseFiles.keys(), ...index.keys(), ...untracked])].sort();
    if (names.length > 5_000)
        throw new Error('Candidate exceeds the shadow capture file limit.');
    const fingerprint = createHash('sha256').update(head);
    const changes = [];
    let size = 0;
    let scanned = 0;
    for (const name of names) {
        const previous = baseFiles.get(name);
        const indexed = index.get(name);
        if ((previous && !/^100(644|755)$/.test(previous.mode)) || (indexed && !/^100(644|755)$/.test(indexed)))
            throw new Error('Shadow capture does not cover symlinks or submodules.');
        const next = indexed || untracked.has(name) ? readRegular(directory, name) : undefined;
        if (untracked.has(name) && !next)
            throw new Error('Untracked file changed during capture.');
        scanned += next?.data.length ?? 0;
        if (scanned > SCAN_LIMIT)
            throw new Error('Candidate exceeds the shadow capture byte limit.');
        const oid = next && createHash(base.length === 40 ? 'sha1' : 'sha256').update(`blob ${next.data.length}\0`).update(next.data).digest('hex');
        const mode = next && (process.platform === 'win32' ? indexed ?? '100644' : next.executable ? '100755' : '100644');
        fingerprint.update(JSON.stringify([name, mode, oid]));
        if (previous?.oid === oid && previous?.mode === mode)
            continue;
        if (/\.env/i.test(name))
            throw new Error('Candidate has environment files; not sending their contents.');
        const change = JSON.stringify({ path: name, beforeMode: previous?.mode, afterMode: mode,
            before: previous ? text(git('cat-file', 'blob', previous.oid)) : null, after: next ? text(next.data) : null });
        size += change.length + 1;
        if (size > TEXT_LIMIT)
            throw new Error('Candidate exceeds the shadow review input limit.');
        changes.push(change);
    }
    if (!changes.length)
        throw new Error('Candidate has no changes for shadow review.');
    return { head, fingerprint: fingerprint.digest('hex'), changes: changes.join('\n') };
}
