// Runs the compiled factory CLI against a temporary repository for the harness, lesson, and library commands.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { applyStaged } from '../dist/core/harness.js'

const CLI = fileURLToPath(new URL('../dist/cli/factory.js', import.meta.url))

function repo() {
  const directory = mkdtempSync(join(tmpdir(), 'factory-harness-cli-'))
  execFileSync('git', ['init', '-q'], { cwd: directory })
  mkdirSync(join(directory, 'opencode-workflow', 'opencode', 'agent'), { recursive: true })
  writeFileSync(join(directory, 'opencode-workflow', 'opencode', 'agent', 'factory.md'), 'base factory\n')
  writeFileSync(join(directory, 'body.md'), 'run the check first\n')
  writeFileSync(join(directory, 'overlay.md'), 'load the repro skill\n')
  return directory
}

function factory(directory, ...args) {
  const env = { ...process.env }
  for (const key of ['FACTORY_RUN', 'FACTORY_APPROVER', 'FACTORY_ISSUE']) delete env[key]
  const result = spawnSync(process.execPath, [CLI, '--dir', directory, ...args], { cwd: directory, encoding: 'utf8', env, input: '' })
  return { code: result.status, out: result.stdout, err: result.stderr }
}

const libraryFile = (directory, ...parts) => join(directory, '.factory', 'library', ...parts)
const helped = 'factory.md|helped|run the check first|verify ran before the edit'
const confounded = 'overlay.md|confounded|load the repro skill|skill loaded in the same run'
const experience = ['--cue', 'when verify is skipped', '--lesson', 'run the check before editing', '--evidence', 'base failed, candidate passed']

function propose(directory, scope, index, file, body) {
  return factory(directory, 'harness-propose', 'route-skip', 'workflow', scope, String(index), '--diagnosis', 'skipped verify', '--file', file, '--body-file', join(directory, body))
}

function probe(directory, scope, index, observed, ...extra) {
  return factory(directory, 'harness-probe', 'route-skip', scope, String(index), '--ran', 'npm test', '--expect', 'verify skipped', '--observed', observed, ...extra)
}

test('harness-propose records a slot and refuses a missing body file or argument', () => {
  const directory = repo()
  const ok = propose(directory, 'invariant', 1, 'factory.md', 'body.md')
  assert.equal(ok.code, 0, ok.err)
  assert.match(ok.out, /Recorded invariant proposal 1/)
  assert.ok(existsSync(join(directory, '.factory')))
  const missingBody = factory(directory, 'harness-propose', 'route-skip', 'workflow', 'invariant', '2', '--diagnosis', 'skipped verify', '--file', 'factory.md', '--body-file', join(directory, 'nope.md'))
  assert.equal(missingBody.code, 1)
  assert.match(missingBody.err, /Body file not found/)
  const missingArg = factory(directory, 'harness-propose', 'route-skip', 'workflow')
  assert.equal(missingArg.code, 1)
  assert.match(missingArg.err, /Usage: factory harness-propose/)
  rmSync(directory, { recursive: true, force: true })
})

test('harness-probe records a probe, honors --no-outcome, and refuses an unknown slot', () => {
  const directory = repo()
  propose(directory, 'invariant', 1, 'factory.md', 'body.md')
  const ok = probe(directory, 'invariant', 1, 'verify ran')
  assert.equal(ok.code, 0, ok.err)
  assert.match(ok.out, /invariant:1/)
  const none = probe(directory, 'invariant', 1, 'verify ran', '--no-outcome')
  assert.equal(none.code, 0, none.err)
  assert.match(none.out, /produced no outcome/)
  const unknown = probe(directory, 'domain', 1, 'verify ran')
  assert.equal(unknown.code, 1)
  assert.match(unknown.err, /no domain proposal 1/)
  const missingArg = factory(directory, 'harness-probe', 'route-skip')
  assert.equal(missingArg.code, 1)
  assert.match(missingArg.err, /Usage: factory harness-probe/)
  rmSync(directory, { recursive: true, force: true })
})

