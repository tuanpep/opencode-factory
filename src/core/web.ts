import { randomBytes, timingSafeEqual } from 'node:crypto'
import { closeSync, openSync, readSync, statSync } from 'node:fs'
import { createServer, type IncomingMessage, type OutgoingHttpHeaders, type Server, type ServerResponse } from 'node:http'
import { realAutoBeads, releaseChild, requestAutoStop, sendBackWithNote, type AutoBeads } from './auto.ts'
import { isIssueID } from './beads.ts'
import { decideApproval } from './board.ts'
import type { FactoryConfig } from './config.ts'
import { collectBoard, type Board } from './daemon.ts'
import { approveAndStart, cachedBeads, collectEpic, mergeQueueIssues, personApprovals, collectIssue, epicSummaries, runHealth, runIsActive, runLogPath, stateRoot, stateSignature, type WebStart } from './monitor.ts'
import { errorMessage } from './types.ts'
import { escape, renderBoard, renderEpic, renderIssue, type PageContext } from './web-views.ts'

export { renderBoard } from './web-views.ts'

function sameToken(given: string | null | undefined, token: string): boolean {
  const a = Buffer.from(String(given ?? ''))
  const b = Buffer.from(token)
  return a.length === b.length && timingSafeEqual(a, b)
}

function readBody(request: IncomingMessage, limit = 8192): Promise<URLSearchParams> {
  return new Promise((resolve, reject) => {
    let body = ''
    request.on('data', (chunk) => {
      body += chunk
      if (body.length > limit) {
        reject(new Error('Body too large'))
        request.destroy()
      }
    })
    request.on('end', () => resolve(new URLSearchParams(body)))
    request.on('error', reject)
  })
}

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

export interface WebBoardOptions {
  port?: number
  token?: string
  /** Seconds between checks for changed state on the live stream. */
  pollSeconds?: number
  overrides?: {
    collectBoard?: (directory: string) => Promise<Board>
    decideApproval?: typeof decideApproval
    beads?: AutoBeads
    config?: FactoryConfig
    spawn?: WebStart['spawn']
  }
}

export interface WebBoard {
  server: Server
  token: string
  url: string
  listen(): Promise<void>
}

const BY = 'person (web board)'

