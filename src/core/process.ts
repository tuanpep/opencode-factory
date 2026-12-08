import { spawn, type ChildProcess, type StdioOptions } from 'node:child_process'

export interface SpawnResult {
  exit: number | null
  signal: NodeJS.Signals | null
  timedOut: boolean
  error?: string
}

export interface SpawnGroupOptions {
  cwd: string
  env: NodeJS.ProcessEnv
  timeoutSeconds: number
  signal?: AbortSignal | undefined
  stdio?: StdioOptions
  /** Called with each stdout or stderr chunk. */
  onOutput?: (chunk: Buffer) => void
  /** Text written to stdin, which is then closed. Needs `stdio[0]` to be 'pipe'. */
  input?: string
}

// Kills the whole process group, so a test runner's children die with it.
function killGroup(child: ChildProcess): void {
  try {
    if (process.platform === 'win32' || child.pid === undefined) child.kill()
    else process.kill(-child.pid, 'SIGKILL')
  } catch {}
}

// Runs a program without a shell in its own process group, with a hard timeout. Never rejects.
export function spawnGroup(command: string[], options: SpawnGroupOptions): Promise<SpawnResult> {
  const [program, ...args] = command
  return new Promise((resolve) => {
    let child: ChildProcess
    try {
      if (!program) throw new Error('Empty command.')
      child = spawn(program, args, {
        cwd: options.cwd,
        env: options.env,
        shell: false,
        windowsHide: true,
        detached: process.platform !== 'win32',
        stdio: options.stdio ?? ['ignore', 'pipe', 'pipe'],
      })
    } catch (error) {
      resolve({ exit: null, signal: null, timedOut: false, error: error instanceof Error ? error.message : String(error) })
      return
    }
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      killGroup(child)
    }, options.timeoutSeconds * 1000)
    const abort = () => killGroup(child)
    if (options.signal?.aborted) abort()
    else options.signal?.addEventListener('abort', abort, { once: true })
    const finish = (result: SpawnResult) => {
      clearTimeout(timer)
      options.signal?.removeEventListener('abort', abort)
      resolve(result)
    }
    if (options.onOutput) {
      child.stdout?.on('data', options.onOutput)
      child.stderr?.on('data', options.onOutput)
    }
    if (options.input !== undefined && child.stdin) {
      child.stdin.on('error', () => {})
      child.stdin.end(options.input)
    }
    child.on('error', (error) => finish({ exit: null, signal: null, timedOut, error: error.message }))
    child.on('close', (exit, signal) => finish({ exit, signal, timedOut }))
  })
}
