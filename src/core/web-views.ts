import type { Board, Card } from './daemon.ts'
import { BOARD_PHASES } from './daemon.ts'
import type { ChildRow, EpicSummary, EpicView, IssueView, RunHealth } from './monitor.ts'
import type { Approval, FactoryEvent } from './types.ts'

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

const link = (ctx: PageContext, path: string, text: string) => `<a href="${escape(path)}?token=${encodeURIComponent(ctx.token)}">${escape(text)}</a>`
const issueLink = (ctx: PageContext, id: string) => link(ctx, `/issue/${id}`, id)

function duration(seconds: number): string {
  if (seconds < 90) return `${seconds}s`
  if (seconds < 5400) return `${Math.round(seconds / 60)}m`
  return `${(seconds / 3600).toFixed(1)}h`
}

function form(ctx: PageContext, action: string, fields: Record<string, string>, body: string, className = ''): string {
  const hidden = Object.entries({ token: ctx.token, back: ctx.path, ...fields })
    .map(([name, value]) => `<input type="hidden" name="${escape(name)}" value="${escape(value)}">`)
    .join('')
  return `<form method="post" action="${escape(action)}"${className ? ` class="${className}"` : ''}>${hidden}${body}</form>`
}

const STYLE = `:root { color-scheme: light dark; --bg: #f6f6f4; --fg: #1d1d1b; --muted: #6b6b66; --card: #fff; --line: #deded8; --accent: #0f766e; --warn: #b45309; --bad: #b91c1c; --ok: #15803d; }
@media (prefers-color-scheme: dark) { :root { --bg: #161615; --fg: #ececea; --muted: #9a9a94; --card: #20201e; --line: #33332f; --accent: #2dd4bf; --warn: #f59e0b; --bad: #f87171; --ok: #4ade80; } }
* { box-sizing: border-box; } body { margin: 0; font: 14px/1.45 system-ui, sans-serif; background: var(--bg); color: var(--fg); }
a { color: var(--accent); } nav { display: flex; gap: 16px; align-items: center; padding: 10px 24px; border-bottom: 1px solid var(--line); background: var(--card); }
nav strong { margin-right: 8px; } nav .spacer { flex: 1; } .live-dot { font-size: 12px; color: var(--muted); }
main { padding: 20px 24px; max-width: 1500px; margin: 0 auto; } h1 { font-size: 20px; margin: 0 0 6px; } .sub { color: var(--muted); margin: 0 0 18px; }
h2 { font-size: 13px; text-transform: uppercase; letter-spacing: .04em; color: var(--muted); margin: 22px 0 10px; display: flex; justify-content: space-between; }
code, pre { font: 12px/1.45 ui-monospace, monospace; } pre { background: var(--card); border: 1px solid var(--line); border-radius: 6px; padding: 10px; overflow: auto; white-space: pre-wrap; word-break: break-word; }
pre.log { max-height: 480px; } pre.diff { max-height: 640px; } .diff .add { color: var(--ok); } .diff .del { color: var(--bad); } .diff .hunk { color: var(--accent); }
.board { display: grid; grid-template-columns: repeat(7, minmax(170px, 1fr)); gap: 12px; overflow-x: auto; }
.column { background: color-mix(in srgb, var(--card) 40%, transparent); border: 1px solid var(--line); border-radius: 8px; padding: 10px; min-height: 120px; }
.column h2 { margin-top: 0; } .column.terminal { opacity: .75; } .card { background: var(--card); border: 1px solid var(--line); border-radius: 6px; padding: 8px 10px; margin-bottom: 8px; }
.card header { display: flex; justify-content: space-between; gap: 6px; } .title { margin: 4px 0; } .event, .empty, .reason, .muted { color: var(--muted); font-size: 12px; margin: 4px 0 0; }
.labels span, .badge { display: inline-block; font-size: 11px; border: 1px solid var(--line); border-radius: 4px; padding: 0 5px; margin: 0 4px 2px 0; white-space: nowrap; }
.badge.merged, .badge.closed { color: var(--ok); border-color: var(--ok); } .badge.held, .badge.stuck { color: var(--warn); border-color: var(--warn); }
.badge.building, .badge.review, .badge.queued, .badge.running { color: var(--accent); border-color: var(--accent); } .badge.canceled { opacity: .6; }
.warn, .pending { color: var(--warn); } .bad { color: var(--bad); } .flash { background: var(--card); border: 1px solid var(--accent); border-radius: 6px; padding: 8px 12px; margin-bottom: 16px; white-space: pre-wrap; }
.banner { background: color-mix(in srgb, var(--warn) 14%, var(--card)); border: 1px solid var(--warn); border-radius: 6px; padding: 8px 12px; margin: 0 0 14px; }
ul.list { list-style: none; padding: 0; margin: 0; } ul.list li { display: flex; justify-content: space-between; gap: 16px; align-items: center; background: var(--card); border: 1px solid var(--line); border-left: 3px solid var(--accent); border-radius: 6px; padding: 10px 12px; margin-bottom: 8px; }
form { display: inline-flex; gap: 6px; align-items: center; margin: 0; } form.stack { display: flex; flex-direction: column; align-items: stretch; gap: 6px; max-width: 640px; }
input, textarea { font: inherit; padding: 4px 6px; border: 1px solid var(--line); border-radius: 4px; background: var(--bg); color: var(--fg); } textarea { min-height: 70px; }
button { font: inherit; padding: 4px 10px; border-radius: 4px; border: 1px solid var(--accent); background: var(--accent); color: var(--bg); cursor: pointer; } button.secondary { background: transparent; color: var(--fg); border-color: var(--line); }
button.danger { background: transparent; color: var(--bad); border-color: var(--bad); }
table { border-collapse: collapse; width: 100%; } th { text-align: left; font-size: 11px; text-transform: uppercase; color: var(--muted); font-weight: 600; padding: 4px 8px 4px 0; }
td { border-top: 1px solid var(--line); padding: 6px 8px 6px 0; font-size: 13px; vertical-align: top; } .grid2 { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 20px; }
@media (max-width: 900px) { .grid2 { grid-template-columns: 1fr; } } .progress { height: 6px; background: var(--line); border-radius: 3px; overflow: hidden; margin: 6px 0; max-width: 360px; } .progress span { display: block; height: 100%; background: var(--accent); }
.actions { display: flex; gap: 8px; flex-wrap: wrap; margin: 10px 0; }`

