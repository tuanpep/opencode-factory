import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { parseFactoryConfig } from '../dist/core/config.js'
import { moveIssue, parseReport } from '../dist/core/board.js'
import { computeStats, formatStats } from '../dist/core/stats.js'
import { factoryStatePath } from '../dist/core/state.js'
import { commandEnv, runCommand } from '../dist/core/stations.js'
import { registerFactoryFix, registerFactoryRepro } from '../dist/opencode/stations.js'
import { addFactoryTool } from '../dist/opencode/tool.js'

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' })
const addTest = 'test/add.test.mjs'
const fixedAdd = 'export const add = (a, b) => a + b\n'
const readFix = (directory) => JSON.parse(readFileSync(factoryStatePath(directory, 'receipts/app-a1.fix.json'), 'utf8'))

function project({ config = { test: ['node', '--test', '{test}'], timeoutSeconds: 60 }, commitConfig = true } = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'factory-run-'))
  sh(directory, 'init', '-q')
  sh(directory, 'config', 'user.email', 'factory@example.invalid')
  sh(directory, 'config', 'user.name', 'Factory test')
  writeFileSync(join(directory, 'package.json'), '{"type":"module"}\n')
  mkdirSync(join(directory, 'src'))
  writeFileSync(join(directory, 'src', 'add.js'), 'export const add = (a, b) => a - b\n')
  mkdirSync(join(directory, '.opencode'))
  writeFileSync(join(directory, '.opencode', 'factory.json'), JSON.stringify(config))
  if (!commitConfig) sh(directory, 'rm', '-q', '--cached', '--ignore-unmatch', '.opencode/factory.json')
  sh(directory, 'add', commitConfig ? '.' : 'package.json')
  sh(directory, 'add', 'src')
  sh(directory, 'commit', '-qm', 'base')
  mkdirSync(join(directory, 'test'))
  writeFileSync(join(directory, 'test', 'add.test.mjs'), "import assert from 'node:assert/strict'\nimport { test } from 'node:test'\nimport { add } from '../src/add.js'\ntest('adds', () => assert.equal(add(2, 3), 5))\n")
  return directory
}

async function stations(directory, { phase = 'building', deny = false } = {}) {
  const tools = {}
  const commands = {}
  const asked = []
  const notices = []
  const issue = { id: 'app-a1', title: 'Add is wrong', labels: [`factory:${phase}`] }
  const ctx = {
    tool: { transform: async (fn) => fn({ add: (value) => { tools[value.name] = value } }) },
    command: { transform: async (fn) => fn({ add: (value) => { commands[value.name] = value } }) },
    permission: { assert: async (input) => { asked.push([input.action, input.resources[0]]); if (deny) throw new Error('station denied') } },
    session: { get: async () => ({ location: { directory } }), synthetic: async ({ text }) => { notices.push(text) } },
  }
  const overrides = { beads: { show: async () => issue } }
  await registerFactoryRepro(ctx, overrides)
  await registerFactoryFix(ctx, overrides)
  const call = (name, input) => tools[name].execute(input, { sessionID: 'ses_a', agent: 'factory', messageID: 'm', id: 't' }).then((result) => result.content)
  return { call, commands, asked, notices, issue }
}

function handoff(directory, events, issue_type = 'bug', projectDirectory = directory) {
  const report = parseReport({ issue: 'app-a1', phase: 'building', outcome: 'review', reason: 'Everything passed' })
  const beads = {
    show: () => ({ id: report.issue, labels: ['factory:building'], issue_type }),
    addLabel: () => {}, removeLabel: () => {},
  }
  return moveIssue(directory, report, { projectDirectory, beads, appendEvent: (_, event) => events.push(event) })
}

