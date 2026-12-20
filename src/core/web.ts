import { randomBytes, timingSafeEqual } from 'node:crypto'
import { chmodSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, statSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type OutgoingHttpHeaders, type Server, type ServerResponse } from 'node:http'
import { hostname, networkInterfaces } from 'node:os'
import { dirname } from 'node:path'
import { API_VERSION, EventBuffer, diffApi, formatSse, parseLastEventId, type ApiEvent, type ApiInput, type ApiSnapshot, type ErrorResponse, type HealthResponse } from './api.ts'
import { readApprovals } from './approvals.ts'
import { autoLogPath, autoRunning, readAutoStates, realAutoBeads, type AutoBeads } from './auto.ts'
import { isIssueID } from './beads.ts'
import type { FactoryConfig } from './config.ts'
import { collectBoard, type Board } from './daemon.ts'
import { cachedBeads, collectCapacity, collectEpic, collectIssue, epicSummaries, runHealth, runIsActive, runLogPath, stateRoot, stateSignature } from './monitor.ts'
import { readRuns } from './runner.ts'
import { parseSince, readStats } from './stats.ts'
import { readRunTrace } from './trace.ts'
import { auditLogs, readFactoryEvents } from './state.ts'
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
export function createApiServer(directory: string, { port = 4477, portAttempts = 1, host, token = randomBytes(18).toString('base64url'), pollSeconds = 2, overrides = {} }: ApiServerOptions = {}): FactoryApi {
  const beads = cachedBeads(overrides.beads ?? realAutoBeads)
  const loadBoard = overrides.collectBoard ?? ((dir: string) => collectBoard(dir, { show: beads.show, ...(beads.showMany ? { showMany: beads.showMany } : {}) }))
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
    for (const extra of extras) extra.close()
  })

  // The v1 API. Reads only; the token comes as a Bearer header or the `token` query value.
  type Send = (status: number, body: string, type?: string, headers?: OutgoingHttpHeaders) => void
  async function v1(request: IncomingMessage, response: ServerResponse, url: URL, send: Send): Promise<void> {
    const json = (status: number, body: unknown) => send(status, JSON.stringify(body), 'application/json; charset=utf-8')
    const fail = (status: number, error: string) => json(status, { error } satisfies ErrorResponse)
    try {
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
        case 'board':
          if (parts.length !== 1) break
          return json(200, await loadBoard(directory))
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
          return json(200, readStats(directory, { since, by }))
        }
        case 'stream':
          if (parts.length !== 1) break
          if (openStreams() >= MAX_STREAMS) return fail(503, 'Too many open streams.')
          return v1Stream(request, response, url)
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

  // One poller feeds every v1 stream: it diffs a small snapshot of the state files and keeps the last 500 events.
  const buffer = new EventBuffer(500)
  const clients = new Set<ServerResponse>()
  const openStreams = () => clients.size
  let pollTimer: NodeJS.Timeout | undefined
  let beatTimer: NodeJS.Timeout | undefined
  let snapshot: ApiSnapshot | undefined
  let lastSignature: string | undefined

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
    for (const client of clients) client.end()
    clients.clear()
  }

  function v1Stream(request: IncomingMessage, response: ServerResponse, url: URL): void {
    response.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', connection: 'keep-alive', 'x-accel-buffering': 'no' })
    response.write('retry: 3000\n\n')
    const given = parseLastEventId(request.headers['last-event-id']) ?? parseLastEventId(url.searchParams.get('lastEventId'))
    if (given !== undefined) {
      const replay = buffer.since(given)
      if (replay.kind === 'resync') response.write(`id: ${buffer.lastId}\nevent: resync\ndata: {}\n\n`)
      else for (const event of replay.events) response.write(formatSse(event as ApiEvent))
    }
    clients.add(response)
    response.on('close', () => clients.delete(response))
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
      startPoller()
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
