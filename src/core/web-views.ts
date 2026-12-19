import { describeActivity, formatCost, type RunActivity } from './activity.ts'
import type { Board, Card } from './daemon.ts'
import { BOARD_PHASES } from './daemon.ts'
import type { SettingsSource } from './settings.ts'
import type { ChildRow, EpicSummary, EpicView, IssueView, RunHealth } from './monitor.ts'
import type { ShipState } from './ship.ts'
import type { Approval, FactoryEvent, RunRecord } from './types.ts'

// Server-rendered pages for `factory serve`. Every value is escaped; the one inline script runs under a CSP nonce.

const ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
export const escape = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, (char) => ENTITIES[char] ?? char)

export interface PageContext {
  token: string
  nonce: string
  /** Current path, so forms come back to the same page. */
  path: string
  flash?: string | undefined
}

const href = (ctx: PageContext, path: string) => `${escape(path)}?token=${encodeURIComponent(ctx.token)}`
const link = (ctx: PageContext, path: string, text: string, className = '') => `<a href="${href(ctx, path)}"${className ? ` class="${className}"` : ''}>${escape(text)}</a>`
const issueLink = (ctx: PageContext, id: string, className = 'id') => link(ctx, `/issue/${id}`, id, className)
const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`
const badge = (text: string, tone = '') => `<span class="badge${tone ? ` ${escape(tone)}` : ''}">${escape(text)}</span>`

function duration(seconds: number): string {
  if (seconds < 90) return `${seconds}s`
  if (seconds < 5400) return `${Math.round(seconds / 60)}m`
  return `${(seconds / 3600).toFixed(1)}h`
}

/** A timestamp the page script rewrites as "5m ago", with the full local time on hover. */
function time(value: unknown): string {
  const iso = String(value ?? '')
  if (!iso) return '<span class="muted">—</span>'
  return `<time datetime="${escape(iso)}" title="${escape(iso)}">${escape(iso.replace('T', ' ').slice(0, 16))}</time>`
}

function form(ctx: PageContext, action: string, fields: Record<string, string>, body: string, className = ''): string {
  const hidden = Object.entries({ token: ctx.token, back: ctx.path, ...fields })
    .map(([name, value]) => `<input type="hidden" name="${escape(name)}" value="${escape(value)}">`)
    .join('')
  return `<form method="post" action="${escape(action)}"${className ? ` class="${className}"` : ''}>${hidden}${body}</form>`
}

const section = (title: string, body: string, aside = '') => `<section class="section"><div class="section-head"><h2>${title}</h2>${aside}</div>${body}</section>`
const count = (value: number) => `<span class="count">${value}</span>`
const empty = (text: string) => `<p class="empty">${escape(text)}</p>`
const table = (head: string[], rows: string) => `<div class="table-wrap"><table><thead><tr>${head.map((cell) => `<th>${cell}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div>`

const STYLE = `:root { color-scheme: light dark;
  --bg: #f5f5f3; --fg: #1c1c1a; --muted: #6b6b66; --faint: #9a9a94; --card: #fff; --sunk: #efefec; --line: #e3e3de; --line-strong: #d0d0c9;
  --accent: #0f766e; --accent-soft: #e6f4f2; --warn: #b45309; --warn-soft: #fdf3e6; --bad: #b91c1c; --bad-soft: #fdecec; --ok: #15803d; --ok-soft: #e8f5ec;
  --shadow: 0 1px 2px rgb(0 0 0 / .05); --radius: 8px; }
@media (prefers-color-scheme: dark) { :root {
  --bg: #141413; --fg: #ececea; --muted: #a2a29b; --faint: #74746e; --card: #1d1d1b; --sunk: #191918; --line: #2e2e2b; --line-strong: #3d3d39;
  --accent: #2dd4bf; --accent-soft: #12302c; --warn: #f59e0b; --warn-soft: #33260f; --bad: #f87171; --bad-soft: #381a1a; --ok: #4ade80; --ok-soft: #14301e;
  --shadow: none; } }
* { box-sizing: border-box; }
body { margin: 0; font: 14px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; background: var(--bg); color: var(--fg); -webkit-font-smoothing: antialiased; }
a { color: var(--accent); text-decoration: none; } a:hover { text-decoration: underline; }
:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; border-radius: 4px; }
code, pre, .id { font-family: ui-monospace, "Cascadia Code", Menlo, monospace; }
code { font-size: 12px; background: var(--sunk); border: 1px solid var(--line); border-radius: 4px; padding: 0 4px; overflow-wrap: anywhere; }
.id { font-size: 12.5px; font-weight: 600; }

nav.top { position: sticky; top: 0; z-index: 10; display: flex; gap: 10px; align-items: center; padding: 10px 24px; border-bottom: 1px solid var(--line); background: color-mix(in srgb, var(--card) 88%, transparent); backdrop-filter: blur(8px); }
.brand { display: inline-flex; align-items: center; gap: 8px; font-weight: 650; color: var(--fg); } .brand:hover { text-decoration: none; }
.brand .mark { width: 22px; height: 22px; border-radius: 6px; background: var(--accent); color: var(--card); display: grid; place-items: center; font-size: 12px; font-weight: 700; }
.crumbs { display: flex; gap: 6px; align-items: center; color: var(--faint); min-width: 0; } .crumbs a, .crumbs span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; } .crumbs span { color: var(--fg); }
nav .spacer { flex: 1; }
.live { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: var(--muted); padding: 2px 10px; border: 1px solid var(--line); border-radius: 999px; background: var(--card); }
.live::before { content: ''; width: 7px; height: 7px; border-radius: 50%; background: var(--faint); }
.live.on::before { background: var(--ok); box-shadow: 0 0 0 3px color-mix(in srgb, var(--ok) 25%, transparent); } .live.off::before { background: var(--warn); }

main { padding: 24px; max-width: 1560px; margin: 0 auto; }
.page-head { display: flex; flex-wrap: wrap; gap: 12px 24px; align-items: flex-end; justify-content: space-between; margin-bottom: 18px; }
h1 { font-size: 22px; line-height: 1.25; margin: 0; display: flex; flex-wrap: wrap; gap: 8px; align-items: center; letter-spacing: -.01em; }
.sub { color: var(--muted); margin: 6px 0 0; display: flex; flex-wrap: wrap; gap: 4px 14px; } .sub > span { display: inline-flex; gap: 6px; align-items: baseline; }
.section { margin-top: 26px; }
.section-head { display: flex; justify-content: space-between; align-items: center; gap: 12px; margin-bottom: 10px; min-height: 28px; }
h2 { font-size: 12px; font-weight: 650; text-transform: uppercase; letter-spacing: .06em; color: var(--muted); margin: 0; display: flex; align-items: center; gap: 8px; }
.count { font-size: 11px; font-weight: 600; letter-spacing: 0; color: var(--muted); background: var(--sunk); border: 1px solid var(--line); border-radius: 999px; padding: 0 7px; }
.muted, .empty { color: var(--muted); font-size: 12.5px; } .empty { margin: 0; padding: 14px; text-align: center; border: 1px dashed var(--line-strong); border-radius: var(--radius); }
.warn { color: var(--warn); } .bad { color: var(--bad); }

.stats { display: grid; grid-template-columns: repeat(4, minmax(120px, 170px)); gap: 10px; }
.stat { background: var(--card); border: 1px solid var(--line); border-radius: var(--radius); padding: 8px 14px; box-shadow: var(--shadow); }
.stat b { display: block; font-size: 22px; font-weight: 650; line-height: 1.2; font-variant-numeric: tabular-nums; } .stat span { font-size: 12px; color: var(--muted); }
.stat.hot { background: var(--warn-soft); } .stat.hot b { color: var(--warn); }

.flash { display: flex; gap: 12px; align-items: flex-start; background: var(--accent-soft); border: 1px solid var(--line); border-radius: var(--radius); padding: 10px 14px; margin-bottom: 18px; white-space: pre-wrap; }
.flash.error { background: var(--bad-soft); }
.flash > div { flex: 1; } .flash button.close { padding: 0 6px; font-size: 16px; line-height: 1.4; }
.banner { display: flex; gap: 12px; align-items: center; justify-content: space-between; background: var(--warn-soft); border: 1px solid var(--line); border-radius: var(--radius); padding: 10px 14px; margin: 0 0 10px; }
.banner > div { min-width: 0; overflow-wrap: anywhere; } .banner.info { background: var(--accent-soft); }

.badge { display: inline-flex; align-items: center; gap: 4px; font: 600 11px/1.6 system-ui, sans-serif; letter-spacing: .01em; border: 1px solid var(--line-strong); color: var(--muted); background: var(--card); border-radius: 999px; padding: 0 8px; white-space: nowrap; vertical-align: middle; }
.badge.merged, .badge.closed, .badge.finished, .badge.moved, .badge.ok { color: var(--ok); border-color: color-mix(in srgb, var(--ok) 50%, transparent); background: var(--ok-soft); }
.badge.held, .badge.stuck, .badge.stopped, .badge.pending-approval, .badge.wait { color: var(--warn); border-color: color-mix(in srgb, var(--warn) 50%, transparent); background: var(--warn-soft); }
.activity { font-size: 12px; margin-top: 2px; overflow-wrap: anywhere; }
.runstate { margin-bottom: 8px; }
.badge.building, .badge.review, .badge.queued, .badge.running, .badge.planning, .badge.triage { color: var(--accent); border-color: color-mix(in srgb, var(--accent) 50%, transparent); background: var(--accent-soft); }
.badge.no-outcome, .badge.failed, .badge.bad { color: var(--bad); border-color: color-mix(in srgb, var(--bad) 50%, transparent); background: var(--bad-soft); }
.badge.running::before { content: ''; width: 6px; height: 6px; border-radius: 50%; background: currentColor; animation: pulse 1.6s ease-in-out infinite; }
.badge.canceled, .badge.dropped { opacity: .65; }
@keyframes pulse { 50% { opacity: .3; } } @media (prefers-reduced-motion: reduce) { .badge.running::before { animation: none; } }

ul.list { list-style: none; padding: 0; margin: 0; display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; }
ul.list li { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 10px 20px; align-items: center; background: var(--card); border: 1px solid var(--line); border-radius: var(--radius); padding: 12px 14px; box-shadow: var(--shadow); }
ul.list li > div { min-width: 0; flex: 1 1 300px; } ul.list li > form { flex-wrap: wrap; max-width: 100%; }
.move { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; } .move .arrow { color: var(--faint); }
.reason { color: var(--muted); font-size: 12.5px; margin: 4px 0 0; overflow-wrap: anywhere; }

form { display: inline-flex; gap: 6px; align-items: center; margin: 0; } form.stack { display: flex; flex-direction: column; align-items: stretch; gap: 8px; max-width: 720px; }
form.busy { opacity: .6; pointer-events: none; }
input, textarea { font: inherit; padding: 5px 9px; border: 1px solid var(--line-strong); border-radius: 6px; background: var(--card); color: var(--fg); min-width: 0; }
input:focus, textarea:focus { outline: none; border-color: var(--accent); box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 20%, transparent); }
textarea { min-height: 84px; resize: vertical; }
select { font: inherit; padding: 5px 9px; border: 1px solid var(--line-strong); border-radius: 6px; background: var(--card); color: var(--fg); }
.settings { display: flex; flex-direction: column; gap: 14px; max-width: 860px; }
.settings fieldset { border: 1px solid var(--line); border-radius: var(--radius); background: var(--card); padding: 12px 16px 16px; margin: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 12px 18px; }
.settings legend { font-weight: 650; padding: 0 6px; }
.settings label.field { display: flex; flex-direction: column; gap: 4px; font-weight: 550; font-size: 13px; }
.settings label.field.wide { grid-column: 1 / -1; }
.settings label.field small, .settings .hint { font-weight: 400; color: var(--muted); font-size: 12px; }
.settings label.check { display: flex; gap: 8px; align-items: center; font-weight: 550; font-size: 13px; }
.settings textarea { font-family: ui-monospace, "Cascadia Code", Menlo, monospace; font-size: 12.5px; }
.settings textarea.json { min-height: 320px; }
button { font: inherit; font-weight: 550; padding: 5px 12px; border-radius: 6px; border: 1px solid var(--accent); background: var(--accent); color: var(--card); cursor: pointer; white-space: nowrap; transition: filter .12s, background .12s; }
button:hover { filter: brightness(1.08); } button:active { transform: translateY(1px); }
button.secondary { background: var(--card); color: var(--fg); border-color: var(--line-strong); } button.secondary:hover { background: var(--sunk); filter: none; }
button.danger { background: var(--card); color: var(--bad); border-color: color-mix(in srgb, var(--bad) 55%, transparent); } button.danger:hover { background: var(--bad-soft); filter: none; }
button.ghost { background: transparent; border-color: transparent; color: var(--muted); } button.ghost:hover { color: var(--fg); filter: none; }
.actions { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }

.board { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(168px, 1fr); gap: 12px; overflow-x: auto; padding-bottom: 6px; scroll-snap-type: x proximity; }
.column { scroll-snap-align: start; background: var(--sunk); border: 1px solid var(--line); border-radius: var(--radius); padding: 10px; min-height: 140px; display: flex; flex-direction: column; gap: 8px; }
.column.terminal .card { opacity: .8; }
.column h3 { display: flex; justify-content: space-between; align-items: center; margin: 0 2px 2px; font-size: 12.5px; font-weight: 650; }
.column .empty { padding: 10px; font-size: 12px; border-color: var(--line); }
.card { position: relative; background: var(--card); border: 1px solid var(--line); border-radius: 7px; padding: 9px 11px; box-shadow: var(--shadow); transition: border-color .12s, transform .12s; }
.card:hover { border-color: var(--line-strong); transform: translateY(-1px); }
.card header { display: flex; justify-content: space-between; align-items: center; gap: 6px; } .card .id::after { content: ''; position: absolute; inset: 0; }
.card .title { margin: 4px 0 0; font-size: 13px; line-height: 1.4; overflow-wrap: anywhere; }
.card .event { color: var(--muted); font-size: 12px; margin: 6px 0 0; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
.card .meta { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 7px; } .card .meta:empty { display: none; }
.tag { font-size: 11px; color: var(--muted); background: var(--sunk); border-radius: 4px; padding: 0 6px; }

.table-wrap { overflow-x: auto; background: var(--card); border: 1px solid var(--line); border-radius: var(--radius); box-shadow: var(--shadow); }
table { border-collapse: collapse; width: 100%; }
th { text-align: left; font-size: 11px; text-transform: uppercase; letter-spacing: .05em; color: var(--muted); font-weight: 600; padding: 8px 12px; background: var(--sunk); border-bottom: 1px solid var(--line); white-space: nowrap; }
td { border-top: 1px solid var(--line); padding: 9px 12px; font-size: 13px; vertical-align: top; } tbody tr:first-child td { border-top: 0; } tbody tr:hover td { background: color-mix(in srgb, var(--sunk) 60%, transparent); }
td.num { font-variant-numeric: tabular-nums; color: var(--muted); } td.act { text-align: right; white-space: nowrap; } td p { margin: 4px 0 0; } td ul { margin: 4px 0 0; padding-left: 18px; }
.hold { margin-top: 6px; padding: 6px 10px; border-radius: 6px; background: var(--warn-soft); color: var(--warn); font-size: 12.5px; overflow-wrap: anywhere; }

.progress { height: 6px; background: var(--line); border-radius: 999px; overflow: hidden; } .progress span { display: block; height: 100%; background: var(--ok); border-radius: inherit; transition: width .4s; }
.epic-progress { display: grid; gap: 4px; min-width: 220px; flex: 0 1 280px; } .epic-progress .muted { text-align: right; }
.epic-meta { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; } .epic-meta .name { font-weight: 550; }

pre { font-size: 12px; line-height: 1.55; background: var(--card); border: 1px solid var(--line); border-radius: var(--radius); padding: 12px 14px; margin: 0; overflow: auto; white-space: pre-wrap; word-break: break-word; }
pre.log { max-height: 520px; background: #111110; color: #e4e4df; border-color: #2a2a27; } pre.log:empty::before { content: 'Waiting for output…'; color: #8a8a84; }
pre.diff { max-height: 720px; white-space: pre; padding: 8px 0; } .diff span { display: block; padding: 0 14px; min-height: 1.55em; }
.diff .add { color: var(--ok); background: var(--ok-soft); } .diff .del { color: var(--bad); background: var(--bad-soft); } .diff .hunk { color: var(--accent); background: var(--accent-soft); }
.diff .file { font-weight: 700; color: var(--fg); background: var(--sunk); border-top: 1px solid var(--line); margin-top: 6px; padding-top: 4px; padding-bottom: 4px; } .diff .file:first-child { margin-top: -8px; border-top: 0; }
details.panel { background: var(--card); border: 1px solid var(--line); border-radius: var(--radius); }
details.panel > summary { cursor: pointer; padding: 9px 14px; font-weight: 550; list-style: none; display: flex; justify-content: space-between; align-items: center; gap: 8px; }
details.panel > summary::-webkit-details-marker { display: none; } details.panel > summary::after { content: '▸'; color: var(--faint); transition: transform .15s; } details.panel[open] > summary::after { transform: rotate(90deg); }
details.panel > pre { border: 0; border-top: 1px solid var(--line); border-radius: 0 0 var(--radius) var(--radius); }
.grid2 { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 0 24px; } .grid2 > div > .section:first-child { margin-top: 26px; }
.callout { background: var(--card); border: 1px solid var(--line); border-radius: var(--radius); padding: 14px; box-shadow: var(--shadow); }
.inline-form { display: flex; gap: 8px; }

@media (max-width: 900px) { .grid2 { grid-template-columns: 1fr; } main { padding: 16px; } nav.top { padding: 10px 16px; } .stats { grid-template-columns: repeat(2, 1fr); } .board { grid-auto-columns: minmax(220px, 80%); } ul.list li > form { width: 100%; } ul.list li > form input[name=note] { flex: 1 1 100%; } }`

// Live updates: the stream says something changed, the page refetches itself and swaps #live, keeping a log panel,
// open panels, and any form being typed in. A run's log streams on its own.
const SCRIPT = `(() => {
  const token = document.body.dataset.token
  const baseTitle = document.body.dataset.title || document.title
  const q = (path) => path + (path.includes('?') ? '&' : '?') + 'token=' + encodeURIComponent(token)
  const dot = document.getElementById('live-dot')
  const setDot = (state, text) => { if (dot) { dot.className = 'live ' + state; dot.textContent = text } }
  let pending = false
  let waiting = Number(document.getElementById('live')?.dataset.waiting || 0)
  const setTitle = () => { document.title = (waiting ? '(' + waiting + ') ' : '') + baseTitle }
  setTitle()

  // A flash belongs to one redirect: drop it from the address so a reload does not show it again.
  const url = new URL(location.href)
  if (url.searchParams.has('flash')) { url.searchParams.delete('flash'); history.replaceState(null, '', url) }
  document.getElementById('flash-close')?.addEventListener('click', () => document.getElementById('flash')?.remove())

  const notifyButton = document.getElementById('notify')
  if (notifyButton && 'Notification' in window) {
    notifyButton.hidden = Notification.permission !== 'default'
    notifyButton.addEventListener('click', () => Notification.requestPermission().then(() => { notifyButton.hidden = Notification.permission !== 'default' }))
  }

  // Ask before destructive actions, and send each form once.
  document.addEventListener('submit', (event) => {
    const formEl = event.target
    const message = event.submitter?.dataset.confirm || formEl.dataset.confirm
    if (message && !confirm(message)) { event.preventDefault(); return }
    if (formEl.dataset.sent) { event.preventDefault(); return }
    formEl.dataset.sent = '1'
    setTimeout(() => formEl.classList.add('busy'))
  })

  function stamp() {
    for (const el of document.querySelectorAll('time[datetime]')) {
      const at = Date.parse(el.getAttribute('datetime'))
      if (!at) continue
      const s = (Date.now() - at) / 1000
      el.textContent = s < 45 ? 'just now' : s < 3600 ? Math.round(s / 60) + 'm ago' : s < 86400 ? Math.round(s / 3600) + 'h ago' : new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
      el.title = new Date(at).toLocaleString()
    }
  }
  stamp()
  setInterval(stamp, 30000)

  const busy = () => { const live = document.getElementById('live'); const el = document.activeElement; return live && el && live.contains(el) && /INPUT|TEXTAREA/.test(el.tagName) && el.value }
  async function refresh() {
    if (busy()) { pending = true; return }
    pending = false
    const response = await fetch(location.pathname + location.search, { headers: { accept: 'text/html' } })
    if (!response.ok) return
    const doc = new DOMParser().parseFromString(await response.text(), 'text/html')
    const fresh = doc.getElementById('live')
    const current = document.getElementById('live')
    if (!fresh || !current) return
    const open = {}
    for (const el of current.querySelectorAll('details[id]')) open[el.id] = el.open
    for (const el of fresh.querySelectorAll('details[id]')) if (el.id in open) el.open = open[el.id]
    const oldLog = document.getElementById('log')
    const newLog = fresh.querySelector('#log')
    if (oldLog && newLog && oldLog.dataset.run === newLog.dataset.run) newLog.replaceWith(oldLog)
    current.replaceWith(fresh)
    stamp()
    const count = Number(fresh.dataset.waiting || 0)
    if (count > waiting && 'Notification' in window && Notification.permission === 'granted') new Notification('Factory needs you', { body: count + ' item(s) waiting for you' })
    waiting = count
    setTitle()
    if (!oldLog || !newLog || oldLog.dataset.run !== newLog.dataset.run) tail()
  }
  document.addEventListener('focusout', () => { if (pending) setTimeout(refresh, 50) })
  // Bursts of changes (a run writing several files) become one refetch.
  let timer
  const soon = () => { clearTimeout(timer); timer = setTimeout(refresh, 700) }
  // The typed v1 stream: any event refreshes the page. EventSource cannot set headers, so the token rides in the query.
  const stream = new EventSource(q('/api/v1/stream'))
  for (const name of ['phase.moved', 'approval.requested', 'approval.decided', 'run.started', 'run.ended', 'run.activity', 'run.stuck', 'epic.child', 'resync']) stream.addEventListener(name, soon)
  stream.onopen = () => setDot('on', 'Live')
  stream.onerror = () => setDot('off', 'Reconnecting')
  let logStream
  function tail() {
    if (logStream) logStream.close()
    const pre = document.getElementById('log')
    if (!pre || !pre.dataset.run) return
    pre.textContent = ''
    logStream = new EventSource(q('/api/log?run=' + encodeURIComponent(pre.dataset.run)))
    logStream.onmessage = (event) => {
      const el = document.getElementById('log')
      if (!el) return
      const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 40
      el.textContent = (el.textContent + JSON.parse(event.data)).slice(-200000)
      if (atBottom) el.scrollTop = el.scrollHeight
    }
    logStream.addEventListener('end', () => logStream.close())
  }
  tail()
})()`

function layout(ctx: PageContext, title: string, live: string, waiting: number, crumbs: string[] = [], { still = false } = {}): string {
  const error = ctx.flash && /^(error|failed|could not|cannot|refused)/i.test(ctx.flash)
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)}</title>
<style>
${STYLE}
</style></head>
<body data-token="${escape(ctx.token)}" data-title="${escape(title)}">
<nav class="top" aria-label="Factory">
<a class="brand" href="${href(ctx, '/')}"><span class="mark" aria-hidden="true">F</span>Factory</a>
${crumbs.length ? `<div class="crumbs"><span aria-hidden="true">/</span>${crumbs.join('<span aria-hidden="true">/</span>')}</div>` : ''}
<span class="spacer"></span>
<a href="${href(ctx, '/settings')}"${ctx.path === '/settings' ? ' aria-current="page"' : ''}>Settings</a>
<button id="notify" class="secondary" hidden title="Get a browser notification when something waits for you">Enable notifications</button>
<span class="live" id="live-dot" role="status" aria-live="polite">Connecting</span>
</nav>
<main>
${ctx.flash ? `<div class="flash${error ? ' error' : ''}" id="flash" role="status"><div>${escape(ctx.flash)}</div><button type="button" class="ghost close" id="flash-close" aria-label="Dismiss">×</button></div>` : ''}
<div id="${still ? 'page' : 'live'}" data-waiting="${waiting}">
${live}
</div>
</main>
<script nonce="${escape(ctx.nonce)}">${SCRIPT}</script>
</body></html>`
}

/** The page shown when an action fails. */
export function renderError(ctx: PageContext, message: string, back: string): string {
  const live = `<div class="page-head"><h1>That did not work</h1></div>
<div class="banner"><div style="white-space:pre-wrap">${escape(message)}</div></div>
<p>${link(ctx, back, '← Back')}</p>`
  return layout({ ...ctx, flash: undefined }, 'Action failed · Factory', live, 0)
}

function card(ctx: PageContext, item: Card): string {
  const event = item.lastEvent
  const labels = item.labels.filter((label) => !label.startsWith('factory:'))
  const meta = [
    item.approvals.length ? badge('Waiting for approval', 'wait') : '',
    item.attempts ? badge(`${plural(item.attempts, 'failed run')}`, 'bad') : '',
    ...labels.map((label) => `<span class="tag">${escape(label)}</span>`),
  ].join('')
  return `<article class="card${item.approvals.length ? ' attn' : ''}">
  <header>${issueLink(ctx, item.id)}${item.status && item.status !== 'open' ? `<span class="muted">${escape(item.status.replace('_', ' '))}</span>` : ''}</header>
  <p class="title">${escape(item.title)}</p>
  ${event ? `<p class="event">${escape(event.outcome ?? event.station ?? '')}${event.reason ? `: ${escape(String(event.reason).slice(0, 200))}` : ''}</p>` : ''}
  <div class="meta">${meta}</div>
</article>`
}

function approvalItems(ctx: PageContext, approvals: Approval[]): string {
  return approvals
    .map((approval) => {
      const { report } = approval
      return `<li class="attn">
  <div><div class="move">${issueLink(ctx, report.issue)} ${badge(report.phase)}<span class="arrow">→</span><strong>${escape(report.to)}</strong><span class="muted">${escape(report.outcome)}: ${escape(report.label)}</span></div>
  ${report.reason ? `<p class="reason">${escape(report.reason)}</p>` : ''}${report.artifact ? `<p class="reason">Plan: <code>${escape(report.artifact)}</code></p>` : ''}</div>
  ${form(ctx, '/decide', { id: approval.id }, `<input name="note" placeholder="Note (optional)" maxlength="500" aria-label="Note for ${escape(report.issue)}"><button name="decision" value="approve">Approve</button><button name="decision" value="reject" class="secondary" data-confirm="Reject ${escape(report.issue)} ${escape(report.phase)} → ${escape(report.to)}?">Reject</button>`)}
</li>`
    })
    .join('')
}

// The state badge for a run: stuck wins, then what the activity says, then plain running.
function runState(run: RunHealth): string {
  if (run.stuck) return `${badge(run.activity?.state === 'blocked' ? 'blocked' : 'stuck', 'stuck')} <span class="warn">${escape(run.stuck)}</span>`
  const state = run.activity?.state
  if (state === 'retrying') return `${badge('retrying', 'wait')} <span class="muted">last output ${duration(run.idleSeconds)} ago</span>`
  if (state === 'compacting') return `${badge('compacting', 'running')} <span class="muted">last output ${duration(run.idleSeconds)} ago</span>`
  return `${badge('running', 'running')} <span class="muted">last output ${duration(run.idleSeconds)} ago</span>`
}

function activityLine(activity: RunActivity | undefined): string {
  return activity ? `<div class="muted activity">${escape(describeActivity(activity))}</div>` : ''
}

function runsTable(ctx: PageContext, runs: RunHealth[]): string {
  if (!runs.length) return ''
  const rows = runs
    .map((run) => `<tr><td>${issueLink(ctx, run.issue)}</td><td>${badge(run.phase, run.phase)}</td><td class="num">${duration(run.elapsedSeconds)}</td><td>${runState(run)}${activityLine(run.activity)}</td><td class="num">${run.activity?.cost !== undefined ? escape(formatCost(run.activity.cost)) : ''}</td><td><code>${escape(run.workdir)}</code></td></tr>`)
    .join('')
  return section(`Running now ${count(runs.length)}`, table(['Issue', 'Phase', 'Elapsed', 'Activity', 'Cost', 'Checkout'], rows))
}

function usageText(run: RunRecord): string {
  const usage = run.usage
  if (!usage) return ''
  const parts = [plural(usage.steps, 'step'), plural(usage.tools, 'tool call')]
  if (usage.toolErrors) parts.push(`${usage.toolErrors} failed`)
  if (usage.cost !== undefined) parts.push(formatCost(usage.cost))
  return `<br><span class="muted">${escape(parts.join(', '))}</span>`
}

const SHIP_TONE: Record<string, string> = { merged: 'finished', 'auto-merge': 'running', fixing: 'running', open: 'idle', waiting: 'held', closed: 'held', failed: 'bad' }

// The epic's pull request: a link only to an https URL gh returned, and where it stands.
function shipLine(ship: ShipState): string {
  const url = ship.pr && /^https:\/\/[^\s"'<>]+$/.test(ship.pr.url) ? ship.pr.url : undefined
  const pr = ship.pr ? (url ? `<a href="${escape(url)}" rel="noreferrer">#${ship.pr.number}</a>` : `#${ship.pr.number}`) : 'no pull request yet'
  const checks = ship.checks && ship.checks !== 'none' ? ` <span class="muted">checks ${escape(ship.checks)}</span>` : ''
  return `<p class="sub"><span>pull request ${pr} into <code>${escape(ship.base)}</code> ${badge(ship.status === 'auto-merge' ? `auto-merge (${ship.autoMerge ?? ''})` : ship.status, SHIP_TONE[ship.status] ?? 'idle')}${checks}</span>${ship.note ? `<span class="muted">${escape(ship.note)}</span>` : ''}</p>`
}

