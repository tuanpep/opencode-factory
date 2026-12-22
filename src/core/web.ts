import { randomBytes, timingSafeEqual } from 'node:crypto'
import { chmodSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, statSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type OutgoingHttpHeaders, type Server, type ServerResponse } from 'node:http'
import { hostname, networkInterfaces } from 'node:os'
import { dirname } from 'node:path'
import { API_VERSION, EventBuffer, diffApi, formatSse, parseLastEventId, type ApiInput, type ApiSnapshot, type ApproverResponse, type ApproverSessionResponse, type DecideResponse, type ErrorResponse, type HealthResponse } from './api.ts'
import { ApproverGate, COOKIE_NAME, DECISIONS_PER_MINUTE, RateLimiter, SESSION_ATTEMPTS_PER_MINUTE, remoteAllowed, type GateOptions } from './approver-session.ts'
import { readApprovals } from './approvals.ts'
import { autoLogPath, autoManagedIssues, autoRunning, readAutoStates, realAutoBeads, type AutoBeads } from './auto.ts'
import { decideApproval } from './board.ts'
import { isIssueID } from './beads.ts'
import { readFactoryConfig, type FactoryConfig } from './config.ts'
import { boardAttention, collectBoard, type Board } from './daemon.ts'
import { cachedBeads, collectCapacity, collectEpic, collectIssue, collectOpenEpics, epicSummaries, runHealth, runIsActive, runLogPath, stateRoot, stateSignature } from './monitor.ts'
import { readActiveRuns, readRuns } from './runner.ts'
import { isOpenCodeSession, readSessionTranscript } from './session-log.ts'
import { parseSince, readStats } from './stats.ts'
import { readRunTrace } from './trace.ts'
import { appendFactoryEvent, auditLogs, factoryStatePath, readFactoryEvents } from './state.ts'
import { errorCode, errorMessage, type Approval, type FactoryEvent, type RunRecord } from './types.ts'

const TOKEN_SHAPE = /^[A-Za-z0-9_-]{16,128}$/

/**
 * The token kept in `path`: reused when the file holds one of the expected shape, otherwise a new one is written
 * there (parents created, mode 0o600; Windows ignores the mode).
 */
export function resolveTokenFile(path: string): { token: string; created: boolean } {
  try {
    const existing = readFileSync(path, 'utf8').trim()
    if (TOKEN_SHAPE.test(existing)) return { token: existing, created: false }
  } catch {}
  const token = randomBytes(18).toString('base64url')
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, `${token}\n`, { mode: 0o600 })
  try {
    chmodSync(path, 0o600)
  } catch {}
  return { token, created: true }
}

const packageVersion = (() => {
  try {
    const parsed: unknown = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'))
    return parsed && typeof parsed === 'object' && 'version' in parsed && typeof parsed.version === 'string' ? parsed.version : 'unknown'
  } catch {
    return 'unknown'
  }
})()

const RUN_ID = /^run-\d{14}-[0-9a-f]{6}$/
const safeRead = <T>(fn: () => T, fallback: T): T => {
  try {
    return fn()
  } catch {
    return fallback
  }
}

function sameToken(given: string | null | undefined, token: string): boolean {
  const a = Buffer.from(String(given ?? ''))
  const b = Buffer.from(token)
  return a.length === b.length && timingSafeEqual(a, b)
}

/** Open live streams per server; past it a new one is refused, so a stuck page cannot exhaust file handles. */
export const MAX_STREAMS = 64

/** Reads at most `limit` bytes of a file from `start`. */
function readRange(path: string, start: number, limit: number): string {
  const fd = openSync(path, 'r')
  try {
    const buffer = Buffer.alloc(limit)
    const read = readSync(fd, buffer, 0, limit, start)
    return buffer.subarray(0, read).toString('utf8')
  } finally {
    closeSync(fd)
  }
}

/** Console approvals (docs/CONSOLE-APPROVALS.md). Without this option the approver routes answer 503 approvals_disabled. */
export interface ApprovalsOptions extends GateOptions {
  enabled: boolean
  /** Why approvals are off, shown by GET /api/v1/approver. */
  reason?: string
  /** A reason approvals must stop now (the approver directory became unsafe or changed), or undefined. Asked on every approver request. */
  check?: () => string | undefined
  /** Exact client addresses allowed besides loopback (`--approve-from`). */
  approveFrom?: string[]
  /** Origins besides the API's own that may send session and decide requests (the Console). */
  consoleOrigins?: string[]
  /** Test hook: the client address of a request. */
  remoteAddress?: (request: IncomingMessage) => string | undefined
}

const IDEMPOTENCY_KEY = /^[A-Za-z0-9._:-]{8,128}$/
const IDEMPOTENCY_TTL_MS = 10 * 60_000
const APPROVAL_ID = /^[A-Za-z0-9._-]{1,200}$/
const DEFAULT_CONSOLE_ORIGINS = ['http://localhost:4202', 'http://127.0.0.1:4202']

