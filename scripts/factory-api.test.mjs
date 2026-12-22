import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { appendFileSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import * as api from '../dist/core/api.js'
import { printBoard } from '../dist/cli/factory.js'
import { requestApproval } from '../dist/core/approvals.js'
import { decideApproval } from '../dist/core/board.js'
import { collectBoard } from '../dist/core/daemon.js'
import { stateSignature } from '../dist/core/monitor.js'
import { createApiServer, resolveTokenFile } from '../dist/core/web.js'

const { API_VERSION, EventBuffer, diffApi, snapshotOf } = api
const TOKEN = 'secret-token-0123456789'
const RUN = 'run-20261219000000-abcdef'
const FACTORY_CLI = fileURLToPath(new URL('../dist/cli/factory.js', import.meta.url))

const issueRecord = (id) => ({ id, title: `Title ${id}`, status: 'in_progress', labels: ['factory:building'] })
const beads = {
  show: async (_dir, id) => {
    if (id === 'nope-1') throw new Error('no issue')
    return issueRecord(id)
  },
  list: async () => [
    { id: 'epic-1', title: 'Epic', status: 'open', priority: 2, issue_type: 'epic' },
    { id: 'epic-2', title: 'Waiting epic', status: 'open', priority: 1, issue_type: 'epic' },
    { id: 'app-3', title: 'Open child', status: 'open', issue_type: 'task', parent: 'epic-2' },
    { id: 'app-4', title: 'Closed child', status: 'closed', issue_type: 'task', parent: 'epic-2' },
    { id: 'epic-3', title: 'Closed epic', status: 'closed', priority: 2, issue_type: 'epic' },
  ],
  children: async () => [],
  swarm: async () => ({ ready_fronts: [] }),
  ready: async () => [],
  isReady: async () => true,
  claim: async () => {},
  claimAs: async () => {},
  addLabel: async () => {},
  removeLabel: async () => {},
  close: async () => {},
  reopen: async () => {},
}

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'factory-api-'))
  execFileSync('git', ['init', '-q', dir])
  const state = join(dir, '.git', 'factory')
  mkdirSync(join(state, 'runs'), { recursive: true })
  mkdirSync(join(state, 'auto'), { recursive: true })
  const events = [
    { at: '2026-12-19T09:00:00.000Z', issue: 'app-1', session: 's', agent: 'a', phase: 'triage', outcome: 'advance', to: 'planning', reason: 'ok' },
    { at: '2026-12-19T10:00:00.000Z', issue: 'app-2', session: 's', agent: 'a', phase: 'planning', outcome: 'advance', to: 'building', reason: 'ok' },
  ]
  writeFileSync(join(state, 'events.jsonl'), events.map((event) => JSON.stringify(event)).join('\n') + '\n')
  const runs = [1, 2, 3].map((n) => ({ id: `run-2026121900000${n}-abcdef`, issue: n === 3 ? 'app-2' : 'app-1', phase: 'building', runner: 'x', startedAt: `2026-12-19T0${n}:00:00.000Z`, endedAt: `2026-12-19T0${n}:05:00.000Z`, exit: 0, timedOut: false, result: 'moved', log: 'l' }))
  writeFileSync(join(state, 'runs.jsonl'), runs.map((run) => JSON.stringify(run)).join('\n') + '\n')
  writeFileSync(join(state, 'runs', `${RUN}.log`), 'hello log\n')
  writeFileSync(join(state, 'runs', `${RUN}.events.jsonl`), [{ type: 'step_start', timestamp: 1797705547000 }, { type: 'tool_use', timestamp: 1797705547500, part: { id: 'c1', tool: 'read', state: { status: 'completed', input: { path: 'a' }, output: 'ok' } } }].map((line) => JSON.stringify(line)).join('\n') + '\n')
  writeFileSync(join(state, 'auto', 'epic-1.log'), 'epic line one\nepic line two\n')
  writeFileSync(join(state, 'approvals.json'), '[]')
  const child = { issue: 'app-1', title: 'T', worktree: join(dir, 'wt'), branch: 'b', base: 'abc', slot: 1, claims: [], exclusive: false, mergeAttempts: 0, startedAt: '2026-12-19T09:00:00.000Z' }
  writeFileSync(join(state, 'auto', 'epic-1.json'), JSON.stringify({ epic: 'epic-1', title: 'Epic', branch: 'factory/epic-1', base: 'abc', baseRef: 'main', approvedBy: 'p', approvedAt: '2026-12-19T09:00:00.000Z', status: 'running', integration: 'i', planned: ['app-1'], children: { 'app-1': child } }))
  return { dir, state, cleanup: () => rmSync(dir, { recursive: true, force: true }) }
}

async function serve(dir, options = {}) {
  const web = createApiServer(dir, { port: 0, token: TOKEN, pollSeconds: 0.05, overrides: { beads }, ...options })
  await web.listen()
  return { web, port: Number(new URL(web.url).port) }
}

function get(port, { path = '/', host = `127.0.0.1:${port}`, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, headers: { host, ...headers } }, (res) => {
      let body = ''
      res.on('data', (chunk) => { body += chunk })
      res.on('end', () => resolve({ status: res.statusCode, body, headers: res.headers, json: () => JSON.parse(body) }))
    })
    req.on('error', reject)
    req.end()
  })
}

const bearer = { authorization: `Bearer ${TOKEN}` }

