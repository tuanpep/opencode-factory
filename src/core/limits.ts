import { spawnSync, type SpawnSyncReturns } from 'node:child_process'

// Per-run resource limits (design: docs/SANDBOX.md, of-gci.4). `limits` in factory.json caps one run's memory, CPU, and
// process count. Container mode passes the numbers to the engine. Everywhere else the command is wrapped with
// `systemd-run --user --scope`, or with `prlimit` when there is no user systemd. Limits are best effort unless
// `limits.required` is true.

export interface LimitsConfig {
  /** Memory cap in MiB. Absent: no cap. */
  memoryMB?: number
  /** CPUs, such as 1.5. Absent: no cap. */
  cpus?: number
  /** Tasks (processes and threads) at once. Absent: no cap. */
  pids?: number
  /** Refuse to start a run that the host cannot limit, instead of running it unlimited with a warning. */
  required: boolean
}

export const NO_LIMITS: LimitsConfig = { required: false }

export const hasLimits = (limits: LimitsConfig): boolean => limits.memoryMB !== undefined || limits.cpus !== undefined || limits.pids !== undefined

export type Limiter = 'systemd-run' | 'prlimit' | 'none'

export interface LimiterProbe {
  limiter: Limiter
  /** Why the better tools are not used. */
  detail?: string
}

type Spawn = (command: string, args: string[], options: { encoding: 'utf8'; timeout: number }) => Pick<SpawnSyncReturns<string>, 'status' | 'stdout' | 'stderr' | 'error'>

export interface LimiterProbeOptions {
  platform?: string
  spawn?: Spawn
}

let cached: LimiterProbe | undefined

/** The tool that can limit a run on this host: `systemd-run --user --scope --quiet true` works, else `prlimit`. Probed once per process. */
export function probeLimiter({ platform = process.platform, spawn = spawnSync as Spawn }: LimiterProbeOptions = {}): LimiterProbe {
  const real = spawn === (spawnSync as Spawn) && platform === process.platform
  if (real && cached) return cached
  let result: LimiterProbe
  if (platform !== 'linux') result = { limiter: 'none', detail: `limits need Linux or WSL2; this is ${platform}.` }
  else {
    const systemd = spawn('systemd-run', ['--user', '--scope', '--quiet', 'true'], { encoding: 'utf8', timeout: 10000 })
    if (!systemd.error && systemd.status === 0) result = { limiter: 'systemd-run' }
    else {
      const why = systemd.error ? 'systemd-run is not installed' : `systemd-run --user does not work (${(systemd.stderr ?? '').split('\n').find((line) => line.trim())?.trim() || `exit ${systemd.status}`})`
      const prlimit = spawn('prlimit', ['--nofile', '--', 'true'], { encoding: 'utf8', timeout: 5000 })
      result = !prlimit.error && prlimit.status === 0 ? { limiter: 'prlimit', detail: `${why}; using prlimit, which can cap memory only.` } : { limiter: 'none', detail: `${why}, and prlimit is not available.` }
    }
  }
  if (real) cached = result
  return result
}

/** Forgets the probe; tests only. */
export function resetLimiterProbe(): void {
  cached = undefined
}

const trim = (n: number) => String(Math.round(n * 100) / 100)

/** `systemd-run` arguments that apply the limits to the scope that holds the command. */
export function systemdPrefix(limits: LimitsConfig): string[] {
  const args = ['systemd-run', '--user', '--scope', '--quiet']
  if (limits.memoryMB !== undefined) args.push('-p', `MemoryMax=${Math.ceil(limits.memoryMB)}M`, '-p', 'MemorySwapMax=0')
  if (limits.cpus !== undefined) args.push('-p', `CPUQuota=${Math.round(limits.cpus * 100)}%`)
  if (limits.pids !== undefined) args.push('-p', `TasksMax=${Math.ceil(limits.pids)}`)
  args.push('--')
  return args
}

/** `prlimit` arguments. Only memory maps: address space. `nproc` counts every process of the user, so it is not used. */
export function prlimitPrefix(limits: LimitsConfig): string[] {
  const args = ['prlimit']
  if (limits.memoryMB !== undefined) args.push(`--as=${Math.ceil(limits.memoryMB) * 1024 * 1024}`)
  args.push('--')
  return args
}

export interface LimitsDecision {
  limiter: Limiter
  /** The argv prefix, absent when nothing is limited or the container engine does it. */
  prefix?: string[]
  /** What this run is not limited on, and why. */
  warning?: string
  /** Set when `required` and the host cannot enforce every limit: the run must not start. */
  refuse?: string
}

/** What a run does with its limits and what the host can do. Container mode does not use this: the engine takes the numbers. */
export function decideLimits(limits: LimitsConfig, probe: () => LimiterProbe = probeLimiter): LimitsDecision {
  if (!hasLimits(limits)) return { limiter: 'none' }
  const found = probe()
  if (found.limiter === 'systemd-run') return { limiter: 'systemd-run', prefix: systemdPrefix(limits) }
  let unmet = found.detail ?? 'no limiter is available.'
  if (found.limiter === 'prlimit') {
    const lost = [limits.cpus !== undefined ? 'cpus' : '', limits.pids !== undefined ? 'pids' : ''].filter(Boolean)
    if (limits.memoryMB !== undefined && !(limits.required && lost.length)) {
      return { limiter: 'prlimit', prefix: prlimitPrefix(limits), ...(lost.length ? { warning: `${lost.join(' and ')} not limited (${found.detail})` } : {}) }
    }
    unmet = lost.length ? `prlimit cannot limit ${lost.join(' and ')}` : 'prlimit cannot limit anything but memory'
  }
  const warning = `limits were not applied (${unmet.replace(/\.$/, '')}); this run is not limited.`
  if (limits.required) return { limiter: 'none', refuse: `limits are required but ${unmet.replace(/\.$/, '')}. Fix it, or set limits.required to false.`, warning }
  return { limiter: 'none', warning }
}

/** The command under the limit prefix. */
export function wrapLimits(prefix: readonly string[] | undefined, command: readonly string[]): string[] {
  return prefix?.length ? [...prefix, ...command] : [...command]
}

/** The engine flags for the same limits. */
export function containerLimitArgs(limits: LimitsConfig): string[] {
  const args: string[] = []
  if (limits.memoryMB !== undefined) args.push('--memory', `${Math.ceil(limits.memoryMB)}m`)
  if (limits.cpus !== undefined) args.push('--cpus', trim(limits.cpus))
  return args
}