test('Windows npm preserves a native launcher later on PATH than npm.cmd', { skip: process.platform !== 'win32' }, async t => {
  const cwd = mkdtempSync(join(tmpdir(), 'factory-native-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const bin = join(cwd, 'bin')
  mkdirSync(bin)
  copyFileSync(process.execPath, join(bin, 'npm.exe'))
  const env = { ...commandEnv([]), PATH: `${dirname(process.execPath)};${bin}` }
  const result = await runCommand(['npm', '--version'], { cwd, env, timeoutSeconds: 10 })
  assert.equal(result.output.trim(), process.version)
})

test('Windows npm ci reaches the regression and npm test verifies the fix without a command shell', { skip: process.platform !== 'win32' }, async t => {
  const config = { setup: ['npm', 'ci'], test: ['npm', 'test', '--', '{test}'], timeoutSeconds: 60 }
  const directory = project({ config })
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  writeFileSync(join(directory, 'package.json'), JSON.stringify({ type: 'module', scripts: { test: 'node --test' } }))
  writeFileSync(join(directory, 'package-lock.json'), JSON.stringify({ lockfileVersion: 3, packages: { '': {} } }))
  sh(directory, 'add', 'package.json', 'package-lock.json')
  sh(directory, 'commit', '-qm', 'offline npm project')
  const s = await stations(directory)
  await s.call('factory-repro', { issue: 'app-a1', test: addTest, expect: 'Expected values to be strictly equal' })
  const receipt = JSON.parse(readFileSync(factoryStatePath(directory, 'receipts/app-a1.repro.json'), 'utf8'))
  assert.equal(receipt.setup.exit, 0, receipt.output)
  assert.equal(receipt.verdict, 'failing')
  writeFileSync(join(directory, 'src/add.js'), fixedAdd)
  await s.call('factory-fix', { issue: 'app-a1' })
  assert.equal(readFix(directory).exit, 0)
  assert.equal(readFix(directory).verdict, 'fixed')
})

test('qualification policy follows project HEAD after a worktree is created', async t => {
  const root = project({ config: { qualification: 'shadow' } })
  const child = join(root, 'child')
  t.after(() => rmSync(root, { recursive: true, force: true }))
  sh(root, 'worktree', 'add', '--detach', child, 'HEAD')
  const events = []
  for (const qualification of ['enforce', 'shadow']) {
    writeFileSync(join(root, '.opencode/factory.json'), JSON.stringify({ qualification }))
    sh(root, 'commit', '-qam', qualification)
    const attempt = handoff(child, events, 'bug', root)
    if (qualification === 'enforce') await assert.rejects(attempt, /missing, stale/)
    else await attempt
  }
  assert.deepEqual(events.map(e => e.mode ?? e.to), ['enforce', 'shadow', 'review'])
})

test('qualification leaves an unrelated candidate failure unverified', async t => {
  const directory = project({ config: { qualification: 'enforce', test: ['node', '--test', '{test}'] } })
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const s = await stations(directory)
  await s.call('factory-repro', { issue: 'app-a1', test: addTest, expect: 'Expected values to be strictly equal' })
  writeFileSync(join(directory, 'src/add.js'), "import './missing.js'\n" + fixedAdd)
  await s.call('factory-fix', { issue: 'app-a1' })
  const events = []
  await assert.rejects(handoff(directory, events), /inconclusive/)
  assert.equal(events[0].verdict, 'unverified')
})

test('bug qualification is opt-in, reads HEAD, and shadow never blocks a handoff', async (t) => {
  assert.throws(() => parseFactoryConfig('{"qualification":"always"}', { requireTest: false }), /qualification/)
  for (const qualification of ['off', 'shadow', 'enforce']) {
    const directory = project({ config: qualification === 'off' ? {} : { qualification } })
    t.after(() => rmSync(directory, { recursive: true, force: true }))
    writeFileSync(join(directory, '.opencode', 'factory.json'), '{"qualification":"off"}')
    const events = []
    await handoff(directory, events, 'feature')
    assert.deepEqual(events.map(e => e.to), ['review'])
    events.length = 0
    if (qualification === 'enforce') await assert.rejects(handoff(directory, events), /missing, stale/)
    else await handoff(directory, events)
    assert.equal(events.filter(e => e.to === 'review').length, qualification === 'enforce' ? 0 : 1)
    assert.deepEqual(events.filter(e => e.station === 'qualification').map(e => [e.verdict, e.blocked]),
      qualification === 'off' ? [] : [['unverified', qualification === 'enforce']])
  }
})

test('enforcement checks live station proof, not summary text, and counts attempts separately', async (t) => {
  const directory = project({ config: { qualification: 'enforce', test: ['node', '--test', '{test}'] } })
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const s = await stations(directory)
  const events = []
  await s.call('factory-repro', { issue: 'app-a1', test: addTest, expect: 'adds' })
  await s.call('factory-fix', { issue: 'app-a1' })
  await assert.rejects(handoff(directory, events), /still fails/)
  writeFileSync(join(directory, 'src/add.js'), fixedAdd)
  await s.call('factory-fix', { issue: 'app-a1' })
  writeFileSync(join(directory, 'extra.js'), 'changed')
  await assert.rejects(handoff(directory, events), /stale/)
  rmSync(join(directory, 'extra.js'))
  await handoff(directory, events)
  assert.equal(events.at(-1).to, 'review')
  writeFileSync(factoryStatePath(directory, 'receipts/app-a1.fix.json'), JSON.stringify({ ...readFix(directory), output: 'invented' }))
  await assert.rejects(handoff(directory, events), /stale/)
  assert.equal(events.filter(e => e.phase).length, 1)
  const stats = computeStats({ runs: [], approvals: [], events: [...events, { ...events[0], at: '2000-01-01T00:00:00Z' }] }, { since: new Date(events[0].at), by: 'phase' })
  assert.deepEqual(stats.qualification, { qualified: 1, needsRework: 1, unverified: 2, blocked: 3 })
  assert.match(formatStats(stats), /Bug proof checks: 1 qualified, 1 need rework, 2 unverified \(3 blocked\)/)
})

test('slash command preserves the expected failure text for fix proof', async (t) => {
  const directory = project()
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const s = await stations(directory)
  await s.commands['factory-repro'].execute({ sessionID: 'ses_a', prompt: { text: 'app-a1 test/add.test.mjs --expect Expected values to be strictly equal' } })
  const receipt = JSON.parse(readFileSync(factoryStatePath(directory, 'receipts/app-a1.repro.json'), 'utf8'))
  assert.equal(receipt.expect, 'Expected values to be strictly equal')
  assert.equal(receipt.verdict, 'failing')
})

test('repro fails on base in a throwaway worktree, then fix passes on the candidate', async () => {
  const directory = project()
  try {
    const s = await stations(directory)
    const repro = await s.call('factory-repro', { issue: 'app-a1', test: 'test/add.test.mjs', expect: 'adds' })
    assert.match(repro, /^Repro failing for app-a1/)
    const receipt = JSON.parse(readFileSync(factoryStatePath(directory, 'receipts/app-a1.repro.json'), 'utf8'))
    assert.equal(receipt.verdict, 'failing')
    assert.equal(receipt.base, sh(directory, 'rev-parse', 'HEAD').trim())
    assert.deepEqual(receipt.command, ['node', '--test', 'test/add.test.mjs'])
    assert.notEqual(receipt.exit, 0)
    assert.equal(sh(directory, 'worktree', 'list').trim().split('\n').length, 1, 'the repro worktree is removed')
    assert.match(await s.call('factory-fix', { issue: 'app-a1' }), /^Fix check still-failing/)
    writeFileSync(join(directory, 'src', 'add.js'), 'export const add = (a, b) => a + b\n')
    assert.match(await s.call('factory-fix', { issue: 'app-a1' }), /^Fix check fixed/)
    const fix = JSON.parse(readFileSync(factoryStatePath(directory, 'receipts/app-a1.fix.json'), 'utf8'))
    assert.equal(fix.verdict, 'fixed')
    assert.equal(fix.base, receipt.base)
    assert.deepEqual(s.asked, [['factory-repro', 'start'], ['factory-fix', 'start'], ['factory-fix', 'start']])
    const events = readFileSync(factoryStatePath(directory, 'events.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line))
    assert.deepEqual(events.map(({ station, verdict }) => [station, verdict]), [['repro', 'failing'], ['fix', 'still-failing'], ['fix', 'fixed']])
    assert.equal(sh(directory, 'status', '--porcelain', '--untracked-files=no').trim(), 'M src/add.js', 'receipts stay out of the checkout')
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test('a test that passes on base, fails for another reason, or changes later cannot prove a fix', async () => {
  const directory = project()
  try {
    const s = await stations(directory)
    assert.match(await s.call('factory-repro', { issue: 'app-a1', test: 'test/add.test.mjs', expect: 'some other failure' }), /^Repro fails-differently/)
    await assert.rejects(s.call('factory-fix', { issue: 'app-a1' }), /verdict is fails-differently/)
    writeFileSync(join(directory, 'test', 'add.test.mjs'), "import { test } from 'node:test'\ntest('nothing', () => {})\n")
    assert.match(await s.call('factory-repro', { issue: 'app-a1', test: 'test/add.test.mjs' }), /^Repro passes-on-base/)
    writeFileSync(join(directory, 'test', 'add.test.mjs'), "import assert from 'node:assert/strict'\nimport { test } from 'node:test'\nimport { add } from '../src/add.js'\ntest('adds', () => assert.equal(add(2, 3), 5))\n")
    assert.match(await s.call('factory-repro', { issue: 'app-a1', test: 'test/add.test.mjs' }), /^Repro failing/)
    writeFileSync(join(directory, 'test', 'add.test.mjs'), "import { test } from 'node:test'\ntest('weakened', () => {})\n")
    await assert.rejects(s.call('factory-fix', { issue: 'app-a1' }), /changed since the repro/)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test('stations refuse an uncommitted command, the wrong phase, unsafe paths, and a denied prompt before running anything', async () => {
  const uncommitted = project({ commitConfig: false })
  const directory = project()
  try {
    await assert.rejects((await stations(uncommitted)).call('factory-repro', { issue: 'app-a1', test: 'test/add.test.mjs' }), /committed in factory\.json/)
    await assert.rejects((await stations(directory, { phase: 'triage' })).call('factory-repro', { issue: 'app-a1', test: 'test/add.test.mjs' }), /phase triage; this station runs only in planning or building/)
    const s = await stations(directory)
    for (const test of ['../x.mjs', '/etc/passwd', 'test/../../x.mjs', '.git/config', 'missing.test.mjs']) {
      await assert.rejects(s.call('factory-repro', { issue: 'app-a1', test }), /repo-relative file path|not found/)
    }
    await assert.rejects(s.call('factory-fix', { issue: 'app-a1' }), /No repro receipt/)
    const denied = await stations(directory, { deny: true })
    await assert.rejects(denied.call('factory-repro', { issue: 'app-a1', test: 'test/add.test.mjs' }), /station denied/)
    await assert.rejects(denied.commands['factory-fix'].execute({ sessionID: 'ses_a', prompt: { text: 'app-a1' } }), /station denied/)
    await assert.rejects(s.commands['factory-repro'].execute({ sessionID: 'ses_a', prompt: { text: 'app-a1 test/add.test.mjs; rm -rf /' } }), /Usage/)
    assert.throws(() => readFileSync(factoryStatePath(directory, 'receipts/app-a1.repro.json')), /ENOENT/)
  } finally {
    rmSync(uncommitted, { recursive: true, force: true })
    rmSync(directory, { recursive: true, force: true })
  }
})

test('a run that exceeds the committed timeout is inconclusive', async () => {
  const directory = project({ config: { test: ['node', '-e', 'setTimeout(() => {}, 60000)', '{test}'], timeoutSeconds: 1 } })
  try {
    const s = await stations(directory)
    assert.match(await s.call('factory-repro', { issue: 'app-a1', test: 'test/add.test.mjs' }), /^Repro inconclusive[\s\S]*timed out/)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test('config and environment are bounded', () => {
  assert.throws(() => parseFactoryConfig('{"test": "npm test"}'), /array of strings/)
  assert.throws(() => parseFactoryConfig('{"test": ["npm", "test"]}'), /\{test\} exactly once/)
  assert.throws(() => parseFactoryConfig('{"test": ["x", "{test}"], "timeoutSeconds": 0}'), /timeoutSeconds/)
  assert.throws(() => parseFactoryConfig('{"test": ["x", "{test}"], "env": ["A B"]}'), /variable names/)
  assert.deepEqual(commandEnv(['DATABASE_URL'], { PATH: '/bin', GITHUB_TOKEN: 'secret', DATABASE_URL: 'db', OTHER: 'x' }), { CI: '1', PATH: '/bin', DATABASE_URL: 'db' })
})

test('model tool checks factory identity and both host permissions before running', async () => {
  let tool, ran = false
  const checks = []
  const ctx = { tool: { transform: async fn => fn({ add: value => { tool = value } }) }, permission: { assert: async input => { checks.push(input); if (input.action === 'subagent') throw Error('denied') } } }
  await addFactoryTool(ctx, { name: 'factory-intake', properties: {}, required: [], run: async () => { ran = true } })
  await assert.rejects(tool.execute({}, { sessionID: 's', agent: 'other', messageID: 'm', id: 't' }), /factory agent/)
  await assert.rejects(tool.execute({}, { sessionID: 's', agent: 'factory', messageID: 'm', id: 't' }), /denied/)
  assert.equal(ran, false)
  assert.deepEqual(checks.map(c => [c.action, c.resources]), [['factory-intake', ['start']], ['subagent', ['factory-triage']]])
  assert.deepEqual(checks[0].source, { type: 'tool', messageID: 'm', id: 't' })
})

test('station permission denial stops before side effects', async () => {
  let tool, ran = false
  const ctx = { tool: { transform: async fn => fn({ add: value => { tool = value } }) }, permission: { assert: async () => { throw Error('station denied') } } }
  await addFactoryTool(ctx, { name: 'factory-intake', properties: {}, required: [], run: async () => { ran = true } })
  await assert.rejects(tool.execute({}, { sessionID: 's', agent: 'factory', messageID: 'm', id: 't' }), /station denied/)
  assert.equal(ran, false)
})

test('staged additions replay as the same test and source without changing the real index', async (t) => {
  const directory = project()
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const s = await stations(directory)
  await s.call('factory-repro', { issue: 'app-a1', test: addTest, expect: 'AssertionError' })
  writeFileSync(join(directory, 'src', 'add.js'), "export { add } from './helper.js'\n")
  writeFileSync(join(directory, 'src', 'helper.js'), fixedAdd)
  sh(directory, 'add', addTest, 'src/helper.js')
  const staged = sh(directory, 'diff', '--cached')
  assert.match(await s.call('factory-fix', { issue: 'app-a1' }), /^Fix check fixed/)
  assert.equal(sh(directory, 'diff', '--cached'), staged)
})

test('a real fix records both isolated runs, then an untracked edit needs fresh proof', async () => {
  const directory = project()
  try {
    const s = await stations(directory)
    await s.call('factory-repro', { issue: 'app-a1', test: addTest, expect: 'AssertionError' })
    writeFileSync(join(directory, 'src', 'add.js'), "export { add } from './helper.js'\n")
    sh(directory, 'add', 'src/add.js')
    sh(directory, 'commit', '-qm', 'candidate')
    const helper = join(directory, 'src', 'helper.js')
    writeFileSync(helper, fixedAdd)
    const text = await s.call('factory-fix', { issue: 'app-a1' })
    assert.match(text, /^Fix check fixed/)
    assert.match(text, /Re-proof: without the fix failed, with it passed/)
    const fix = readFix(directory)
    assert.equal(fix.verdict, 'fixed')
    assert.equal(fix.reproof.withoutFix, 'failed')
    assert.equal(fix.reproof.withFix, 'passed')
    assert.equal(fix.reproof.signatureMatched, true)
    assert.equal(fix.expect, 'AssertionError')
    assert.ok(fix.reproof.at)
    assert.equal(fix.candidate, sh(directory, 'rev-parse', 'HEAD').trim())
    writeFileSync(helper, 'export const add = (a, b) => a - b\n')
    assert.match(await s.call('factory-fix', { issue: 'app-a1' }), /^Fix check still-failing/)
    assert.notEqual(readFix(directory).diffHash, fix.diffHash)
    assert.equal(sh(directory, 'worktree', 'list').trim().split('\n').length, 1, 'the re-proof worktree is removed')
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test('a test that passes without the source change is unproven', async () => {
  const directory = project()
  try {
    const s = await stations(directory)
    writeFileSync(join(directory, 'test', 'needs.test.mjs'), "import { test } from 'node:test'\nimport { ok } from './support.mjs'\ntest('needs support', () => { if (!ok) throw new Error('no') })\n")
    await s.call('factory-repro', { issue: 'app-a1', test: 'test/needs.test.mjs', expect: 'ERR_MODULE_NOT_FOUND' })
    writeFileSync(join(directory, 'test', 'support.mjs'), 'export const ok = true\n')
    writeFileSync(join(directory, 'src', 'add.js'), 'export const add = (a, b) => a + b\n')
    const text = await s.call('factory-fix', { issue: 'app-a1' })
    assert.match(text, /^Fix check unproven/)
    assert.match(text, /does not cover the fix/)
    const fix = JSON.parse(readFileSync(factoryStatePath(directory, 'receipts/app-a1.fix.json'), 'utf8'))
    assert.equal(fix.verdict, 'unproven')
    assert.equal(fix.reproof.withoutFix, 'passed')
    assert.equal(fix.reproof.withFix, 'passed')
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test('a change with only test files is inconclusive even if the local check passes', async () => {
  const directory = project()
  try {
    const s = await stations(directory)
    writeFileSync(join(directory, 'test', 'needs.test.mjs'), "import { test } from 'node:test'\nimport { ok } from './support.mjs'\ntest('needs support', () => { if (!ok) throw new Error('no') })\n")
    await s.call('factory-repro', { issue: 'app-a1', test: 'test/needs.test.mjs', expect: 'ERR_MODULE_NOT_FOUND' })
    writeFileSync(join(directory, 'test', 'support.mjs'), 'export const ok = true\n')
    assert.match(await s.call('factory-fix', { issue: 'app-a1' }), /^Fix check inconclusive.*Re-proof skipped/s)
    const fix = readFix(directory)
    assert.equal(fix.verdict, 'inconclusive')
    assert.equal(fix.exit, 0)
    assert.match(fix.reproof.skipped, /only test files/)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test('an isolated baseline failing for another reason is unproven', async (t) => {
  const directory = project()
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const s = await stations(directory)
  writeFileSync(join(directory, addTest), `
    import { existsSync } from 'node:fs'
    import { add } from '../src/add.js'
    if (add(2, 3) !== 5) throw new Error(existsSync('test/support.mjs') ? 'different failure' : 'reported failure')
  `)
  assert.match(await s.call('factory-repro', { issue: 'app-a1', test: addTest, expect: 'Error: reported failure' }), /^Repro failing/)
  writeFileSync(join(directory, 'test', 'support.mjs'), '')
  writeFileSync(join(directory, 'src', 'add.js'), fixedAdd)
  assert.match(await s.call('factory-fix', { issue: 'app-a1' }), /^Fix check unproven.*different reason/s)
  const { reproof } = readFix(directory)
  assert.equal(reproof.withoutFix, 'failed')
  assert.equal(reproof.signatureMatched, false)
  assert.equal(reproof.withFix, 'passed')
})

const readAdd = "const fs = require('node:fs'); const fixed = fs.readFileSync('src/add.js', 'utf8').includes('a + b');"
const testAdd = "if (!fixed) { console.error('reported failure'); process.exit(1); }"

for (const { name, config, verdict, withFix } of [
  {
    name: 'isolated candidate failure',
    config: { test: ['node', '-e', `${readAdd} ${testAdd} if (fs.statSync('.git').isFile()) process.exit(1)`, '{test}'] },
    verdict: 'unproven', withFix: 'failed',
  },
  {
    name: 'isolated candidate setup failure',
    config: { test: ['node', '-e', `${readAdd} ${testAdd}`, '{test}'], setup: ['node', '-e', `${readAdd} if (fixed) process.exit(1)`] },
    verdict: 'inconclusive', withFix: 'error',
  },
]) {
  test(`${name} cannot be fixed despite a local pass`, async (t) => {
    const directory = project({ config })
    t.after(() => rmSync(directory, { recursive: true, force: true }))
    const s = await stations(directory)
    assert.match(await s.call('factory-repro', { issue: 'app-a1', test: addTest, expect: 'reported failure' }), /^Repro failing/)
    writeFileSync(join(directory, 'src', 'add.js'), fixedAdd)
    const text = await s.call('factory-fix', { issue: 'app-a1' })
    assert.ok(text.startsWith(`Fix check ${verdict}`), text)
    const fix = readFix(directory)
    assert.equal(fix.verdict, verdict)
    assert.equal(fix.exit, 0)
    assert.equal(fix.reproof.withoutFix, 'failed')
    assert.equal(fix.reproof.withFix, withFix)
  })
}

test('missing expected signature cannot be fixed despite a local pass', async (t) => {
  const directory = project()
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const s = await stations(directory)
  assert.match(await s.call('factory-repro', { issue: 'app-a1', test: addTest }), /^Repro failing/)
  writeFileSync(join(directory, 'src', 'add.js'), fixedAdd)
  assert.match(await s.call('factory-fix', { issue: 'app-a1' }), /^Fix check inconclusive.*no expected failure signature/s)
  assert.equal(readFix(directory).exit, 0)
})

test('a local check that edits the candidate cannot prove the recorded candidate', async (t) => {
  const directory = project({ config: { test: ['node', '-e', `${readAdd} ${testAdd} fs.writeFileSync('new-file', 'edited during the check')`, '{test}'] } })
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const s = await stations(directory)
  await s.call('factory-repro', { issue: 'app-a1', test: addTest, expect: 'reported failure' })
  writeFileSync(join(directory, 'src', 'add.js'), fixedAdd)
  assert.match(await s.call('factory-fix', { issue: 'app-a1' }), /^Fix check inconclusive.*candidate changed during the local check/s)
  assert.equal(readFix(directory).exit, 0)
})