test('v1 run session requires auth and only returns bounded metadata from the recorded primary session', { timeout: 10_000 }, async () => {
  const { dir, state, cleanup } = fixture()
  const { web, port } = await serve(dir)
  try {
    const run = RUN
    const session = 'ses_primary'
    const shadow = 'ses_shadow'
    const endpoint = `/api/v1/runs/${run}/session`
    const runs = join(state, 'runs')
    const marker = join(runs, 'app-1.active.json')
    const events = join(runs, `${run}.events.jsonl`)
    const at = '2026-12-19T10:00:00.000Z'
    const active = { id: run, issue: 'app-1', phase: 'review', startedAt: at, log: 'not-a-path-to-use', workdir: dir, pid: process.pid }
    const event = (type, part, extra = {}) => JSON.stringify({ type, timestamp: Date.parse(at), sessionID: session, part, ...extra }) + '\n'
    const start = event('step_start', { type: 'step-start', sessionID: session, reasoning: 'PRIVATE_REASONING' })
    const shadowEntry = event('tool_use', { type: 'tool', tool: 'shell', state: { status: 'completed' } }, { sessionID: shadow })
    const read = (path = endpoint) => get(port, { path, headers: bearer })

    for (const headers of [{}, { authorization: 'Bearer wrong' }]) {
      assert.equal((await get(port, { path: endpoint, headers })).status, 403)
    }
    assert.equal((await read('/api/v1/runs/not-a-run/session')).status, 400)
    assert.equal((await read('/api/v1/runs/ses_primary/session')).status, 400)
    assert.equal((await read(`/api/v1/runs/${run}%0A/session`)).status, 400)
    assert.equal((await read(`${endpoint}?session=${shadow}`)).status, 400)
    assert.equal((await read()).status, 404, 'files alone do not authorize a run')
    const writeMarker = (fields) => writeFileSync(marker, JSON.stringify({ ...active, ...fields }))
    writeFileSync(join(runs, `${run}.shadow.events.jsonl`), shadowEntry)
    writeFileSync(join(runs, `${run}.log`), `OpenCode session: ${shadow}\n`)
    writeFileSync(join(runs, `${run}.activity.json`), JSON.stringify({ run, session: shadow }))
    writeMarker({ primaryStartedAt: null, session: shadow })
    writeFileSync(events, shadowEntry)
    assert.deepEqual((await read()).json(), { run, status: 'unavailable' })
    writeMarker({ primaryStartedAt: at })
    assert.deepEqual((await read()).json(), { run, status: 'unavailable' })
    writeMarker({ primaryStartedAt: at, session: `${session};not-a-session` })
    assert.deepEqual((await read()).json(), { run, status: 'unavailable' })
    writeMarker({ primaryStartedAt: at, session })
    assert.deepEqual((await read()).json(), { run, status: 'unavailable' }, 'only mismatched events exist')
    rmSync(events)
    const otherRecording = join(runs, 'other.events.jsonl')
    writeFileSync(otherRecording, start)
    linkSync(otherRecording, events)
    assert.deepEqual((await read()).json(), { run, status: 'unavailable' }, 'a substituted recording is not evidence')
    rmSync(events)
    writeFileSync(events, shadowEntry + start + 'torn JSON\n' + [
      event('text', { type: 'text', text: 'PRIVATE_TEXT' }),
      event('reasoning', { type: 'reasoning', text: 'PRIVATE_REASONING' }),
      event('tool_use', { type: 'tool', sessionID: shadow, tool: 'write', state: { status: 'completed' } }),
      event('tool_use', { type: 'tool', tool: 'write', state: { status: 'completed' } }, { sessionID: null }),
      event('tool_use', { type: 'tool', sessionID: session, tool: 'read', state: { status: 'completed', input: 'PRIVATE_INPUT', output: 'PRIVATE_OUTPUT' }, callID: 'PRIVATE_ID' }),
      event('tool_use', { type: 'tool', tool: 'PRIVATE_TOOL', state: { status: 'error', error: 'PRIVATE_TOOL_ERROR' } }),
      event('tool_use', { type: 'tool', tool: 'shell', state: { status: 'PRIVATE_STATUS' } }),
      event('error', undefined, { error: { message: 'PRIVATE_ERROR' } }),
      event('error', undefined, { timestamp: 1e99 }),
      event('step_finish', { type: 'step-finish', tokens: { reasoning: 50 } }),
    ].join(''))
    const expected = {
      run, status: 'available', session, truncated: false, entries: [
        { kind: 'step', status: 'running', at },
        { kind: 'tool', status: 'ok', at, tool: 'read' },
        { kind: 'tool', status: 'error', at },
        { kind: 'error', status: 'error', at },
        { kind: 'step', status: 'ok', at },
      ],
    }
    const live = await read()
    assert.equal(live.status, 200)
    assert.equal(live.headers['cache-control'], 'no-store')
    assert.deepEqual(live.json(), expected)
    appendFileSync(join(state, 'runs.jsonl'), JSON.stringify({ ...active, runner: 'opencode', session, endedAt: at }) + '\n')
    rmSync(marker)
    assert.deepEqual((await read()).json(), expected)
    writeFileSync(events, start + 'x'.repeat(1_000_000) + '\n' + start)
    assert.deepEqual((await read()).json(), { ...expected, entries: [expected.entries[0]], truncated: true })
    writeFileSync(events, start.repeat(501))
    const capped = (await read()).json()
    assert.equal(capped.entries.length, 500)
    assert.equal(capped.truncated, true)
    rmSync(events)
    assert.deepEqual((await read()).json(), { run, status: 'unavailable' }, 'a missing recording is not a host lookup')
    const legacy = 'run-20261219000001-abcdef'
    writeFileSync(join(runs, `${legacy}.events.jsonl`), start)
    assert.deepEqual((await read(`/api/v1/runs/${legacy}/session`)).json(), { run: legacy, status: 'unavailable' })
    const write = await fetch(`${web.url}/api/v1/runs/${run}/session`, { method: 'POST', headers: bearer, signal: AbortSignal.timeout(5000) })
    assert.equal(write.status, 405)
    await write.body?.cancel()
  } finally {
    web.server.close()
    cleanup()
  }
})