export function createWebBoard(directory: string, { port = 4477, token = randomBytes(18).toString('base64url'), pollSeconds = 2, overrides = {} }: WebBoardOptions = {}): WebBoard {
  const beads = cachedBeads(overrides.beads ?? realAutoBeads)
  const deps = { beads, ...(overrides.config ? { config: overrides.config } : {}) }
  const streams = new Set<ServerResponse>()
  let root: string | undefined
  const stateDir = () => (root ??= stateRoot(directory))
  // Port 0 asks the system for a free port, known once the server listens.
  const boundPort = () => {
    const address = server.address()
    return address && typeof address === 'object' ? address.port : port
  }
  const hosts = () => [`127.0.0.1:${boundPort()}`, `localhost:${boundPort()}`]

  const server = createServer(async (request, response) => {
    const nonce = randomBytes(16).toString('base64')
    const send = (status: number, body: string, type = 'text/html; charset=utf-8', headers: OutgoingHttpHeaders = {}) => {
      response.writeHead(status, {
        'content-type': type,
        'cache-control': 'no-store',
        'x-frame-options': 'DENY',
        'referrer-policy': 'same-origin',
        'content-security-policy': `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,
        ...headers,
      })
      response.end(body)
    }
    try {
      const host = request.headers.host
      // A local board only: other host names (DNS rebinding) and other origins (cross-site forms) are refused.
      if (!host || !hosts().includes(host)) return send(403, 'Forbidden host', 'text/plain')
      const url = new URL(request.url ?? '/', `http://${host}`)
      const ctx = (flash?: string): PageContext => ({ token, nonce, path: url.pathname, flash })
      const flash = url.searchParams.get('flash')?.slice(0, 2000) || undefined

      if (request.method === 'GET') {
        if (!sameToken(url.searchParams.get('token'), token)) return send(403, 'Open the address that `factory serve` printed.', 'text/plain')
        if (url.pathname === '/' || url.pathname === '/api/board') {
          const board = await (overrides.collectBoard ?? collectBoard)(directory)
          if (url.pathname === '/api/board') return send(200, JSON.stringify(board), 'application/json')
          const queued = mergeQueueIssues(directory)
          const columns = Object.fromEntries(Object.entries(board.columns).map(([phase, cards]) => [phase, cards.map((card) => ({ ...card, approvals: personApprovals(card.approvals, queued) }))])) as Board['columns']
          const shown = { ...board, columns, approvals: personApprovals(board.approvals, queued) }
          return send(200, renderBoard(ctx(flash), shown, epicSummaries(directory), runHealth(directory, deps)))
        }
        if (url.pathname === '/epic') {
          const id = url.searchParams.get('id')?.trim() ?? ''
          if (!isIssueID(id)) return send(400, 'Give an epic ID.', 'text/plain')
          return send(303, '', 'text/plain', { location: `/epic/${encodeURIComponent(id)}?token=${encodeURIComponent(token)}` })
        }
        const page = /^\/(epic|issue)\/([^/]+)$/.exec(url.pathname)
        if (page) {
          const id = decodeURIComponent(page[2] ?? '')
          if (!isIssueID(id)) return send(400, 'Not a Beads issue ID.', 'text/plain')
          if (page[1] === 'epic') return send(200, renderEpic(ctx(flash), await collectEpic(directory, id, deps)))
          const view = await collectIssue(directory, id, deps)
          const run = url.searchParams.get('run')
          const path = run ? runLogPath(directory, run) : undefined
          const past = run && path ? { run, text: readRange(path, Math.max(0, statSync(path).size - 200_000), 200_000) } : undefined
          return send(200, renderIssue(ctx(flash), view, past))
        }
        if (url.pathname === '/api/stream') return stream(response)
        if (url.pathname === '/api/log') {
          const run = url.searchParams.get('run') ?? ''
          const path = runLogPath(directory, run)
          if (!path) return send(404, 'No such run log.', 'text/plain')
          return tailLog(response, run, path)
        }
        return send(404, 'Not found', 'text/plain')
      }

      if (request.method === 'POST') {
        const origin = request.headers.origin
        if (origin && !hosts().map((value) => `http://${value}`).includes(origin)) return send(403, 'Cross-origin request refused', 'text/plain')
        if (request.headers['sec-fetch-site'] === 'cross-site') return send(403, 'Cross-site request refused', 'text/plain')
        const body = await readBody(request)
        if (!sameToken(body.get('token'), token)) return send(403, 'Bad token', 'text/plain')
        const backPath = body.get('back') ?? '/'
        const back = /^\/(?:(?:epic|issue)\/[A-Za-z0-9_.-]+)?$/.test(backPath) ? backPath : '/'
        const done = (message?: string) =>
          send(303, '', 'text/plain', { location: `${back}?token=${encodeURIComponent(token)}${message ? `&flash=${encodeURIComponent(message.slice(0, 1500))}` : ''}` })
        const id = (name: string) => {
          const value = body.get(name) ?? ''
          if (!isIssueID(value)) throw new Error(`${name} must be a Beads issue ID.`)
          return value
        }
        try {
          switch (url.pathname) {
            case '/decide':
              await (overrides.decideApproval ?? decideApproval)(directory, body.get('id') ?? '', body.get('decision'), { by: 'web board', note: body.get('note')?.slice(0, 500) || undefined })
              return done()
            case '/epic/start':
              return done(await approveAndStart(directory, id('epic'), { ...deps, ...(overrides.spawn ? { spawn: overrides.spawn } : {}) }))
            case '/epic/stop':
              return done(requestAutoStop(directory, id('epic')))
            case '/child/release':
              return done(await releaseChild(directory, id('epic'), id('issue'), { by: BY, beads }))
            case '/child/send-back':
              return done(await sendBackWithNote(directory, id('issue'), body.get('note') ?? '', { by: BY, beads }))
            default:
              return send(404, 'Not found', 'text/plain')
          }
        } catch (error) {
          return send(409, `<!doctype html><meta charset="utf-8"><pre>${escape(errorMessage(error))}</pre><p><a href="${escape(back)}?token=${escape(token)}">Back</a></p>`)
        }
      }
      return send(405, 'Method not allowed', 'text/plain')
    } catch (error) {
      if (!response.headersSent) return send(500, escape(errorMessage(error)), 'text/plain')
      response.end()
    }
  })

  const sse = (response: ServerResponse) => {
    response.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', connection: 'keep-alive', 'x-accel-buffering': 'no' })
    response.write('retry: 3000\n\n')
    streams.add(response)
    response.on('close', () => streams.delete(response))
  }

  // Tells the page when any state file moved, so it refetches itself.
  function stream(response: ServerResponse): void {
    sse(response)
    const dir = stateDir()
    const signature = () => (dir ? stateSignature(dir) : '')
    let last = signature()
    let beats = 0
    const timer = setInterval(() => {
      const next = signature()
      if (next !== last) {
        last = next
        response.write(`event: change\ndata: ${Date.now()}\n\n`)
      } else if (++beats % 8 === 0) response.write(': keep-alive\n\n')
    }, pollSeconds * 1000)
    response.on('close', () => clearInterval(timer))
  }

  // Streams a run's log: the last 64 KB, then whatever it appends, until the run ends.
  function tailLog(response: ServerResponse, run: string, path: string): void {
    sse(response)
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
      } else if (!runIsActive(stateDir() ?? '', run) && ++idle > 1) finish()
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
      return `http://127.0.0.1:${boundPort()}/?token=${token}`
    },
    listen: () =>
      new Promise<void>((resolve, reject) => {
        server.once('error', reject)
        server.listen(port, '127.0.0.1', () => {
          server.off('error', reject)
          resolve()
        })
      }),
  }
}