function epicStatus(running: boolean, finished: boolean, stopped: boolean, approved: boolean): string {
  if (running) return badge('running', 'running')
  if (finished) return badge('finished', 'merged')
  if (stopped) return badge('stopped', 'held')
  return badge(approved ? 'idle' : 'not approved')
}

function epicList(ctx: PageContext, epics: EpicSummary[]): string {
  const items = epics
    .map(({ state, running, merged, held, planned, stopped }) => {
      const total = Math.max(planned, Object.keys(state.children).length, 1)
      return `<li${held || stopped ? ' class="attn"' : ''}><div class="epic-meta">${link(ctx, `/epic/${state.epic}`, state.epic, 'id')} <span class="name">${escape(state.title)}</span> ${epicStatus(running, state.status === 'finished', stopped, true)}${held ? ` ${badge(`${held} waiting for you`, 'held')}` : ''}</div>
  <div class="epic-progress"><div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${merged}"><span style="width:${Math.round((merged / total) * 100)}%"></span></div><span class="muted">${merged} of ${total} merged into <code>${escape(state.branch)}</code></span></div></li>`
    })
    .join('')
  const open = `<form method="get" action="/epic" class="inline-form"><input type="hidden" name="token" value="${escape(ctx.token)}"><input name="id" placeholder="Epic ID" required maxlength="200" aria-label="Epic ID" size="12"><button class="secondary">Open epic</button></form>`
  return section(`Epics ${count(epics.length)}`, items ? `<ul class="list">${items}</ul>` : empty('No automated epics yet. Open an epic by ID to review and approve its plan.'), open)
}