/** Opens an SSE stream; `messages` fills with parsed { id, event, data }; `raw` keeps all text. */
function sse(port, { path = `/api/v1/stream?token=${TOKEN}`, headers = {} } = {}) {
  const messages = []
  const state = { raw: '', messages, waiters: [] }
  const req = request({ host: '127.0.0.1', port, path, headers: { host: `127.0.0.1:${port}`, ...headers } })
  state.ready = new Promise((resolve) => req.once('response', (res) => res.once('data', resolve)))
  req.on('response', (res) => {
    state.status = res.statusCode
    res.setEncoding('utf8')
    res.on('data', (chunk) => {
      state.raw += chunk
      for (const block of state.raw.split('\n\n').slice(0, -1)) {
        const message = {}
        for (const line of block.split('\n')) {
          const match = /^(\w+): ?(.*)$/.exec(line)
          if (match) message[match[1]] = match[2]
        }
        if (message.event) messages.some((item) => item.raw === block) || messages.push({ raw: block, id: Number(message.id), event: message.event, data: message.data ? JSON.parse(message.data) : undefined })
      }
      for (const waiter of state.waiters) waiter()
    })
  })
  req.on('error', () => {})
  req.end()
  state.close = () => req.destroy()
  state.until = (predicate, ms = 5000) =>
    new Promise((resolve, reject) => {
      const check = () => {
        const hit = messages.find(predicate)
        if (hit) resolve(hit)
        return hit
      }
      if (check()) return
      const timer = setTimeout(() => reject(new Error(`timed out; saw ${JSON.stringify(messages.map((item) => item.event))}`)), ms)
      state.waiters.push(() => check() && clearTimeout(timer))
    })
  return state
}

test('v1 routes take a Bearer or query token, and keep the host check', async () => {
  const { dir, cleanup } = fixture()
  const { web, port } = await serve(dir)
  try {
    assert.equal((await get(port, { path: '/api/v1/health', headers: bearer })).status, 200)
    assert.equal((await get(port, { path: `/api/v1/health?token=${TOKEN}` })).status, 200)
    for (const headers of [{}, { authorization: 'Bearer wrong' }, { authorization: `Basic ${TOKEN}` }]) {
      const denied = await get(port, { path: '/api/v1/health', headers })
      assert.equal(denied.status, 403)
      assert.match(denied.headers['content-type'], /application\/json/)
      assert.equal(typeof denied.json().error, 'string')
    }
    assert.equal((await get(port, { path: '/api/v1/health?token=wrong' })).status, 403)
    const forged = await get(port, { path: '/api/v1/health', host: 'evil.example', headers: bearer })
    assert.equal(forged.status, 403)
    assert.match(forged.body, /Forbidden host/)
    assert.equal((await get(port, { path: '/api/v1/health', headers: bearer })).headers['cache-control'], 'no-store')
    // The built-in board routes are gone; the API is the only web surface.
    assert.equal((await get(port, { path: `/api/board?token=${TOKEN}` })).status, 404)
    assert.equal((await get(port, { path: `/api/stream?token=${TOKEN}` })).status, 404)
    assert.equal((await get(port, { path: `/settings?token=${TOKEN}` })).status, 404)
    assert.equal((await get(port, { path: `/epic/x?token=${TOKEN}` })).status, 404)
    const root = await get(port, { path: '/' })
    assert.equal(root.status, 200)
    assert.match(root.body, /Factory Console is the board/)
  } finally {
    web.server.close()
    cleanup()
  }
})

test('board attention is opt-in and links only current primary evidence', async () => {
  const { dir, state, cleanup } = fixture()
  const { web, port } = await serve(dir, { overrides: { beads, config: { maxAttempts: 1 } } })
  try {
    const path = '/api/v1/board?attention=1'
    assert.equal((await get(port, { path })).status, 403)
    const primary = { issue: 'app-2', phase: 'building', startedAt: '2026-12-19T11:00:00.000Z', result: 'no-outcome',
      id: RUN, log: '/private/run.log', session: 'ses_private', error: 'private finding' }
    appendFileSync(join(state, 'runs', `${RUN}.log`), 'shadow review: /private/run.shadow.log ses_shadow\n')
    const runs = [primary, { ...primary, id: 'run-20261219000005-abcdef', startedAt: '2026-12-19T08:00:00.000Z' },
      { ...primary, issue: 'app-1', id: undefined, result: 'tampered' }]
    appendFileSync(join(state, 'runs.jsonl'), runs.map(run => JSON.stringify(run)).join('\n') + '\n')
    const board = (await get(port, { path, headers: bearer })).json()
    assert.deepEqual(board.attention, [
      { issue: 'app-1', phase: 'building', reason: 'tampered', cause: 'integrity', action: 'inspect-epic' },
      { issue: 'app-2', phase: 'building', reason: 'retry-limit', cause: 'unknown', action: 'retry', runId: RUN },
    ])
    const legacy = (await get(port, { path: '/api/v1/board', headers: bearer })).json()
    assert.equal(legacy.attention, undefined)
    assert.equal(legacy.columns.building.find(card => card.id === 'app-2').lastRun.id, runs[1].id)
    const endedAt = new Date().toISOString()
    const wait = { ...primary, transient: true, endedAt }
    appendFileSync(join(state, 'runs.jsonl'), JSON.stringify(wait) + '\n')
    assert.deepEqual((await get(port, { path, headers: bearer })).json().attention[1], {
      issue: 'app-2', phase: 'building', reason: 'retry-limit', cause: 'transient', action: 'retry', runId: RUN,
    })
    // A fresh phase entry restores the attempt budget, so backoff now applies.
    appendFileSync(join(state, 'events.jsonl'), JSON.stringify({ issue: 'app-2', to: 'building', at: '2026-12-19T12:00:00.000Z' }) + '\n')
    wait.startedAt = '2026-12-19T13:00:00.000Z'
    appendFileSync(join(state, 'runs.jsonl'), JSON.stringify(wait) + '\n')
    assert.deepEqual((await get(port, { path, headers: bearer })).json().attention[1], {
      issue: 'app-2', phase: 'building', reason: 'backoff', cause: 'transient', action: 'wait', runId: RUN,
      retryAt: new Date(Date.parse(endedAt) + 30_000).toISOString(),
    })
    appendFileSync(join(state, 'runs.jsonl'), JSON.stringify({ ...wait, result: 'moved' }) + '\n')
    assert.deepEqual((await get(port, { path, headers: bearer })).json().attention.map(item => item.issue), ['app-1'])
  } finally {
    web.server.close()
    cleanup()
  }
})

