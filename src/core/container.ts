import { spawnSync, type SpawnSyncReturns } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { basename, isAbsolute, join } from 'node:path'
import { insidePath } from './holdout.ts'
import type { SandboxConfig } from './sandbox.ts'

// The container sandbox (design: docs/SANDBOX.md, issue D). The runner command runs inside `docker run` or `podman run`
// with a read-only root, no capabilities, and only the paths named here mounted. The image must hold Node and OpenCode.

export type ContainerEngine = 'docker' | 'podman'

export interface ContainerOptions {
  engine: ContainerEngine
  image: string
  network?: 'full' | 'none'
  /** The run's checkout, mounted read-write at the same path. */
  worktree: string
  gitCommonDir: string
  /** The checkout's own Git directory (`<common>/worktrees/<name>`), or the common directory for the main checkout. */
  gitDir?: string | undefined
  /** The branch the run commits on, such as `refs/heads/factory/app-1`. Its ref is the only one the run can move. */
  branch?: string | undefined
  /** The directory holding the channel socket, mounted read-write at the same path. */
  channelDir?: string | undefined
  /** The per-run OpenCode store, mounted over the data directory the container uses. */
  store?: string | undefined
  /** The OpenCode config directory, mounted read-only. */
  configDir?: string | undefined
  /** Paths the agent must never see. Nothing is mounted at or above them. */
  holdout?: string | undefined
  approverDir?: string | undefined
  readOnly?: readonly string[]
  readWrite?: readonly string[]
  /** Names of host variables passed through with `-e NAME`. The values never appear in the argv. */
  envNames?: readonly string[]
  /** Fixed values that are not secrets, such as HOME. */
  fixedEnv?: Readonly<Record<string, string>>
  uid?: number
  gid?: number
  pidsLimit?: number
  /** Memory in MiB (`--memory <n>m`) and CPUs (`--cpus <n>`) from `limits`. */
  memoryMB?: number
  cpus?: number
  exists?: (path: string) => boolean
  list?: (path: string) => string[]
}

/** Where the per-run store and the config appear inside the container. */
export const CONTAINER_DATA_HOME = '/factory/data'
export const CONTAINER_CONFIG_HOME = '/factory/config'
export const CONTAINER_HOME = '/tmp/home'

