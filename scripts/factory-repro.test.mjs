import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { parseFactoryConfig } from '../dist/core/config.js'
import { factoryStatePath } from '../dist/core/state.js'
import { commandEnv } from '../dist/core/stations.js'
import { registerFactoryFix, registerFactoryRepro } from '../dist/opencode/stations.js'
import { addFactoryTool } from '../dist/opencode/tool.js'

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' })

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

test('a real fix passes the re-proof, and the fix receipt records both runs', async () => {
  const directory = project()
  try {
    const s = await stations(directory)
    await s.call('factory-repro', { issue: 'app-a1', test: 'test/add.test.mjs' })
    writeFileSync(join(directory, 'src', 'add.js'), 'export const add = (a, b) => a + b\n')
    const text = await s.call('factory-fix', { issue: 'app-a1' })
    assert.match(text, /^Fix check fixed/)
    assert.match(text, /Re-proof: without the fix failed, with it passed/)
    const fix = JSON.parse(readFileSync(factoryStatePath(directory, 'receipts/app-a1.fix.json'), 'utf8'))
    assert.equal(fix.verdict, 'fixed')
    assert.equal(fix.reproof.withoutFix, 'failed')
    assert.equal(fix.reproof.withFix, 'passed')
    assert.ok(fix.reproof.at)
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
    await s.call('factory-repro', { issue: 'app-a1', test: 'test/needs.test.mjs' })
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

test('a change with only test files skips the re-proof', async () => {
  const directory = project()
  try {
    const s = await stations(directory)
    writeFileSync(join(directory, 'test', 'needs.test.mjs'), "import { test } from 'node:test'\nimport { ok } from './support.mjs'\ntest('needs support', () => { if (!ok) throw new Error('no') })\n")
    await s.call('factory-repro', { issue: 'app-a1', test: 'test/needs.test.mjs' })
    writeFileSync(join(directory, 'test', 'support.mjs'), 'export const ok = true\n')
    assert.match(await s.call('factory-fix', { issue: 'app-a1' }), /^Fix check fixed.*Re-proof skipped/s)
    const fix = JSON.parse(readFileSync(factoryStatePath(directory, 'receipts/app-a1.fix.json'), 'utf8'))
    assert.equal(fix.verdict, 'fixed')
    assert.match(fix.reproof.skipped, /only test files/)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})
