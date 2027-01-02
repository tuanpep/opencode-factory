// `reviewChecks`: a headless reviewer may run the committed test command on the reviewed commit, and nothing else.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { channelRequest, startRunChannel } from '../dist/core/channel.js'
import { parseFactoryConfig } from '../dist/core/config.js'
import { runProbe } from '../dist/core/probe.js'
import { buildPrompt } from '../dist/core/runner.js'
import { readFactoryEvents } from '../dist/core/state.js'
import { runCommand } from '../dist/core/stations.js'
import { project } from './factory-auto-fixtures.mjs'

const config = (extra = {}) => parseFactoryConfig(JSON.stringify({ test: ['node', '{test}'], reviewChecks: true, ...extra }))
const beads = { show: () => ({ id: 'app-1', labels: ['factory:review'] }) }
// The planted bug: `add` subtracts.
const PROBE = "if (require('../add.js')(2, 3) !== 5) { console.log('add is wrong'); process.exit(1) }\n"

function reviewed(t) {
  const env = project({ 'add.js': 'module.exports = (a, b) => a + b\n' })
  t.after(env.cleanup)
  writeFileSync(join(env.directory, 'add.js'), 'module.exports = (a, b) => a - b\n')
  const state = () => [env.git('rev-parse', 'HEAD'), env.git('status', '--porcelain'), env.git('diff', '--cached'), env.git('branch', '--list')]
  const leftovers = () => readdirSync(tmpdir()).filter((name) => /^factory-(probe|index)-/.test(name))
  const probe = (input, extra = {}, overrides = {}) => runProbe(env.directory, {
    session: 'run-1', input: { issue: 'app-1', test: 'probe/add.js', content: PROBE, ...input },
    overrides: { readConfig: () => config(extra), beads, ...overrides },
  })
  return { ...env, state, leftovers, probe }
}

test('a probe sees the planted bug in uncommitted work and leaves the checkout as it was', async (t) => {
  const p = reviewed(t)
  const before = p.state()
  const text = await p.probe({})
  assert.match(text, /exit 1[\s\S]*add is wrong/)
  assert.deepEqual(p.state(), before)
  assert.equal(existsSync(join(p.directory, 'probe')), false)
  assert.deepEqual(p.leftovers(), [])
  assert.equal(p.git('worktree', 'list').split('\n').length, 1)
  const [event] = readFactoryEvents(p.directory).filter((item) => item.station === 'probe')
  assert.deepEqual([event.test, event.verdict, event.session], ['probe/add.js', 'failed', 'run-1'])
  assert.notEqual(event.commit, before[0], 'the uncommitted change got a snapshot commit')
  assert.match(await p.probe({ test: 'check.js', content: undefined }), /exit 0/)
})

test('the limit, outside paths, rewrites and the off setting are refused', async (t) => {
  const p = reviewed(t)
  await assert.rejects(p.probe({}, { reviewChecks: false }), /Probes are off/)
  for (const path of ['../x.js', '/etc/passwd', '.git/config', 'a/../../x.js']) await assert.rejects(p.probe({ test: path }), /repo-relative/)
  await assert.rejects(p.probe({ test: 'add.js' }), /never rewrites a file/)
  await assert.rejects(p.probe({ content: undefined }), /not in the reviewed commit/)
  for (let i = 0; i < 5; i++) await p.probe({})
  await assert.rejects(p.probe({}), /used its 5 probes/)
})

test('the temporary worktree is gone after a timeout and a failing setup', async (t) => {
  const p = reviewed(t)
  const timedOut = await p.probe({}, { timeoutSeconds: 1, test: ['node', '-e', 'setTimeout(() => {}, 20000)', '{test}'] })
  assert.match(timedOut, /timed out/)
  assert.match(await p.probe({}, { setup: ['node', '-e', 'process.exit(1)'] }, { runCommand }), /setup command failed/)
  assert.deepEqual(p.leftovers(), [])
  assert.equal(p.git('worktree', 'list').split('\n').length, 1)
})

test('the channel serves a probe to a review run only', async (t) => {
  const p = reviewed(t)
  for (const phase of ['triage', 'planning', 'building']) {
    const channel = await startRunChannel({ directory: p.directory, run: 'run-2', issue: 'app-1', phase, role: 'factory' })
    t.after(() => channel.close())
    await assert.rejects(channelRequest('probe', { issue: 'app-1', test: 'check.js' }, { FACTORY_CHANNEL: channel.socketPath, FACTORY_CHANNEL_TOKEN: channel.token }), /cannot use probe/)
  }
})

test('the setting is optional, and only a native review with it on is told about probes', () => {
  assert.equal(JSON.stringify(config({ reviewChecks: false })).includes('reviewChecks'), false, 'earlier approval fingerprints still match')
  assert.throws(() => config({ reviewChecks: 'yes' }), /reviewChecks must be true or false/)
  const prompt = (extra) => buildPrompt({ issue: { id: 'app-1', title: 'A' }, phase: 'review', directory: '/x', host: 'opencode', ...extra })
  assert.doesNotMatch(prompt({}), /factory_probe/)
  assert.match(prompt({ probe: true }), /factory_probe` \{ issue, test, content\? \}[\s\S]*## Probe a suspected defect/)
  assert.doesNotMatch(prompt({ probe: true, host: 'cli' }), /factory_probe/)
})