/** Host variables that name host paths or the host user, so they never pass through into the image. */
const HOST_ONLY_ENV = new Set(['PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'PWD', 'OLDPWD', 'TMPDIR', 'XDG_DATA_HOME', 'XDG_CONFIG_HOME', 'XDG_CACHE_HOME', 'XDG_STATE_HOME', 'XDG_RUNTIME_DIR', 'OPENCODE_CONFIG_DIR', 'FACTORY_CLI'])

/** The names that pass through with `-e NAME`: the run's environment without the host-path variables. */
export function containerEnvNames(env: NodeJS.ProcessEnv): string[] {
  return Object.keys(env).filter((name) => env[name] !== undefined && !HOST_ONLY_ENV.has(name) && /^[A-Za-z_][A-Za-z0-9_]*$/.test(name)).sort()
}

const listOnDisk = (path: string): string[] => {
  try {
    return readdirSync(path)
  } catch {
    return []
  }
}

/**
 * The arguments after `<engine> run`, ending with the image. Docker and Podman sort mounts by destination, so the
 * order here is for the reader: read-only mounts of the common Git directory, then the writable parts of it.
 */
export function containerArgs(options: ContainerOptions): string[] {
  const { engine, image, network = 'full', worktree, gitCommonDir, branch, channelDir, store, configDir, holdout, approverDir, readOnly = [], readWrite = [], envNames = [], fixedEnv = {}, pidsLimit = 512, memoryMB, cpus, exists = existsSync, list = listOnDisk } = options
  const gitDir = options.gitDir ?? gitCommonDir
  const uid = options.uid ?? process.getuid?.() ?? 1000
  const gid = options.gid ?? process.getgid?.() ?? 1000
  const args = ['run', '--rm', '--init', '-i', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--read-only', '--tmpfs', '/tmp', '--pids-limit', String(Math.ceil(pidsLimit))]
  if (memoryMB !== undefined) args.push('--memory', `${Math.ceil(memoryMB)}m`)
  if (cpus !== undefined) args.push('--cpus', String(Math.round(cpus * 100) / 100))
  args.push('--network', network === 'none' ? 'none' : 'bridge', '--user', `${uid}:${gid}`)
  // Rootless Podman maps the user's own id to itself, so files the run writes belong to the user on the host.
  if (engine === 'podman') args.push('--userns', 'keep-id')
  const secrets = [holdout, approverDir].filter((path): path is string => Boolean(path))
  // A mount at, inside, or above a secret path would show it.
  const reveals = (path: string) => secrets.some((secret) => insidePath(secret, path) || insidePath(path, secret))
  const mount = (path: string | undefined, mode: 'rw' | 'ro', to?: string) => {
    if (!path || !isAbsolute(path) || reveals(path)) return
    args.push('-v', `${path}:${to ?? path}${mode === 'ro' ? ':ro' : ''}`)
  }
  mount(worktree, 'rw')
  if (gitDir !== gitCommonDir) {
    mount(gitCommonDir, 'ro')
    mount(join(gitCommonDir, 'objects'), 'rw')
    mount(gitDir, 'rw')
  } else {
    mount(gitCommonDir, 'rw')
    for (const name of ['refs', 'logs', 'packed-refs', 'worktrees']) if (exists(join(gitCommonDir, name))) mount(join(gitCommonDir, name), 'ro')
    if (exists(join(gitCommonDir, 'logs', 'HEAD'))) mount(join(gitCommonDir, 'logs', 'HEAD'), 'rw')
  }
  const own = branch?.startsWith('refs/') ? branch : undefined
  if (own) {
    const parts = own.split('/')
    const leaf = parts.at(-1) as string
    for (const parent of [join(gitCommonDir, ...parts.slice(0, -1)), join(gitCommonDir, 'logs', ...parts.slice(0, -1))]) {
      if (!exists(parent)) continue
      mount(parent, 'rw')
      for (const name of list(parent)) if (name !== leaf && !name.endsWith('.lock')) mount(join(parent, name), 'ro')
    }
  }
  // Factory's own state is invisible; hooks, config, and info could run later in Factory's process.
  args.push('--tmpfs', join(gitCommonDir, 'factory'))
  for (const name of ['hooks', 'config', 'info']) if (exists(join(gitCommonDir, name))) mount(join(gitCommonDir, name), 'ro')
  mount(channelDir, 'rw')
  if (store) mount(store, 'rw', `${CONTAINER_DATA_HOME}/opencode`)
  if (configDir && exists(configDir)) mount(configDir, 'ro', `${CONTAINER_CONFIG_HOME}/opencode`)
  for (const path of readOnly) if (exists(path)) mount(path, 'ro')
  for (const path of readWrite) if (exists(path)) mount(path, 'rw')
  const fixed: Record<string, string> = {
    HOME: CONTAINER_HOME, XDG_DATA_HOME: CONTAINER_DATA_HOME, XDG_CONFIG_HOME: CONTAINER_CONFIG_HOME, XDG_CACHE_HOME: '/tmp/cache', ...fixedEnv,
  }
  for (const name of envNames) if (!(name in fixed) && !HOST_ONLY_ENV.has(name)) args.push('-e', name)
  for (const [name, value] of Object.entries(fixed)) args.push('-e', `${name}=${value}`)
  args.push('-w', worktree, image)
  return args
}

/** The program a container runs: an absolute host path becomes the bare name, found on the image's PATH. */
export function containerCommand(command: readonly string[]): string[] {
  const [program, ...rest] = command
  return program === undefined ? [] : [isAbsolute(program) ? basename(program) : program, ...rest]
}

/** The argv that runs `command` in a container with the given arguments. */
export function wrapContainer(engine: ContainerEngine, args: readonly string[], command: readonly string[]): string[] {
  return [engine, ...args, ...containerCommand(command)]
}

export type ContainerState = 'ready' | 'no-engine' | 'no-image'

export interface ContainerProbe {
  state: ContainerState
  engine?: ContainerEngine
  version?: string
  /** Why it is not ready. */
  detail?: string
}

export interface ContainerProbeOptions {
  engine?: ContainerEngine | undefined
  image: string
  spawn?: (command: string, args: string[], options: { encoding: 'utf8'; timeout: number }) => Pick<SpawnSyncReturns<string>, 'status' | 'stdout' | 'stderr' | 'error'>
}

const firstLine = (text: string | undefined): string => (text ?? '').split('\n').find((line) => line.trim())?.trim() ?? ''

/**
 * Whether an engine answers and has the image: `<engine> version` and `<engine> image inspect <image>`. Without a
 * named engine, Podman is tried first, then Docker. Nothing is pulled; a missing image is a finding, not a download.
 */
export function probeContainer({ engine, image, spawn = spawnSync as NonNullable<ContainerProbeOptions['spawn']> }: ContainerProbeOptions): ContainerProbe {
  const candidates: ContainerEngine[] = engine ? [engine] : ['podman', 'docker']
  const problems: string[] = []
  for (const candidate of candidates) {
    const version = spawn(candidate, ['version'], { encoding: 'utf8', timeout: 10000 })
    if (version.error || version.status !== 0) {
      problems.push(version.error ? `${candidate} is not installed` : `${candidate} is installed but does not answer (${firstLine(version.stderr) || `exit ${version.status}`})`)
      continue
    }
    const text = firstLine(version.stdout.split('\n').find((line) => /version/i.test(line)) ?? version.stdout)
    const found = spawn(candidate, ['image', 'inspect', image], { encoding: 'utf8', timeout: 20000 })
    if (found.error || found.status !== 0) return { state: 'no-image', engine: candidate, version: text, detail: `${candidate} has no image "${image}"; pull or build it first (${candidate} pull ${image}).` }
    return { state: 'ready', engine: candidate, version: text }
  }
  return { state: 'no-engine', detail: `No container engine is ready: ${problems.join('; ')}. Install Podman or Docker and start it.` }
}

export interface ContainerDecision {
  mode: 'none' | 'container'
  engine?: ContainerEngine
  reason?: string
  /** Set when `required` and the container cannot start: the run must not start. */
  refuse?: string
}

/** What a run does with a `container` setting and what the host can do. Other modes are not this file's business. */
export function decideContainer(config: SandboxConfig, probe: (config: SandboxConfig) => ContainerProbe): ContainerDecision {
  if (config.mode !== 'container') return { mode: 'none' }
  const result = probe(config)
  if (result.state === 'ready' && result.engine) return { mode: 'container', engine: result.engine }
  const why = result.detail ?? 'the container engine is not available.'
  if (config.required) return { mode: 'none', reason: why, refuse: `sandbox is required but ${why.replace(/\.$/, '')}. Fix it, or set sandbox to "none".` }
  return { mode: 'none', reason: why }
}
