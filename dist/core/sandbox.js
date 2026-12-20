import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync } from 'node:fs';
import { delimiter, dirname, isAbsolute, join, resolve } from 'node:path';
import { insidePath } from './holdout.js';
export const NO_SANDBOX = { mode: 'none', required: false, network: 'full', readOnly: [], readWrite: [] };
/** Directories under which nothing is visible unless bound back by name. */
export const HIDDEN_DIRECTORIES = ['/home', '/root', '/mnt', '/media', '/run/user'];
const isDirectoryOnDisk = (path) => {
    try {
        return statSync(path).isDirectory();
    }
    catch {
        return false;
    }
};
/**
 * The bwrap arguments, without the program name and without the `--` and the runner. Bind order matters: tmpfs
 * first, then read-only binds, then read-write binds, then the paths hidden or made read-only again on top.
 */
export function bwrapArgs(options) {
    const { worktree, gitCommonDir, home, channelDir, store, dataDir, configDir, cacheDir, tmp = '/tmp', holdout, approverDir, readOnly = [], readWrite = [], hide = HIDDEN_DIRECTORIES, exists = existsSync, isDirectory = isDirectoryOnDisk } = options;
    const args = ['--die-with-parent', '--new-session', '--unshare-pid', '--unshare-ipc', '--unshare-uts', '--unshare-cgroup-try', '--cap-drop', 'ALL'];
    args.push('--ro-bind', '/', '/', '--dev', '/dev', '--proc', '/proc', '--tmpfs', tmp);
    if (tmp !== '/var/tmp' && exists('/var/tmp'))
        args.push('--tmpfs', '/var/tmp');
    for (const path of hide)
        if (exists(path))
            args.push('--tmpfs', path);
    if (home && home !== '/')
        args.push('--tmpfs', home);
    const bind = (flag, path) => {
        if (path && isAbsolute(path))
            args.push(flag, path, path);
    };
    for (const path of readOnly)
        bind('--ro-bind-try', path);
    bind('--ro-bind-try', configDir);
    if (cacheDir && exists(cacheDir))
        args.push('--overlay-src', cacheDir, '--tmp-overlay', cacheDir);
    if (store && dataDir)
        args.push('--bind', store, dataDir);
    bind('--bind', worktree);
    bind('--bind', gitCommonDir);
    bind('--bind', channelDir);
    for (const path of readWrite)
        bind('--bind-try', path);
    // Factory's own state is invisible; a hook or a config key the agent planted would run later in Factory's process.
    args.push('--tmpfs', join(gitCommonDir, 'factory'));
    for (const name of ['hooks', 'config', 'info'])
        bind('--ro-bind-try', join(gitCommonDir, name));
    for (const secret of [holdout, approverDir]) {
        if (!secret || !exists(secret))
            continue;
        if (isDirectory(secret))
            args.push('--tmpfs', secret);
        else
            args.push('--ro-bind', '/dev/null', secret);
    }
    args.push('--chdir', worktree);
    return args;
}
/** The argv that runs `command` under bwrap with the given arguments. */
export function wrapCommand(args, command, program = 'bwrap') {
    return [program, ...args, '--', ...command];
}
const real = (path) => {
    try {
        return realpathSync(path);
    }
    catch {
        return resolve(path);
    }
};
/**
 * What must be bound back read-only so the runner starts: the directories on PATH that sit under a hidden path
 * (a Bun, Cargo, or nvm directory), the OpenCode binary's real directory, Node, the Factory package, and the real
 * file behind `/etc/resolv.conf` when it points into a hidden directory (WSL2 does).
 */