// Live updates: the stream says something changed, the page refetches itself and swaps #live, keeping a log panel
// and any form being typed in. A run's log streams on its own.
const SCRIPT = `(() => {
  const token = document.body.dataset.token
  const q = (path) => path + (path.includes('?') ? '&' : '?') + 'token=' + encodeURIComponent(token)
  const dot = document.getElementById('live-dot')
  let pending = false
  let waiting = Number(document.getElementById('live')?.dataset.waiting || 0)
  const notifyButton = document.getElementById('notify')
  if (notifyButton && 'Notification' in window) {
    notifyButton.hidden = Notification.permission === 'granted'
    notifyButton.addEventListener('click', () => Notification.requestPermission().then(() => { notifyButton.hidden = Notification.permission === 'granted' }))
  }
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
    const oldLog = document.getElementById('log')
    const newLog = fresh.querySelector('#log')
    if (oldLog && newLog && oldLog.dataset.run === newLog.dataset.run) newLog.replaceWith(oldLog)
    current.replaceWith(fresh)
    const count = Number(fresh.dataset.waiting || 0)
    if (count > waiting && 'Notification' in window && Notification.permission === 'granted') new Notification('Factory needs you', { body: count + ' item(s) waiting for you' })
    waiting = count
    if (!oldLog || !newLog || oldLog.dataset.run !== newLog.dataset.run) tail()
  }
  document.addEventListener('focusout', () => { if (pending) setTimeout(refresh, 50) })
  // Bursts of changes (a run writing several files) become one refetch.
  let timer
  const soon = () => { clearTimeout(timer); timer = setTimeout(refresh, 700) }
  const stream = new EventSource(q('/api/stream'))
  stream.addEventListener('change', soon)
  stream.onopen = () => { if (dot) dot.textContent = '● live' }
  stream.onerror = () => { if (dot) dot.textContent = '○ reconnecting' }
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

function layout(ctx: PageContext, title: string, live: string, waiting: number): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)}</title>
<style>
${STYLE}
</style></head>
<body data-token="${escape(ctx.token)}">
<nav><strong>Factory</strong>${link(ctx, '/', 'Board')}<span class="spacer"></span><button id="notify" class="secondary" hidden>Notify me when something waits</button><span class="live-dot" id="live-dot">○ connecting</span></nav>
<main>
${ctx.flash ? `<div class="flash">${escape(ctx.flash)}</div>` : ''}
<div id="live" data-waiting="${waiting}">
${live}
</div>
</main>
<script nonce="${escape(ctx.nonce)}">${SCRIPT}</script>
</body></html>`
}

