import { spawnSync, type SpawnSyncReturns } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { delimiter, dirname, isAbsolute, join, resolve } from 'node:path'
import { insidePath } from './holdout.ts'

// The operating-system boundary for a phase run (design: docs/SANDBOX.md). Linux and WSL2 only: the whole runner
// process runs under bubblewrap with a read-only root, an empty home, and only the paths named here bound back.

export type SandboxMode = 'none' | 'bwrap' | 'container'

export interface SandboxConfig {
  mode: SandboxMode
  /** Refuse to run when the mode cannot start, instead of falling back to `none` with a warning. */
  required: boolean
  /** `full` is the host network. `none` is for `container` only. The proxy mode is of-gci.3. */
  network: 'full' | 'none'
  /** `container` mode: the engine (auto-detected, Podman first, when absent) and the image the runner runs in. */
  engine?: 'docker' | 'podman'
  image?: string
  /** Extra read-only and read-write paths, absolute. */
  readOnly: string[]
  readWrite: string[]
  /** Run `test`, `integrate`, and `holdout` on agent-written code under the sandbox too (of-gci.7). Default true; only used when `mode` is `bwrap`. */
  checks: boolean
}

export const NO_SANDBOX: SandboxConfig = { mode: 'none', required: false, network: 'full', readOnly: [], readWrite: [], checks: true }

/** Directories under which nothing is visible unless bound back by name. */
export const HIDDEN_DIRECTORIES = ['/home', '/root', '/mnt', '/media', '/run/user']

export interface BwrapOptions {
  /** The run's checkout, bound read-write. */
  worktree: string
  /** The repository's common Git directory. `factory/` is hidden; `hooks`, `config`, and `info` are read-only. */
  gitCommonDir: string
  /**
   * The checkout's own Git directory: `<common>/worktrees/<name>` for a linked worktree, the common directory itself
   * for the main checkout. Default: the common directory.
   */
  gitDir?: string | undefined
  /** The branch the run commits on, such as `refs/heads/factory/app-1`. Omit for a detached HEAD. Its ref is the only one the run can move. */
  branch?: string | undefined
  home: string
  /** The directory holding the channel socket, bound read-write at the same path. */
  channelDir?: string | undefined
  /** The per-run OpenCode store, bound over `dataDir`. */
  store?: string | undefined
  dataDir?: string | undefined
  configDir?: string | undefined
  cacheDir?: string | undefined
  tmp?: string
  /** Paths the agent must never see. They are hidden, never bound. */
  holdout?: string | undefined
  approverDir?: string | undefined
  /** Read-only binds: the OpenCode binary, Node, the Factory package, and `sandbox.readOnly`. */
  readOnly?: readonly string[]
  readWrite?: readonly string[]
  hide?: readonly string[]
  exists?: (path: string) => boolean
  isDirectory?: (path: string) => boolean
  /** The names in a directory; tests replace it. */
  list?: (path: string) => string[]
}

const listOnDisk = (path: string): string[] => {
  try {
    return readdirSync(path)
  } catch {
    return []
  }
}

