import { randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type OutgoingHttpHeaders, type Server } from 'node:http'
import { decideApproval } from './board.ts'
import { BOARD_PHASES, collectBoard, type Board, type Card } from './daemon.ts'
import { errorMessage } from './types.ts'

const ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
const escape = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, (char) => ENTITIES[char] ?? char)

function sameToken(given: string | null | undefined, token: string): boolean {
  const a = Buffer.from(String(given ?? ''))
  const b = Buffer.from(token)
  return a.length === b.length && timingSafeEqual(a, b)
}

function card(item: Card): string {
  const event = item.lastEvent
  return `<article class="card">
  <header><code>${escape(item.id)}</code>${item.attempts ? `<span class="warn">${item.attempts} failed run${item.attempts > 1 ? 's' : ''}</span>` : ''}</header>
  <p class="title">${escape(item.title)}</p>
  ${item.labels.length ? `<p class="labels">${item.labels.map((label) => `<span>${escape(label)}</span>`).join('')}</p>` : ''}
  ${event ? `<p class="event">${escape(event.outcome ?? event.station ?? '')}${event.reason ? `: ${escape(String(event.reason).slice(0, 160))}` : ''}</p>` : ''}
  ${item.approvals.length ? '<p class="pending">Waiting for approval</p>' : ''}
</article>`
}

const STYLE = `:root { color-scheme: light dark; --bg: #f6f6f4; --fg: #1d1d1b; --muted: #6b6b66; --card: #fff; --line: #deded8; --accent: #0f766e; --warn: #b45309; }
@media (prefers-color-scheme: dark) { :root { --bg: #161615; --fg: #ececea; --muted: #9a9a94; --card: #20201e; --line: #33332f; --accent: #2dd4bf; --warn: #f59e0b; } }
* { box-sizing: border-box; } body { margin: 0; font: 14px/1.45 system-ui, sans-serif; background: var(--bg); color: var(--fg); }
main { padding: 24px; max-width: 1500px; margin: 0 auto; } h1 { font-size: 20px; margin: 0 0 16px; } h2 { font-size: 13px; text-transform: uppercase; letter-spacing: .04em; color: var(--muted); margin: 0 0 10px; display: flex; justify-content: space-between; }
code { font: 12px ui-monospace, monospace; } .board { display: grid; grid-template-columns: repeat(7, minmax(170px, 1fr)); gap: 12px; overflow-x: auto; }
.column { background: color-mix(in srgb, var(--card) 40%, transparent); border: 1px solid var(--line); border-radius: 8px; padding: 10px; min-height: 120px; }
.column.terminal { opacity: .75; } .card { background: var(--card); border: 1px solid var(--line); border-radius: 6px; padding: 8px 10px; margin-bottom: 8px; }
.card header { display: flex; justify-content: space-between; gap: 6px; } .title { margin: 4px 0; } .event, .empty, .reason { color: var(--muted); font-size: 12px; margin: 4px 0 0; }
.labels span { display: inline-block; font-size: 11px; border: 1px solid var(--line); border-radius: 4px; padding: 0 4px; margin: 0 4px 2px 0; }
.warn, .pending { color: var(--warn); font-size: 12px; } .approvals { list-style: none; padding: 0; margin: 0 0 24px; }
.approvals li { display: flex; justify-content: space-between; gap: 16px; align-items: center; background: var(--card); border: 1px solid var(--line); border-left: 3px solid var(--accent); border-radius: 6px; padding: 10px 12px; margin-bottom: 8px; }
form { display: flex; gap: 6px; } input { font: inherit; padding: 4px 6px; border: 1px solid var(--line); border-radius: 4px; background: var(--bg); color: var(--fg); }
button { font: inherit; padding: 4px 10px; border-radius: 4px; border: 1px solid var(--accent); background: var(--accent); color: var(--bg); cursor: pointer; } button.secondary { background: transparent; color: var(--fg); border-color: var(--line); }
table { border-collapse: collapse; width: 100%; margin-top: 8px; } td { border-top: 1px solid var(--line); padding: 4px 8px 4px 0; font-size: 12px; } section.runs { margin-top: 28px; }`

