import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { applyHostEvent, applyRunEvent, createActivityWriter, describeActivity, emptyActivity, mergeActivity, readActivityFile } from '../dist/core/activity.js'
import { parseRunner } from '../dist/core/config.js'
import { runHealth } from '../dist/core/monitor.js'
import { PHASE_AGENTS, spawnRunner } from '../dist/core/runner.js'
import { watchRunActivity } from '../dist/opencode/activity.js'

const RUN = 'run-20261219000000-abcdef'
const at = new Date('2026-12-19T10:00:00Z')
const tool = (tool, status, callID, extra = {}) => ({ type: 'tool_use', sessionID: 'ses_a', part: { type: 'tool', tool, callID, state: { status, input: { command: 'npm test' }, ...extra } } })

function repo() {
  const dir = mkdtempSync(join(tmpdir(), 'factory-activity-'))
  execFileSync('git', ['init', '-q'], { cwd: dir })
  return dir
}

test('the run stream becomes steps, tool calls, cost, and the latest tool', () => {
  const activity = emptyActivity(RUN, at)
  applyRunEvent(activity, tool('shell', 'running', 'c1'), at)
  applyRunEvent(activity, tool('shell', 'completed', 'c1'), at)
  assert.equal(applyRunEvent(activity, tool('write', 'error', 'c2', { error: 'denied' }), at), true, 'a failed tool writes at once')
  applyRunEvent(activity, { type: 'text', part: { text: 'Looking at the cart.\nFound the bug.' } }, at)
  applyRunEvent(activity, { type: 'step_finish', part: { cost: 0.012, tokens: { input: 100, output: 20, reasoning: 5, cache: { read: 50, write: 0 } } } }, at)
  applyRunEvent(activity, { type: 'step_finish', part: { cost: 0.003, tokens: { input: 10, output: 2 } } }, at)
  assert.equal(activity.session, 'ses_a')
  assert.equal(activity.tools, 2, 'a call seen running then completed counts once')
  assert.equal(activity.toolErrors, 1)
  assert.equal(activity.steps, 2)
  assert.ok(Math.abs(activity.cost - 0.015) < 1e-9)
  assert.deepEqual(activity.tokens, { input: 110, output: 22, reasoning: 5, cacheRead: 50, cacheWrite: 0 })
  assert.equal(activity.text, 'Found the bug.')
  assert.equal(activity.tool.name, 'write')
  assert.match(describeActivity(activity), /write npm test \[error\] · 2 steps, 2 tool calls, 1 failed, \$0\.01/)
})

test('host events mark retries, blocked permissions, compaction, cost, and the end', () => {
  const activity = emptyActivity(RUN, at)
  assert.equal(applyHostEvent(activity, { type: 'session.retry.scheduled', data: { sessionID: 'ses_h', attempt: 2, at: at.getTime() + 30000, error: { type: 'api', message: 'rate limited' } } }, at), true)
  assert.equal(activity.state, 'retrying')
  assert.deepEqual(activity.retry, { attempt: 2, message: 'rate limited', next: '2026-12-19T10:00:30.000Z' })
  assert.match(describeActivity(activity, at), /retrying \(attempt 2, next in 30s\): rate limited/)
  applyHostEvent(activity, { type: 'session.step.ended', data: { sessionID: 'ses_h' } }, at)
  assert.equal(activity.state, 'working')
  assert.equal(activity.retry, undefined)
  applyHostEvent(activity, { type: 'permission.asked', data: { sessionID: 'ses_h', action: 'edit', resources: ['src/a.ts'] } }, at)
  assert.equal(activity.state, 'blocked')
  assert.match(describeActivity(activity), /blocked on permission edit \(src\/a\.ts\)/)
  applyHostEvent(activity, { type: 'permission.replied', data: { sessionID: 'ses_h', reply: 'reject' } }, at)
  assert.equal(activity.state, 'working')
  assert.equal(activity.permission, undefined)
  applyHostEvent(activity, { type: 'session.status', data: { sessionID: 'ses_h', status: { type: 'retry', attempt: 1, message: 'overloaded', next: at.getTime() } } }, at)
  assert.equal(activity.state, 'retrying')
  applyHostEvent(activity, { type: 'session.status', data: { sessionID: 'ses_h', status: { type: 'busy' } } }, at)
  assert.equal(activity.state, 'working')
  applyHostEvent(activity, { type: 'session.usage.updated', data: { sessionID: 'ses_h', cost: 0.42, tokens: { input: 1, output: 2, reasoning: 0, cache: { read: 3, write: 4 } } } }, at)
  assert.equal(activity.cost, 0.42)
  assert.equal(activity.tokens.cacheWrite, 4)
  applyHostEvent(activity, { type: 'session.execution.failed', data: { sessionID: 'ses_h', error: { type: 'x', message: 'provider down' } } }, at)
  assert.equal(activity.state, 'failed')
  assert.equal(activity.error, 'provider down')
  assert.equal(applyHostEvent(activity, { type: 'session.text.delta', data: {} }, at), false, 'other events are ignored')
})