test('rejecting a pending approval restores exhausted retry advice without attributing the previous failure', async (t) => {
  const { dir, state, cleanup } = fixture()
  t.after(cleanup)
  const config = { maxAttempts: 1 }
  const { web, port } = await serve(dir, { overrides: { beads, config } })
  t.after(() => web.server.close())
  const issue = 'app-2'
  const failure = { issue, phase: 'building', startedAt: '2026-12-19T11:00:00Z', result: 'no-outcome', timedOut: true, id: RUN, log: 'old-timeout.log' }
  const pending = { ...failure, id: 'run-20261219000006-abcdef', startedAt: '2026-12-19T11:30:00Z', result: 'pending-approval', timedOut: false, log: 'approval-run.log' }
  appendFileSync(join(state, 'runs.jsonl'), [failure, pending].map(run => JSON.stringify(run)).join('\n') + '\n')
  const approval = requestApproval(dir, { report: { issue, phase: 'building', outcome: 'done', to: 'done' }, actor: { session: pending.id } })
  const apiAttention = async () => (await get(port, { path: '/api/v1/board?attention=1', headers: bearer })).json().attention
  const cli = async () => printBoard(await collectBoard(dir, { show: beads.show, runScope: 'phase' }), [], config, new Set())
  assert.deepEqual(await apiAttention(), [])
  assert.doesNotMatch(await cli(), /factory run app-2/)
  await decideApproval(dir, approval, 'reject')
  assert.deepEqual(await apiAttention(), [{ issue, phase: 'building', reason: 'retry-limit', cause: 'unknown', action: 'retry' }])
  assert.match(await cli(), /Unknown primary failure\.\n    After resolving the cause, retry with: factory run app-2/)
  assert.doesNotMatch(await cli(), /old-timeout\.log|approval-run\.log/)
})

test('phase limits apply to API attention and active-run health', async (t) => {
  const { dir, state, cleanup } = fixture()
  t.after(cleanup)
  const phaseLimits = { building: { maxAttempts: 1, phaseTimeoutSeconds: 60 }, review: { maxAttempts: 4 } }
  writeFileSync(join(dir, 'factory.json'), JSON.stringify({ phaseLimits }))
  execFileSync('git', ['add', 'factory.json'], { cwd: dir, timeout: 10000 })
  execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'phase limits'], { cwd: dir, timeout: 10000 })
  const { web, port } = await serve(dir)
  try {
    const primary = { issue: 'app-2', phase: 'building', startedAt: '2026-12-19T11:00:00Z', result: 'no-outcome', timedOut: true, id: RUN }
    appendFileSync(join(state, 'runs.jsonl'), JSON.stringify(primary) + '\n')
    const startedAt = new Date(Date.now() - 90_000).toISOString()
    for (const [issue, phase] of [['app-1', 'building'], ['app-3', 'review']]) {
      writeFileSync(join(state, 'runs', `${issue}.active.json`), JSON.stringify({ ...activeRun(), issue, phase, pid: process.pid, startedAt }))
    }
    const attention = await get(port, { path: '/api/v1/board?attention=1', headers: bearer })
    assert.equal(attention.status, 200)
    assert.deepEqual(attention.json().attention, [{ issue: 'app-2', phase: 'building', reason: 'retry-limit', cause: 'timeout', action: 'retry', runId: RUN }])
    const active = await get(port, { path: '/api/v1/runs/active', headers: bearer })
    assert.equal(active.status, 200)
    assert.equal(active.json().find(run => run.issue === 'app-1').stuck, 'running past its 1-minute limit')
    assert.equal(active.json().find(run => run.issue === 'app-3').stuck, undefined)
    const capacity = await get(port, { path: '/api/v1/capacity', headers: bearer })
    assert.equal(capacity.status, 200)
    assert.deepEqual(capacity.json().limits, { maxAttempts: 2, maxMergeAttempts: 2, fixAttempts: 0, phaseLimits })
  } finally {
    web.server.close()
  }
})