const RESULT_TONE: Record<string, string> = { moved: 'moved', 'pending-approval': 'pending-approval', 'no-outcome': 'no-outcome' }

function recentRuns(ctx: PageContext, runs: RunRecord[]): string {
  if (!runs.length) return ''
  const rows = runs
    .map((run) => `<tr><td>${issueLink(ctx, run.issue)}</td><td>${badge(run.phase, run.phase)}</td><td>${badge(run.result, RESULT_TONE[run.result] ?? 'bad')}${run.outcome ? ` <span class="muted">${escape(run.outcome)}</span>` : ''}</td><td>${escape(run.runner)}</td><td>${time(run.startedAt)}</td></tr>`)
    .join('')
  return section(`Recent runs ${count(runs.length)}`, table(['Issue', 'Phase', 'Result', 'Runner', 'Started'], rows))
}

export function renderBoard(ctx: PageContext, board: Board, epics: EpicSummary[] = [], runs: RunHealth[] = []): string {
  const columns = BOARD_PHASES.map(
    ({ phase, name, kind }) => `<section class="column ${kind}" aria-label="${escape(name)}">
  <h3>${escape(name)} ${count(board.columns[phase].length)}</h3>
  ${board.columns[phase].map((item) => card(ctx, item)).join('') || '<p class="empty">Empty</p>'}
</section>`,
  ).join('')
  const stuck = runs.filter((run) => run.stuck)
  const stopped = epics.filter((epic) => epic.stopped)
  const banners = [
    ...stuck.map((run) => `<div class="banner"><div>${issueLink(ctx, run.issue)} ${escape(run.phase)} looks stuck: ${escape(run.stuck)}.</div></div>`),
    ...stopped.map((epic) => `<div class="banner"><div>Automation for ${link(ctx, `/epic/${epic.state.epic}`, epic.state.epic, 'id')} is not running, but children are still open.</div>${link(ctx, `/epic/${epic.state.epic}`, 'Open to resume')}</div>`),
  ].join('')
  const approvals = approvalItems(ctx, board.approvals)
  // One count per issue: a held child often also has a pending review approval.
  const waiting = new Set([...board.approvals.map((approval) => approval.report.issue), ...epics.flatMap((epic) => Object.values(epic.state.children).filter((child) => child.hold && !child.merged && !child.dropped).map((child) => child.issue))]).size
  const open = BOARD_PHASES.filter(({ kind }) => kind !== 'terminal').reduce((sum, { phase }) => sum + board.columns[phase].length, 0)
  const stat = (value: number, label: string, hot = false) => `<div class="stat${hot ? ' hot' : ''}"><b>${value}</b><span>${escape(label)}</span></div>`
  const live = `<div class="page-head"><div><h1>Factory board</h1><p class="sub">Every issue Factory has touched, by phase. Updates live.</p></div>
<div class="stats">${stat(waiting, 'waiting for you', waiting > 0)}${stat(runs.length, runs.length === 1 ? 'agent running' : 'agents running')}${stat(open, 'open issues')}${stat(epics.length, epics.length === 1 ? 'epic' : 'epics')}</div></div>
${banners}
${section(`Waiting for you ${count(board.approvals.length)}`, approvals ? `<ul class="list">${approvals}</ul>` : empty('Nothing needs you right now.'))}
${runsTable(ctx, runs)}
${epicList(ctx, epics)}
${section('Board', `<div class="board">${columns}</div>`)}
${board.problems.length ? `<div class="banner"><div>${board.problems.map((problem) => `<code>${escape(problem.id)}</code> ${escape(problem.error)}`).join('<br>')}</div></div>` : ''}
${recentRuns(ctx, board.runs)}`
  return layout(ctx, 'Factory board', live, waiting)
}