export interface ApiServerOptions {
  port?: number
  /** Ports to try upward from `port` when it is taken; 1 means only `port`. */
  portAttempts?: number
  /**
   * Another address to listen on besides loopback, such as 0.0.0.0 when the Console runs on another machine.
   * Host headers naming that address (or, for a wildcard, any local interface) are accepted.
   */
  host?: string
  token?: string
  approvals?: ApprovalsOptions
  /** Seconds between checks for changed state on the live stream. */
  pollSeconds?: number
  overrides?: {
    collectBoard?: (directory: string) => Promise<Board>
    beads?: AutoBeads
    config?: FactoryConfig
  }
}

export interface FactoryApi {
  /** The first listener; closing it closes the others too. */
  server: Server
  token: string
  url: string
  /** Every address the API answers on. */
  urls: string[]
  /** The one-time code and session store, when approvals are enabled. */
  approver?: ApproverGate
  listen(): Promise<void>
}

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1', '[::1]'])
const WILDCARD = new Set(['0.0.0.0', '::', '[::]'])
const bracket = (address: string) => (address.includes(':') && !address.startsWith('[') ? `[${address}]` : address)
const unbracket = (address: string) => address.replace(/^\[|\]$/g, '')

/** Addresses to listen on, first one primary: loopback over IPv4 and IPv6 (Windows browsers try ::1 first), plus `host`. */
export function listenAddresses(host: string | undefined): { address: string; optional: boolean }[] {
  const bare = host ? unbracket(host.trim().toLowerCase()) : undefined
  if (bare === '::') return [{ address: '::', optional: false }]
  const v4 = bare === '0.0.0.0' ? '0.0.0.0' : '127.0.0.1'
  const list = [{ address: v4, optional: false }, { address: '::1', optional: true }]
  if (bare && bare !== '0.0.0.0' && !LOOPBACK.has(bare)) list.push({ address: bare, optional: false })
  return list
}

/** Host names a client may send for this API (`name:port`, lower case). */
export function allowedHosts(port: number, host: string | undefined, interfaces = networkInterfaces(), name = hostname()): string[] {
  const names = new Set(['127.0.0.1', 'localhost', '[::1]'])
  const bare = host ? unbracket(host.trim().toLowerCase()) : undefined
  if (bare && WILDCARD.has(bare)) {
    for (const list of Object.values(interfaces)) for (const item of list ?? []) if (!item.address.startsWith('fe80:')) names.add(bracket(item.address.toLowerCase()))
    if (name) names.add(name.toLowerCase())
  } else if (bare && !LOOPBACK.has(bare)) names.add(bracket(bare))
  return [...names].map((value) => `${value}:${port}`)
}

function listenOn(server: Server, port: number, address: string): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, address, () => {
      server.off('error', reject)
      resolve()
    })
  })
}