function card(ctx: PageContext, item: Card): string {
  const event = item.lastEvent
  return `<article class="card">
  <header>${issueLink(ctx, item.id)}${item.attempts ? `<span class="warn">${item.attempts} failed run${item.attempts > 1 ? 's' : ''}</span>` : ''}</header>
  <p class="title">${escape(item.title)}</p>
  ${item.labels.length ? `<p class="labels">${item.labels.map((label) => `<span>${escape(label)}</span>`).join('')}</p>` : ''}
  ${event ? `<p class="event">${escape(event.outcome ?? event.station ?? '')}${event.reason ? `: ${escape(String(event.reason).slice(0, 160))}` : ''}</p>` : ''}
  ${item.approvals.length ? '<p class="pending">Waiting for approval</p>' : ''}
</article>`
}

function approvalItems(ctx: PageContext, approvals: Approval[]): string {
  return approvals
    .map((approval) => {
      const { report } = approval
      return `<li>
  <div>${issueLink(ctx, report.issue)} ${escape(report.phase)} → <strong>${escape(report.to)}</strong> (${escape(report.outcome)}: ${escape(report.label)})<br><span class="reason">${escape(report.reason)}</span>${report.artifact ? `<br><span class="reason">Plan: <code>${escape(report.artifact)}</code></span>` : ''}</div>
  ${form(ctx, '/decide', { id: approval.id }, '<input name="note" placeholder="Note (optional)" maxlength="500"><button name="decision" value="approve">Approve</button><button name="decision" value="reject" class="secondary">Reject</button>')}
</li>`
    })
    .join('')
}

function runsTable(ctx: PageContext, runs: RunHealth[]): string {
  if (!runs.length) return ''
  const rows = runs
    .map((run) => `<tr><td>${issueLink(ctx, run.issue)}</td><td>${escape(run.phase)}</td><td>${duration(run.elapsedSeconds)}</td><td>${run.stuck ? `<span class="badge stuck">stuck</span> ${escape(run.stuck)}` : `<span class="badge running">running</span> last output ${duration(run.idleSeconds)} ago`}</td><td><code>${escape(run.workdir)}</code></td></tr>`)
    .join('')
  return `<h2>Running now <span>${runs.length}</span></h2><table><tr><th>Issue</th><th>Phase</th><th>Elapsed</th><th>Health</th><th>Checkout</th></tr>${rows}</table>`
}