test('each v1 read route answers with its shape', async () => {
  const { dir, cleanup } = fixture()
  const { web, port } = await serve(dir)
  const read = async (path) => {
    const res = await get(port, { path, headers: bearer })
    return { status: res.status, type: res.headers['content-type'], json: res.body && res.headers['content-type']?.includes('json') ? res.json() : undefined, body: res.body }
  }
  try {
    const health = await read('/api/v1/health')
    assert.equal(health.json.version, API_VERSION)
    assert.equal(health.json.factory, JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version)
    assert.equal(health.json.stateDir, true)
    assert.ok(Number.isFinite(Date.parse(health.json.time)))

    const board = await read('/api/v1/board')
    assert.equal(board.status, 200)
    assert.deepEqual(Object.keys(board.json).sort(), ['approvals', 'columns', 'problems', 'runs'])

    assert.deepEqual((await read('/api/v1/runs/active')).json, [])

    const runs = (await read('/api/v1/runs')).json
    assert.deepEqual(runs.map((run) => run.id), ['run-20261219000003-abcdef', 'run-20261219000002-abcdef', 'run-20261219000001-abcdef'], 'newest first')
    assert.equal((await read('/api/v1/runs?limit=2')).json.length, 2)
    assert.equal((await read('/api/v1/runs?limit=9999')).json.length, 3, 'a large limit is capped, not refused')
    assert.deepEqual((await read('/api/v1/runs?issue=app-2')).json.map((run) => run.issue), ['app-2'])
    assert.equal((await read('/api/v1/runs?limit=0')).status, 400)
    assert.equal((await read('/api/v1/runs?issue=bad%20id')).status, 400)

    const log = await read(`/api/v1/runs/${RUN}/log`)
    assert.equal(log.status, 200)
    assert.match(log.type, /text\/plain/)
    assert.equal(log.body, 'hello log\n')
    assert.equal((await read('/api/v1/runs/run-20261219000000-ffffff/log')).status, 404)
    assert.equal((await read('/api/v1/runs/not-a-run/log')).status, 400)

    const trace = await read(`/api/v1/runs/${RUN}/trace`)
    assert.equal(trace.status, 200)
    assert.match(trace.type, /application\/json/)
    assert.equal(trace.json.run, RUN)
    assert.deepEqual(trace.json.spans.map((span) => [span.kind, span.name]), [['step', 'step 1'], ['tool', 'read']])
    assert.equal(trace.json.truncated, false)
    assert.equal((await read('/api/v1/runs/run-20261219000000-ffffff/trace')).status, 404)
    assert.match((await read('/api/v1/runs/run-20261219000000-ffffff/trace')).type, /application\/json/)
    assert.equal((await read('/api/v1/runs/not-a-run/trace')).status, 400)

    const capacity = await read('/api/v1/capacity')
    assert.equal(capacity.status, 200)
    assert.deepEqual(Object.keys(capacity.json).sort(), ['daemon', 'epics', 'limits', 'slots'])
    assert.deepEqual(capacity.json.limits, { maxAttempts: 2, maxMergeAttempts: 2, fixAttempts: 0 })
    assert.equal(typeof capacity.json.slots.limit, 'number')
    assert.ok(Array.isArray(capacity.json.slots.holders) && Array.isArray(capacity.json.slots.stale))
    assert.equal(capacity.json.epics.total, 1)
    assert.equal(capacity.json.daemon.alive, false)
    assert.equal((await read('/api/v1/capacity/extra')).status, 404)

    const stats = await read('/api/v1/stats?since=2d&by=day')
    assert.equal(stats.status, 200)
    assert.equal(stats.json.by, 'day')
    assert.deepEqual(Object.keys(stats.json).sort(), ['attempts', 'by', 'costByDayPhase', 'flow', 'gateWait', 'groups', 'humanWait', 'leadTime', 'rework', 'since', 'total', 'until'])
    assert.deepEqual(stats.json.gateWait.map((item) => item.gate), ['intake', 'plan', 'review', 'done', 'cancel'])
    assert.equal(stats.json.costByDayPhase.length, stats.json.groups.length)
    assert.equal((await read('/api/v1/stats')).json.by, 'phase')
    assert.equal((await read('/api/v1/stats?by=week')).status, 400)
    assert.equal((await read('/api/v1/stats?since=never')).status, 400)

    const openEpics = await read('/api/v1/open-epics')
    assert.equal(openEpics.status, 200)
    assert.deepEqual(openEpics.json.map((epic) => epic.id), ['epic-2', 'epic-1'])
    assert.deepEqual(openEpics.json[0], {
      id: 'epic-2', title: 'Waiting epic', priority: 1, status: 'open', openChildren: 1, totalChildren: 2,
      started: false, running: false, stopped: false,
    })
    assert.equal(openEpics.json[1].started, true)
    assert.equal((await read('/api/v1/open-epics/extra')).status, 404)

    const epics = (await read('/api/v1/epics')).json
    assert.equal(epics.length, 1)
    assert.equal(epics[0].state.epic, 'epic-1')
    assert.equal(epics[0].started, 1)
    const epic = await read('/api/v1/epics/epic-1')
    assert.equal(epic.status, 200)
    assert.equal(epic.json.epic, 'epic-1')
    assert.ok(Array.isArray(epic.json.rows))
    const missing = await read('/api/v1/epics/nope-1')
    assert.equal(missing.status, 404)
    assert.match(missing.type, /application\/json/)
    assert.equal(typeof missing.json.error, 'string')
    assert.equal((await read('/api/v1/epics/bad%20id')).status, 400)

    const issue = (await read('/api/v1/issues/app-1')).json
    assert.equal(issue.id, 'app-1')
    assert.equal(issue.issue.title, 'Title app-1')
    assert.ok(Array.isArray(issue.events) && Array.isArray(issue.runs))
    assert.equal((await read('/api/v1/issues/nope-1')).status, 404)

    assert.equal((await read('/api/v1/events')).json.length, 2)
    assert.deepEqual((await read('/api/v1/events?issue=app-2')).json.map((event) => event.issue), ['app-2'])
    assert.deepEqual((await read('/api/v1/events?since=2026-12-19T09:30:00Z')).json.map((event) => event.issue), ['app-2'])
    assert.equal((await read('/api/v1/events?limit=1')).json[0].issue, 'app-2')
    assert.equal((await read('/api/v1/events?since=yesterday')).status, 400)

    assert.equal((await read('/api/v1/nothing')).status, 404)
    assert.match((await read('/api/v1/nothing')).type, /application\/json/)
  } finally {
    web.server.close()
    cleanup()
  }
})

const activeRun = (extra = {}) => ({ id: RUN, issue: 'app-1', phase: 'building', startedAt: '2026-12-19T10:00:00.000Z', log: 'l', workdir: 'w', pid: 1, idleSeconds: 0, elapsedSeconds: 0, stuck: undefined, activity: undefined, ...extra })
const approval = (status = 'pending') => ({ id: 'app-1.advance.abc', status, requestedAt: 'now', actor: {}, extra: {}, report: { issue: 'app-1', phase: 'planning', outcome: 'advance', to: 'building' } })
const activity = (updatedAt) => ({ run: RUN, updatedAt, state: 'working', steps: 1, tools: 1, toolErrors: 0 })
const input = (extra = {}) => ({ events: [], approvals: [], active: [], runs: [], epics: [], ...extra })
const names = (result) => result.events.map((item) => item.event)