/** The Factory API server: the read-only `/api/v1` JSON and SSE API that the Factory Console reads. */
export function createApiServer(directory: string, { port = 4477, portAttempts = 1, host, token = randomBytes(18).toString('base64url'), approvals, pollSeconds = 2, overrides = {} }: ApiServerOptions = {}): FactoryApi {
  const beads = cachedBeads(overrides.beads ?? realAutoBeads)
  const loadBoard = overrides.collectBoard ?? ((dir: string, runScope: 'issue' | 'phase') => collectBoard(dir, { runScope, show: beads.show, ...(beads.showMany ? { showMany: beads.showMany } : {}) }))
  const deps = { beads, ...(overrides.config ? { config: overrides.config } : {}) }
  let root: string | undefined
  const stateDir = () => (root ??= stateRoot(directory))
  // Port 0 asks the system for a free port, known once the server listens.
  const boundPort = () => {
    const address = server.address()
    return address && typeof address === 'object' ? address.port : port
  }
  let accepted: string[] | undefined
  const hosts = () => (accepted ??= allowedHosts(boundPort(), host))
  const extras: Server[] = []
  const now = approvals?.now ?? Date.now
  const gate = approvals?.enabled ? new ApproverGate({ now, ...(approvals.generateCode ? { generateCode: approvals.generateCode } : {}), ...(approvals.onCode ? { onCode: approvals.onCode } : {}) }) : undefined
  const decisionLimit = new RateLimiter(DECISIONS_PER_MINUTE, 60_000, now)
  const sessionLimit = new RateLimiter(SESSION_ATTEMPTS_PER_MINUTE, 60_000, now)
  const replays = new Map<string, { at: number; decision: string; status: number; body: string }>()
  const deciding = new Set<string>()

  const handler = async (request: IncomingMessage, response: ServerResponse) => {
    const send = (status: number, body: string, type = 'text/plain; charset=utf-8', headers: OutgoingHttpHeaders = {}) => {
      response.writeHead(status, {
        'content-type': type,
        'cache-control': 'no-store',
        'x-frame-options': 'DENY',
        'x-content-type-options': 'nosniff',
        'cross-origin-opener-policy': 'same-origin',
        'cross-origin-resource-policy': 'same-origin',
        'referrer-policy': 'same-origin',
        'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
        ...headers,
      })
      response.end(body)
    }
    try {
      const requestHost = request.headers.host?.toLowerCase()
      // A local server only: other host names (DNS rebinding) are refused.
      if (!requestHost || !hosts().includes(requestHost)) {
        return send(403, `Forbidden host ${request.headers.host ?? '(none)'}. This server answers on: ${hosts().map((value) => `http://${value}/api/v1`).join(', ')}. From another machine or a WSL setup where localhost does not reach WSL, restart with factory serve --host 0.0.0.0.`)
      }
      const url = new URL(request.url ?? '/', `http://${requestHost}`)
      if (url.pathname.startsWith('/api/v1/') || url.pathname === '/api/v1') return await v1(request, response, url, send)
      if (request.method !== 'GET') return send(405, 'Method not allowed.')
      if (url.pathname === '/') return send(200, 'The Factory Console is the board. This server serves the API at /api/v1.\n')
      return send(404, 'Not found.')
    } catch (error) {
      if (!response.headersSent) return send(500, errorMessage(error))
      response.end()
    }
  }
  const server = createServer(handler)
  server.on('close', () => {
    stopPoller()
    for (const client of clients) client.end()
    clients.clear()
    for (const extra of extras) extra.close()
  })

  // The v1 API. Reads only; the token comes as a Bearer header or the `token` query value.
  type Send = (status: number, body: string, type?: string, headers?: OutgoingHttpHeaders) => void
  async function v1(request: IncomingMessage, response: ServerResponse, url: URL, send: Send): Promise<void> {
    const json = (status: number, body: unknown) => send(status, JSON.stringify(body), 'application/json; charset=utf-8')
    const fail = (status: number, error: string) => json(status, { error } satisfies ErrorResponse)
    try {
      const route = url.pathname.replace(/^\/api\/v1\/?/, '').replace(/\/$/, '').split('/')
      if (route[0] === 'approver' || (route[0] === 'approvals' && route[2] === 'decide' && route.length === 3)) return await approverRoute(request, url, route, send)
      const bearer = /^Bearer\s+(.+)$/i.exec(request.headers.authorization ?? '')?.[1]?.trim()
      if (!sameToken(bearer, token) && !sameToken(url.searchParams.get('token'), token)) return fail(403, 'Missing or bad token. Send Authorization: Bearer <token>, or ?token=<token>.')
      if (request.method !== 'GET') return fail(405, 'The v1 API only reads.')
      const path = url.pathname.replace(/^\/api\/v1\/?/, '').replace(/\/$/, '')
      const parts = path.split('/')
      const idOf = (raw: string | undefined) => {
        try {
          return decodeURIComponent(raw ?? '')
        } catch {
          return ''
        }
      }
      const number = (name: string, fallback: number, max: number): number | undefined => {
        const raw = url.searchParams.get(name)
        if (raw === null || raw === '') return fallback
        if (!/^\d+$/.test(raw) || Number(raw) < 1) return undefined
        return Math.min(Number(raw), max)
      }
      const issueFilter = url.searchParams.get('issue')
      if (issueFilter && !isIssueID(issueFilter)) return fail(400, 'issue must be a Beads issue ID.')

      switch (parts[0]) {
        case 'health':
          if (parts.length !== 1) break
          return json(200, { version: API_VERSION, factory: packageVersion, stateDir: stateDir() !== undefined, audit: stateDir() !== undefined ? { events: auditLogs(directory).events.status, runs: auditLogs(directory).runs.status } : { events: 'unchained', runs: 'unchained' }, time: new Date().toISOString() } satisfies HealthResponse)
        case 'board': {
          if (parts.length !== 1) break
          const requested = url.searchParams.get('attention') === '1'
          const board = await loadBoard(directory, requested ? 'phase' : 'issue')
          if (!requested) return json(200, board)
          const config = overrides.config ?? readFactoryConfig(directory, { requireTest: false })
          const active = new Set(readActiveRuns(directory).map(run => run.issue))
          const attention = boardAttention(board, active, config, autoManagedIssues(directory))
            .map(({ issue, phase, reason, cause, action, evidence, retryAt }) => ({
              issue, phase, reason, cause, action,
              ...(retryAt ? { retryAt } : {}),
              ...(evidence?.id && RUN_ID.test(evidence.id) ? { runId: evidence.id } : {}),
            }))
          return json(200, { ...board, attention } satisfies import('./api.ts').BoardResponse)
        }
        case 'capacity':
          if (parts.length !== 1) break
          return json(200, collectCapacity(directory, deps))
        case 'stats': {
          if (parts.length !== 1) break
          const by = url.searchParams.get('by') ?? 'phase'
          if (by !== 'phase' && by !== 'day') return fail(400, 'by must be phase or day.')
          let since: Date
          try {
            since = parseSince(url.searchParams.get('since') ?? undefined)
          } catch (error) {
            return fail(400, errorMessage(error))
          }
          // Keep the v1 wire format stable; diagnostic counters belong to the CLI report.
          const { diagnostics: _diagnostics, ...stats } = readStats(directory, { since, by })
          return json(200, stats)
        }
        case 'stream':
          if (parts.length !== 1) break
          if (openStreams() >= MAX_STREAMS) return fail(503, 'Too many open streams.')
          return v1Stream(request, response, url)
        case 'open-epics':
          if (parts.length !== 1) break
          return json(200, await collectOpenEpics(directory, deps))
        case 'epics': {
          if (parts.length === 1) return json(200, epicSummaries(directory))
          const id = idOf(parts[1])
          if (parts.length !== 2 && !(parts.length === 3 && parts[2] === 'log')) break
          if (!isIssueID(id)) return fail(400, 'Not a Beads issue ID.')
          if (parts.length === 3) {
            const file = autoLogPath(directory, id)
            if (!existsSync(file)) return fail(404, `No log for epic ${id}.`)
            if (String(request.headers.accept ?? '').includes('text/event-stream')) {
              if (openStreams() >= MAX_STREAMS) return fail(503, 'Too many open streams.')
              return tailLog(response, file, () => autoRunning(directory, id))
            }
            return send(200, readRange(file, Math.max(0, statSync(file).size - 200_000), 200_000), 'text/plain; charset=utf-8')
          }
          if (parts.length !== 2) break
          const view = await collectEpic(directory, id, deps)
          if (!view.state && !view.title) return fail(404, `No epic ${id}.`)
          return json(200, view)
        }
        case 'issues': {
          const id = idOf(parts[1])
          if (parts.length !== 2) break
          if (!isIssueID(id)) return fail(400, 'Not a Beads issue ID.')
          const view = await collectIssue(directory, id, deps)
          if (!view.issue && !view.events.length && !view.runs.length && !view.child) return fail(404, `No issue ${id}.`)
          return json(200, view)
        }
        case 'events': {
          if (parts.length !== 1) break
          const limit = number('limit', 200, 1000)
          if (limit === undefined) return fail(400, 'limit must be a positive integer.')
          const sinceRaw = url.searchParams.get('since')
          const since = sinceRaw ? Date.parse(sinceRaw) : undefined
          if (since !== undefined && !Number.isFinite(since)) return fail(400, 'since must be an ISO time.')
          const list = safeRead(() => readFactoryEvents(directory), [] as FactoryEvent[]).filter((event) => {
            if (issueFilter && event.issue !== issueFilter) return false
            if (since === undefined) return true
            const at = Date.parse(String(event.at ?? event.ts ?? ''))
            return Number.isFinite(at) && at > since
          })
          return json(200, list.slice(-limit))
        }
        case 'runs': {
          if (parts[1] === 'active' && parts.length === 2) return json(200, runHealth(directory, deps))
          if (parts.length === 1) {
            const limit = number('limit', 50, 500)
            if (limit === undefined) return fail(400, 'limit must be a positive integer.')
            const list = safeRead(() => readRuns(directory), [] as RunRecord[]).filter((run) => !issueFilter || run.issue === issueFilter)
            return json(200, list.reverse().slice(0, limit))
          }
          if (parts.length === 3 && parts[2] === 'trace') {
            const run = idOf(parts[1])
            if (!RUN_ID.test(run)) return fail(400, 'Not a run ID.')
            const trace = readRunTrace(directory, run)
            return trace ? json(200, trace) : fail(404, `No trace for run ${run}.`)
          }
          if (parts.length === 3 && parts[2] === 'session') {
            const run = idOf(parts[1])
            if (!RUN_ID.test(run)) return fail(400, 'Not a run ID.')
            for (const key of url.searchParams.keys()) {
              if (key !== 'token') return fail(400, 'The run session route takes no filters.')
            }
            const active = readActiveRuns(directory).filter((record) => record.id === run)
            // Read the completed record after the active marker: the runner can finish between the two reads.
            const completed = safeRead(() => readRuns(directory), [] as RunRecord[]).filter((record) => record?.id === run)
            if (!active.length && !completed.length) return fail(404, `No run ${run}.`)
            const live = active[0]
            const done = completed[0]
            const session = live ? live.session : done?.session
            if (active.length > 1 || completed.length > 1 || !isOpenCodeSession(session)
              || live?.primaryStartedAt === null
              || (done && (done.session !== session || (done.runner !== 'opencode' && !(done.runner === 'unknown' && done.interrupted))))) {
              return json(200, { run, status: 'unavailable' } satisfies import('./api.ts').RunSessionResponse)
            }
            return json(200, readSessionTranscript(factoryStatePath(directory, `runs/${run}.events.jsonl`), run, session))
          }
          if (parts.length === 3 && parts[2] === 'log') {
            const run = idOf(parts[1])
            if (!RUN_ID.test(run)) return fail(400, 'Not a run ID.')
            const file = runLogPath(directory, run)
            if (!file) return fail(404, `No log for run ${run}.`)
            if (String(request.headers.accept ?? '').includes('text/event-stream')) {
              if (openStreams() >= MAX_STREAMS) return fail(503, 'Too many open streams.')
              return tailLog(response, file, () => runIsActive(stateDir() ?? '', run))
            }
            return send(200, readRange(file, Math.max(0, statSync(file).size - 200_000), 200_000), 'text/plain; charset=utf-8')
          }
          break
        }
      }
      return fail(404, 'Not found.')
    } catch (error) {
      if (response.headersSent) return void response.end()
      return fail(500, errorMessage(error))
    }
  }

  // The approver routes: the only writers in the API. See docs/CONSOLE-APPROVALS.md for the design and the check order.
  const audit = (kind: string, issue: string, fields: Record<string, unknown> = {}) => {
    try {
      appendFactoryEvent(directory, { at: new Date(now()).toISOString(), issue, session: 'serve', agent: 'person (console)', source: `console.approver.${kind}`, ...fields })
    } catch {}
  }
  if (gate) gate.onBurn = () => audit('locked', '-', { reason: 'Five wrong codes: the code is burned and a new one was printed on the serve terminal.' })

  const disabledReason = (): string | undefined => {
    if (!approvals?.enabled || !gate) return approvals?.reason ?? 'Approvals are off. Start factory serve --approvals at an interactive terminal.'
    const stop = approvals.check?.()
    if (stop) {
      gate.revoke()
      return stop
    }
    return undefined
  }

  const cookieSecret = (request: IncomingMessage): string | undefined => {
    for (const part of String(request.headers.cookie ?? '').split(';')) {
      const index = part.indexOf('=')
      if (index > 0 && part.slice(0, index).trim() === COOKIE_NAME) return part.slice(index + 1).trim()
    }
    return undefined
  }

  const readBody = (request: IncomingMessage, limit = 16_384): Promise<string | undefined> =>
    new Promise((resolve) => {
      let size = 0
      const chunks: Buffer[] = []
      request.on('data', (chunk: Buffer) => {
        size += chunk.length
        if (size > limit) {
          resolve(undefined)
          request.destroy()
        } else chunks.push(chunk)
      })
      request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
      request.on('error', () => resolve(undefined))
    })

  const parseJsonBody = async (request: IncomingMessage): Promise<Record<string, unknown> | undefined> => {
    if (!String(request.headers['content-type'] ?? '').toLowerCase().startsWith('application/json')) return undefined
    const raw = await readBody(request)
    if (raw === undefined) return undefined
    try {
      const parsed: unknown = JSON.parse(raw)
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : undefined
    } catch {
      return undefined
    }
  }

  async function approverRoute(request: IncomingMessage, url: URL, parts: string[], send: Send): Promise<void> {
    const reply = (status: number, body: unknown, headers: OutgoingHttpHeaders = {}) => send(status, JSON.stringify(body), 'application/json; charset=utf-8', headers)
    const refuse = (status: number, error: string, message: string, extra: Partial<ErrorResponse> = {}, headers: OutgoingHttpHeaders = {}) =>
      reply(status, { error, message, ...extra } satisfies ErrorResponse, headers)
    const decide = parts[0] === 'approvals'
    const sessionRoute = parts[0] === 'approver' && parts[1] === 'session' && parts.length === 2
    const infoRoute = parts[0] === 'approver' && parts.length === 1
    const method = request.method ?? 'GET'
    if (!decide && !sessionRoute && !infoRoute) return refuse(404, 'not_found', 'Not found.')
    if (!(decide ? method === 'POST' : sessionRoute ? method === 'POST' || method === 'DELETE' : method === 'GET')) return refuse(405, 'method_not_allowed', 'Method not allowed.')
    const remote = approvals?.remoteAddress?.(request) ?? request.socket.remoteAddress
    const checkToken = () => {
      const bearer = /^Bearer\s+(.+)$/i.exec(request.headers.authorization ?? '')?.[1]?.trim()
      return sameToken(bearer, token) || sameToken(url.searchParams.get('token'), token)
    }
    const badToken = () => refuse(403, 'forbidden', 'Missing or bad token. Send Authorization: Bearer <token>, or ?token=<token>.')

    // 1. Only a local client may unlock or decide. The Host check ran before this.
    if (!infoRoute && !remoteAllowed(remote, approvals?.approveFrom)) {
      return refuse(403, 'not_local', 'Approvals work from this machine only. The person can allow one address with factory serve --approve-from <address>.')
    }
    if (infoRoute) {
      if (!checkToken()) return badToken()
      const why = disabledReason()
      const info = gate?.info()
      return reply(200, { enabled: !why, locked: !why && !info?.active, ...(why ? { reason: why } : {}), ...(!why && info?.active && info.expiresAt ? { session: { expiresAt: info.expiresAt } } : {}), channels: ['code'] } satisfies ApproverResponse)
    }
    // 2. Approvals on, and the approver directory still the one pinned.
    const reason = disabledReason()
    if (reason || !gate) return refuse(503, 'approvals_disabled', reason ?? 'Approvals are off.')
    // 3. The read token.
    if (!checkToken()) return badToken()

    const origin = String(request.headers.origin ?? '')
    const originOk = (value: string) => value !== '' && (value === `http://${request.headers.host?.toLowerCase()}` || (approvals?.consoleOrigins ?? DEFAULT_CONSOLE_ORIGINS).includes(value))
    const secret = cookieSecret(request)

    if (sessionRoute && method === 'DELETE') {
      // Only the holder of the session can end it: the read token is public, so it must not lock the person out.
      gate.end(secret)
      return send(204, '', 'text/plain; charset=utf-8', { 'set-cookie': `${COOKIE_NAME}=; HttpOnly; SameSite=Strict; Path=/api/v1; Max-Age=0` })
    }

    if (sessionRoute) {
      const wait = sessionLimit.hit(remote ?? 'unknown')
      if (wait) return refuse(429, 'rate_limited', `Too many unlock attempts. Try again in ${wait} s.`, { retryAfter: wait }, { 'retry-after': String(wait) })
      const body = await parseJsonBody(request)
      if (!body || typeof body.code !== 'string' || body.code.length === 0 || body.code.length > 32) return refuse(400, 'bad_request', 'Send JSON {"code": "<the code on the serve terminal>"}.')
      if (!originOk(origin)) return refuse(403, 'bad_origin', 'The request must come from this API or the Console origin.')
      const result = gate.redeem(body.code, origin)
      if (!result.ok) {
        const extra: Partial<ErrorResponse> = { ...(result.remaining !== undefined ? { remaining: result.remaining } : {}), ...(result.retryAfter !== undefined ? { retryAfter: result.retryAfter } : {}) }
        const message = result.error === 'locked_out' ? `Too many wrong codes. Try again in ${result.retryAfter} s.` : result.error === 'code_expired' ? 'The code expired. A new one was printed on the factory serve terminal.' : result.burned ? 'Wrong code. That code is burned; a new one was printed on the factory serve terminal.' : `Wrong code. ${result.remaining} attempt(s) left.`
        return refuse(result.status, result.error, message, extra, result.retryAfter !== undefined ? { 'retry-after': String(result.retryAfter) } : {})
      }
      audit('session', '-', { credential: result.credential, remote: remote ?? '', reason: 'A person unlocked console approvals with the terminal code.' })
      return reply(200, { csrf: result.csrf, expiresAt: result.expiresAt, credential: result.credential } satisfies ApproverSessionResponse, {
        'set-cookie': `${COOKIE_NAME}=${result.secret}; HttpOnly; SameSite=Strict; Path=/api/v1; Max-Age=${8 * 3600}`,
      })
    }

    // POST /approvals/{id}/decide
    let id: string
    try {
      id = decodeURIComponent(parts[1] ?? '')
    } catch {
      id = ''
    }
    // 4. A well-formed request: JSON, a valid decision, the typed issue ID, a bounded note, an idempotency key.
    const body = APPROVAL_ID.test(id) ? await parseJsonBody(request) : undefined
    const key = String(request.headers['idempotency-key'] ?? '')
    const decision = body?.decision
    const typed = body?.issue
    const note = body?.note
    if (!body || (decision !== 'approve' && decision !== 'reject') || typeof typed !== 'string' || !typed || typed.length > 200 || (note !== undefined && (typeof note !== 'string' || note.length > 1000)) || !IDEMPOTENCY_KEY.test(key)) {
      return refuse(400, 'bad_request', 'Send JSON {"decision": "approve"|"reject", "issue": "<typed issue ID>", "note"?: "<up to 1000 characters>"} with an Idempotency-Key header (8 to 128 characters).')
    }
    // 5. Same-origin or the Console origin.
    if (!originOk(origin)) return refuse(403, 'bad_origin', 'The request must come from this API or the Console origin.')
    // 6. A live session bound to that origin.
    const found = gate.lookup(secret)
    if (!('session' in found)) return refuse(401, found.missing === 'expired' ? 'session_expired' : 'no_session', found.missing === 'expired' ? 'The approval session ended. Unlock again with the code on the factory serve terminal.' : 'No approval session. Unlock with the code on the factory serve terminal.')
    const { session } = found
    if (session.origin !== origin) return refuse(403, 'bad_origin', 'This session was opened from another origin.')
    // 7. CSRF.
    if (!sameToken(String(request.headers['x-csrf-token'] ?? ''), session.csrf)) {
      audit('refused', '-', { credential: session.credential, remote: remote ?? '', approval: id, reason: 'bad_csrf' })
      return refuse(403, 'bad_csrf', 'Missing or wrong X-CSRF-Token.')
    }
    gate.touch(session)
    // 8. The approval exists and the typed issue ID is its issue.
    const item = readApprovals(directory).find((entry) => entry.id === id)
    if (!item) return refuse(404, 'no_approval', `No approval ${id}.`)
    if (typed !== item.report.issue) {
      audit('refused', item.report.issue, { credential: session.credential, remote: remote ?? '', approval: id, reason: 'issue_mismatch' })
      return refuse(400, 'issue_mismatch', 'The typed issue ID does not match this approval.')
    }
    // 9. A retry with the same key replays the first answer.
    const replayKey = `${session.credential}:${id}:${key}`
    for (const [name, entry] of replays) if (now() - entry.at > IDEMPOTENCY_TTL_MS) replays.delete(name)
    const replay = replays.get(replayKey)
    if (replay) {
      if (replay.decision !== decision) return refuse(409, 'idempotency_mismatch', 'This Idempotency-Key was used for a different decision.')
      return send(replay.status, replay.body, 'application/json; charset=utf-8', { 'idempotent-replay': 'true' })
    }
    // 10. Rate limit per session.
    const wait = decisionLimit.hit(session.credential)
    if (wait) return refuse(429, 'rate_limited', `Too many decisions. Try again in ${wait} s.`, { retryAfter: wait }, { 'retry-after': String(wait) })
    // 11. Still pending, and not being decided right now.
    if (item.status !== 'pending' || deciding.has(id)) {
      return refuse(409, 'already_decided', item.status === 'pending' ? `Approval ${id} is being decided.` : `Approval ${id} is already ${item.status}${item.decidedBy ? ` by ${item.decidedBy}` : ''}.`)
    }
    // 12. No run for the issue is active: an active run means a retry, or an agent acting during its own approval.
    if (readActiveRuns(directory).some((run) => run.issue === item.report.issue)) {
      audit('refused', item.report.issue, { credential: session.credential, remote: remote ?? '', approval: id, reason: 'run_active' })
      return refuse(409, 'run_active', `A run for ${item.report.issue} is active. Decide after it ends.`)
    }
    deciding.add(id)
    let status = 200
    let result: unknown
    try {
      const message = await decideApproval(directory, id, decision, {
        by: 'person (console)', note: typeof note === 'string' ? note : undefined, channel: 'console', credential: session.credential, ...(remote ? { remote } : {}),
        ...(overrides.beads ? { beads: overrides.beads } : {}),
      })
      const after = readApprovals(directory).find((entry) => entry.id === id)
      result = { approval: { id, status: after?.status ?? 'approved', ...(after?.decidedAt ? { decidedAt: after.decidedAt } : {}), ...(after?.decidedBy ? { decidedBy: after.decidedBy } : {}), ...(after?.channel ? { channel: after.channel } : {}) }, message } satisfies DecideResponse
    } catch (error) {
      status = 502
      result = { error: 'apply_failed', message: errorMessage(error) } satisfies ErrorResponse
    } finally {
      deciding.delete(id)
    }
    const text = JSON.stringify(result)
    replays.set(replayKey, { at: now(), decision, status, body: text })
    return send(status, text, 'application/json; charset=utf-8')
  }

  // One poller feeds every v1 stream: it diffs a small snapshot of the state files and keeps the last 500 events.
  const buffer = new EventBuffer(500)
  const clients = new Set<ServerResponse>()
  const openStreams = () => clients.size
  let pollTimer: NodeJS.Timeout | undefined
  let beatTimer: NodeJS.Timeout | undefined
  let snapshot: ApiSnapshot | undefined
  let lastSignature: string | undefined
  let needsResync = false
  let resyncId = 0

  const readInput = (): ApiInput => ({
    events: safeRead(() => readFactoryEvents(directory), [] as FactoryEvent[]),
    approvals: safeRead(() => readApprovals(directory), [] as Approval[]),
    active: safeRead(() => runHealth(directory, deps), []),
    runs: safeRead(() => readRuns(directory), [] as RunRecord[]),
    epics: safeRead(() => readAutoStates(directory), []),
  })

  function poll(): void {
    const dir = stateDir()
    if (!dir) return
    const signature = stateSignature(dir)
    // Idle and stuck time pass without a file changing, so a run in flight keeps the poll going.
    if (signature === lastSignature && !(snapshot && Object.keys(snapshot.runs).length)) return
    lastSignature = signature
    try {
      const { events, next } = diffApi(snapshot, readInput())
      snapshot = next
      if (!events.length) return
      for (const event of buffer.push(events)) for (const client of clients) client.write(formatSse(event))
    } catch {}
  }

  function startPoller(): void {
    if (pollTimer) return
    poll()
    pollTimer = setInterval(poll, Math.max(0.01, pollSeconds) * 1000)
    pollTimer.unref()
    beatTimer = setInterval(() => {
      for (const client of clients) client.write(': keep-alive\n\n')
    }, 16_000)
    beatTimer.unref()
  }

  function stopPoller(): void {
    clearInterval(pollTimer)
    clearInterval(beatTimer)
    pollTimer = beatTimer = undefined
    snapshot = undefined
    lastSignature = undefined
  }

  function v1Stream(request: IncomingMessage, response: ServerResponse, url: URL): void {
    const resumed = needsResync
    if (resumed) {
      // A run can start and finish with nobody watching. The fresh baseline cannot replay that gap.
      buffer.push([{ event: 'resync', data: undefined }])
      resyncId = buffer.lastId
      needsResync = false
    }
    response.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', connection: 'keep-alive', 'x-accel-buffering': 'no' })
    response.write('retry: 3000\n\n')
    const given = parseLastEventId(request.headers['last-event-id']) ?? parseLastEventId(url.searchParams.get('lastEventId'))
    const resync = () => response.write(formatSse({ id: buffer.lastId, event: 'resync', data: undefined }))
    if (!pollTimer || resumed || (given !== undefined && given < resyncId)) resync()
    else if (given !== undefined) {
      const replay = buffer.since(given)
      if (replay.kind === 'resync') resync()
      else for (const event of replay.events) response.write(formatSse(event))
    }
    clients.add(response)
    response.on('close', () => {
      if (!clients.delete(response) || clients.size) return
      stopPoller()
      needsResync = true
    })
    startPoller()
  }

  // Streams a log: the last 64 KB, then whatever it appends, until `active` says its writer has ended.
  function tailLog(response: ServerResponse, path: string, active: () => boolean): void {
    response.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', connection: 'keep-alive', 'x-accel-buffering': 'no' })
    response.write('retry: 3000\n\n')
    let offset = Math.max(0, statSync(path).size - 65536)
    let idle = 0
    const pump = () => {
      let size: number
      try {
        size = statSync(path).size
      } catch {
        return finish()
      }
      if (size < offset) offset = 0
      if (size > offset) {
        const chunk = readRange(path, offset, Math.min(size - offset, 262144))
        offset += Buffer.byteLength(chunk)
        response.write(`data: ${JSON.stringify(chunk)}\n\n`)
        idle = 0
      } else if (!active() && ++idle > 1) finish()
    }
    const timer = setInterval(pump, 1000)
    const finish = () => {
      clearInterval(timer)
      response.write('event: end\ndata: done\n\n')
      response.end()
    }
    response.on('close', () => clearInterval(timer))
    pump()
  }

  return {
    server,
    token,
    ...(gate ? { approver: gate } : {}),
    get url() {
      return `http://127.0.0.1:${boundPort()}`
    },
    get urls() {
      // Loopback first; then, for --host, the addresses another machine (or Windows, outside WSL) would use. IPv6
      // loopback and internal interfaces still answer but are not shown: Windows cannot reach WSL's [::1].
      const shown = [`127.0.0.1:${boundPort()}`, `localhost:${boundPort()}`]
      const bare = host ? unbracket(host.trim().toLowerCase()) : undefined
      if (bare && WILDCARD.has(bare)) {
        for (const list of Object.values(networkInterfaces())) {
          for (const item of list ?? []) if (!item.internal && item.family === 'IPv4') shown.push(`${item.address}:${boundPort()}`)
        }
        shown.push(`${hostname().toLowerCase()}:${boundPort()}`)
      } else if (bare && !LOOPBACK.has(bare)) shown.push(`${bracket(bare)}:${boundPort()}`)
      return [...new Set(shown)].map((value) => `http://${value}`)
    },
    async listen() {
      const [primary, ...rest] = listenAddresses(host)
      if (!primary) throw new Error('No address to listen on.')
      const attempts = port === 0 ? 1 : Math.max(1, portAttempts)
      for (let attempt = 0; ; attempt++) {
        try {
          await listenOn(server, port === 0 ? 0 : port + attempt, primary.address)
          break
        } catch (error) {
          if (errorCode(error) !== 'EADDRINUSE') throw error
          if (attempt + 1 >= attempts) {
            const tried = attempts > 1 ? `Ports ${port}–${port + attempts - 1} are` : `Port ${port} is`
            throw new Error(`${tried} taken on ${primary.address}: another factory serve, or (WSL shares ports with Windows) a Windows program. Stop it, or pass --port.`)
          }
        }
      }
      accepted = undefined
      for (const { address, optional } of rest) {
        const extra = createServer(handler)
        try {
          await listenOn(extra, boundPort(), address)
          extras.push(extra)
        } catch (error) {
          // No IPv6 loopback here (or something else holds it): the IPv4 address still works.
          if (optional) continue
          server.close()
          throw new Error(`Could not listen on ${address}:${boundPort()}: ${errorMessage(error)}`)
        }
      }
    },
  }
}