function epicList(ctx: PageContext, epics: EpicSummary[]): string {
  const items = epics
    .map(({ state, running, merged, held, planned, stopped }) => {
      const total = Math.max(planned, Object.keys(state.children).length, 1)
      const status = running ? '<span class="badge running">running</span>' : state.status === 'finished' ? '<span class="badge merged">finished</span>' : stopped ? '<span class="badge held">stopped</span>' : '<span class="badge">idle</span>'
      return `<li><div>${link(ctx, `/epic/${state.epic}`, state.epic)} ${escape(state.title)} ${status}${held ? ` <span class="badge held">${held} waiting for you</span>` : ''}
  <div class="progress"><span style="width:${Math.round((merged / total) * 100)}%"></span></div><span class="muted">${merged} of ${total} merged into <code>${escape(state.branch)}</code></span></div></li>`
    })
    .join('')
  return `<h2>Epics</h2>${items ? `<ul class="list">${items}</ul>` : '<p class="muted">No automated epics yet.</p>'}
<form method="get" action="/epic"><input type="hidden" name="token" value="${escape(ctx.token)}"><input name="id" placeholder="Epic ID" required maxlength="200"><button class="secondary">Open epic</button></form>`
}

export function renderBoard(ctx: PageContext, board: Board, epics: EpicSummary[] = [], runs: RunHealth[] = []): string {
  const columns = BOARD_PHASES.map(
    ({ phase, name, kind }) => `<section class="column ${kind}">
  <h2>${escape(name)} <span>${board.columns[phase].length}</span></h2>
  ${board.columns[phase].map((item) => card(ctx, item)).join('') || '<p class="empty">Empty</p>'}
</section>`,
  ).join('')
  const recent = board.runs
    .map((run) => `<tr><td>${issueLink(ctx, run.issue)}</td><td>${escape(run.phase)}</td><td>${escape(run.result)}${run.outcome ? ` (${escape(run.outcome)})` : ''}</td><td>${escape(run.runner)}</td><td>${escape(run.startedAt)}</td></tr>`)
    .join('')
  const stuck = runs.filter((run) => run.stuck)
  const stopped = epics.filter((epic) => epic.stopped)
  const banners = [
    ...stuck.map((run) => `<div class="banner">${issueLink(ctx, run.issue)} ${escape(run.phase)} looks stuck: ${escape(run.stuck)}.</div>`),
    ...stopped.map((epic) => `<div class="banner">Automation for ${link(ctx, `/epic/${epic.state.epic}`, epic.state.epic)} is not running, but children are still open. Resume it from its page.</div>`),
  ].join('')
  const approvals = approvalItems(ctx, board.approvals)
  const live = `<h1>Factory board</h1>
${banners}
${approvals ? `<h2>Waiting for you <span>${board.approvals.length}</span></h2><ul class="list">${approvals}</ul>` : ''}
${runsTable(ctx, runs)}
${epicList(ctx, epics)}
<h2>Board</h2>
<div class="board">${columns}</div>
${board.problems.length ? `<p class="warn">${board.problems.map((problem) => `${escape(problem.id)}: ${escape(problem.error)}`).join('<br>')}</p>` : ''}
${recent ? `<h2>Recent runs</h2><table><tr><th>Issue</th><th>Phase</th><th>Result</th><th>Runner</th><th>Started</th></tr>${recent}</table>` : ''}`
  // One count per issue: a held child often also has a pending review approval.
  const waiting = new Set([...board.approvals.map((approval) => approval.report.issue), ...epics.flatMap((epic) => Object.values(epic.state.children).filter((child) => child.hold && !child.merged && !child.dropped).map((child) => child.issue))]).size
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
        child?.claims.length ? `claims <code>${escape(child.claims.join(', '))}</code>` : '',
        child ? `slot ${child.slot}` : '',
        child?.mergeAttempts ? `<span class="warn">${child.mergeAttempts} failed merge(s)</span>` : '',
        row.attempts ? `<span class="warn">${row.attempts} run(s) without outcome</span>` : '',
        row.run ? `${escape(row.run.phase)} for ${duration(row.run.elapsedSeconds)}${row.run.stuck ? ` <span class="badge stuck">stuck</span> ${escape(row.run.stuck)}` : ''}` : '',
      ].filter(Boolean).join(' · ')
      const actions = child?.hold && state
        ? form(ctx, '/child/release', { epic: view.epic, issue: row.id }, '<button>Release</button>')
        : ''
      return `<tr><td>${row.wave ?? ''}</td><td>${issueLink(ctx, row.id)}</td><td>${escape(row.title)}${child?.hold ? `<p class="warn">${escape(child.hold)}</p>` : ''}${details ? `<p class="muted">${details}</p>` : ''}</td><td>${rowStatus(row)}</td><td>${actions}</td></tr>`
    })
    .join('')
  const running = view.running ? '<span class="badge running">running</span>' : state?.status === 'finished' ? '<span class="badge merged">finished</span>' : view.stopped ? '<span class="badge held">stopped</span>' : state ? '<span class="badge">idle</span>' : '<span class="badge">not approved</span>'
  const controls: string[] = []
  if (view.preview && !view.preview.problems.length && (view.unapproved.length || !state || state.status === 'finished')) {
    controls.push(form(ctx, '/epic/start', { epic: view.epic }, `<button>${state ? `Approve ${view.unapproved.length} new child issue(s) and run` : 'Approve plan and start'}</button>`))
  } else if (state && state.status !== 'finished' && !view.running) {
    controls.push(form(ctx, '/epic/start', { epic: view.epic }, '<button>Resume</button>'))
  }
  if (view.running) controls.push(form(ctx, '/epic/stop', { epic: view.epic }, '<button class="danger">Stop after running agents finish</button>'))
  const live = `<h1>Epic ${escape(view.epic)} ${running}</h1>
<p class="sub">${escape(view.title)}${state ? ` · branch <code>${escape(state.branch)}</code> from <code>${escape(state.baseRef)}</code> · approved by ${escape(state.approvedBy)}` : ''}</p>
${view.stopped ? '<div class="banner">The automation is not running, but children are still open. Resume to continue.</div>' : ''}
${view.problems.map((problem) => `<div class="banner">${escape(problem)}</div>`).join('')}
<div class="progress"><span style="width:${Math.round((merged / total) * 100)}%"></span></div><p class="muted">${merged} of ${view.rows.length} child issue(s) landed · ${view.waves} wave(s)</p>
<div class="actions">${controls.join('')}</div>
${view.preview && (view.unapproved.length || !state || state.status === 'finished') ? `<h2>Plan to approve</h2><pre>${escape(view.preview.text)}</pre>` : ''}
<h2>Children <span>${view.rows.length}</span></h2>
<table><tr><th>Wave</th><th>Issue</th><th>Title</th><th>Status</th><th></th></tr>${rows}</table>`
  const waiting = view.rows.filter((row) => row.status === 'held').length
  return layout(ctx, `Epic ${view.epic}`, live, waiting)
}