test('the merged view takes state and cost from the host, tools from the stream', () => {
  const runner = { ...emptyActivity(RUN, at), steps: 3, tools: 4, tool: { name: 'shell', status: 'running', at: at.toISOString() }, cost: 0.01 }
  const host = { ...emptyActivity(RUN, new Date(at.getTime() + 5000)), state: 'blocked', permission: { action: 'edit', resources: [], at: at.toISOString() }, cost: 0.05 }
  const merged = mergeActivity(runner, host)
  assert.equal(merged.state, 'blocked')
  assert.equal(merged.cost, 0.05)
  assert.equal(merged.tools, 4)
  assert.equal(merged.tool.name, 'shell')
  assert.equal(merged.updatedAt, host.updatedAt)
  assert.equal(mergeActivity(undefined, host), host)
  assert.equal(mergeActivity(runner, undefined), runner)
})

test('the activity writer holds back routine changes but writes urgent ones at once', () => {
  const dir = mkdtempSync(join(tmpdir(), 'factory-activity-writer-'))
  try {
    let clock = at.getTime()
    const path = join(dir, 'a.json')
    const writer = createActivityWriter(path, RUN, { now: () => new Date(clock), intervalMs: 60000 })
    assert.equal(readActivityFile(path).steps, 0, 'the file exists from the start')
    writer.update((activity) => {
      activity.steps = 5
    })
    assert.equal(readActivityFile(path).steps, 0, 'a routine change waits out the interval')
    writer.update((activity) => {
      activity.state = 'blocked'
      return true
    })
    assert.equal(readActivityFile(path).state, 'blocked')
    assert.equal(readActivityFile(path).steps, 5)
    clock += 1000
    writer.update((activity) => {
      activity.steps = 6
    })
    writer.flush()
    assert.equal(readActivityFile(path).steps, 6, 'flush writes what was held back')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('spawnRunner keeps the live activity file and returns the totals', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'factory-activity-spawn-'))
  try {
    const script = join(dir, 'fake-opencode.mjs')
    const lines = [
      { type: 'tool_use', sessionID: 'ses_s', part: { tool: 'read', callID: 'c1', state: { status: 'completed', input: { path: 'a.ts' } } } },
      { type: 'step_finish', sessionID: 'ses_s', part: { cost: 0.25, tokens: { input: 7, output: 1 } } },
    ]
    writeFileSync(script, lines.map((line) => `console.log(${JSON.stringify(JSON.stringify(line))})`).join('\n'))
    const runner = { ...parseRunner('opencode'), command: [process.execPath, script] }
    const activityPath = join(dir, `${RUN}.activity.json`)
    const result = await spawnRunner(runner, {
      prompt: 'p', promptFile: join(dir, 'p.md'), issue: 'app-a1', phase: 'review', directory: dir, agent: PHASE_AGENTS.review,
      env: process.env, timeoutSeconds: 30, logPath: join(dir, 'run.log'), eventsPath: join(dir, 'run.events.jsonl'), activity: { path: activityPath, run: RUN },
    })
    assert.equal(result.activity.cost, 0.25)
    assert.equal(result.activity.tools, 1)
    const saved = readActivityFile(activityPath)
    assert.equal(saved.steps, 1)
    assert.equal(saved.session, 'ses_s')
    assert.equal(saved.tool.detail, 'a.ts')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('the plugin watches host events only inside a run and writes the host activity file', async () => {
  const dir = repo()
  try {
    const events = [
      { type: 'session.execution.started', data: { sessionID: 'ses_p' }, location: { directory: dir } },
      { type: 'permission.asked', data: { sessionID: 'ses_p', action: 'bash', resources: ['rm -rf /'] } },
    ]
    let asked
    const ctx = {
      event: {
        async *subscribe(options) {
          asked = options
          for (const event of events) yield event
        },
      },
    }
    assert.equal(watchRunActivity(ctx, { env: {} }), undefined, 'no watcher outside a run')
    assert.equal(watchRunActivity(ctx, { env: { FACTORY_RUN: '../../etc' } }), undefined, 'a malformed run ID is refused')
    assert.equal(watchRunActivity({}, { env: { FACTORY_RUN: RUN } }), undefined, 'no watcher on a host without events')
    const stop = watchRunActivity(ctx, { env: { FACTORY_RUN: RUN }, cwd: '/nowhere' })
    await new Promise((resolve) => setTimeout(resolve, 50))
    await stop()
    assert.ok(asked.types.includes('permission.asked'))
    const saved = readActivityFile(join(dir, '.git', 'factory', 'runs', `${RUN}.host.json`))
    assert.equal(saved.state, 'blocked')
    assert.equal(saved.permission.action, 'bash')
    assert.equal(saved.session, 'ses_p')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('run health reads activity: a blocked run is stuck at once, a retrying one is not', () => {
  const dir = repo()
  try {
    const runs = join(dir, '.git', 'factory', 'runs')
    mkdirSync(runs, { recursive: true })
    const startedAt = new Date(Date.now() - 1800_000).toISOString()
    const log = join(runs, `${RUN}.log`)
    writeFileSync(log, '')
    writeFileSync(join(runs, 'app-a1.active.json'), JSON.stringify({ id: RUN, issue: 'app-a1', phase: 'building', startedAt, log, workdir: dir, pid: process.pid }))
    const config = { phaseTimeoutSeconds: 7200, stuckMinutes: 20 }
    const now = () => new Date(Date.now() + 60_000)
    const host = (activity) => writeFileSync(join(runs, `${RUN}.host.json`), JSON.stringify({ ...emptyActivity(RUN, new Date()), ...activity }))

    host({ state: 'blocked', permission: { action: 'edit', resources: ['src/a.ts'], at: at.toISOString() } })
    let [run] = runHealth(dir, { config, now })
    assert.match(run.stuck, /waiting on permission edit/)
    assert.equal(run.activity.state, 'blocked')

    // An old heartbeat would be "no output" stuck, but a provider retry is waiting, not stuck.
    host({ state: 'retrying', retry: { attempt: 4, message: 'rate limited' }, updatedAt: new Date(Date.now() - 3600_000).toISOString() })
    ;[run] = runHealth(dir, { config, now: () => new Date(Date.now() + 3600_000) })
    assert.equal(run.stuck, undefined)

    rmSync(join(runs, `${RUN}.host.json`))
    ;[run] = runHealth(dir, { config, now: () => new Date(Date.now() + 3600_000) })
    assert.match(run.stuck, /no output for/, 'without activity the old rule still holds')
    assert.equal(run.activity, undefined)
    assert.ok(!existsSync(join(runs, `${RUN}.activity.json`)))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('activity files are read defensively', () => {
  const dir = mkdtempSync(join(tmpdir(), 'factory-activity-read-'))
  try {
    writeFileSync(join(dir, 'bad.json'), '{ not json')
    writeFileSync(join(dir, 'wrong.json'), JSON.stringify({ hello: 1 }))
    assert.equal(readActivityFile(join(dir, 'bad.json')), undefined)
    assert.equal(readActivityFile(join(dir, 'wrong.json')), undefined)
    assert.equal(readActivityFile(join(dir, 'missing.json')), undefined)
    assert.equal(readFileSync(join(dir, 'bad.json'), 'utf8'), '{ not json')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('the board shows what each run is doing and what it cost', async () => {
  const { renderBoard } = await import('../dist/core/web-views.js')
  const ctx = { token: 't', nonce: 'n', path: '/' }
  const board = { columns: { triage: [], planning: [], building: [], review: [], done: [], canceled: [], intake: [] }, approvals: [], problems: [], runs: [] }
  const base = { id: RUN, issue: 'app-a1', phase: 'building', startedAt: at.toISOString(), log: '/x.log', workdir: '/repo', pid: 1, idleSeconds: 5, elapsedSeconds: 120 }
  const blocked = { ...emptyActivity(RUN, at), state: 'blocked', permission: { action: 'edit', resources: ['<src>'], at: at.toISOString() }, cost: 0.5 }
  const html = renderBoard(ctx, board, [], [{ ...base, stuck: 'waiting on permission edit, which nobody can answer in a headless run', activity: blocked }])
  assert.match(html, /badge stuck">blocked</)
  assert.match(html, /blocked on permission edit \(&lt;src&gt;\)/, 'activity text is escaped')
  assert.match(html, /\$0\.50/)
  const plain = renderBoard(ctx, board, [], [{ ...base, stuck: undefined, activity: undefined }])
  assert.match(plain, /badge running">running</)
})