test('harness-compose parses --edit rows and enforces the Harness2 rules', () => {
  const directory = repo()
  propose(directory, 'invariant', 1, 'factory.md', 'body.md')
  propose(directory, 'domain', 1, 'overlay.md', 'overlay.md')

  // A kept slot needs a probe.
  const unprobed = factory(directory, 'harness-compose', 'route-skip', '--keep', 'invariant:1', ...experience, '--edit', helped)
  assert.equal(unprobed.code, 1)
  assert.match(unprobed.err, /no probe whose observed behavior differs/)

  // A probe that changed nothing cannot be kept.
  probe(directory, 'invariant', 1, 'verify skipped')
  const same = factory(directory, 'harness-compose', 'route-skip', '--keep', 'invariant:1', ...experience, '--edit', helped)
  assert.equal(same.code, 1)
  assert.match(same.err, /no probe whose observed behavior differs/)

  // A probe that delivered nothing cannot be kept.
  probe(directory, 'invariant', 1, 'verify ran', '--no-outcome')
  const undelivered = factory(directory, 'harness-compose', 'route-skip', '--keep', 'invariant:1', ...experience, '--edit', helped)
  assert.equal(undelivered.code, 1)
  assert.match(undelivered.err, /produced no outcome/)

  probe(directory, 'invariant', 1, 'verify ran')
  probe(directory, 'domain', 1, 'skill loaded')

  // Malformed rows.
  const malformed = factory(directory, 'harness-compose', 'route-skip', '--keep', 'invariant:1', ...experience, '--edit', 'factory.md|helped')
  assert.equal(malformed.code, 1)
  assert.match(malformed.err, /Each --edit is component\|verdict\|change\|observed/)

  // A kept row marked hurt is refused.
  const hurt = factory(directory, 'harness-compose', 'route-skip', '--keep', 'invariant:1', ...experience, '--edit', 'factory.md|hurt|run the check first|verify broke')
  assert.equal(hurt.code, 1)
  assert.match(hurt.err, /marked hurt/)

  // Only confounded rows: nothing helped.
  const noHelp = factory(directory, 'harness-compose', 'route-skip', '--keep', 'domain:1', ...experience, '--edit', confounded)
  assert.equal(noHelp.code, 1)
  assert.match(noHelp.err, /marked helped/)

  // A kept file without a row.
  const missingRow = factory(directory, 'harness-compose', 'route-skip', '--keep', 'invariant:1,domain:1', ...experience, '--edit', helped)
  assert.equal(missingRow.code, 1)
  assert.match(missingRow.err, /overlay.md needs an edit row/)

  // Valid rows (the observed text may contain bars) stage a pending compose; no terminal means no approval.
  const staged = factory(directory, 'harness-compose', 'route-skip', '--keep', 'invariant:1,domain:1', ...experience, '--confidence', 'medium', '--edit', helped, '--edit', confounded.replace('same run', 'same | run'))
  assert.equal(staged.code, 0, staged.err)
  assert.match(staged.out, /Pending compose route-skip\. Run factory harness-approve route-skip/)
  assert.equal(readFileSync(join(directory, 'opencode-workflow', 'opencode', 'agent', 'factory.md'), 'utf8'), 'base factory\n')

  const missingArg = factory(directory, 'harness-compose')
  assert.equal(missingArg.code, 1)
  assert.match(missingArg.err, /Usage: factory harness-compose/)
  rmSync(directory, { recursive: true, force: true })
})

test('harness-approve refuses without an interactive terminal and leaves the compose pending', () => {
  const directory = repo()
  propose(directory, 'invariant', 1, 'factory.md', 'body.md')
  probe(directory, 'invariant', 1, 'verify ran')
  factory(directory, 'harness-compose', 'route-skip', '--keep', 'invariant:1', ...experience, '--edit', helped)
  const refused = factory(directory, 'harness-approve', 'route-skip')
  assert.equal(refused.code, 1)
  assert.match(refused.err, /needs a person at an interactive terminal/)
  assert.equal(readFileSync(join(directory, 'opencode-workflow', 'opencode', 'agent', 'factory.md'), 'utf8'), 'base factory\n')
  assert.ok(!existsSync(libraryFile(directory, 'workflow', 'INDEX.md')))
  rmSync(directory, { recursive: true, force: true })
})

test('lesson stages a pending lesson with optional confidence and refuses no contrast or a missing argument', () => {
  const directory = repo()
  const args = ['lesson', 'skip-verify', 'bug-with-test', ...experience, '--expect', 'verify skipped', '--observed', 'verify ran']
  const staged = factory(directory, ...args, '--confidence', 'high')
  assert.equal(staged.code, 0, staged.err)
  assert.match(staged.out, /Pending lesson skip-verify\. Run factory harness-approve skip-verify/)
  applyStaged(directory, 'skip-verify')
  assert.match(readFileSync(libraryFile(directory, 'bug-with-test', 'INDEX.md'), 'utf8'), /Confidence: high/)

  const plain = factory(directory, 'lesson', 'plain', 'bug-with-test', ...experience, '--expect', 'verify skipped', '--observed', 'verify ran')
  assert.equal(plain.code, 0, plain.err)
  applyStaged(directory, 'plain')
  assert.match(readFileSync(libraryFile(directory, 'bug-with-test', 'INDEX.md'), 'utf8'), /- `plain`: when verify is skipped/)

  const none = factory(directory, 'lesson', 'same', 'bug-with-test', ...experience, '--expect', 'fail', '--observed', 'fail')
  assert.equal(none.code, 1)
  assert.match(none.err, /no behavior contrast/)
  const missingArg = factory(directory, 'lesson', 'only-id')
  assert.equal(missingArg.code, 1)
  assert.match(missingArg.err, /Usage: factory lesson/)
  rmSync(directory, { recursive: true, force: true })
})