function rowStatus(row: ChildRow): string {
  return `<span class="badge ${escape(row.status.replace(' ', '-'))}">${escape(row.status)}</span>`
}

export function renderEpic(ctx: PageContext, view: EpicView): string {
  const { state } = view
  const merged = view.rows.filter((row) => row.status === 'merged' || row.status === 'closed').length
  const total = Math.max(view.rows.length, 1)
  const rows = view.rows
    .map((row) => {
      const child = row.child
      const details = [
        row.deps.length ? `after ${row.deps.map((id) => issueLink(ctx, id)).join(', ')}` : '',
        child?.claims.length ? `claims ${child.claims.map((claim) => `<code>${escape(claim)}</code>`).join(' ')}` : '',
        child ? `slot ${child.slot}` : '',
        child?.mergeAttempts ? `<span class="warn">${plural(child.mergeAttempts, 'failed merge')}</span>` : '',
        row.attempts ? `<span class="warn">${plural(row.attempts, 'run')} without outcome</span>` : '',
        row.run ? `${escape(row.run.phase)} for ${duration(row.run.elapsedSeconds)}${row.run.stuck ? ` ${badge('stuck', 'stuck')} ${escape(row.run.stuck)}` : ''}${activityLine(row.run.activity)}` : '',
      ].filter(Boolean).join(' · ')
      const actions = child?.hold && state
        ? form(ctx, '/child/release', { epic: view.epic, issue: row.id }, `<button data-confirm="Release ${escape(row.id)} and let the merge queue land it?">Release</button>`)
        : ''
      return `<tr><td class="num">${row.wave ?? '—'}</td><td>${issueLink(ctx, row.id)}</td><td>${escape(row.title)}${child?.hold ? `<div class="hold">${escape(child.hold)}</div>` : ''}${details ? `<p class="muted">${details}</p>` : ''}</td><td>${rowStatus(row)}</td><td class="act">${actions}</td></tr>`
    })
    .join('')
  const controls: string[] = []
  if (view.preview && !view.preview.problems.length && (view.unapproved.length || !state || state.status === 'finished')) {
    controls.push(form(ctx, '/epic/start', { epic: view.epic }, `<button>${state ? `Approve ${plural(view.unapproved.length, 'new child issue')} and run` : 'Approve plan and start'}</button>`))
  } else if (state && !view.running && (state.status !== 'finished' || view.shippingPending)) {
    controls.push(form(ctx, '/epic/start', { epic: view.epic }, `<button>${view.shippingPending ? 'Resume shipping' : 'Resume'}</button>`))
  }
  if (view.running) controls.push(form(ctx, '/epic/stop', { epic: view.epic }, '<button class="danger" data-confirm="Stop this epic? Running agents finish first; nothing new starts.">Stop after running agents finish</button>'))
  const showPlan = view.preview && (view.unapproved.length || !state || state.status === 'finished')
  const held = view.rows.filter((row) => row.status === 'held').length
  const live = `<div class="page-head"><div>
<h1><span class="id">${escape(view.epic)}</span> ${escape(view.title)} ${epicStatus(view.running, state?.status === 'finished', view.stopped, Boolean(state))}</h1>
${state ? `<p class="sub"><span>branch <code>${escape(state.branch)}</code> from <code>${escape(state.baseRef)}</code></span><span>approved by ${escape(state.approvedBy)}</span></p>` : '<p class="sub">Not approved yet. Review the plan below, then approve it to start building.</p>'}
${state?.ship ? shipLine(state.ship) : ''}
</div><div class="actions">${controls.join('')}</div></div>
${view.stopped ? '<div class="banner"><div>The automation is not running, but children are still open. Resume to continue.</div></div>' : ''}
${view.problems.map((problem) => `<div class="banner"><div>${escape(problem)}</div></div>`).join('')}
<div class="callout"><div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${merged}"><span style="width:${Math.round((merged / total) * 100)}%"></span></div>
<p class="muted" style="margin:8px 0 0">${merged} of ${plural(view.rows.length, 'child issue')} landed · ${plural(view.waves, 'wave')}${held ? ` · <span class="warn">${held} waiting for you</span>` : ''}</p></div>
${showPlan ? section('Plan to approve', `<details class="panel" id="plan" open><summary>What approving starts</summary><pre>${escape(view.preview?.text)}</pre></details>`) : ''}
${section(`Children ${count(view.rows.length)}`, rows ? table(['Wave', 'Issue', 'Title', 'Status', ''], rows) : empty('This epic has no child issues.'))}`
  return layout(ctx, `Epic ${view.epic}`, live, held, [`<span>${escape(view.epic)}</span>`])
}