test('diffApi baselines first, then yields each event type once', () => {
  const baseline = diffApi(undefined, input({ events: [{ issue: 'old', to: 'done' }] }))
  assert.deepEqual(baseline.events, [], 'the first read only baselines')

  // phase.moved: only moves, not pending approvals or rejections
  const events = [
    { issue: 'old', to: 'done' },
    { at: 'a', issue: 'app-1', session: 's', agent: 'ag', phase: 'planning', outcome: 'advance', to: 'building', reason: 'r', approvedBy: 'me' },
    { at: 'b', issue: 'app-1', phase: 'planning', outcome: 'advance', to: 'building', approval: 'x', status: 'pending' },
    { at: 'c', issue: 'app-1', phase: 'planning', outcome: 'advance', approval: 'x', status: 'rejected' },
  ]
  const moved = diffApi(baseline.next, input({ events }))
  assert.deepEqual(names(moved), ['phase.moved'])
  assert.deepEqual(moved.events[0].data, { issue: 'app-1', from: 'planning', to: 'building', outcome: 'advance', reason: 'r', at: 'a', session: 's', agent: 'ag', source: undefined, approvedBy: 'me' })
  assert.deepEqual(diffApi(moved.next, input({ events })).events, [], 'the same read again is quiet')

  // approvals
  const empty = snapshotOf(input())
  const requested = diffApi(empty, input({ approvals: [approval()] }))
  assert.deepEqual(names(requested), ['approval.requested'])
  const decided = diffApi(requested.next, input({ approvals: [approval('approved')] }))
  assert.deepEqual(names(decided), ['approval.decided'])
  assert.equal(decided.events[0].data.status, 'approved')
  assert.deepEqual(diffApi(decided.next, input({ approvals: [approval('approved')] })).events, [])

  // runs: started, activity (once per change), stuck (once per reason), ended
  const started = diffApi(empty, input({ active: [activeRun()] }))
  assert.deepEqual(names(started), ['run.started'])
  assert.equal(started.events[0].data.id, RUN)
  assert.equal('idleSeconds' in started.events[0].data, false, 'run.started carries the ActiveRun only')
  const busy = diffApi(started.next, input({ active: [activeRun({ activity: activity('t1'), stuck: 'slow' })] }))
  assert.deepEqual(names(busy), ['run.activity', 'run.stuck'])
  assert.equal(busy.events[1].data.reason, 'slow')
  assert.deepEqual(diffApi(busy.next, input({ active: [activeRun({ activity: activity('t1'), stuck: 'slow' })] })).events, [], 'unchanged activity and reason stay quiet')
  const moreBusy = diffApi(busy.next, input({ active: [activeRun({ activity: activity('t2'), stuck: 'slower' })] }))
  assert.deepEqual(names(moreBusy), ['run.activity', 'run.stuck'])
  const record = { id: RUN, issue: 'app-1', result: 'moved' }
  const ended = diffApi(moreBusy.next, input({ runs: [record] }))
  assert.deepEqual(names(ended), ['run.ended'])
  assert.deepEqual(ended.events[0].data, { run: RUN, issue: 'app-1', record })
  assert.deepEqual(diffApi(moreBusy.next, input()).events[0].data, { run: RUN, issue: 'app-1', record: undefined }, 'no record yet: the run id and issue')

  // epic.child
  const child = { issue: 'app-1', title: 'T' }
  const state = (c) => ({ epic: 'epic-1', children: { 'app-1': c } })
  const added = diffApi(empty, input({ epics: [state(child)] }))
  assert.deepEqual(names(added), ['epic.child'])
  assert.deepEqual(added.events[0].data, { epic: 'epic-1', issue: 'app-1', child })
  assert.deepEqual(diffApi(added.next, input({ epics: [state(child)] })).events, [])
  assert.deepEqual(names(diffApi(added.next, input({ epics: [state({ ...child, merged: 'sha' })] }))), ['epic.child'])
})

test('diffApi emits run.permission and run.retry when they appear or change, never twice, and leaves run.activity alone', () => {
  const withActivity = (updatedAt, extra) => activeRun({ activity: { ...activity(updatedAt), ...extra } })
  const permission = (action, at = 'p1') => ({ action, resources: ['rm'], at })
  const retry = (attempt) => ({ attempt, message: 'overloaded', next: '2026-12-19T10:05:00.000Z' })
  const baseline = diffApi(undefined, input({ active: [withActivity('t0')] })).next

  // A permission request appears.
  const asked = diffApi(baseline, input({ active: [withActivity('t1', { state: 'blocked', permission: permission('bash') })] }))
  assert.deepEqual(names(asked), ['run.activity', 'run.permission'])
  assert.deepEqual(asked.events[1].data, { run: RUN, issue: 'app-1', permission: permission('bash') })
  // The same snapshot again: no repeat. A new activity time alone does not repeat the permission.
  assert.deepEqual(names(diffApi(asked.next, input({ active: [withActivity('t2', { state: 'blocked', permission: permission('bash') })] }))), ['run.activity'])
  // The request changes (another action or time).
  const changed = diffApi(asked.next, input({ active: [withActivity('t2', { state: 'blocked', permission: permission('edit', 'p2') })] }))
  assert.deepEqual(names(changed), ['run.activity', 'run.permission'])
  assert.equal(changed.events[1].data.permission.action, 'edit')
  // It is answered, then asked again later: the second ask is new.
  const answered = diffApi(changed.next, input({ active: [withActivity('t3')] }))
  assert.deepEqual(names(answered), ['run.activity'])
  assert.deepEqual(names(diffApi(answered.next, input({ active: [withActivity('t4', { permission: permission('edit', 'p2') })] }))), ['run.activity', 'run.permission'])

  // A provider retry appears, repeats quietly, and moves to its next attempt.
  const retrying = diffApi(baseline, input({ active: [withActivity('t1', { state: 'retrying', retry: retry(1) })] }))
  assert.deepEqual(names(retrying), ['run.activity', 'run.retry'])
  assert.deepEqual(retrying.events[1].data, { run: RUN, issue: 'app-1', retry: retry(1) })
  assert.deepEqual(names(diffApi(retrying.next, input({ active: [withActivity('t2', { state: 'retrying', retry: retry(1) })] }))), ['run.activity'])
  const second = diffApi(retrying.next, input({ active: [withActivity('t3', { state: 'retrying', retry: retry(2) })] }))
  assert.deepEqual(names(second), ['run.activity', 'run.retry'])
  assert.equal(second.events[1].data.retry.attempt, 2)

  // A snapshot taken before these maps existed reads as empty, and the first read only baselines.
  const old = { ...baseline }
  delete old.permissions
  delete old.retries
  assert.deepEqual(names(diffApi(old, input({ active: [withActivity('t1', { permission: permission('bash') })] }))), ['run.activity', 'run.permission'])
  assert.deepEqual(diffApi(undefined, input({ active: [withActivity('t1', { permission: permission('bash'), retry: retry(1) })] })).events, [])
})