export function sandboxReadOnlyPaths({ env, home, execPath = process.execPath, packageRoot, program, hide = HIDDEN_DIRECTORIES, resolvConf = '/etc/resolv.conf' }) {
    const hidden = [...hide.filter((path) => path !== '/mnt' && path !== '/media'), home].filter(Boolean);
    const underHidden = (path) => hidden.some((dir) => insidePath(path, dir));
    const found = new Set();
    const add = (path, directory = false) => {
        if (!path || !isAbsolute(path))
            return;
        const target = directory ? path : dirname(path);
        if (underHidden(target) && existsSync(target))
            found.add(target);
    };
    for (const entry of (env.PATH ?? '').split(delimiter))
        add(entry, true);
    add(execPath);
    add(real(execPath));
    if (program) {
        const path = isAbsolute(program) ? program : (env.PATH ?? '').split(delimiter).map((dir) => join(dir, program)).find((candidate) => existsSync(candidate));
        if (path) {
            add(path);
            add(real(path));
        }
    }
    if (packageRoot)
        add(packageRoot, true);
    try {
        const target = realpathSync(resolvConf);
        if (hide.some((dir) => insidePath(target, dir)))
            found.add(target);
    }
    catch { }
    return [...found].sort();
}
const KERNEL_SETTINGS = ['/proc/sys/kernel/unprivileged_userns_clone', '/proc/sys/user/max_user_namespaces', '/proc/sys/kernel/apparmor_restrict_unprivileged_userns'];
const readSetting = (path) => {
    try {
        return readFileSync(path, 'utf8').trim();
    }
    catch {
        return undefined;
    }
};
/** The user-namespace settings that decide whether bwrap can start, with the line to change when one blocks it. */
export function userNamespaceSettings(read = readSetting) {
    const lines = [];
    for (const path of KERNEL_SETTINGS) {
        const value = read(path)?.trim();
        if (value === undefined)
            continue;
        const name = path.replace('/proc/sys/', '').replaceAll('/', '.');
        const blocking = (name.endsWith('unprivileged_userns_clone') && value === '0') || (name.endsWith('max_user_namespaces') && value === '0') || (name.endsWith('apparmor_restrict_unprivileged_userns') && value === '1');
        lines.push(`${name} = ${value}${blocking ? ` (blocks bwrap; sudo sysctl -w ${name}=${value === '0' ? '1' : '0'})` : ''}`);
    }
    return lines;
}
/** Whether bwrap is installed and can make a namespace here: a real `bwrap --ro-bind / / --dev /dev true`. */
export function probeBwrap({ platform = process.platform, spawn = spawnSync, read } = {}) {
    if (platform !== 'linux')
        return { state: 'unsupported', detail: `bwrap needs Linux or WSL2; this is ${platform}.` };
    const version = spawn('bwrap', ['--version'], { encoding: 'utf8', timeout: 5000 });
    if (version.error || version.status !== 0)
        return { state: 'missing', detail: 'bwrap is not installed; install the bubblewrap package.' };
    const text = version.stdout.trim().replace(/^bubblewrap\s+/i, '');
    const result = spawn('bwrap', ['--ro-bind', '/', '/', '--dev', '/dev', 'true'], { encoding: 'utf8', timeout: 5000 });
    if (result.error || result.status !== 0) {
        const detail = `${result.stderr ?? ''}`.split('\n').find((line) => line.trim()) ?? (result.error ? String(result.error.message) : `exit ${result.status}`);
        return { state: 'blocked', version: text, detail: detail.trim(), kernel: userNamespaceSettings(read) };
    }
    return { state: 'ready', version: text };
}
/** What a run does with the configured mode and what the host can do. */
export function decideSandbox(config, probe) {
    if (config.mode !== 'bwrap')
        return { mode: 'none' };
    const result = probe();
    if (result.state === 'ready')
        return { mode: 'bwrap' };
    const why = result.state === 'blocked' ? `bwrap cannot start here (${result.detail ?? 'unknown error'})` : (result.detail ?? 'bwrap is not available.');
    if (config.required)
        return { mode: 'none', reason: why, refuse: `sandbox is required but ${why.replace(/\.$/, '')}. Install or enable it, or set sandbox to "none".` };
    return { mode: 'none', reason: why };
}
/**
 * Creates the per-run OpenCode store at `store` with the provider credentials in it. OpenCode 2.6 keeps credentials
 * in its SQLite database, not in `auth.json`, so the store is built with `opencode auth export | opencode auth
 * import`, in memory, into a data directory of its own. The secret never reaches a file of ours or the log.
 * Returns a warning when it could not be seeded; the empty store still exists.
 */
export function seedStore(store, { program, env, spawn = spawnSync }) {
    const parent = `${store}.seed`;
    rmSync(parent, { recursive: true, force: true });
    mkdirSync(parent, { recursive: true, mode: 0o700 });
    let warning;
    try {
        const exported = spawn(program, ['auth', 'export', '--standalone'], { env, encoding: 'utf8', timeout: 60000, maxBuffer: 16 * 1024 * 1024 });
        if (exported.error || exported.status !== 0) {
            warning = `could not read the provider credentials (opencode auth export exited ${exported.status ?? 'with an error'}); the run has none`;
        }
        else {
            const imported = spawn(program, ['auth', 'import', '--standalone'], { env: { ...env, XDG_DATA_HOME: parent }, input: exported.stdout, encoding: 'utf8', timeout: 60000 });
            if (imported.error || imported.status !== 0)
                warning = `could not seed the run's credentials (opencode auth import exited ${imported.status ?? 'with an error'}); the run has none`;
        }
    }
    finally {
        rmSync(store, { recursive: true, force: true });
        try {
            renameSync(join(parent, 'opencode'), store);
        }
        catch {
            mkdirSync(store, { recursive: true, mode: 0o700 });
        }
        rmSync(parent, { recursive: true, force: true });
    }
    return warning;
}
