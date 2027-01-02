// The per-run state channel. A phase run reports through a Unix socket that Factory serves for the run's
// lifetime, instead of writing Factory's state itself. Each request is bound to the run's issue, phase, and role,
// and runs the same core function the CLI runs, in the parent process (docs/SANDBOX.md, section 5).
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { chmodSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer, request, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { applyHostEvent, createActivityWriter, HOST_ACTIVITY_FILE, HOST_EVENT_TYPES, type ActivityWriter } from './activity.ts'
import { checkPlan, moveIssue, parseReport, parseVerdict, type MoveOptions } from './board.ts'
import { runProbe } from './probe.ts'
import { runFix, runRepro, type StationOverrides } from './stations.ts'
import { factoryStatePath } from './state.ts'
import { errorMessage, type Clock } from './types.ts'

export const CHANNEL_MAX_BODY = 1024 * 1024
/** Unix socket paths are limited to about 104 bytes on macOS and 108 on Linux. */
const MAX_SOCKET_PATH = 100

export const CHANNEL_ENDPOINTS = ['report', 'submit-plan', 'verdict', 'repro', 'fix', 'probe', 'activity'] as const
export type ChannelEndpoint = (typeof CHANNEL_ENDPOINTS)[number]

// The phases whose run may call each endpoint. Everything else is refused.
const ALLOWED_PHASES: Record<ChannelEndpoint, readonly string[]> = {
  report: ['triage', 'planning', 'building', 'review'],
  'submit-plan': ['planning'],
  verdict: ['review'],
  repro: ['planning', 'building'],
  fix: ['planning', 'building'],
  probe: ['review'],
  activity: ['triage', 'planning', 'building', 'review'],
}

class ChannelError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

const text = z.string()
const optionalText = z.string().optional()
const Report = z.object({
  issue: text, phase: text, outcome: text, reason: text, summary: optionalText, artifact: optionalText,
  ratings: z.record(z.string(), z.string()).optional(), hostSession: optionalText,
})
const SubmitPlan = z.object({ issue: text, plan: text, reason: text, hostSession: optionalText })
const Verdict = z.object({
  issue: text, verdict: text, reason: text, blocking: z.array(z.string()).optional(), followUps: z.array(z.string()).optional(), summary: optionalText, hostSession: optionalText,
})
const Repro = z.object({ issue: text, test: text, expect: optionalText })
const Fix = z.object({ issue: text })
const Probe = z.object({ issue: text, test: text, content: optionalText })
const Activity = z.object({ event: z.object({ type: z.string().refine((type) => (HOST_EVENT_TYPES as readonly string[]).includes(type)), data: z.unknown().optional(), location: z.unknown().optional() }) })

export interface RunChannelOptions {
  /** The checkout the run works in; the CLI acts here too. Factory state is shared across checkouts. */
  directory: string
  run: string
  issue: string
  phase: string
  role: string
  now?: Clock
  /** Test seams for the core functions the endpoints call. */
  move?: MoveOptions
  stations?: StationOverrides
}

export interface RunChannel {
  /** The Unix socket (a named pipe on Windows). */
  socketPath: string
  token: string
  close(): Promise<void>
}

const digest = (value: string) => createHash('sha256').update(value).digest()
const sameToken = (given: string, token: string) => timingSafeEqual(digest(given), digest(token))

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      // Keep reading a little past the limit so the client sees the 413, then drop a body that never stops.
      if (size > CHANNEL_MAX_BODY * 8) req.destroy()
      else if (size <= CHANNEL_MAX_BODY) chunks.push(chunk)
    })
    req.on('end', () => (size > CHANNEL_MAX_BODY ? reject(new ChannelError(413, `The request is larger than ${CHANNEL_MAX_BODY} bytes.`)) : resolve(Buffer.concat(chunks).toString('utf8'))))
    req.on('error', reject)
  })
}

function parseBody<T>(schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body)
  if (!parsed.success) throw new ChannelError(400, `Bad request: ${parsed.error.issues.map((item) => `${item.path.join('.') || 'body'} ${item.message}`).join('; ')}`)
  return parsed.data
}

function send(res: ServerResponse, status: number, payload: { ok: boolean; text?: string; error?: string }): void {
  if (res.headersSent || res.writableEnded) return
  res.writeHead(status, { 'content-type': 'application/json' })
  res.end(JSON.stringify(payload))
}