function diffHtml(diff: string): string {
  return diff
    .replace(/\n$/, '')
    .split('\n')
    .map((line) => {
      const cls = line.startsWith('diff --git') ? 'file' : line.startsWith('+++') || line.startsWith('---') || line.startsWith('index ') ? '' : line.startsWith('+') ? 'add' : line.startsWith('-') ? 'del' : line.startsWith('@@') ? 'hunk' : ''
      return cls ? `<span class="${cls}">${escape(line)}</span>` : `<span>${escape(line)}</span>`
    })
    .join('')
}

function eventLine(event: FactoryEvent): string {
  const move = event.to ? `${escape(event.phase ?? '')} → ${escape(event.to)}` : escape(event.phase ?? event.station ?? '')
  const blocking = Array.isArray(event.blocking) && event.blocking.length ? `<ul>${event.blocking.map((item) => `<li>${escape(item)}</li>`).join('')}</ul>` : ''
  return `<tr><td style="white-space:nowrap">${time(event.at ?? event.ts)}</td><td>${escape(event.outcome ?? event.verdict ?? '')}${event.status ? ` ${badge(String(event.status))}` : ''}</td><td style="white-space:nowrap">${move}</td><td>${escape(event.agent ?? '')}</td><td>${escape(String(event.reason ?? '').slice(0, 600))}${blocking}</td></tr>`
}