function diffHtml(diff: string): string {
  return diff
    .split('\n')
    .map((line) => {
      const cls = line.startsWith('+++') || line.startsWith('---') ? '' : line.startsWith('+') ? 'add' : line.startsWith('-') ? 'del' : line.startsWith('@@') ? 'hunk' : ''
      return cls ? `<span class="${cls}">${escape(line)}</span>` : escape(line)
    })
    .join('\n')
}

function eventLine(event: FactoryEvent): string {
  const when = escape(String(event.at ?? event.ts ?? '').replace('T', ' ').slice(0, 19))
  const move = event.to ? `${escape(event.phase ?? '')} → ${escape(event.to)}` : escape(event.phase ?? event.station ?? '')
  const blocking = Array.isArray(event.blocking) && event.blocking.length ? `<ul>${event.blocking.map((item) => `<li>${escape(item)}</li>`).join('')}</ul>` : ''
  return `<tr><td>${when}</td><td>${escape(event.outcome ?? event.verdict ?? '')}${event.status ? ` <span class="badge">${escape(event.status)}</span>` : ''}</td><td>${move}</td><td>${escape(event.agent ?? '')}</td><td>${escape(String(event.reason ?? '').slice(0, 600))}${blocking}</td></tr>`
}

export function renderIssue(ctx: PageContext, view: IssueView, past?: { run: string; text: string }): string {
  const { issue, child } = view
  const description = typeof issue?.description === 'string' ? issue.description : ''
  const runs = view.runs
    .slice(0, 20)
    .map((run) => `<tr><td>${escape(run.startedAt.replace('T', ' ').slice(0, 19))}</td><td>${escape(run.phase)}</td><td>${escape(run.result)}${run.outcome ? ` (${escape(run.outcome)} → ${escape(run.to ?? '')})` : ''}</td><td>${run.timedOut ? 'timed out' : `exit ${escape(run.exit ?? 'none')}`}</td><td><a href="/issue/${escape(view.id)}?token=${encodeURIComponent(ctx.token)}&amp;run=${encodeURIComponent(run.id)}">log</a></td></tr>`)
    .join('')
  const canSendBack = view.phase === 'review' && issue?.status !== 'closed'
  const live = `<h1>${escape(view.id)} ${view.phase ? `<span class="badge">${escape(view.phase)}</span>` : ''}${issue?.status ? ` <span class="badge">${escape(issue.status)}</span>` : ''}</h1>
<p class="sub">${escape(issue?.title ?? '')}${view.epic ? ` · child of ${link(ctx, `/epic/${view.epic}`, view.epic)}` : ''}${child ? ` · worktree <code>${escape(child.worktree)}</code>` : ''}</p>
${view.problems.map((problem) => `<div class="banner">${escape(problem)}</div>`).join('')}
${child?.hold ? `<div class="banner">Waits for you: ${escape(child.hold)} ${form(ctx, '/child/release', { epic: view.epic ?? '', issue: view.id }, '<button>Release</button>')}</div>` : ''}
${view.run?.stuck ? `<div class="banner">This run looks stuck: ${escape(view.run.stuck)}.</div>` : ''}
${view.approvals.length ? `<h2>Waiting for you</h2><ul class="list">${approvalItems(ctx, view.approvals)}</ul>` : ''}
${view.queued ? `<div class="flash">Review approved. The merge queue lands this on the epic branch once <code>integrate</code> passes on the merged result; nothing waits for you.</div>` : ''}
${canSendBack ? `<h2>Send back with a note</h2>${form(ctx, '/child/send-back', { issue: view.id }, '<textarea name="note" required maxlength="1000" placeholder="What must change before this lands? It goes to the builder as a blocking finding."></textarea><div><button class="secondary">Send back to building</button></div>', 'stack')}` : ''}
<div class="grid2">
<section>
<h2>Agent log ${view.run ? `<span>${escape(view.run.phase)} · ${duration(view.run.elapsedSeconds)}</span>` : ''}</h2>
${view.run || past ? '' : '<p class="muted">No run in progress. Pick a past run below to view its log.</p>'}
${view.run ? `<pre class="log" id="log" data-run="${escape(view.run.id)}"></pre>` : ''}
${past ? `<p class="muted">Log of ${escape(past.run)}</p><pre class="log">${escape(past.text)}</pre>` : ''}
<h2>Runs</h2>${runs ? `<table><tr><th>Started</th><th>Phase</th><th>Result</th><th>Exit</th><th></th></tr>${runs}</table>` : '<p class="muted">No runs yet.</p>'}
</section>
<section>
<h2>Issue</h2><pre>${escape(description || '(no description)')}</pre>
${view.plan ? `<h2>Plan</h2><pre>${escape(view.plan)}</pre>` : ''}
</section>
</div>
<h2>Change ${child?.base ? `<span>against ${escape(child.base.slice(0, 12))}</span>` : ''}</h2>
${view.untracked.length ? `<p class="muted">New files: ${view.untracked.map((name) => `<code>${escape(name)}</code>`).join(', ')}</p>` : ''}
${view.diff ? `<pre class="diff">${diffHtml(view.diff)}</pre>` : '<p class="muted">No diff to show.</p>'}
<h2>Timeline</h2><table><tr><th>When</th><th>Outcome</th><th>Move</th><th>By</th><th>Reason</th></tr>${[...view.events].reverse().map(eventLine).join('')}</table>`
  return layout(ctx, `${view.id} · Factory`, live, view.approvals.length + (child?.hold ? 1 : 0))
}