test('the event buffer numbers events, replays after an id, and asks for a resync past its end', () => {
  const buffer = new EventBuffer(3)
  assert.deepEqual(buffer.since(0), { kind: 'events', events: [] })
  const first = buffer.push([{ event: 'run.stuck', data: { run: 'r', issue: 'i', reason: 'a' } }, { event: 'run.stuck', data: { run: 'r', issue: 'i', reason: 'b' } }])
  assert.deepEqual(first.map((item) => item.id), [1, 2])
  buffer.push([{ event: 'run.stuck', data: { run: 'r', issue: 'i', reason: 'c' } }, { event: 'run.stuck', data: { run: 'r', issue: 'i', reason: 'd' } }])
  assert.equal(buffer.lastId, 4)
  // capacity 3 keeps ids 2..4
  assert.deepEqual(buffer.since(3).events?.map((item) => item.id), [4])
  assert.deepEqual(buffer.since(1).events?.map((item) => item.id), [2, 3, 4], 'id 1 is the one just before the oldest kept')
  assert.deepEqual(buffer.since(4), { kind: 'events', events: [] })
  assert.deepEqual(buffer.since(0), { kind: 'resync' }, 'id 0 fell out of the buffer')
  assert.deepEqual(buffer.since(99), { kind: 'resync' }, 'an id from a longer-lived process')
  assert.equal(api.parseLastEventId('12'), 12)
  assert.equal(api.parseLastEventId('x'), undefined)
  assert.equal(api.parseLastEventId(undefined), undefined)
  assert.match(api.formatSse({ id: 7, event: 'run.stuck', data: { run: 'r', issue: 'i', reason: 'a' } }), /^id: 7\nevent: run\.stuck\ndata: \{.*\}\n\n$/)
})

test('/api/v1/stream sends typed events, replays after Last-Event-ID, and resyncs a stale id', async () => {
  const { dir, state, cleanup } = fixture()
  const { web, port } = await serve(dir)
  const streams = []
  const open = (options) => {
    const stream = sse(port, options)
    streams.push(stream)
    return stream
  }
  try {
    const live = open()
    await live.ready
    assert.equal(live.status, 200)
    assert.match(live.raw, /^retry: 3000\n\n/)
    await live.until((message) => message.event === 'resync')
    assert.deepEqual(live.messages.map((message) => message.event), ['resync'], 'first subscription covers the gap after the initial fetch')

    appendFileSync(join(state, 'events.jsonl'), JSON.stringify({ at: '2026-12-19T11:00:00.000Z', issue: 'app-3', session: 's', agent: 'a', phase: 'building', outcome: 'advance', to: 'review', reason: 'done' }) + '\n')
    const moved = await live.until((message) => message.event === 'phase.moved')
    assert.equal(moved.id, 1)
    assert.equal(moved.data.issue, 'app-3')
    assert.equal(moved.data.to, 'review')

    writeFileSync(join(state, 'approvals.json'), JSON.stringify([approval()]))
    const requested = await live.until((message) => message.event === 'approval.requested')
    assert.equal(requested.id, 2)
    assert.equal(requested.data.id, 'app-1.advance.abc')

    // Reconnect having seen id 1: the missed approval is replayed, the move is not.
    const replay = open({ headers: { 'last-event-id': '1' } })
    await replay.until((message) => message.event === 'approval.requested')
    assert.deepEqual(replay.messages.map((message) => message.event), ['approval.requested'])
    const viaQuery = open({ path: `/api/v1/stream?token=${TOKEN}&lastEventId=0` })
    await viaQuery.until((message) => message.event === 'approval.requested')
    assert.deepEqual(viaQuery.messages.map((message) => message.event), ['phase.moved', 'approval.requested'])

    // Newer than anything this process sent (a restarted server): resync.
    const stale = open({ headers: { 'last-event-id': '9999' } })
    const resync = await stale.until((message) => message.event === 'resync')
    assert.deepEqual(resync.data, {})

    // The old stream still gets new events too.
    writeFileSync(join(state, 'approvals.json'), JSON.stringify([approval('approved')]))
    const decided = await live.until((message) => message.event === 'approval.decided')
    assert.equal(decided.id, 3)
    assert.equal(decided.data.status, 'approved')

    // Bearer works on the stream; a bad token is refused before any stream starts.
    const authed = open({ path: '/api/v1/stream', headers: bearer })
    await authed.ready
    assert.equal(authed.status, 200)
    const refused = open({ path: '/api/v1/stream' })
    await refused.ready
    assert.equal(refused.status, 403)

    // The old board stream is gone.
    const old = open({ path: `/api/stream?token=${TOKEN}` })
    await old.ready
    assert.equal(old.status, 404)
  } finally {
    for (const stream of streams) stream.close()
    web.server.close()
    cleanup()
  }
})

test('stream signature tracks active markers without fingerprinting historical run activity', (t) => {
  const { state, cleanup } = fixture()
  t.after(cleanup)
  const baseline = stateSignature(state)
  writeFileSync(join(state, 'runs', `${RUN}.activity.json`), '{}')
  writeFileSync(join(state, 'runs', `${RUN}.host.json`), '{}')
  assert.equal(stateSignature(state), baseline)
  writeFileSync(join(state, 'runs', 'app-1.active.json'), JSON.stringify(activeRun()))
  assert.notEqual(stateSignature(state), baseline)
})