test('library and library-reuse read the index and record reuse, with and without an outcome', async () => {
  const directory = repo()
  assert.match(factory(directory, 'library', 'workflow').out, /No harness library entries for workflow/)

  factory(directory, 'lesson', 'skip-verify', 'workflow', ...experience, '--expect', 'verify skipped', '--observed', 'verify ran', '--confidence', 'low')
  applyStaged(directory, 'skip-verify')
  const index = factory(directory, 'library')
  assert.equal(index.code, 1)
  assert.match(index.err, /Usage: factory library/)
  const listed = factory(directory, 'library', 'workflow')
  assert.equal(listed.code, 0, listed.err)
  assert.match(listed.out, /when verify is skipped/)
  assert.match(listed.out, /Confidence: low/)

  const noOutcome = factory(directory, 'library-reuse', 'workflow', 'task-1', 'skip-verify', '--note', 'same skipped verify')
  assert.equal(noOutcome.code, 0, noOutcome.err)
  assert.match(noOutcome.out, /Recorded reuse of skip-verify on task-1 in workflow\. Record the outcome/)
  const withOutcome = factory(directory, 'library-reuse', 'workflow', 'task-2', 'skip-verify', '--note', 'verified', '--outcome', 'helped')
  assert.equal(withOutcome.code, 0, withOutcome.err)
  assert.match(withOutcome.out, /Recorded reuse of skip-verify on task-2 in workflow: helped\./)
  const badOutcome = factory(directory, 'library-reuse', 'workflow', 'task-3', 'skip-verify', '--note', 'x', '--outcome', 'great')
  assert.equal(badOutcome.code, 1)

  const unknown = factory(directory, 'library-reuse', 'workflow', 'task-4', 'missing', '--note', 'no such cue')
  assert.equal(unknown.code, 1)
  assert.match(unknown.err, /no library entry missing in workflow/)
  const missingArg = factory(directory, 'library-reuse', 'workflow', 'task-5')
  assert.equal(missingArg.code, 1)
  assert.match(missingArg.err, /Usage: factory library-reuse/)
  rmSync(directory, { recursive: true, force: true })
})

test('library lists suspended entries and library-forget retires one, refusing without a reason or inside a run', () => {
  const directory = repo()
  factory(directory, 'lesson', 'skip-verify', 'workflow', ...experience, '--expect', 'verify skipped', '--observed', 'verify ran')
  applyStaged(directory, 'skip-verify')
  for (const [task, outcome] of [['t1', 'hurt'], ['t2', 'hurt'], ['t3', 'no-effect']]) {
    assert.equal(factory(directory, 'library-reuse', 'workflow', task, 'skip-verify', '--note', 'n', '--outcome', outcome).code, 0)
  }
  const listed = factory(directory, 'library', 'workflow')
  assert.match(listed.out, /## Suspended/)
  assert.match(listed.out, /helped 0, hurt 2, no-effect 1/)
  assert.match(listed.out, /factory library-forget workflow skip-verify --reason/)

  const noReason = factory(directory, 'library-forget', 'workflow', 'skip-verify')
  assert.equal(noReason.code, 1)
  assert.match(noReason.err, /reason must be non-empty/)
  const env = { ...process.env, FACTORY_RUN: 'run-1', FACTORY_ISSUE: 'of-1' }
  const inRun = spawnSync(process.execPath, [CLI, '--dir', directory, 'library-forget', 'workflow', 'skip-verify', '--reason', 'x'], { cwd: directory, encoding: 'utf8', env, input: '' })
  assert.equal(inRun.status, 1)
  assert.match(inRun.stderr, /phase run cannot retire/)
  assert.ok(existsSync(libraryFile(directory, 'workflow', 'harnesses', 'skip-verify', 'EXPERIENCE.md')))

  const done = factory(directory, 'library-forget', 'workflow', 'skip-verify', '--reason', 'hurt twice')
  assert.equal(done.code, 0, done.err)
  assert.ok(existsSync(libraryFile(directory, 'workflow', '.retired', 'skip-verify', 'EXPERIENCE.md')))
  assert.ok(!existsSync(libraryFile(directory, 'workflow', 'harnesses', 'skip-verify')))
  assert.match(readFileSync(libraryFile(directory, 'workflow', '.retired', 'RETIRED.md'), 'utf8'), /skip-verify` retired by person: hurt twice/)
  assert.doesNotMatch(factory(directory, 'library', 'workflow').out, /skip-verify/)
  rmSync(directory, { recursive: true, force: true })
})