/** Serves the channel for one phase run. Close it when the runner exits. */
export async function startRunChannel(options: RunChannelOptions): Promise<RunChannel> {
  const { directory, run, issue, phase, role, now = () => new Date() } = options
  const token = randomBytes(32).toString('hex')
  const dir = process.platform === 'win32' ? undefined : mkdtempSync(join(tmpdir(), 'factory-ch-'))
  const socketPath = dir ? join(dir, 's') : `\\\\.\\pipe\\factory-${randomBytes(8).toString('hex')}`
  if (socketPath.length > MAX_SOCKET_PATH) {
    if (dir) rmSync(dir, { recursive: true, force: true })
    throw new Error(`The channel socket path is too long (${socketPath.length} bytes); shorten TMPDIR.`)
  }
  const aborts = new Set<AbortController>()
  let activity: ActivityWriter | undefined

  const bound = (given: string) => {
    if (given !== issue) throw new ChannelError(403, `This run works on ${issue}; it cannot act on ${given}.`)
  }
  const actor = { session: run, agent: role }
  const move = (report: Parameters<typeof moveIssue>[1], extra: Record<string, unknown> = {}) =>
    // A run never answers an approval prompt: an outcome that needs one waits for a person.
    moveIssue(directory, report, { ...options.move, now, actor, extra })

  const handlers: Record<ChannelEndpoint, (body: unknown, signal: AbortSignal) => Promise<string>> = {
    async report(raw) {
      const input = parseBody(Report, raw)
      bound(input.issue)
      if (input.phase !== phase) throw new ChannelError(403, `This run is the ${phase} phase; it cannot end ${input.phase}.`)
      const { hostSession, ...rest } = input
      return move(parseReport(rest, role), hostSession ? { hostSession } : {})
    },
    async 'submit-plan'(raw) {
      const input = parseBody(SubmitPlan, raw)
      bound(input.issue)
      const report = parseReport({ issue: input.issue, phase: 'planning', outcome: 'advance', reason: input.reason, artifact: input.plan }, role, 'submit_plan')
      checkPlan(directory, input.plan)
      return move(report, input.hostSession ? { hostSession: input.hostSession } : {})
    },
    async verdict(raw) {
      const input = parseBody(Verdict, raw)
      bound(input.issue)
      const { hostSession, ...rest } = input
      const { report, extra } = parseVerdict(rest)
      return move(report, { ...(hostSession ? { hostSession } : {}), ...extra })
    },
    // The test command runs here, in the parent and in the run's checkout, so the receipt is Factory's own.
    async repro(raw, signal) {
      const input = parseBody(Repro, raw)
      bound(input.issue)
      return runRepro(directory, { session: run, input, signal, overrides: options.stations })
    },
    async fix(raw, signal) {
      const input = parseBody(Fix, raw)
      bound(input.issue)
      return runFix(directory, { session: run, input, signal, overrides: options.stations })
    },
    async probe(raw, signal) {
      const input = parseBody(Probe, raw)
      bound(input.issue)
      return runProbe(directory, { session: run, input, signal, project: options.move?.projectDirectory, overrides: options.stations })
    },
    async activity(raw) {
      const { event } = parseBody(Activity, raw)
      activity ??= createActivityWriter(factoryStatePath(directory, HOST_ACTIVITY_FILE(run)), run, { now })
      activity.update((current, at) => applyHostEvent(current, event, at))
      return 'ok'
    },
  }

  const server: Server = createServer((req, res) => {
    const abort = new AbortController()
    aborts.add(abort)
    res.on('close', () => {
      aborts.delete(abort)
      if (!res.writableEnded) abort.abort()
    })
    void (async () => {
      try {
        if (req.method !== 'POST') throw new ChannelError(405, 'The channel accepts POST only.')
        const header = req.headers.authorization ?? ''
        if (!header.startsWith('Bearer ') || !sameToken(header.slice(7), token)) throw new ChannelError(401, 'Missing or wrong channel token.')
        const name = /^\/v1\/([a-z-]+)$/.exec(req.url ?? '')?.[1] as ChannelEndpoint | undefined
        if (!name || !CHANNEL_ENDPOINTS.includes(name)) throw new ChannelError(404, 'Unknown channel endpoint.')
        if (!ALLOWED_PHASES[name].includes(phase)) throw new ChannelError(403, `A ${phase} run (role ${role}) cannot use ${name}.`)
        let body: unknown
        try {
          body = JSON.parse(await readBody(req))
        } catch (error) {
          throw error instanceof ChannelError ? error : new ChannelError(400, 'The body must be JSON.')
        }
        send(res, 200, { ok: true, text: await handlers[name](body, abort.signal) })
      } catch (error) {
        const status = error instanceof ChannelError ? error.status : 400
        req.resume() // let a client that is still sending read the refusal
        send(res, status, { ok: false, error: errorMessage(error) })
      }
    })()
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(socketPath, () => {
      server.off('error', reject)
      resolve()
    })
  })
  if (dir) chmodSync(socketPath, 0o600)

  let closed: Promise<void> | undefined
  return {
    socketPath,
    token,
    close() {
      closed ??= (async () => {
        for (const abort of aborts) abort.abort()
        await new Promise<void>((resolve) => {
          server.close(() => resolve())
          server.closeAllConnections()
        })
        activity?.flush()
        if (dir) rmSync(dir, { recursive: true, force: true })
      })()
      return closed
    },
  }
}

export const channelEnabled = (env: NodeJS.ProcessEnv = process.env): boolean => Boolean(env.FACTORY_CHANNEL && env.FACTORY_CHANNEL_TOKEN)

/** Sends one request through the run's channel and returns the server's text. Throws the server's refusal as an Error. */
export function channelRequest(endpoint: ChannelEndpoint, body: unknown, env: NodeJS.ProcessEnv = process.env, signal?: AbortSignal): Promise<string> {
  const socketPath = env.FACTORY_CHANNEL
  const token = env.FACTORY_CHANNEL_TOKEN
  if (!socketPath || !token) return Promise.reject(new Error('This run has no Factory channel (FACTORY_CHANNEL).'))
  const payload = JSON.stringify(body)
  return new Promise((resolve, reject) => {
    const req = request(
      { socketPath, path: `/v1/${endpoint}`, method: 'POST', signal, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) } },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (chunk: Buffer) => chunks.push(chunk))
        res.on('end', () => {
          try {
            const answer = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { ok?: boolean; text?: string; error?: string }
            if (answer.ok) resolve(answer.text ?? '')
            else reject(new Error(answer.error ?? `The Factory channel answered ${res.statusCode}.`))
          } catch {
            reject(new Error(`The Factory channel answered ${res.statusCode} with no usable body.`))
          }
        })
        res.on('error', reject)
      },
    )
    req.on('error', (error) => reject(new Error(`The Factory channel is not reachable: ${errorMessage(error)}`)))
    req.end(payload)
  })
}
