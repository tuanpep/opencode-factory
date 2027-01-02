import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { addBeadsLabel, claimBeadsIssue, claimBeadsIssueAs, closeBeadsIssue, createBeadsChild, isBeadsIssueReady, listBeadsChildrenAsync, listBeadsIssuesAsync, listReadyChildrenAsync, readBeadsIssue, readBeadsIssuesAsync, releaseBeadsClaim, reopenBeadsIssue, validateSwarmAsync } from '../dist/core/beads.js'
import { intakeIssue } from '../dist/core/intake.js'
import { runFactoryIntake } from '../dist/opencode/intake.js'

// Intake needs a clean checkout, and a project commits its Beads files.
function commitBeads(run) {
  run('git', ['add', '-A'])
  run('git', ['-c', 'user.name=Factory test', '-c', 'user.email=factory@example.invalid', 'commit', '-qm', 'base'])
}

test('real Beads intake checks dependencies and claims without overwriting another actor', { skip: process.env.FACTORY_TEST_BEADS !== '1', timeout: 120000 }, async () => {
  const directory = mkdtempSync(join(tmpdir(), 'factory-beads-'))
  const run = (command, args) => {
    const result = spawnSync(command, args, { cwd: directory, encoding: 'utf8', timeout: 30000, windowsHide: true })
    assert.equal(result.status, 0, `${command} ${args.join(' ')} failed: ${result.stderr || result.error}`)
    return result.stdout
  }
  try {
    run('git', ['init', '-q'])
    run('br', ['init', '--prefix', 'fac'])
    const create = (title) => JSON.parse(run('br', ['create', title, '--json'])).id
    const blocker = create('Blocker')
    const blocked = create('Blocked issue')
    const issue = create('Ready issue')
    run('br', ['dep', 'add', blocked, blocker])
    assert.equal(isBeadsIssueReady(directory, blocked), false)
    assert.equal(isBeadsIssueReady(directory, issue), true)
    commitBeads(run)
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

test('real Beads intake refuses the claim when a dependency appears between the ready check and the claim', { skip: process.env.FACTORY_TEST_BEADS !== '1', timeout: 120000 }, async () => {
  const directory = mkdtempSync(join(tmpdir(), 'factory-beads-race-'))
  const run = (command, args) => {
    const result = spawnSync(command, args, { cwd: directory, encoding: 'utf8', timeout: 30000, windowsHide: true })
    assert.equal(result.status, 0, `${command} ${args.join(' ')} failed: ${result.stderr || result.error}`)
    return result.stdout
  }
  try {
    run('git', ['init', '-q'])
    run('br', ['init', '--prefix', 'fac'])
    const create = (title) => JSON.parse(run('br', ['create', title, '--json'])).id
    const blocker = create('Blocker')
    const issue = create('Raced issue')
    commitBeads(run)
    // The ready check passes, then the dependency lands before the claim.
    const overrides = { isReady: () => { run('br', ['dep', 'add', issue, blocker, '--no-auto-flush']); return true } }
    await assert.rejects(intakeIssue(directory, { key: issue, session: 'ses_race', overrides }), /br update exited 4: .*cannot claim blocked issue/)
    const after = readBeadsIssue(directory, issue)
    assert.equal(after.status, 'open')
    assert.ok(!after.assignee)
    assert.ok(!after.labels?.includes('factory:triage'))
  } finally {
    rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})

test('real Beads epic reads, claim rules, and writes that leave the checkout clean', { skip: process.env.FACTORY_TEST_BEADS !== '1', timeout: 120000 }, async () => {
  const directory = mkdtempSync(join(tmpdir(), 'factory-beads-epic-'))
  const run = (command, args) => {
    const result = spawnSync(command, args, { cwd: directory, encoding: 'utf8', timeout: 30000, windowsHide: true })
    assert.equal(result.status, 0, `${command} ${args.join(' ')} failed: ${result.stderr || result.error}`)
    return result.stdout
  }
  const ids = (issues) => issues.map((issue) => issue.id)
  try {
    run('git', ['init', '-q'])
    run('br', ['init', '--prefix', 'fac'])
    const create = (...args) => JSON.parse(run('br', ['create', ...args, '--json'])).id
    const epic = create('Epic', '--type', 'epic')
    const outside = create('Outside')
    const [a, b, c] = ['A', 'B', 'C'].map((title) => createBeadsChild(directory, { parent: epic, title, description: `${title} text` }))
    run('br', ['dep', 'add', b, a])
    run('br', ['dep', 'add', c, outside])
    commitBeads(run)

    const children = await listBeadsChildrenAsync(directory, epic)
    assert.deepEqual(ids(children), [a, b, c])
    assert.equal(children[0].description, 'A text')
    assert.deepEqual(children[1].dependencies.find((dep) => dep.type === 'blocks'), { issue_id: b, depends_on_id: a, type: 'blocks' })
    assert.deepEqual(ids(await listReadyChildrenAsync(directory, epic)), [a])
    const swarm = await validateSwarmAsync(directory, epic)
    assert.equal(swarm.swarmable, true)
    assert.deepEqual(swarm.ready_fronts, [{ wave: 0, issues: [a, c] }, { wave: 1, issues: [b] }])
    assert.deepEqual(swarm.warnings, [`${c} depends on ${outside} (outside epic)`])
    const all = new Map((await listBeadsIssuesAsync(directory)).map((issue) => [issue.id, issue.parent]))
    assert.deepEqual([...all].sort(), [[a, epic], [b, epic], [c, epic], [epic, undefined], [outside, undefined]].sort())
    assert.deepEqual([...(await readBeadsIssuesAsync(directory, [a, 'fac-nope'])).keys()], [a], 'an unknown ID is left out')

    claimBeadsIssueAs(directory, a, 'factory-auto-x')
    addBeadsLabel(directory, a, 'factory:building')
    assert.throws(() => releaseBeadsClaim(directory, a, 'factory-auto-y'), /no longer holds/)
    releaseBeadsClaim(directory, a, 'factory-auto-x')
    assert.deepEqual([readBeadsIssue(directory, a).status, readBeadsIssue(directory, a).assignee], ['open', undefined])
    claimBeadsIssueAs(directory, a, 'factory-auto-x')
    closeBeadsIssue(directory, a, 'done')
    closeBeadsIssue(directory, a, 'done again')
    assert.equal(readBeadsIssue(directory, a).close_reason, 'done', 'closing a closed issue changes nothing')
    assert.deepEqual(ids(await listReadyChildrenAsync(directory, epic)), [b])
    reopenBeadsIssue(directory, a, 'again')
    assert.equal(readBeadsIssue(directory, a).status, 'open')
    run('br', ['update', b, '--claim', '--actor', 'someone-else', '--force', '--no-auto-flush', '--json'])
    assert.throws(() => closeBeadsIssue(directory, b, 'mine'), /claimed by someone-else/)
    assert.throws(() => readBeadsIssue(directory, 'fac-nope'), /br show exited 3: Issue not found: fac-nope/)
    assert.equal(run('git', ['status', '--porcelain']), '', 'Factory writes leave the committed export alone')
  } finally {
    rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})
