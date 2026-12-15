import assert from 'node:assert/strict'
import { test } from 'node:test'
import { analyzeRun, childSessionOf, renderMarkdown, sessionMetrics, startupFromLog } from '../bench/analyze.mjs'

const assistant = (agent, created, firstToken, completed, content = [], tokens = { input: 100, output: 10, cache: { read: 900 } }) => ({
  type: 'assistant', agent, model: { id: 'm' }, time: { created, firstToken, completed }, tokens, content,
})
const tool = (name, created, completed, state = {}) => ({ type: 'tool', name, time: { created, completed }, state: { status: 'completed', ...state } })

const parent = {
  info: { id: 'ses_parent', agent: 'factory', outcome: 'succeeded', time: { created: 1000, busy: 1500, idle: 9000 } },
  messages: [
    { type: 'user', text: 'fix it' },
    assistant('factory', 2000, 3000, 3200, [tool('read', 3100, 3150, { input: { filePath: 'src/a.js' } }), tool('subagent', 3200, 7000, { input: { agent: 'code', description: 'edit' }, metadata: { sessionID: 'ses_child' } })]),
    assistant('factory', 7000, 8000, 8500, [{ type: 'text', text: 'Fixed: getMonth was zero-based.' }]),
  ],
}
const child = {
  info: { id: 'ses_child', agent: 'code', time: { created: 3200, busy: 3300, idle: 6900 } },
  messages: [assistant('code', 3300, 4300, 4500, [tool('shell', 4400, 6000, { input: { command: 'node --test' } })])],
}

test('sessionMetrics splits model wait, generation, tools, and subagents', () => {
  const metrics = sessionMetrics(parent)
  assert.equal(metrics.steps.length, 2)
  assert.equal(metrics.waitMs, 2000)
  assert.equal(metrics.generateMs, 700)
  assert.equal(metrics.toolMs, 50)
  assert.equal(metrics.subagentMs, 3800)
  assert.equal(metrics.firstPromptTokens, 1000)
  assert.equal(metrics.tools[1].child, 'ses_child')
  assert.match(metrics.answer, /getMonth/)
})

test('childSessionOf falls back to the sessionID line in the tool output', () => {
  assert.equal(childSessionOf({ state: { content: [{ type: 'text', text: 'done\nsessionID: ses_abc' }] } }), 'ses_abc')
  assert.equal(childSessionOf({ state: {} }), undefined)
})

test('startupFromLog finds plugin loads and MCP connections relative to the start', () => {
  const log = [
    'timestamp=1970-01-01T00:00:01.000Z level=INFO message="cli starting"',
    'timestamp=1970-01-01T00:00:02.000Z level=INFO msg="loading plugin" id=github:x/y entrypoint=file:///z',
    'timestamp=1970-01-01T00:00:05.000Z level=INFO message="mcp connected" server=plane tools=47 http.span=1',
  ].join('\n')
  const startup = startupFromLog(log, 500)
  assert.equal(startup.processBootMs, 500)
  assert.deepEqual(startup.plugins, [{ id: 'github:x/y', atMs: 1500 }])
  assert.deepEqual(startup.mcp, [{ server: 'plane', tools: 47, atMs: 4500 }])
})

test('analyzeRun walks children, totals the tree, and flags overuse', () => {
  const report = analyzeRun({
    scenario: 'demo', agent: 'factory', startedAt: 0, endedAt: 10000, parentID: 'ses_parent',
    sessions: { ses_parent: parent, ses_child: child }, checks: [{ name: 'tests', ok: true }], expect: { maxSubagents: 0 },
  })
  assert.equal(report.passed, true)
  assert.equal(report.startupMs, 2000)
  assert.equal(report.totals.sessions, 2)
  assert.equal(report.totals.modelCalls, 3)
  assert.equal(report.toolCounts.shell, 1)
  assert.deepEqual(report.tree.map((node) => [node.depth, node.agent]), [[0, 'factory'], [1, 'code']])
  assert.ok(report.findings.some((finding) => /1 subagents; this task should need at most 0/.test(finding)))
  assert.equal(report.slowest[0].kind, 'subagent')
  assert.match(renderMarkdown([report]), /\| demo \| factory \| yes \| 10\.0s \| 2\.0s \| 3 \|/)
})

test('a missing child export is shown, not dropped', () => {
  const report = analyzeRun({ scenario: 'demo', agent: 'factory', startedAt: 0, endedAt: 1, parentID: 'ses_parent', sessions: { ses_parent: parent } })
  assert.deepEqual(report.tree[1], { depth: 1, agent: 'code', id: 'ses_child', missing: true, steps: undefined, busyMs: undefined, firstPromptTokens: undefined })
})

test('failed model calls mark the timing invalid', () => {
  const broken = { type: 'assistant', agent: 'factory', time: { created: 0, completed: 60000 }, error: { message: 'ECONNRESET' } }
  const report = analyzeRun({ scenario: 'demo', agent: 'factory', startedAt: 0, endedAt: 60000, parentID: 'p', sessions: { p: { info: { id: 'p', agent: 'factory' }, messages: [broken] } } })
  assert.ok(report.findings.some((finding) => /INVALID TIMING: 1 model calls failed and cost 60\.0s \(ECONNRESET\)/.test(finding)))
})
