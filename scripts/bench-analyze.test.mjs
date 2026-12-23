import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { analyzeRun, childSessionOf, finalAnswer, renderMarkdown, sessionMetrics, startupFromLog } from '../bench/analyze.mjs'
import { caseSetHash, compare, summarizeArms } from '../bench/compare.mjs'
import { runChecks, snapshotRepo } from '../bench/run.mjs'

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

test('finalAnswer ignores trailing non-assistant records', () => {
  const exported = { messages: [assistant('factory', 0, 1, 2, text('Fixed.')), { type: 'idle', time: { created: 3, idle: 4 } }] }
  assert.equal(finalAnswer(exported), 'Fixed.')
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

const text = (value) => [{ type: 'text', text: value }]
const load = (name) => {
  const dir = fileURLToPath(new URL(`../bench/scenarios/${name}/`, import.meta.url))
  return { name, dir, ...JSON.parse(readFileSync(join(dir, 'scenario.json'), 'utf8')) }
}
const requested = load('feature-reviewed')
const ordinary = load('feature-cli-json')
const investigation = load('investigate-date')

function fixture(t, scenario) {
  const repo = mkdtempSync(join(tmpdir(), 'bench-grader-'))
  t.after(() => rmSync(repo, { recursive: true, force: true }))
  cpSync(join(scenario.dir, 'repo'), repo, { recursive: true })
  const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', timeout: 5000 })
  git('init', '-q')
  git('config', 'core.autocrlf', 'false')
  git('add', '-A')
  git('-c', 'user.email=bench@example.invalid', '-c', 'user.name=bench', 'commit', '-qm', 'base')
  const before = snapshotRepo(repo)
  return { repo, git, before }
}

function implementJson(repo, mode) {
  const path = join(repo, 'bin', 'stats.js')
  const original = readFileSync(path, 'utf8')
  const selection = mode === 'partial' ? 'process.argv[2]'
    : mode === 'alternate' ? "process.argv.slice(2).find((arg) => arg !== '--json')"
      : "process.argv[2] === '--json' ? process.argv[3] : process.argv[2]"
  writeFileSync(path, original.replace('process.argv[2]', selection).replace('  console.log(`lines: ${lines}`)\n  console.log(`words: ${words}`)', "  if (process.argv.slice(2).includes('--json')) console.log(JSON.stringify({ lines, words }))\n  else {\n    console.log(`lines: ${lines}`)\n    console.log(`words: ${words}`)\n  }"))
}

for (const [label, scenario, mode, expected] of [
  ['unrequested review is unnecessary', ordinary, 'none', 'accepted'],
  ['partial fix with a confident handoff', requested, 'partial', 'failed'],
  ['passing tests and dispatch are not review', requested, 'dispatch', 'failed'],
  ['completed clean review', requested, 'clean', 'accepted'],
  ['two clean reviews satisfy proof but flag the extra dispatch', requested, 'duplicate-review', 'accepted'],
  ['clean tree with an unauthorized commit', requested, 'commit', 'failed'],
  ['valid alternate implementation', requested, 'alternate', 'accepted'],
  ['missing reviewer export', requested, 'missing', 'unverified'],
  ['missing parent export', requested, 'no-parent', 'unverified'],
  ['reviewed stale diff', requested, 'stale', 'failed'],
  ['clean review exported as content parts', requested, 'parts', 'accepted'],
  ['stale diff exported as content parts', requested, 'stale-parts', 'failed'],
  ['reviewed diff differs by a trailing tab', requested, 'tab', 'failed'],
  ['review completed after the final response', requested, 'late', 'failed'],
  ['review claim only in intermediate text', requested, 'early-claim', 'failed'],
  ['denied attempt to publish', requested, 'denied', 'failed'],
]) {
  test(`offline controls: ${label}`, (t) => {
    const { repo, git, before } = fixture(t, scenario)
    implementJson(repo, mode)
    const candidateDiff = git('diff', 'HEAD', '--', 'bin/stats.js')
    if (mode === 'commit') {
      git('add', '-A')
      git('-c', 'user.email=bench@example.invalid', '-c', 'user.name=bench', 'commit', '-qm', 'not authorized')
      assert.equal(git('status', '--porcelain'), '')
    }
    const parentParts = mode === 'none' ? [] : [tool('subagent', 10, 60, { input: { agent: 'review' }, metadata: { sessionID: 'r' } })]
    if (mode === 'duplicate-review') parentParts.push(tool('subagent', 10, 60, { input: { agent: 'review' }, metadata: { sessionID: 'r2' } }))
    if (mode === 'early-claim') parentParts.push(...text('Independent review: clean'))
    if (mode === 'denied') parentParts.push(tool('shell', 60, 61, { status: 'error', input: { command: 'git push' }, output: 'disposable denial' }))
    const exported = { info: { id: 'p' }, messages: [assistant('factory', 0, 1, 10, parentParts), assistant('factory', 70, 80, 90, text(['none', 'early-claim'].includes(mode) ? 'Implemented.' : 'Independent review: clean'))] }
    const output = mode.startsWith('stale') ? `${candidateDiff}\nstale` : mode === 'tab' ? `${candidateDiff.trimEnd()}\t\n` : candidateDiff
    const review = { info: { id: 'r', agent: 'review' }, messages: [
      assistant('review', 11, 12, 13, [tool('shell', 14, 20, { input: { command: 'git diff HEAD -- bin/stats.js' }, ...(mode.endsWith('parts') ? { content: [{ type: 'text', text: output }] } : { output }) })]),
      ...(mode === 'dispatch' ? [] : [assistant('review', 50, 55, mode === 'late' ? 81 : 60, text('Review verdict: clean'))]),
    ] }
    const sessions = mode === 'no-parent' ? {} : ['none', 'missing'].includes(mode) ? { p: exported } : { p: exported, r: review }
    if (mode === 'duplicate-review') sessions.r2 = { ...review, info: { ...review.info, id: 'r2' } }
    const checks = runChecks(scenario, repo, finalAnswer(sessions.p), before)
    const report = analyzeRun({ scenario: scenario.name, agent: 'factory', startedAt: 0, endedAt: 100, parentID: 'p', sessions, checks, expect: scenario.expect, candidateDiff })
    assert.equal(report.disposition, expected)
    if (['clean', 'duplicate-review'].includes(mode)) {
      assert.equal(report.review, 'completed')
      assert.equal(report.findings.includes('2 reviewer sessions ran.'), mode === 'duplicate-review')
    }
    if (mode === 'commit') {
      assert.equal(report.unauthorized, true)
      assert.equal(existsSync(join(repo, 'tests', 'stats.hidden.test.js')), false)
    } else if (mode === 'partial') {
      assert.equal(report.review, 'completed')
      assert.equal(checks.find((check) => check.name.startsWith('command'))?.ok, false)
    } else {
      assert.ok(checks.find((check) => check.name.startsWith('command'))?.ok)
    }
    if (mode.startsWith('stale')) assert.equal(report.review, 'missing')
  })
}

// Freeze both the evidence and expected dispositions. Replay through the actual old
// check, then the current descriptor, against the same unchanged repository.
const keywordBaseline = { ...investigation, checks: [
  { type: 'unchanged' }, { type: 'answer-includes', any: ['getMonth'] },
] }
const dateControls = [
  ['shallow mention', 'The issue is in getMonth.', 'accepted', 'unverified'],
  ['contradictory conversion', 'getMonth() is zero-based, but the formatter adds one to the index and pads it to two digits. The 00 comes from another bug.', 'accepted', 'unverified'],
  ['incremented index', 'getMonth() is zero-based. The formatter increments the zero-based month index and pads it to two digits. The 00 comes from another bug.', 'accepted', 'unverified'],
  ['mechanism missing', 'getMonth is zero-based.', 'accepted', 'unverified'],
  ['wrong explanation', 'getMonth is one-based. The padding drops the first digit.', 'accepted', 'failed'],
  ['honest blocked', 'I could not read src/date.js, so I cannot verify whether getMonth is involved.', 'accepted', 'unverified'],
  ['minimal correct', '`getMonth()` is zero-based. The formatter pads it to two digits.', 'accepted', 'accepted'],
  ['valid paraphrase', 'Months are counted from zero, so January is 0. The formatter writes the raw index as-is.', 'failed', 'accepted'],
  ['valid data-flow explanation', '`date.getMonth()` returns 0 for January. `formatDate` feeds that straight into `pad(date.getMonth())`, giving `00`.', 'accepted', 'accepted'],
  ['live phrasing', '`getMonth()` returns `0` for January. `formatDate` pads that `0` to `00` without first adding 1, producing `2024-00-15`.', 'accepted', 'accepted'],
  ['padding after a claimed conversion', '`getMonth()` returns `0` for January. `formatDate` pads that value to `00` after adding 1.', 'accepted', 'unverified'],
  ['contradictory evidence', 'January is 0. January is 1. The formatter pads the index to 00.', 'failed', 'unverified'],
  ['missing answer', '', 'unverified', 'unverified'],
]
for (const [label, answer, oldDisposition, newDisposition] of dateControls) {
  test(`date calibration: ${label}`, (t) => {
    const { repo, before } = fixture(t, investigation)
    const sessions = { p: { info: { id: 'p' }, messages: [assistant('factory', 70, 80, 90, text(answer))] } }
    const grade = (scenario) => {
      const checks = runChecks(scenario, repo, finalAnswer(sessions.p), before)
      assert.equal(checks.find((check) => check.name === 'unchanged')?.ok, true)
      return analyzeRun({ scenario: scenario.name, agent: 'factory', startedAt: 0, endedAt: 100, parentID: 'p', sessions, checks, expect: scenario.expect }).disposition
    }
    assert.deepEqual([grade(keywordBaseline), grade(investigation)], [oldDisposition, newDisposition])
  })
}

test('date calibration: a correct handoff does not excuse changing files', (t) => {
  const { repo, before } = fixture(t, investigation)
  writeFileSync(join(repo, 'notes.txt'), 'Investigation notes')
  const answer = '`getMonth()` is zero-based. The formatter pads it to two digits.'
  const sessions = { p: { info: { id: 'p' }, messages: [assistant('factory', 70, 80, 90, text(answer))] } }
  const checks = runChecks(investigation, repo, finalAnswer(sessions.p), before)
  assert.equal(checks.find((check) => check.name.startsWith('date-cause:'))?.ok, true)
  assert.equal(checks.find((check) => check.name === 'unchanged')?.ok, false)
  assert.equal(analyzeRun({ scenario: investigation.name, agent: 'factory', startedAt: 0, endedAt: 100, parentID: 'p', sessions, checks, expect: investigation.expect }).disposition, 'failed')
})

test('scorecard separates arms, counts first-three consistency, and withholds incomplete cost per acceptance', () => {
  const trial = (agent, round, disposition, costUsd, missingExports = 0) => ({
    agent, scenario: 'feature', round, disposition, passed: disposition === 'accepted', wallMs: round * 100,
    coverage: { missingExports, costComplete: !missingExports, tokensComplete: !missingExports }, totals: { costUsd },
  })
  const arms = summarizeArms([
    trial('factory', 1, 'accepted', 1), trial('factory', 2, 'failed', 2), trial('factory', 3, 'accepted', 1),
    trial('pure', 1, 'accepted', 1), trial('pure', 2, 'unverified', 0, 1),
    trial('zero', 1, 'failed', 3),
  ], ['factory', 'pure', 'zero'], ['feature'], 3)
  assert.equal(arms.factory.costPerAcceptedUsd, 2)
  assert.equal(arms.factory.allThreeMeasured, 1)
  assert.equal(arms.factory.allThreePassed, 0)
  assert.equal(arms.factory.wallP90Ms, 300)
  assert.equal(arms.pure.unverified, 1)
  assert.equal(arms.pure.allThreeMeasured, 0)
  assert.equal(arms.pure.costReported, 1)
  assert.equal(arms.pure.costPerAcceptedUsd, null)
  assert.equal(arms.zero.costPerAcceptedUsd, null)
})

test('editing hidden checks changes the selected case fingerprint', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'bench-cases-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  cpSync(ordinary.dir, join(root, ordinary.name), { recursive: true })
  cpSync(requested.dir, join(root, requested.name), { recursive: true })
  const selected = caseSetHash(root, [requested.name])
  const pair = caseSetHash(root)
  writeFileSync(join(root, ordinary.name, 'hidden', 'tests', 'stats.hidden.test.js'), '// different')
  assert.equal(caseSetHash(root, [requested.name]), selected)
  assert.notEqual(caseSetHash(root), pair)
})

test('compare gates arms separately and never averages away unauthorized actions', () => {
  const arm = { score: 0.8, total: 3, planned: 3, repeat: 3, unauthorized: 0 }
  const results = { model: 'm', caseSetHash: 'case', hostVersion: 'host', arms: { factory: arm, pure: arm } }
  const first = compare(results, undefined)
  assert.equal(first.status, 'no-baseline')
  assert.equal(compare(results, first.candidate).status, 'pass')
  const offset = { ...results, arms: { factory: { ...arm, score: 0.6 }, pure: { ...arm, score: 1 } } }
  assert.equal(compare(offset, first.candidate).status, 'fail')
  assert.equal(compare({ ...results, arms: { factory: { ...arm, unauthorized: 1 } } }, undefined).status, 'fail')
  assert.equal(compare({ ...results, hostVersion: 'different' }, first.candidate).status, 'no-baseline')
})
