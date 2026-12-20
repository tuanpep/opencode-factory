import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { claimBeadsIssue, isBeadsIssueReady, readBeadsIssue } from '../dist/core/beads.js'
import { intakeIssue } from '../dist/core/intake.js'
import { runFactoryIntake } from '../dist/opencode/intake.js'

test('real Beads intake checks dependencies and claims without overwriting another actor', { skip: process.env.FACTORY_TEST_BEADS !== '1', timeout: 120000 }, async () => {
  const directory = mkdtempSync(join(tmpdir(), 'factory-beads-'))
  const run = (command, args) => {
    const result = spawnSync(command, args, { cwd: directory, encoding: 'utf8', timeout: 30000, windowsHide: true })
    assert.equal(result.status, 0, `${command} ${args.join(' ')} failed: ${result.stderr || result.error}`)
    return result.stdout
  }
  try {
    run('git', ['init', '-q'])
    run('bd', ['init', '--non-interactive', '--skip-agents', '--skip-hooks', '-p', 'fac'])
    const create = (title) => JSON.parse(run('bd', ['create', title, '--json'])).id
    const blocker = create('Blocker')
    const blocked = create('Blocked issue')
    const issue = create('Ready issue')
    run('bd', ['dep', 'add', blocked, blocker])
    assert.equal(isBeadsIssueReady(directory, blocked), false)
    assert.equal(isBeadsIssueReady(directory, issue), true)
    const childSessions = []
    const notices = []
    const ctx = { session: {
      get: async () => ({ location: { directory }, model: { providerID: 'test', id: 'test' } }),
      create: async (input) => { childSessions.push(input); return { id: 'ses_triage' } },
      prompt: async () => {},
      synthetic: async (input) => { notices.push(input.text) },
    } }
    await assert.rejects(runFactoryIntake(ctx, { sessionID: 'ses_blocked', text: blocked }), /not ready|blocked/)
    assert.equal(childSessions.length, 0)
    await runFactoryIntake(ctx, { sessionID: 'ses_first', text: issue })
    const claimed = readBeadsIssue(directory, issue)
    assert.equal(claimed.status, 'in_progress')
    assert.equal(claimed.assignee, 'factory-ses_first')
    assert.ok(claimed.labels?.includes('factory:triage'), 'intake labels the claimed issue with its Factory phase')
    assert.equal(childSessions[0].parentID, 'ses_first')
    assert.match(notices[0], /claimed/)
    assert.throws(() => claimBeadsIssue(directory, issue, 'ses_second'), /Beads command failed/)
    assert.equal(readBeadsIssue(directory, issue).assignee, 'factory-ses_first')
  } finally {
    rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})

test('real Beads intake releases the claim when a dependency appears between the ready check and the claim', { skip: process.env.FACTORY_TEST_BEADS !== '1', timeout: 120000 }, async () => {
  const directory = mkdtempSync(join(tmpdir(), 'factory-beads-race-'))
  const run = (command, args) => {
    const result = spawnSync(command, args, { cwd: directory, encoding: 'utf8', timeout: 30000, windowsHide: true })
    assert.equal(result.status, 0, `${command} ${args.join(' ')} failed: ${result.stderr || result.error}`)
    return result.stdout
  }
  try {
    run('git', ['init', '-q'])
    run('bd', ['init', '--non-interactive', '--skip-agents', '--skip-hooks', '-p', 'fac'])
    const create = (title) => JSON.parse(run('bd', ['create', title, '--json'])).id
    const blocker = create('Blocker')
    const issue = create('Raced issue')
    // The ready check passes, then the dependency lands before the claim.
    const overrides = { isReady: () => { run('bd', ['dep', 'add', issue, blocker]); return true } }
    await assert.rejects(intakeIssue(directory, { key: issue, session: 'ses_race', overrides }), /became blocked by .* released the claim/)
    const after = readBeadsIssue(directory, issue)
    assert.equal(after.status, 'open')
    assert.ok(!after.assignee)
    assert.ok(!after.labels?.includes('factory:triage'))
  } finally {
    rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})
