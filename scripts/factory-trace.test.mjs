import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { MAX_SPANS, PREVIEW_CHARS, buildTrace, readRunTrace } from '../dist/core/trace.js'

const RUN = 'run-20261219000000-abcdef'
const T0 = 1797705547000
const usage = { input: 100, output: 20, reasoning: 5, cache: { read: 7, write: 1 } }

// A short recorded run: two steps, a finished tool call (seen twice, running then done), a failing call, and an error.
const recorded = [
  { type: 'step_start', timestamp: T0, sessionID: 'ses_1', part: { type: 'step-start' } },
  { type: 'tool_use', timestamp: T0 + 100, sessionID: 'ses_1', part: { id: 'call_a', tool: 'read', state: { status: 'running', input: { path: '/x/plan.md' }, time: { start: T0 + 50 } } } },
  { type: 'tool_use', timestamp: T0 + 900, sessionID: 'ses_1', part: { id: 'call_a', tool: 'read', state: { status: 'completed', input: { path: '/x/plan.md' }, output: 'Read file /x/plan.md', time: { start: T0 + 50, end: T0 + 900 } } } },
  { type: 'step_finish', timestamp: T0 + 1000, sessionID: 'ses_1', part: { reason: 'tool-calls', cost: 0.01, tokens: usage } },
  { type: 'step_start', timestamp: T0 + 1100, sessionID: 'ses_1', part: {} },
  { type: 'tool_use', timestamp: T0 + 1500, sessionID: 'ses_1', part: { id: 'call_b', tool: 'bash', state: { status: 'error', input: { command: 'npm test' }, error: 'exit 1', time: { start: T0 + 1200, end: T0 + 1500 } } } },
  { type: 'step_finish', timestamp: T0 + 1600, sessionID: 'ses_1', part: { reason: 'stop', cost: 0.02, tokens: usage } },
  { type: 'error', timestamp: T0 + 1700, sessionID: 'ses_1', error: { name: 'ProviderError', data: { message: 'rate limited' } } },
  'not an event',
  { type: 'text', timestamp: T0 + 1800, part: { text: 'ignored' } },
]

test('buildTrace turns a recorded events file into spans with times, tokens, and cost', () => {
  const trace = buildTrace(RUN, recorded)
  assert.equal(trace.run, RUN)
  assert.equal(trace.session, 'ses_1')
  assert.equal(trace.truncated, false)
  assert.deepEqual(trace.spans.map((span) => [span.kind, span.name, span.status]), [
    ['step', 'step 1', 'ok'],
    ['tool', 'read', 'ok'],
    ['step', 'step 2', 'ok'],
    ['tool', 'bash', 'error'],
    ['error', 'ProviderError', 'error'],
  ])
  const [step1, read, step2, bash, error] = trace.spans
  assert.equal(step1.start, new Date(T0).toISOString())
  assert.equal(step1.durationMs, 1000)
  assert.equal(step1.cost, 0.01)
  assert.deepEqual(step1.tokens, { input: 100, output: 20, reasoning: 5, cacheRead: 7, cacheWrite: 1 })
  assert.equal(read.parent, step1.id)
  assert.equal(read.durationMs, 850, 'the last copy of a repeated call wins, with its own start and end')
  assert.equal(read.input, '{"path":"/x/plan.md"}')
  assert.equal(read.output, 'Read file /x/plan.md')
  assert.equal(bash.parent, step2.id)
  assert.equal(bash.output, 'exit 1')
  assert.equal(error.output, 'rate limited')
  assert.equal(trace.spans.filter((span) => span.kind === 'tool').length, 2)
})

test('a step with no finish is running, and a tool with no end is running', () => {
  const trace = buildTrace(RUN, [
    { type: 'step_start', timestamp: T0 },
    { type: 'tool_use', timestamp: T0 + 10, part: { id: 'c', tool: 'bash', state: { status: 'running', input: { command: 'sleep 9' } } } },
  ])
  assert.deepEqual(trace.spans.map((span) => span.status), ['running', 'running'])
  assert.equal(trace.spans[0].end, undefined)
  assert.equal(trace.spans[1].durationMs, undefined)
})

test('the span count and the previews are capped, and control characters are dropped', () => {
  const many = Array.from({ length: MAX_SPANS + 50 }, (_, n) => ({ type: 'tool_use', timestamp: T0 + n, part: { id: `c${n}`, tool: 'read', state: { status: 'completed', output: 'x'.repeat(5000) + '\u0007\u001b[31m' } } }))
  const trace = buildTrace(RUN, many)
  assert.equal(trace.spans.length, MAX_SPANS)
  assert.equal(trace.total, MAX_SPANS + 50)
  assert.equal(trace.truncated, true)
  const output = trace.spans[0].output
  assert.ok(output.length <= PREVIEW_CHARS + 1)
  assert.ok(!/[\u0007\u001b]/.test(output))
})

test('the run activity adds a current permission wait and a provider retry', () => {
  const trace = buildTrace(RUN, [], {
    run: RUN,
    updatedAt: '2026-12-19T10:00:30.000Z',
    state: 'blocked',
    steps: 0,
    tools: 0,
    toolErrors: 0,
    permission: { action: 'bash', resources: ['rm -rf /tmp/x'], at: '2026-12-19T10:00:00.000Z' },
    retry: { attempt: 2, message: 'overloaded', next: '2026-12-19T10:01:00.000Z' },
  })
  const [permission, retry] = trace.spans
  assert.deepEqual([permission.kind, permission.name, permission.status, permission.input], ['permission', 'bash', 'waiting', 'rm -rf /tmp/x'])
  assert.deepEqual([retry.kind, retry.name, retry.status, retry.output, retry.durationMs], ['retry', 'retry 2', 'waiting', 'overloaded', 29_500 + 500])
})

test('readRunTrace reads the events file, and answers undefined for an unknown run', () => {
  const dir = mkdtempSync(join(tmpdir(), 'factory-trace-'))
  try {
    execFileSync('git', ['init', '-q', dir])
    const runs = join(dir, '.git', 'factory', 'runs')
    mkdirSync(runs, { recursive: true })
    writeFileSync(join(runs, `${RUN}.events.jsonl`), recorded.filter((line) => typeof line !== 'string').map((line) => JSON.stringify(line)).join('\n') + '\ngarbage {\n')
    const trace = readRunTrace(dir, RUN)
    assert.equal(trace.spans.length, 5)
    assert.equal(readRunTrace(dir, 'run-20261219000000-ffffff'), undefined)
    assert.equal(readRunTrace(dir, 'not-a-run'), undefined)
    // A run with only a log (a command runner) has an empty trace.
    writeFileSync(join(runs, 'run-20261219000001-abcdef.log'), 'hi\n')
    assert.deepEqual(readRunTrace(dir, 'run-20261219000001-abcdef').spans, [])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
