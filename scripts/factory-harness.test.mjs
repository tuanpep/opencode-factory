import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { applyStaged, proposeHarness, readLibraryIndex, recordProbe, recordReuse, stageCompose, stageLesson } from '../dist/core/harness.js'
import { registerFactoryHarness } from '../dist/opencode/harness.js'

function checkout() {
  const directory = mkdtempSync(join(tmpdir(), 'factory-harness-'))
  const factory = join(directory, 'opencode-workflow', 'opencode', 'agent', 'factory.md')
  mkdirSync(join(directory, 'opencode-workflow', 'opencode', 'agent'), { recursive: true })
  writeFileSync(factory, 'base factory\n')
  return directory
}

const experience = { cue: 'when verify is skipped', lesson: 'run the check before editing', evidence: 'base failed, candidate passed' }
const invariant = { path: 'factory.md', body: 'run the check first\n' }
const domain = { path: 'overlay.md', body: 'load the repro skill\n' }
const helpedFactory = { component: 'factory.md', change: 'run the check first', observed: 'verify ran before the edit', verdict: 'helped' }
const confoundedOverlay = { component: 'overlay.md', change: 'load the repro skill', observed: 'skill loaded in the same run', verdict: 'confounded' }

test('a proposal stays in its scope and within budget 2', () => {
  const directory = checkout()
  assert.throws(() => proposeHarness(directory, { id: 'route-skip', domain: 'workflow', diagnosis: 'skipped verify', scope: 'invariant', index: 1, files: [domain] }), /belongs to the domain scope/)
  assert.throws(() => proposeHarness(directory, { id: 'route-skip', domain: 'workflow', diagnosis: 'skipped verify', scope: 'invariant', index: 3, files: [invariant] }), /index must be 1 or 2/)
  assert.match(proposeHarness(directory, { id: 'route-skip', domain: 'workflow', diagnosis: 'skipped verify', scope: 'invariant', index: 1, files: [invariant] }), /Recorded invariant proposal 1/)
  assert.match(proposeHarness(directory, { id: 'route-skip', domain: 'workflow', diagnosis: 'skipped verify', scope: 'domain', index: 2, files: [domain] }), /Recorded domain proposal 2/)
  rmSync(directory, { recursive: true, force: true })
})