export function renderBoard(board: Board, token: string): string {
  const approvals = board.approvals
    .map((approval) => {
      const { report } = approval
      return `<li>
  <div><code>${escape(report.issue)}</code> ${escape(report.phase)} → <strong>${escape(report.to)}</strong> (${escape(report.outcome)}: ${escape(report.label)})<br><span class="reason">${escape(report.reason)}</span>${report.artifact ? `<br><span class="reason">Plan: <code>${escape(report.artifact)}</code></span>` : ''}</div>
  <form method="post" action="/decide">
    <input type="hidden" name="token" value="${escape(token)}"><input type="hidden" name="id" value="${escape(approval.id)}">
    <input name="note" placeholder="Note (optional)" maxlength="500">
    <button name="decision" value="approve">Approve</button><button name="decision" value="reject" class="secondary">Reject</button>
  </form>
</li>`
    })
    .join('')
  const columns = BOARD_PHASES.map(
    ({ phase, name, kind }) => `<section class="column ${kind}">
  <h2>${escape(name)} <span>${board.columns[phase].length}</span></h2>
  ${board.columns[phase].map(card).join('') || '<p class="empty">Empty</p>'}
</section>`,
  ).join('')
  const runs = board.runs
    .map(
      (run) =>
        `<tr><td><code>${escape(run.issue)}</code></td><td>${escape(run.phase)}</td><td>${escape(run.result)}${run.outcome ? ` (${escape(run.outcome)})` : ''}</td><td>${escape(run.runner)}</td><td>${escape(run.startedAt)}</td></tr>`,
    )
    .join('')
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="refresh" content="15"><title>Factory board</title>
<style>
${STYLE}
</style></head>
<body><main>
<h1>Factory board</h1>
${approvals ? `<h2>Waiting for you</h2><ul class="approvals">${approvals}</ul>` : ''}
<div class="board">${columns}</div>
${board.problems.length ? `<p class="warn">${board.problems.map((problem) => `${escape(problem.id)}: ${escape(problem.error)}`).join('<br>')}</p>` : ''}
${runs ? `<section class="runs"><h2>Recent runs</h2><table>${runs}</table></section>` : ''}
</main></body></html>`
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

export interface WebBoardOptions {
  port?: number
  token?: string
  overrides?: {
    collectBoard?: (directory: string) => Promise<Board>
    decideApproval?: typeof decideApproval
  }
}

export interface WebBoard {
  server: Server
  token: string
  url: string
  listen(): Promise<void>
}

export function createWebBoard(directory: string, { port = 4477, token = randomBytes(18).toString('base64url'), overrides = {} }: WebBoardOptions = {}): WebBoard {
  // Port 0 asks the system for a free port, known once the server listens.
  const boundPort = () => {
    const address = server.address()
    return address && typeof address === 'object' ? address.port : port
  }
  const server = createServer(async (request, response) => {
    const send = (status: number, body: string, type = 'text/html; charset=utf-8', headers: OutgoingHttpHeaders = {}) => {
      response.writeHead(status, {
        'content-type': type,
        'cache-control': 'no-store',
        'x-frame-options': 'DENY',
        'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'",
        ...headers,
      })
      response.end(body)
    }
    try {
      const host = request.headers.host
      if (!host || ![`127.0.0.1:${boundPort()}`, `localhost:${boundPort()}`].includes(host)) return send(403, 'Forbidden host', 'text/plain')
      const url = new URL(request.url ?? '/', `http://${host}`)
      if (request.method === 'GET' && (url.pathname === '/' || url.pathname === '/api/board')) {
        if (!sameToken(url.searchParams.get('token'), token)) return send(403, 'Open the address that `factory serve` printed.', 'text/plain')
        const board = await (overrides.collectBoard ?? collectBoard)(directory)
        return url.pathname === '/' ? send(200, renderBoard(board, token)) : send(200, JSON.stringify(board), 'application/json')
      }
      if (request.method === 'POST' && url.pathname === '/decide') {
        const form = await readBody(request)
        if (!sameToken(form.get('token'), token)) return send(403, 'Bad token', 'text/plain')
        const decision = form.get('decision')
        try {
          await (overrides.decideApproval ?? decideApproval)(directory, form.get('id') ?? '', decision, { by: 'web board', note: form.get('note')?.slice(0, 500) || undefined })
        } catch (error) {
          return send(409, `<!doctype html><meta charset="utf-8"><p>${escape(errorMessage(error))}</p><p><a href="/?token=${escape(token)}">Back to the board</a></p>`)
        }
        return send(303, '', 'text/plain', { location: `/?token=${encodeURIComponent(token)}` })
      }
      return send(404, 'Not found', 'text/plain')
    } catch (error) {
      return send(500, escape(errorMessage(error)), 'text/plain')
    }
  })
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
