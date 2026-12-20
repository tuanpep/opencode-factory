import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { basename, isAbsolute, join } from 'node:path';
import { insidePath } from './holdout.js';
/** Where the per-run store and the config appear inside the container. */
export const CONTAINER_DATA_HOME = '/factory/data';
export const CONTAINER_CONFIG_HOME = '/factory/config';
export const CONTAINER_HOME = '/tmp/home';
/** Host variables that name host paths or the host user, so they never pass through into the image. */
const HOST_ONLY_ENV = new Set(['PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'PWD', 'OLDPWD', 'TMPDIR', 'XDG_DATA_HOME', 'XDG_CONFIG_HOME', 'XDG_CACHE_HOME', 'XDG_STATE_HOME', 'XDG_RUNTIME_DIR', 'OPENCODE_CONFIG_DIR', 'FACTORY_CLI']);
/** The names that pass through with `-e NAME`: the run's environment without the host-path variables. */
export function containerEnvNames(env) {
    return Object.keys(env).filter((name) => env[name] !== undefined && !HOST_ONLY_ENV.has(name) && /^[A-Za-z_][A-Za-z0-9_]*$/.test(name)).sort();
}
const listOnDisk = (path) => {
    try {
        return readdirSync(path);
    }
    catch {
        return [];
    }
};
/**
 * The arguments after `<engine> run`, ending with the image. Docker and Podman sort mounts by destination, so the
 * order here is for the reader: read-only mounts of the common Git directory, then the writable parts of it.
 */
export function containerArgs(options) {
    const { engine, image, network = 'full', worktree, gitCommonDir, branch, channelDir, store, configDir, holdout, approverDir, readOnly = [], readWrite = [], envNames = [], fixedEnv = {}, pidsLimit = 512, memoryMB, cpus, exists = existsSync, list = listOnDisk } = options;
    const gitDir = options.gitDir ?? gitCommonDir;
    const uid = options.uid ?? process.getuid?.() ?? 1000;
    const gid = options.gid ?? process.getgid?.() ?? 1000;
    const args = ['run', '--rm', '--init', '-i', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--read-only', '--tmpfs', '/tmp', '--pids-limit', String(Math.ceil(pidsLimit))];
    if (memoryMB !== undefined)
        args.push('--memory', `${Math.ceil(memoryMB)}m`);
    if (cpus !== undefined)
        args.push('--cpus', String(Math.round(cpus * 100) / 100));
    args.push('--network', network === 'none' ? 'none' : 'bridge', '--user', `${uid}:${gid}`);
    // Rootless Podman maps the user's own id to itself, so files the run writes belong to the user on the host.
    if (engine === 'podman')
        args.push('--userns', 'keep-id');
    const secrets = [holdout, approverDir].filter((path) => Boolean(path));
    // A mount at, inside, or above a secret path would show it.
    const reveals = (path) => secrets.some((secret) => insidePath(secret, path) || insidePath(path, secret));
    const mount = (path, mode, to) => {
        if (!path || !isAbsolute(path) || reveals(path))
            return;
        args.push('-v', `${path}:${to ?? path}${mode === 'ro' ? ':ro' : ''}`);
    };
    mount(worktree, 'rw');
    if (gitDir !== gitCommonDir) {
        mount(gitCommonDir, 'ro');
        mount(join(gitCommonDir, 'objects'), 'rw');
        mount(gitDir, 'rw');
    }
    else {
        mount(gitCommonDir, 'rw');
        for (const name of ['refs', 'logs', 'packed-refs', 'worktrees'])
            if (exists(join(gitCommonDir, name)))
                mount(join(gitCommonDir, name), 'ro');
        if (exists(join(gitCommonDir, 'logs', 'HEAD')))
            mount(join(gitCommonDir, 'logs', 'HEAD'), 'rw');
    }
    const own = branch?.startsWith('refs/') ? branch : undefined;
    if (own) {
        const parts = own.split('/');
        const leaf = parts.at(-1);
        for (const parent of [join(gitCommonDir, ...parts.slice(0, -1)), join(gitCommonDir, 'logs', ...parts.slice(0, -1))]) {
            if (!exists(parent))
                continue;
            mount(parent, 'rw');
            for (const name of list(parent))
                if (name !== leaf && !name.endsWith('.lock'))
                    mount(join(parent, name), 'ro');
        }
    }
    // Factory's own state is invisible; hooks, config, and info could run later in Factory's process.
    args.push('--tmpfs', join(gitCommonDir, 'factory'));
    for (const name of ['hooks', 'config', 'info'])
        if (exists(join(gitCommonDir, name)))
            mount(join(gitCommonDir, name), 'ro');
    mount(channelDir, 'rw');
    if (store)
        mount(store, 'rw', `${CONTAINER_DATA_HOME}/opencode`);
    if (configDir && exists(configDir))
        mount(configDir, 'ro', `${CONTAINER_CONFIG_HOME}/opencode`);
    for (const path of readOnly)
        if (exists(path))
            mount(path, 'ro');
    for (const path of readWrite)
        if (exists(path))
            mount(path, 'rw');
    const fixed = {
        HOME: CONTAINER_HOME, XDG_DATA_HOME: CONTAINER_DATA_HOME, XDG_CONFIG_HOME: CONTAINER_CONFIG_HOME, XDG_CACHE_HOME: '/tmp/cache', ...fixedEnv,
    };
    for (const name of envNames)
        if (!(name in fixed) && !HOST_ONLY_ENV.has(name))
            args.push('-e', name);
    for (const [name, value] of Object.entries(fixed))
        args.push('-e', `${name}=${value}`);
    args.push('-w', worktree, image);
    return args;
}
/** The program a container runs: an absolute host path becomes the bare name, found on the image's PATH. */
export function containerCommand(command) {
    const [program, ...rest] = command;
    return program === undefined ? [] : [isAbsolute(program) ? basename(program) : program, ...rest];
}
/** The argv that runs `command` in a container with the given arguments. */
export function wrapContainer(engine, args, command) {
    return [engine, ...args, ...containerCommand(command)];
}
const firstLine = (text) => (text ?? '').split('\n').find((line) => line.trim())?.trim() ?? '';
/**
 * Whether an engine answers and has the image: `<engine> version` and `<engine> image inspect <image>`. Without a
 * named engine, Podman is tried first, then Docker. Nothing is pulled; a missing image is a finding, not a download.
 */
export function probeContainer({ engine, image, spawn = spawnSync }) {
    const candidates = engine ? [engine] : ['podman', 'docker'];
    const problems = [];
    for (const candidate of candidates) {
        const version = spawn(candidate, ['version'], { encoding: 'utf8', timeout: 10000 });
        if (version.error || version.status !== 0) {
            problems.push(version.error ? `${candidate} is not installed` : `${candidate} is installed but does not answer (${firstLine(version.stderr) || `exit ${version.status}`})`);
            continue;
        }
        const text = firstLine(version.stdout.split('\n').find((line) => /version/i.test(line)) ?? version.stdout);
        const found = spawn(candidate, ['image', 'inspect', image], { encoding: 'utf8', timeout: 20000 });
        if (found.error || found.status !== 0)
            return { state: 'no-image', engine: candidate, version: text, detail: `${candidate} has no image "${image}"; pull or build it first (${candidate} pull ${image}).` };
        return { state: 'ready', engine: candidate, version: text };
    }
    return { state: 'no-engine', detail: `No container engine is ready: ${problems.join('; ')}. Install Podman or Docker and start it.` };
}
/** What a run does with a `container` setting and what the host can do. Other modes are not this file's business. */
export function decideContainer(config, probe) {
    if (config.mode !== 'container')
        return { mode: 'none' };
    const result = probe(config);
    if (result.state === 'ready' && result.engine)
        return { mode: 'container', engine: result.engine };
    const why = result.detail ?? 'the container engine is not available.';
    if (config.required)
        return { mode: 'none', reason: why, refuse: `sandbox is required but ${why.replace(/\.$/, '')}. Fix it, or set sandbox to "none".` };
    return { mode: 'none', reason: why };
}