test('compose keeps a slot only when the probe texts differ, then the next read sees the cue', () => {
  const directory = checkout()
  proposeHarness(directory, { id: 'route-skip', domain: 'workflow', diagnosis: 'skipped verify', scope: 'invariant', index: 1, files: [invariant] })
  proposeHarness(directory, { id: 'route-skip', domain: 'workflow', diagnosis: 'skipped verify', scope: 'domain', index: 1, files: [domain] })
  recordProbe(directory, { id: 'route-skip', scope: 'invariant', index: 1, command: 'npm test', expected: 'verify skipped', observed: 'verify skipped' })
  assert.throws(() => stageCompose(directory, { id: 'route-skip', keep: 'invariant:1', ...experience, edits: [helpedFactory] }), /no probe whose observed behavior differs/)
  recordProbe(directory, { id: 'route-skip', scope: 'invariant', index: 1, command: 'npm test', expected: 'verify skipped', observed: 'verify ran' })
  recordProbe(directory, { id: 'route-skip', scope: 'domain', index: 1, command: 'npm test', expected: 'no skill', observed: 'skill loaded' })
  assert.throws(() => recordProbe(directory, { id: 'route-skip', scope: 'domain', index: 1, command: 'npm test', expected: 'no skill', observed: 'skill loaded', changed: false }), /changed must match/)
  assert.throws(() => stageCompose(directory, { id: 'route-skip', keep: 'invariant:1,domain:1', ...experience, edits: [helpedFactory] }), /overlay.md needs an edit row/)
  stageCompose(directory, { id: 'route-skip', keep: 'invariant:1,domain:1', ...experience, confidence: 'medium', edits: [helpedFactory, confoundedOverlay] })
  const message = applyStaged(directory, 'route-skip')
  assert.match(message, /Adopted route-skip/)
  assert.match(message, /opencode-workflow\/opencode\/agent\/factory.md/)
  assert.equal(readFileSync(join(directory, 'opencode-workflow', 'opencode', 'agent', 'factory.md'), 'utf8'), 'run the check first\n')
  assert.match(readLibraryIndex(directory, 'workflow'), /when verify is skipped/)
  assert.match(readFileSync(join(directory, '.factory', 'library', 'workflow', 'harnesses', 'route-skip', 'harness', 'overlay.md'), 'utf8'), /repro skill/)
  assert.match(readLibraryIndex(directory, 'workflow'), /Confidence: medium/)
  const record = readFileSync(join(directory, '.factory', 'library', 'workflow', 'harnesses', 'route-skip', 'EXPERIENCE.md'), 'utf8')
  assert.match(record, /## What each edit did/)
  assert.match(record, /`overlay.md` \(confounded\)/)
  assert.match(recordReuse(directory, { domain: 'workflow', task: 'later-task', entry: 'route-skip', note: 'same skipped verify' }), /Recorded reuse/)
  assert.throws(() => recordReuse(directory, { domain: 'workflow', task: 'later-task', entry: 'missing', note: 'no such cue' }), /no library entry missing/)
  rmSync(directory, { recursive: true, force: true })
})

test('a lesson without a contrast is refused, and a real contrast does not require a factory source', () => {
  const directory = checkout()
  assert.throws(() => stageLesson(directory, { id: 'same', domain: 'bug-with-test', ...experience, expected: 'fail', observed: 'fail' }), /no behavior contrast/)
  assert.throws(() => stageLesson(directory, { id: 'prompt', domain: 'bug-with-test', ...experience, expected: 'fail', observed: 'pass', files: [invariant] }), /belongs to the invariant scope/)
  stageLesson(directory, { id: 'fixed-retry', domain: 'bug-with-test', ...experience, expected: 'fail', observed: 'pass', files: [domain] })
  const message = applyStaged(directory, 'fixed-retry')
  assert.match(message, /library only/)
  assert.match(readLibraryIndex(directory, 'bug-with-test'), /when verify is skipped/)
  rmSync(directory, { recursive: true, force: true })
})

test('keeping the base adds no library entry', () => {
  const directory = checkout()
  proposeHarness(directory, { id: 'no-change', domain: 'known-home', diagnosis: 'already verified', scope: 'invariant', index: 1, files: [invariant] })
  recordProbe(directory, { id: 'no-change', scope: 'invariant', index: 1, command: 'npm test', expected: 'pass', observed: 'pass' })
  stageCompose(directory, { id: 'no-change', keep: 'base' })
  assert.match(applyStaged(directory, 'no-change'), /Nothing was added/)
  assert.match(readLibraryIndex(directory, 'known-home'), /No harness library entries/)
  rmSync(directory, { recursive: true, force: true })
})

function toolsFor({ deny = [], env = {} } = {}) {
  const directory = checkout()
  const tools = {}
  const ctx = {
    tool: { transform: async (fn) => fn({ add: (value) => { tools[value.name] = value } }) },
    permission: { assert: async (input) => { if (deny.includes(input.action)) throw new Error(`${input.action} denied`) } },
    session: { get: async () => ({ location: { directory } }) },
  }
  return { directory, tools, ready: registerFactoryHarness(ctx, { env }) }
}

test('compose asks before writing, and a headless session leaves the compose pending', async () => {
  const denied = toolsFor({ deny: ['factory_approve'] })
  await denied.ready
  await denied.tools.factory_harness_propose.execute({ id: 'ask', domain: 'workflow', diagnosis: 'skipped verify', scope: 'invariant', index: '1', files: [invariant] }, { sessionID: 's', agent: 'factory', messageID: 'm', id: 't' })
  await denied.tools.factory_harness_probe.execute({ id: 'ask', scope: 'invariant', index: '1', command: 'npm test', expected: 'skipped', observed: 'ran' }, { sessionID: 's', agent: 'factory', messageID: 'm', id: 't' })
  await assert.rejects(
    denied.tools.factory_harness_compose.execute({ id: 'ask', keep: 'invariant:1', ...experience, edits: [helpedFactory] }, { sessionID: 's', agent: 'factory', messageID: 'm', id: 't' }),
    /factory_approve denied/,
  )
  assert.match(readLibraryIndex(denied.directory, 'workflow'), /No harness library entries/)

  const headless = toolsFor({ env: { FACTORY_RUN: '1' } })
  await headless.ready
  const call = (name, input) => headless.tools[name].execute(input, { sessionID: 's', agent: 'factory', messageID: 'm', id: 't' })
  await call('factory_harness_propose', { id: 'wait', domain: 'workflow', diagnosis: 'skipped verify', scope: 'invariant', index: '1', files: [invariant] })
  await call('factory_harness_probe', { id: 'wait', scope: 'invariant', index: '1', command: 'npm test', expected: 'skipped', observed: 'ran' })
  const pending = await call('factory_harness_compose', { id: 'wait', keep: 'invariant:1', ...experience, edits: [helpedFactory] })
  assert.match(pending.content, /Pending compose wait/)
  assert.match(readLibraryIndex(headless.directory, 'workflow'), /No harness library entries/)
  assert.match(applyStaged(headless.directory, 'wait'), /Adopted wait/)
  rmSync(denied.directory, { recursive: true, force: true })
  rmSync(headless.directory, { recursive: true, force: true })
})

test('an adoption needs a helped edit, and refuses an edit marked hurt or a probe that delivered nothing', () => {
  const directory = checkout()
  proposeHarness(directory, { id: 'weigh', domain: 'workflow', diagnosis: 'skipped verify in 2/2 runs', scope: 'invariant', index: 1, files: [invariant] })
  proposeHarness(directory, { id: 'weigh', domain: 'workflow', diagnosis: 'skipped verify in 2/2 runs', scope: 'domain', index: 1, files: [domain] })
  recordProbe(directory, { id: 'weigh', scope: 'invariant', index: 1, command: 'npm test', expected: 'verify skipped', observed: 'verify ran' })
  assert.match(recordProbe(directory, { id: 'weigh', scope: 'domain', index: 1, command: 'npm test', expected: 'no skill', observed: 'crashed', delivered: false }), /produced no outcome/)
  assert.throws(() => stageCompose(directory, { id: 'weigh', keep: 'invariant:1,domain:1', ...experience, edits: [helpedFactory, confoundedOverlay] }), /delivered nothing is unsafe/)
  assert.throws(() => stageCompose(directory, { id: 'weigh', keep: 'invariant:1', ...experience, edits: [{ ...helpedFactory, verdict: 'confounded' }] }), /at least one kept edit marked helped/)
  assert.throws(() => stageCompose(directory, { id: 'weigh', keep: 'invariant:1', ...experience, edits: [{ ...helpedFactory, verdict: 'hurt' }] }), /marked hurt/)
  assert.throws(() => stageCompose(directory, { id: 'weigh', keep: 'invariant:1', ...experience, edits: [helpedFactory, { ...helpedFactory }] }), /two edit rows for factory.md/)
  assert.throws(() => stageCompose(directory, { id: 'weigh', keep: 'invariant:1', ...experience, edits: [{ ...helpedFactory, verdict: 'great' }] }), /verdict must be one of/)
  assert.throws(() => stageCompose(directory, { id: 'weigh', keep: 'invariant:1', ...experience, confidence: 'sure', edits: [helpedFactory] }), /confidence must be one of/)
  assert.throws(() => stageCompose(directory, { id: 'weigh', keep: 'invariant:1', ...experience, edits: [helpedFactory, { ...confoundedOverlay, component: 'review.md' }] }), /review.md is not in any proposal/)
  // A dropped slot's edit is still recorded: the rejected candidate is evidence too.
  stageCompose(directory, { id: 'weigh', keep: 'invariant:1', ...experience, edits: [helpedFactory, { ...confoundedOverlay, verdict: 'hurt' }] })
  assert.match(applyStaged(directory, 'weigh'), /Adopted weigh/)
  assert.match(readFileSync(join(directory, '.factory', 'library', 'workflow', 'harnesses', 'weigh', 'EXPERIENCE.md'), 'utf8'), /`overlay.md` \(hurt\)/)
  rmSync(directory, { recursive: true, force: true })
})

test('a lesson refuses a stored file marked hurt', () => {
  const directory = checkout()
  assert.throws(() => stageLesson(directory, { id: 'bad', domain: 'workflow', ...experience, expected: 'fail', observed: 'pass', files: [domain], edits: [{ ...confoundedOverlay, verdict: 'hurt' }] }), /marked hurt/)
  assert.throws(() => stageLesson(directory, { id: 'bad', domain: 'workflow', ...experience, expected: 'fail', observed: 'pass', files: [domain], edits: [helpedFactory] }), /not one of this lesson's files/)
  stageLesson(directory, { id: 'ok', domain: 'workflow', ...experience, confidence: 'low', expected: 'fail', observed: 'pass', files: [domain], edits: [{ ...confoundedOverlay, verdict: 'helped' }] })
  applyStaged(directory, 'ok')
  assert.match(readLibraryIndex(directory, 'workflow'), /Confidence: low/)
  rmSync(directory, { recursive: true, force: true })
})

test('reuse outcomes are tallied per task, and an entry that hurt as often as it helped is flagged', () => {
  const directory = checkout()
  stageLesson(directory, { id: 'cue', domain: 'known-home', ...experience, expected: 'fail', observed: 'pass' })
  applyStaged(directory, 'cue')
  assert.match(recordReuse(directory, { domain: 'known-home', task: 'task-a', entry: 'cue', note: 'matched' }), /Record the outcome/)
  assert.match(recordReuse(directory, { domain: 'known-home', task: 'task-a', entry: 'cue', note: 'matched', outcome: 'helped' }), /: helped/)
  assert.match(readLibraryIndex(directory, 'known-home'), /Reuse: 1 \(helped 1, hurt 0, no-effect 0\)/)
  assert.doesNotMatch(readLibraryIndex(directory, 'known-home'), /Caution/)
  recordReuse(directory, { domain: 'known-home', task: 'task-b', entry: 'cue', note: 'matched', outcome: 'hurt' })
  assert.match(readLibraryIndex(directory, 'known-home'), /Reuse: 2 \(helped 1, hurt 1, no-effect 0\)/)
  assert.match(readLibraryIndex(directory, 'known-home'), /Caution: this entry hurt at least as often as it helped/)
  assert.throws(() => recordReuse(directory, { domain: 'known-home', task: 'task-c', entry: 'cue', note: 'matched', outcome: 'maybe' }), /outcome must be one of/)
  rmSync(directory, { recursive: true, force: true })
})