const isDirectoryOnDisk = (path: string): boolean => {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

interface GitBindInput {
  gitCommonDir: string
  gitDir: string
  branch: string | undefined
  list: (path: string) => string[]
}

/**
 * The Git directory binds. A run must be able to commit on its own branch and nothing more: moving another branch,
 * rewriting packed-refs, or deleting another worktree's metadata would defeat the merge queue (of-gci.9).
 *
 *  - Linked worktree: the common directory is read-only. Read-write: `objects/` (content-addressed, so safe), the
 *    worktree's own directory (HEAD, index, logs, locks), and the two directories that hold the branch's loose ref and
 *    its reflog. Git makes `<ref>.lock` next to the ref, so the parent directory has to be writable. Every other entry
 *    already in those parents is bound read-only again on top, which also stops a rename over it.
 *  - Main checkout (the common directory is its Git directory): the directory stays read-write, because HEAD, index,
 *    and locks sit at its top. `refs`, `logs`, `packed-refs`, and `worktrees` are read-only on top, then the branch's
 *    two parents are writable again, and `logs/HEAD` (HEAD's reflog) for a commit.
 *
 * A new loose ref beside the run's branch (a loose ref beats packed-refs) cannot be stopped by a bind. The ref snapshot
 * in refs.ts catches it after the run and puts it back.
 */
function gitBinds(args: string[], { gitCommonDir, gitDir, branch, list }: GitBindInput): void {
  const own = branch?.startsWith('refs/') ? branch : undefined
  const rw = (path: string) => args.push('--bind', path, path)
  const ro = (path: string) => args.push('--ro-bind', path, path)
  if (gitDir !== gitCommonDir) {
    ro(gitCommonDir)
    rw(join(gitCommonDir, 'objects'))
    rw(gitDir)
  } else {
    rw(gitCommonDir)
    for (const name of ['refs', 'logs', 'packed-refs', 'worktrees']) args.push('--ro-bind-try', join(gitCommonDir, name), join(gitCommonDir, name))
    args.push('--bind-try', join(gitCommonDir, 'logs', 'HEAD'), join(gitCommonDir, 'logs', 'HEAD'))
  }
  if (!own) return
  const parts = own.split('/')
  const leaf = parts.at(-1) as string
  for (const parent of [join(gitCommonDir, ...parts.slice(0, -1)), join(gitCommonDir, 'logs', ...parts.slice(0, -1))]) {
    rw(parent)
    for (const name of list(parent)) if (name !== leaf && !name.endsWith('.lock')) ro(join(parent, name))
  }
}

/** Creates what the binds above name, so bwrap can bind it: the branch's ref and reflog directories, HEAD's reflog, and `factory/`. */
export function prepareRefPaths(gitCommonDir: string, branch: string | undefined): void {
  // The hidden `factory/` directory is a mount point, so it must exist in a read-only common directory.
  mkdirSync(join(gitCommonDir, 'factory'), { recursive: true })
  mkdirSync(join(gitCommonDir, 'logs'), { recursive: true })
  const head = join(gitCommonDir, 'logs', 'HEAD')
  if (!existsSync(head)) writeFileSync(head, '')
  if (!branch?.startsWith('refs/')) return
  const parts = branch.split('/').slice(0, -1)
  mkdirSync(join(gitCommonDir, ...parts), { recursive: true })
  mkdirSync(join(gitCommonDir, 'logs', ...parts), { recursive: true })
}

/**
 * The bwrap arguments, without the program name and without the `--` and the runner. Bind order matters: tmpfs
 * first, then read-only binds, then read-write binds, then the paths hidden or made read-only again on top.
 */
export function bwrapArgs(options: BwrapOptions): string[] {
  const { worktree, gitCommonDir, home, channelDir, store, dataDir, configDir, cacheDir, tmp = '/tmp', holdout, approverDir, readOnly = [], readWrite = [], hide = HIDDEN_DIRECTORIES, exists = existsSync, isDirectory = isDirectoryOnDisk, list = listOnDisk } = options
  const gitDir = options.gitDir ?? gitCommonDir
  const args = ['--die-with-parent', '--new-session', '--unshare-pid', '--unshare-ipc', '--unshare-uts', '--unshare-cgroup-try', '--cap-drop', 'ALL']
  args.push('--ro-bind', '/', '/', '--dev', '/dev', '--proc', '/proc', '--tmpfs', tmp)
  if (tmp !== '/var/tmp' && exists('/var/tmp')) args.push('--tmpfs', '/var/tmp')
  for (const path of hide) if (exists(path)) args.push('--tmpfs', path)
  if (home && home !== '/') args.push('--tmpfs', home)
  const bind = (flag: string, path: string | undefined) => {
    if (path && isAbsolute(path)) args.push(flag, path, path)
  }
  for (const path of readOnly) bind('--ro-bind-try', path)
  bind('--ro-bind-try', configDir)
  if (cacheDir && exists(cacheDir)) args.push('--overlay-src', cacheDir, '--tmp-overlay', cacheDir)
  if (store && dataDir) args.push('--bind', store, dataDir)
  bind('--bind', worktree)
  gitBinds(args, { gitCommonDir, gitDir, branch: options.branch, list })
  bind('--bind', channelDir)
  for (const path of readWrite) bind('--bind-try', path)
  // Factory's own state is invisible; a hook or a config key the agent planted would run later in Factory's process.
  args.push('--tmpfs', join(gitCommonDir, 'factory'))
  for (const name of ['hooks', 'config', 'info']) bind('--ro-bind-try', join(gitCommonDir, name))
  for (const secret of [holdout, approverDir]) {
    if (!secret || !exists(secret)) continue
    if (isDirectory(secret)) args.push('--tmpfs', secret)
    else args.push('--ro-bind', '/dev/null', secret)
  }
  args.push('--chdir', worktree)
  return args
}

export interface CheckBwrapOptions {
  /** The checkout the command runs in. It is read-only: writes land in a throwaway overlay. */
  worktree: string
  /** The working directory inside the checkout. Default: the checkout. */
  chdir?: string
  gitCommonDir: string
  home: string
  tmp?: string
  /** The holdout path. Bound read-only when `holdoutRun` is set, hidden otherwise. */
  holdout?: string | undefined
  holdoutRun?: boolean
  approverDir?: string | undefined
  readOnly?: readonly string[]
  hide?: readonly string[]
  exists?: (path: string) => boolean
  isDirectory?: (path: string) => boolean
}

/**
 * The bwrap arguments for a check (`test`, `integrate`, `holdout`) that runs agent-written code (of-gci.7). It is
 * `bwrapArgs` turned inward: the same hidden paths (an empty home, `.git/factory`, the approver directory, /mnt), the
 * checkout read-only with a throwaway overlay (`--overlay-src` and `--tmp-overlay`, so a test may write build output
 * and the writes are discarded), the common Git directory read-only, and no network. The holdout is bound read-only
 * for the holdout command and hidden for the others.
 */
export function checkBwrapArgs(options: CheckBwrapOptions): string[] {
  const { worktree, gitCommonDir, home, tmp = '/tmp', holdout, holdoutRun = false, approverDir, readOnly = [], hide = HIDDEN_DIRECTORIES, exists = existsSync, isDirectory = isDirectoryOnDisk } = options
  const args = ['--die-with-parent', '--new-session', '--unshare-pid', '--unshare-ipc', '--unshare-uts', '--unshare-cgroup-try', '--unshare-net', '--cap-drop', 'ALL']
  args.push('--ro-bind', '/', '/', '--dev', '/dev', '--proc', '/proc', '--tmpfs', tmp)
  if (tmp !== '/var/tmp' && exists('/var/tmp')) args.push('--tmpfs', '/var/tmp')
  for (const path of hide) if (exists(path)) args.push('--tmpfs', path)
  if (home && home !== '/') args.push('--tmpfs', home)
  for (const path of readOnly) if (isAbsolute(path)) args.push('--ro-bind-try', path, path)
  if (holdoutRun && holdout && exists(holdout)) args.push('--ro-bind', holdout, holdout)
  args.push('--overlay-src', worktree, '--tmp-overlay', worktree)
  args.push('--ro-bind', gitCommonDir, gitCommonDir)
  args.push('--tmpfs', join(gitCommonDir, 'factory'))
  const secrets = holdoutRun ? [approverDir] : [holdout, approverDir]
  for (const secret of secrets) {
    if (!secret || !exists(secret)) continue
    if (isDirectory(secret)) args.push('--tmpfs', secret)
    else args.push('--ro-bind', '/dev/null', secret)
  }
  args.push('--chdir', options.chdir ?? worktree)
  return args
}

/** The argv that runs `command` under bwrap with the given arguments. */
export function wrapCommand(args: readonly string[], command: readonly string[], program = 'bwrap'): string[] {
  return [program, ...args, '--', ...command]
}

const real = (path: string): string => {
  try {
    return realpathSync(path)
  } catch {
    return resolve(path)
  }
}

export interface ReadOnlyPathsInput {
  env: NodeJS.ProcessEnv
  home: string
  execPath?: string
  packageRoot?: string
  /** The program the runner starts, to find its real directory. */
  program?: string
  hide?: readonly string[]
  resolvConf?: string
}

/**
 * What must be bound back read-only so the runner starts: the directories on PATH that sit under a hidden path
 * (a Bun, Cargo, or nvm directory), the OpenCode binary's real directory, Node, the Factory package, and the real
 * file behind `/etc/resolv.conf` when it points into a hidden directory (WSL2 does).
 */
export function sandboxReadOnlyPaths({ env, home, execPath = process.execPath, packageRoot, program, hide = HIDDEN_DIRECTORIES, resolvConf = '/etc/resolv.conf' }: ReadOnlyPathsInput): string[] {
  const hidden = [...hide.filter((path) => path !== '/mnt' && path !== '/media'), home].filter(Boolean)
  const underHidden = (path: string) => hidden.some((dir) => insidePath(path, dir))
  const found = new Set<string>()
  const add = (path: string | undefined, directory = false) => {
    if (!path || !isAbsolute(path)) return
    const target = directory ? path : dirname(path)
    if (underHidden(target) && existsSync(target)) found.add(target)
  }
  for (const entry of (env.PATH ?? '').split(delimiter)) add(entry, true)
  add(execPath)
  add(real(execPath))
  if (program) {
    const path = isAbsolute(program) ? program : (env.PATH ?? '').split(delimiter).map((dir) => join(dir, program)).find((candidate) => existsSync(candidate))
    if (path) {
      add(path)
      add(real(path))
    }
  }
  if (packageRoot) add(packageRoot, true)
  try {
    const target = realpathSync(resolvConf)
    if (hide.some((dir) => insidePath(target, dir))) found.add(target)
  } catch {}
  return [...found].sort()
}

export type BwrapState = 'ready' | 'missing' | 'blocked' | 'unsupported'

export interface BwrapProbe {
  state: BwrapState
  version?: string
  /** Why it is not ready: the first line of bwrap's own error, or the platform. */
  detail?: string
  /** The kernel's user-namespace settings, read when the probe fails. */
  kernel?: string[]
}

export interface ProbeOptions {
  platform?: string
  spawn?: (command: string, args: string[], options: { encoding: 'utf8'; timeout: number }) => Pick<SpawnSyncReturns<string>, 'status' | 'stdout' | 'stderr' | 'error'>
  read?: (path: string) => string | undefined
}

const KERNEL_SETTINGS = ['/proc/sys/kernel/unprivileged_userns_clone', '/proc/sys/user/max_user_namespaces', '/proc/sys/kernel/apparmor_restrict_unprivileged_userns']

const readSetting = (path: string): string | undefined => {
  try {
    return readFileSync(path, 'utf8').trim()
  } catch {
    return undefined
  }
}

/** The user-namespace settings that decide whether bwrap can start, with the line to change when one blocks it. */
export function userNamespaceSettings(read: (path: string) => string | undefined = readSetting): string[] {
  const lines: string[] = []
  for (const path of KERNEL_SETTINGS) {
    const value = read(path)?.trim()
    if (value === undefined) continue
    const name = path.replace('/proc/sys/', '').replaceAll('/', '.')
    const blocking = (name.endsWith('unprivileged_userns_clone') && value === '0') || (name.endsWith('max_user_namespaces') && value === '0') || (name.endsWith('apparmor_restrict_unprivileged_userns') && value === '1')
    lines.push(`${name} = ${value}${blocking ? ` (blocks bwrap; sudo sysctl -w ${name}=${value === '0' ? '1' : '0'})` : ''}`)
  }
  return lines
}

/** Whether bwrap is installed and can make a namespace here: a real `bwrap --ro-bind / / --dev /dev true`. */
export function probeBwrap({ platform = process.platform, spawn = spawnSync as NonNullable<ProbeOptions['spawn']>, read }: ProbeOptions = {}): BwrapProbe {
  if (platform !== 'linux') return { state: 'unsupported', detail: `bwrap needs Linux or WSL2; this is ${platform}.` }
  const version = spawn('bwrap', ['--version'], { encoding: 'utf8', timeout: 5000 })
  if (version.error || version.status !== 0) return { state: 'missing', detail: 'bwrap is not installed; install the bubblewrap package.' }
  const text = version.stdout.trim().replace(/^bubblewrap\s+/i, '')
  const result = spawn('bwrap', ['--ro-bind', '/', '/', '--dev', '/dev', 'true'], { encoding: 'utf8', timeout: 5000 })
  if (result.error || result.status !== 0) {
    const detail = `${result.stderr ?? ''}`.split('\n').find((line) => line.trim()) ?? (result.error ? String(result.error.message) : `exit ${result.status}`)
    return { state: 'blocked', version: text, detail: detail.trim(), kernel: userNamespaceSettings(read) }
  }
  return { state: 'ready', version: text }
}

export interface SandboxDecision {
  mode: SandboxMode
  /** Why the run is not sandboxed, when `bwrap` was asked for. */
  reason?: string
  /** Set when `required` and the mode cannot start: the run must not start. */
  refuse?: string
}

/** What a run does with the configured mode and what the host can do. */
export function decideSandbox(config: SandboxConfig, probe: () => BwrapProbe): SandboxDecision {
  if (config.mode !== 'bwrap') return { mode: 'none' }
  const result = probe()
  if (result.state === 'ready') return { mode: 'bwrap' }
  const why = result.state === 'blocked' ? `bwrap cannot start here (${result.detail ?? 'unknown error'})` : (result.detail ?? 'bwrap is not available.')
  if (config.required) return { mode: 'none', reason: why, refuse: `sandbox is required but ${why.replace(/\.$/, '')}. Install or enable it, or set sandbox to "none".` }
  return { mode: 'none', reason: why }
}

export interface SeedOptions {
  /** The OpenCode program. */
  program: string
  /** The environment that finds the user's own store. */
  env: NodeJS.ProcessEnv
  spawn?: typeof spawnSync
}

/**
 * Creates the per-run OpenCode store at `store` with the provider credentials in it. OpenCode 2.6 keeps credentials
 * in its SQLite database, not in `auth.json`, so the store is built with `opencode auth export | opencode auth
 * import`, in memory, into a data directory of its own. The secret never reaches a file of ours or the log.
 * Returns a warning when it could not be seeded; the empty store still exists.
 */
export function seedStore(store: string, { program, env, spawn = spawnSync }: SeedOptions): string | undefined {
  const parent = `${store}.seed`
  rmSync(parent, { recursive: true, force: true })
  mkdirSync(parent, { recursive: true, mode: 0o700 })
  let warning: string | undefined
  try {
    const exported = spawn(program, ['auth', 'export', '--standalone'], { env, encoding: 'utf8', timeout: 60000, maxBuffer: 16 * 1024 * 1024 })
    if (exported.error || exported.status !== 0) {
      warning = `could not read the provider credentials (opencode auth export exited ${exported.status ?? 'with an error'}); the run has none`
    } else {
      const imported = spawn(program, ['auth', 'import', '--standalone'], { env: { ...env, XDG_DATA_HOME: parent }, input: exported.stdout, encoding: 'utf8', timeout: 60000 })
      if (imported.error || imported.status !== 0) warning = `could not seed the run's credentials (opencode auth import exited ${imported.status ?? 'with an error'}); the run has none`
    }
  } finally {
    rmSync(store, { recursive: true, force: true })
    try {
      renameSync(join(parent, 'opencode'), store)
    } catch {
      mkdirSync(store, { recursive: true, mode: 0o700 })
    }
    rmSync(parent, { recursive: true, force: true })
  }
  return warning
}