test('/api/v1/stream polls only with subscribers and resyncs after an unwatched gap', async () => {
  const { dir, state, cleanup } = fixture()
  const run = { ...activeRun(), pid: process.pid, startedAt: new Date().toISOString() }
  writeFileSync(join(state, 'runs', 'app-1.active.json'), JSON.stringify(run))
  let healthReads = 0
  const config = { stuckMinutes: 20, get phaseTimeoutSeconds() { healthReads++; return 3600 } }
  const { web, port } = await serve(dir, { overrides: { beads, config } })
  const streams = []
  const open = (options) => {
    const stream = sse(port, options)
    streams.push(stream)
    return stream
  }
  const waitForPolls = () => new Promise((resolve) => setTimeout(resolve, 200))
  try {
    await waitForPolls()
    assert.equal(healthReads, 0, 'listening alone does not poll')

    const disconnected = new Promise((resolve) => web.server.once('connection', (socket) => socket.once('close', resolve)))
    const live = open()
    await live.ready
    assert.ok(healthReads > 0, 'the first subscriber starts the poller')
    writeFileSync(join(state, 'approvals.json'), JSON.stringify([approval()]))
    const requested = await live.until((message) => message.event === 'approval.requested')
    live.close()
    await disconnected
    const beforeGap = healthReads
    writeFileSync(join(state, 'approvals.json'), JSON.stringify([approval('approved')]))
    await waitForPolls()
    assert.equal(healthReads, beforeGap, 'the last disconnect stops polling')

    const options = { headers: { 'last-event-id': String(requested.id) } }
    const resumed = open(options)
    const resync = await resumed.until((message) => message.event === 'resync')
    assert.ok(resync.id > requested.id)
    assert.deepEqual(resumed.messages.map((message) => message.event), ['resync'])
    const delayed = open(options)
    await delayed.until((message) => message.event === 'resync')
    assert.ok(healthReads > beforeGap, 'a subscriber restarts polling')

    writeFileSync(join(state, 'approvals.json'), JSON.stringify([approval('approved'), { ...approval(), id: 'new-approval' }]))
    const next = await resumed.until((message) => message.event === 'approval.requested')
    assert.equal(next.data.id, 'new-approval')
  } finally {
    for (const stream of streams) stream.close()
    web.server.close()
    cleanup()
  }
})

test('/api/v1/stream detects a run becoming stuck with no file changes', async () => {
  const { dir, state, cleanup } = fixture()
  const config = { phaseTimeoutSeconds: 1, stuckMinutes: 20 }
  const { web, port } = await serve(dir, { overrides: { beads, config } })
  const live = sse(port)
  try {
    await live.ready
    writeFileSync(join(state, 'runs', 'app-1.active.json'), JSON.stringify({ ...activeRun(), pid: process.pid, startedAt: new Date().toISOString() }))
    await live.until((message) => message.event === 'run.started')
    assert.deepEqual(live.messages.map((message) => message.event), ['resync', 'run.started'])
    const stuck = await live.until((message) => message.event === 'run.stuck')
    assert.equal(stuck.data.run, RUN)
    assert.match(stuck.data.reason, /running past/)
  } finally {
    live.close()
    web.server.close()
    cleanup()
  }
})

test('--token-file reuses a stored token and creates one with mode 0600', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'factory-token-'))
  try {
    const file = join(dir, 'nested', 'console.token')
    const made = resolveTokenFile(file)
    assert.equal(made.created, true)
    assert.match(made.token, /^[A-Za-z0-9_-]{24}$/)
    assert.equal(readFileSync(file, 'utf8').trim(), made.token)
    if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600)
    const again = resolveTokenFile(file)
    assert.deepEqual(again, { token: made.token, created: false })
    writeFileSync(file, 'short\n')
    const replaced = resolveTokenFile(file)
    assert.equal(replaced.created, true, 'a file with a malformed token is replaced')
    assert.notEqual(replaced.token, 'short')
    if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600)

    // The CLI: the board answers to the stored token, and the output names the path without printing the token on that line.
    const repo = join(dir, 'repo')
    execFileSync('git', ['init', '-q', repo])
    const child = spawn(process.execPath, [FACTORY_CLI, 'serve', '--dir', repo, '--port', '0', '--token-file', file], { env: { ...process.env, FACTORY_RUN: '' }, stdio: ['ignore', 'pipe', 'pipe'] })
    try {
      const out = await new Promise((resolve, reject) => {
        let text = ''
        const timer = setTimeout(() => reject(new Error(`no output: ${text}`)), 8000)
        child.stdout.on('data', (chunk) => {
          text += chunk
          if (text.includes('Token file:')) {
            clearTimeout(timer)
            resolve(text)
          }
        })
        child.on('exit', () => reject(new Error(`exited: ${text}`)))
      })
      assert.match(out, /Token file: .*console\.token \(reused\)/)
      assert.doesNotMatch(out.split('\n').find((line) => line.startsWith('Token file:')), new RegExp(replaced.token), 'the token file line does not print the token')
      const port = Number(/127\.0\.0\.1:(\d+)/.exec(out)?.[1])
      assert.equal((await get(port, { path: '/api/v1/health', headers: { authorization: `Bearer ${replaced.token}` } })).status, 200)
    } finally {
      child.kill()
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('/api/v1/epics/{id}/log answers the tail as text and as an SSE first chunk, and 404s an unknown epic', async () => {
  const { dir, cleanup } = fixture()
  const { web, port } = await serve(dir)
  try {
    const text = await get(port, { path: '/api/v1/epics/epic-1/log', headers: bearer })
    assert.equal(text.status, 200)
    assert.match(text.headers['content-type'], /text\/plain/)
    assert.equal(text.body, 'epic line one\nepic line two\n')

    const missing = await get(port, { path: '/api/v1/epics/nope-1/log', headers: bearer })
    assert.equal(missing.status, 404)
    assert.match(missing.headers['content-type'], /application\/json/)
    assert.equal((await get(port, { path: '/api/v1/epics/bad%20id/log', headers: bearer })).status, 400)
    assert.equal((await get(port, { path: '/api/v1/epics/epic-1/other', headers: bearer })).status, 404)
    assert.equal((await get(port, { path: '/api/v1/epics/epic-1/log' })).status, 403)

    // The stream sends the tail, and ends because no process runs the epic.
    const raw = await new Promise((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port, path: `/api/v1/epics/epic-1/log?token=${TOKEN}`, headers: { host: `127.0.0.1:${port}`, accept: 'text/event-stream' } }, (res) => {
        assert.match(res.headers['content-type'], /text\/event-stream/)
        let body = ''
        res.setEncoding('utf8')
        res.on('data', (chunk) => { body += chunk })
        res.on('end', () => resolve(body))
      })
      req.on('error', reject)
      req.end()
    })
    assert.match(raw, /data: "epic line one\\nepic line two\\n"/)
    assert.match(raw, /event: end/)
  } finally {
    web.server.close()
    cleanup()
  }
})