export function renderIssue(ctx: PageContext, view: IssueView, past?: { run: string; text: string }): string {
  const { issue, child } = view
  const description = typeof issue?.description === 'string' ? issue.description : ''
  const runs = view.runs
    .slice(0, 20)
    .map((run) => `<tr><td style="white-space:nowrap">${time(run.startedAt)}</td><td>${badge(run.phase, run.phase)}</td><td>${badge(run.result, RESULT_TONE[run.result] ?? 'bad')}${run.outcome ? ` <span class="muted">${escape(run.outcome)} → ${escape(run.to ?? '')}</span>` : ''}</td><td>${run.timedOut ? '<span class="warn">timed out</span>' : `exit ${escape(run.exit ?? 'none')}`}${usageText(run)}${run.session ? `<br><code class="muted" title="Open with: opencode --session ${escape(run.session)}">${escape(run.session)}</code>` : ''}</td><td class="act">${past?.run === run.id ? '<span class="muted">shown</span>' : `<a href="/issue/${escape(view.id)}?token=${encodeURIComponent(ctx.token)}&amp;run=${encodeURIComponent(run.id)}">View log</a>`}</td></tr>`)
    .join('')
  const canSendBack = view.phase === 'review' && issue?.status !== 'closed'
  const waiting = view.approvals.length + (child?.hold ? 1 : 0)
  const crumbs = [...(view.epic ? [link(ctx, `/epic/${view.epic}`, view.epic)] : []), `<span>${escape(view.id)}</span>`]
  const needsYou = [
    child?.hold ? `<div class="banner"><div><strong>Waits for you:</strong> ${escape(child.hold)}</div>${form(ctx, '/child/release', { epic: view.epic ?? '', issue: view.id }, `<button data-confirm="Release ${escape(view.id)} and let the merge queue land it?">Release</button>`)}</div>` : '',
    view.approvals.length ? `<ul class="list">${approvalItems(ctx, view.approvals)}</ul>` : '',
    canSendBack ? `<div class="callout" style="margin-top:8px">${form(ctx, '/child/send-back', { issue: view.id }, '<label for="send-back-note"><strong>Send back with a note</strong> <span class="muted">— it goes to the builder as a blocking finding.</span></label><textarea id="send-back-note" name="note" required maxlength="1000" placeholder="What must change before this lands?"></textarea><div><button class="secondary">Send back to building</button></div>', 'stack')}</div>` : '',
  ].join('')
  const logSection = section(
    `Agent log ${view.run ? badge(`${view.run.phase} · ${duration(view.run.elapsedSeconds)}`, 'running') : past ? `<span class="muted" style="text-transform:none;letter-spacing:0">${escape(past.run)}</span>` : ''}`,
    `${view.run ? `<div class="runstate">${runState(view.run)}${activityLine(view.run.activity)}</div>` : ''}${view.run ? `<pre class="log" id="log" data-run="${escape(view.run.id)}"></pre>` : ''}${past ? `<pre class="log">${escape(past.text)}</pre>` : ''}${view.run || past ? '' : empty('No run in progress. Pick a past run to view its log.')}`,
    past ? link(ctx, `/issue/${view.id}`, 'Close log') : '',
  )
  const live = `<div class="page-head"><div>
<h1><span class="id">${escape(view.id)}</span> ${escape(issue?.title ?? '')}</h1>
<p class="sub"><span>${view.phase ? badge(view.phase, view.phase) : ''}${issue?.status ? ` ${badge(String(issue.status).replace('_', ' '), String(issue.status))}` : ''}</span>${view.epic ? `<span>child of ${link(ctx, `/epic/${view.epic}`, view.epic, 'id')}</span>` : ''}${child ? `<span>worktree <code>${escape(child.worktree)}</code></span>` : ''}</p>
</div></div>
${view.problems.map((problem) => `<div class="banner"><div>${escape(problem)}</div></div>`).join('')}
${view.run?.stuck ? `<div class="banner"><div>This run looks stuck: ${escape(view.run.stuck)}.</div></div>` : ''}
${view.queued ? '<div class="banner info"><div>Review approved. The merge queue lands this on the epic branch once <code>integrate</code> passes on the merged result; nothing waits for you.</div></div>' : ''}
${needsYou ? section(`Waiting for you ${count(waiting)}`, needsYou) : ''}
<div class="grid2">
<div>
${logSection}
${section(`Runs ${count(view.runs.length)}`, runs ? table(['Started', 'Phase', 'Result', 'Exit', ''], runs) : empty('No runs yet.'))}
</div>
<div>
${section('Issue', `<details class="panel" id="issue-text" open><summary>Description</summary><pre>${escape(description || '(no description)')}</pre></details>`)}
${view.plan ? section('Plan', `<details class="panel" id="plan"><summary>${escape(view.plan.split('\n').find((line) => line.trim())?.replace(/^#+\s*/, '').slice(0, 120) || 'Plan')}</summary><pre>${escape(view.plan)}</pre></details>`) : ''}
</div>
</div>
${section(`Change ${child?.base ? `<span class="muted" style="text-transform:none;letter-spacing:0">against <code>${escape(child.base.slice(0, 12))}</code></span>` : ''}`, `${view.untracked.length ? `<p class="muted" style="margin:0 0 8px">New files: ${view.untracked.map((name) => `<code>${escape(name)}</code>`).join(' ')}</p>` : ''}${view.diff ? `<pre class="diff">${diffHtml(view.diff)}</pre>` : empty('No diff to show.')}`)}
${section(`Timeline ${count(view.events.length)}`, view.events.length ? table(['When', 'Outcome', 'Move', 'By', 'Reason'], [...view.events].reverse().map(eventLine).join('')) : empty('No events yet.'))}`
  return layout(ctx, `${view.id} · Factory`, live, waiting, crumbs)
}

/** The settings page: a form over `factory.json`, and the raw JSON. Saving commits the file. It does not refresh live, so typing is never lost. */
export function renderSettings(ctx: PageContext, source: SettingsSource, defaults: { guardedPaths: string[] }): string {
  const raw = source.raw
  const record = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {})
  const list = (value: unknown, joiner = '\n') => (Array.isArray(value) ? value.map(String).join(joiner) : '')
  const text = (value: unknown) => (value === undefined || value === null || typeof value === 'object' ? '' : String(value))
  const field = (name: string, label: string, control: string, hint = '', wide = false) =>
    `<label class="field${wide ? ' wide' : ''}">${escape(label)}${control}${hint ? `<small>${hint}</small>` : ''}</label>`
  const number = (name: string, label: string, min: number, max: number, fallback: number, hint = '') =>
    field(name, label, `<input type="number" name="${name}" min="${min}" max="${max}" step="1" value="${escape(text(raw[name]))}" placeholder="${fallback}">`, `${hint ? `${hint} ` : ''}Default ${fallback}, ${min} to ${max}.`)
  const lines = (name: string, label: string, value: unknown, hint: string, placeholder = '') =>
    field(name, label, `<textarea name="${escape(name)}" rows="3" spellcheck="false" placeholder="${escape(placeholder)}">${escape(list(value))}</textarea>`, hint, true)
  const check = (name: string, label: string, on: boolean, hint = '') => `<label class="check"><input type="checkbox" name="${escape(name)}"${on ? ' checked' : ''}>${escape(label)}${hint ? ` <span class="hint">${hint}</span>` : ''}</label>`
  const option = (value: string, label: string, selected: string) => `<option value="${escape(value)}"${value === selected ? ' selected' : ''}>${escape(label)}</option>`

  const runner = raw.runner
  const runnerSpec = record(runner)
  const runnerKind = typeof runner === 'string' ? runner : runner && typeof runner === 'object' ? 'command' : ''
  const ship = raw.ship === true ? {} : record(raw.ship)
  const shipOn = raw.ship === true || (raw.ship !== undefined && raw.ship !== null && raw.ship !== false)
  const autoMerge = typeof ship.autoMerge === 'string' ? ship.autoMerge : ''
  const fields = { base: source.base }

  const commands = `<fieldset><legend>Commands</legend>
${lines('test', 'Test command', raw.test, 'One argument per line, run without a shell. Must contain <code>{test}</code> once, where the test file goes. Factory runs only a committed test command.', 'npm\ntest\n--\n{test}')}
${lines('setup', 'Setup command', raw.setup, 'Optional. Runs in a fresh worktree before the agent, one argument per line.')}
${lines('integrate', 'Integrate check', raw.integrate, 'Optional. <code>factory auto</code> runs it on each merged result before it moves the epic branch.')}
${field('env', 'Environment passed through', `<input name="env" value="${escape(list(raw.env, ' '))}" placeholder="NODE_OPTIONS CI" spellcheck="false">`, 'Variable names, separated by spaces or commas.', true)}
</fieldset>`
  const agent = `<fieldset><legend>Runner</legend>
${field('runner', 'Coding agent', `<select name="runner">${option('', 'Not set', runnerKind)}${option('opencode', 'OpenCode session (opencode)', runnerKind)}${option('command', 'Custom command', runnerKind)}</select>`, 'The custom fields below apply only to a custom command.')}
${lines('runner.command', 'Custom runner command', runnerSpec.command, 'One argument per line. Must contain <code>{prompt}</code> or <code>{promptFile}</code>, unless the prompt goes on stdin.')}
${check('runner.stdin', 'Send the prompt on stdin', runnerSpec.stdin === true)}
${field('runner.env', 'Runner environment', `<input name="runner.env" value="${escape(list(runnerSpec.env, ' '))}" spellcheck="false">`, 'Variable names passed to the runner.')}
</fieldset>`
  const limits = `<fieldset><legend>Limits</legend>
${number('concurrency', 'Concurrency', 1, 8, 1, 'Daemon runs at once.')}
${number('autoConcurrency', 'Auto concurrency', 1, 8, 3, 'Epic children building at once.')}
${number('maxRuns', 'Max runs on this machine', 1, 64, 2, 'Across every Factory process. FACTORY_MAX_RUNS overrides it.')}
${number('maxAttempts', 'Max attempts', 1, 10, 2)}
${number('maxMergeAttempts', 'Max merge attempts', 1, 10, 2)}
${number('timeoutSeconds', 'Test timeout (seconds)', 1, 3600, 600)}
${number('phaseTimeoutSeconds', 'Phase timeout (seconds)', 60, 86400, 3600)}
${number('stuckMinutes', 'Stuck after (minutes)', 1, 1440, 20, 'Without new log output.')}
</fieldset>`
  const approvals = `<fieldset><legend>Approvals</legend>
<div class="wide" style="grid-column:1/-1">${check('autoApprove', 'Full auto', raw.autoApprove === true, '— <code>factory auto</code> decides every approval for the epics it runs. The integrate check still gates each merge.')}</div>
${field('guardedPaths', 'Guarded paths', `<textarea name="guardedPaths" rows="5" spellcheck="false" placeholder="${escape(defaults.guardedPaths.join('\n'))}">${escape(list(raw.guardedPaths))}</textarea>`, 'One glob per line. Changes to these wait for a person before they merge. Leave empty for the defaults shown.', true)}
</fieldset>`
  const shipping = `<fieldset><legend>Ship</legend>
<div style="grid-column:1/-1">${check('ship', 'Ship finished epics', shipOn, '— push the epic branch and open a pull request.')}</div>
${field('ship.pr', 'Pull request', `<select name="ship.pr">${option('ready', 'Ready for review', text(ship.pr) || 'ready')}${option('draft', 'Draft (cannot auto-merge)', text(ship.pr) || 'ready')}</select>`)}
${field('ship.autoMerge', 'Auto-merge', `<select name="ship.autoMerge">${option('', 'Off', autoMerge)}${option('squash', 'Squash', autoMerge)}${option('merge', 'Merge commit', autoMerge)}${option('rebase', 'Rebase', autoMerge)}</select>`)}
${field('ship.remote', 'Remote', `<input name="ship.remote" value="${escape(text(ship.remote))}" placeholder="origin" spellcheck="false">`)}
${field('ship.watchMinutes', 'Watch (minutes)', `<input type="number" name="ship.watchMinutes" min="0" max="1440" step="1" value="${escape(text(ship.watchMinutes))}" placeholder="60">`, 'Default 60, 0 to 1440.')}
${field('ship.fixAttempts', 'Fix rounds', `<input type="number" name="ship.fixAttempts" min="0" max="10" step="1" value="${escape(text(ship.fixAttempts))}" placeholder="2">`, 'Full auto only: rounds that send a failing check or a conflict back to building. Default 2, 0 turns them off.')}
${check('ship.deleteBranch', 'Delete the branch after merge', ship.deleteBranch !== false)}
${check('ship.requireChecks', 'Auto-merge only with required checks', ship.requireChecks !== false)}
</fieldset>`

  const where = source.branch ? `on branch <code>${escape(source.branch)}</code>` : '<strong>with HEAD detached</strong>; check out a branch to save'
  const intro = `<div class="page-head"><div><h1>Settings</h1><p class="sub"><span>Edits <code>${escape(source.path)}</code> ${source.text === undefined ? '(not committed yet)' : 'as committed at HEAD'}.</span></p></div></div>
<div class="banner info"><div>Factory reads settings only from the committed file. Saving writes <code>${escape(source.path)}</code> and commits it ${where}. A blank field uses the default. Running processes pick up the change the next time they read the config.</div></div>
${source.problem ? `<div class="banner"><div><strong>The committed file does not parse:</strong> ${escape(source.problem)}</div></div>` : ''}`
  const structured = form(ctx, '/settings', fields, `${commands}${agent}${limits}${approvals}${shipping}<div class="actions"><button>Save and commit</button><span class="hint">Commits only <code>${escape(source.path)}</code>.</span></div>`, 'settings')
  const json = `<details id="settings-json"${source.problem ? ' open' : ''}><summary><strong>Edit as JSON</strong> <span class="muted">— every key, including ones the form does not show.</span></summary>
${form(ctx, '/settings/json', fields, `<textarea class="json" name="json" spellcheck="false" aria-label="${escape(source.path)} as JSON">${escape(source.text ?? '{}\n')}</textarea><div class="actions"><button>Save JSON and commit</button></div>`, 'settings')}</details>`
  return layout(ctx, 'Settings · Factory', `${intro}${section('Factory settings', structured)}${section('Raw file', json)}`, 0, ['<span>Settings</span>'], { still: true })
}
