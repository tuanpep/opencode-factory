import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { isPhaseMove } from '../dist/core/api.js'
import { pendingApprovals, readApprovals } from '../dist/core/approvals.js'
import { BOARD, OPEN_PHASES, PLAN_SECTIONS, checkPlan, currentPhase, decideApproval, moveIssue, parseReport, parseVerdict, phaseOf } from '../dist/core/board.js'
import { collectBoard } from '../dist/core/daemon.js'
import { cachedBeads, collectIssue } from '../dist/core/monitor.js'
import { appendFactoryEvent, factoryStatePath } from '../dist/core/state.js'
import { registerFactoryBoard } from '../dist/opencode/board.js'

function harness({ labels = ['factory:triage'], deny = [], plan } = {}) {
  const calls = []
  const events = []
  const issue = { id: 'app-a1', title: 'x', labels: [...labels] }
  const tools = {}
  const ctx = {
    tool: { transform: async (fn) => fn({ add: (value) => { tools[value.name] = value } }) },
    permission: { assert: async (input) => { calls.push(['assert', input.action, input.resources[0]]); if (deny.includes(input.action)) throw new Error(`${input.action} denied`) } },
    session: { get: async ({ sessionID }) => sessionID === 'ses_child' ? { parentID: 'ses_parent' } : { location: { directory: '/repo' } } },
  }
  const beads = {
    show: async () => issue,
    addLabel: async (_d, _k, label) => { calls.push(['add', label]); issue.labels.push(label) },
    removeLabel: async (_d, _k, label) => { calls.push(['remove', label]); issue.labels = issue.labels.filter((value) => value !== label) },
    close: async (_d, _k, reason) => { calls.push(['close', reason]) },
  }
  const ready = registerFactoryBoard(ctx, { beads, appendEvent: (directory, event) => events.push({ directory, ...event }), now: () => new Date('2026-12-08T00:00:00Z'), readPlan: () => { if (plan === undefined) throw new Error('ENOENT'); return plan } })
  const use = (name, input, agent = 'factory', sessionID = 'ses_parent') => tools[name].execute(input, { sessionID, agent, messageID: 'm', id: 't' })
  const call = (input, agent, sessionID) => use('factory_report_outcome', input, agent, sessionID)
  return { ready, call, use, tools, calls, events, issue }
}

const fullPlan = PLAN_SECTIONS.map((section) => `## ${section}\n\nText.\n`).join('\n')
const asserts = (h) => h.calls.filter(([kind]) => kind === 'assert').map(([, action, resource]) => [action, resource])

test('the board follows Mastra Factory: resting intake, working phases, terminal done and canceled', () => {
  assert.deepEqual(Object.keys(BOARD), ['intake', 'triage', 'planning', 'building', 'review', 'done', 'canceled'])
  assert.deepEqual(OPEN_PHASES, ['intake', 'triage', 'planning', 'building', 'review'])
  for (const [phase, { kind, outcomes }] of Object.entries(BOARD)) {
    assert.equal(Object.keys(outcomes).length === 0, kind === 'terminal', phase)
    for (const { to, label } of Object.values(outcomes)) {
      assert.ok(BOARD[to], `${phase} → ${to}`)
      assert.ok(label, phase)
    }
  }
  for (const { approve } of Object.values(BOARD.intake.outcomes)) assert.equal(approve, true)
  for (const phase of OPEN_PHASES) {
    for (const [outcome, { to, approve }] of Object.entries(BOARD[phase].outcomes)) if (['done', 'canceled'].includes(to)) assert.equal(approve, true, `${phase} → ${outcome}`)
  }
  assert.equal(BOARD.planning.outcomes.advance.exit, 'submit_plan')
  assert.equal(BOARD.review.outcomes.approve.exit, 'factory_record_review_verdict')
  assert.equal(BOARD.review.outcomes['request-changes'].to, 'building')
  assert.equal(BOARD.building.outcomes.replan.to, 'planning')
})

test('three board tools are registered for the right agents', async () => {
  const h = harness()
  await h.ready
  assert.deepEqual(Object.keys(h.tools).sort(), ['factory_record_review_verdict', 'factory_report_outcome', 'submit_plan'])
})

test('triage report moves the phase, sets ratings, and records one event', async () => {
  const h = harness({ labels: ['factory:triage', 'severity:low', 'other'] })
  await h.ready
  const message = await h.call({ issue: 'app-a1', phase: 'triage', outcome: 'advance', reason: 'Genuine regression.', summary: 'Verdict: reproduced', ratings: { severity: 'high', effort: 'low' } }, 'factory-triage', 'ses_child')
  assert.match(message.content, /from triage to planning \(advance: Worth fixing; plan it\)/)
  assert.deepEqual(h.issue.labels.sort(), ['effort:low', 'factory:planning', 'other', 'severity:high'])
  assert.deepEqual(asserts(h), [['factory_report_outcome', 'triage:advance']])
  assert.deepEqual(h.events, [{ directory: '/repo', at: '2026-12-08T00:00:00.000Z', issue: 'app-a1', session: 'ses_child', agent: 'factory-triage', source: 'factory_report_outcome', phase: 'triage', outcome: 'advance', to: 'planning', reason: 'Genuine regression.', ratings: { severity: 'high', effort: 'low' }, summary: 'Verdict: reproduced' }])
})

test('a report for the wrong phase or an unknown outcome changes nothing', async () => {
  const h = harness({ labels: ['factory:building'] })
  await h.ready
  await assert.rejects(h.call({ issue: 'app-a1', phase: 'triage', outcome: 'advance', reason: 'x' }), /is in phase building, not triage/)
  await assert.rejects(h.call({ issue: 'app-a1', phase: 'building', outcome: 'approve', reason: 'x' }), /not allowed from building. Allowed: review, replan, done, cancel/)
  await assert.rejects(h.call({ issue: 'app-a1', phase: 'done', outcome: 'cancel', reason: 'x' }), /Unknown Factory phase/)
  assert.deepEqual(h.calls.filter(([kind]) => kind !== 'assert'), [])
  assert.deepEqual(h.events, [])
})

test('legacy plan and build labels are read as planning and building and replaced on the next move', async () => {
  assert.deepEqual(currentPhase(['factory:build']), { phase: 'building', label: 'factory:build' })
  assert.equal(phaseOf(['factory:plan']), 'planning')
  const h = harness({ labels: ['factory:build'] })
  await h.ready
  await h.call({ issue: 'app-a1', phase: 'building', outcome: 'review', reason: 'Tests pass.' })
  assert.deepEqual(h.issue.labels, ['factory:review'])
})

test('exit-tool outcomes cannot be reported directly', async () => {
  const planning = harness({ labels: ['factory:planning'] })
  await planning.ready
  await assert.rejects(planning.call({ issue: 'app-a1', phase: 'planning', outcome: 'advance', reason: 'x' }), /reported only by submit_plan/)
  const review = harness({ labels: ['factory:review'] })
  await review.ready
  await assert.rejects(review.call({ issue: 'app-a1', phase: 'review', outcome: 'approve', reason: 'x' }), /reported only by factory_record_review_verdict/)
  assert.deepEqual(planning.issue.labels, ['factory:planning'])
})

test('submit_plan checks the plan, asks the person, and moves planning to building', async () => {
  const missing = harness({ labels: ['factory:planning'] })
  await missing.ready
  await assert.rejects(missing.use('submit_plan', { issue: 'app-a1', plan: '.factory/plans/app-a1.md', reason: 'x' }), /does not exist/)
  const partial = harness({ labels: ['factory:planning'], plan: '# Plan\n\n## Goal\n\nx\n' })
  await partial.ready
  await assert.rejects(partial.use('submit_plan', { issue: 'app-a1', plan: '.factory/plans/app-a1.md', reason: 'x' }), /missing sections: Scope, Steps/)
  const refused = harness({ labels: ['factory:planning'], plan: fullPlan, deny: ['factory_approve'] })
  await refused.ready
  await assert.rejects(refused.use('submit_plan', { issue: 'app-a1', plan: '.factory/plans/app-a1.md', reason: 'x' }), /factory_approve denied/)
  assert.deepEqual(refused.issue.labels, ['factory:planning'])
  const h = harness({ labels: ['factory:planning'], plan: fullPlan })
  await h.ready
  await h.use('submit_plan', { issue: 'app-a1', plan: '.factory/plans/app-a1.md', reason: 'Fix the parser.' })
  assert.deepEqual(asserts(h), [['submit_plan', 'planning:advance'], ['factory_approve', 'planning:advance']])
  assert.deepEqual(h.issue.labels, ['factory:building'])
  assert.equal(h.events[0].artifact, '.factory/plans/app-a1.md')
  assert.equal(h.events[0].source, 'submit_plan')
  await assert.rejects(h.use('submit_plan', { issue: 'app-a1', plan: '.factory/plans/app-a1.md', reason: 'x' }, 'code'), /factory or factory-run-planning agent/)
})

test('plan sections are matched as headings, case and emphasis aside', () => {
  const text = PLAN_SECTIONS.map((section) => `### **${section.toUpperCase()}:**`).join('\n')
  checkPlan('/repo', '.factory/plans/a-1.md', () => text)
  for (const plan of ['plans/a-1.md', '.factory/plans/../x.md', '.factory/plans/a-1.txt', '/etc/a.md']) {
    assert.throws(() => checkPlan('/repo', plan, () => text), /needs the plan path/)
  }
})

test('review verdicts: approve closes after approval, request-changes returns to building', async () => {
  const approved = harness({ labels: ['factory:review'] })
  await approved.ready
  await approved.use('factory_record_review_verdict', { issue: 'app-a1', verdict: 'approve', reason: 'Verified and reviewed.', followUps: ['Rename helper'] }, 'review', 'ses_child')
  assert.deepEqual(approved.calls.map(([kind, a, b]) => [kind, a, b].filter(Boolean)), [
    ['assert', 'factory_record_review_verdict', 'review:approve'], ['assert', 'factory_approve', 'review:approve'],
    ['add', 'factory:done'], ['remove', 'factory:review'], ['close', 'Verified and reviewed.'],
  ])
  assert.deepEqual(approved.events[0].followUps, ['Rename helper'])
  assert.deepEqual(approved.events[0].blocking, [])
  const changes = harness({ labels: ['factory:review'] })
  await changes.ready
  await changes.use('factory_record_review_verdict', { issue: 'app-a1', verdict: 'request-changes', reason: 'Test passes on base.', blocking: ['Proving test does not fail on base'] })
  assert.deepEqual(changes.issue.labels, ['factory:building'])
  assert.equal(asserts(changes).some(([action]) => action === 'factory_approve'), false)
})

test('a verdict must agree with its findings', () => {
  assert.throws(() => parseVerdict({ issue: 'a-1', verdict: 'approve', reason: 'x', blocking: ['bug'] }), /cannot approve/)
  assert.throws(() => parseVerdict({ issue: 'a-1', verdict: 'request-changes', reason: 'x' }), /at least one blocking/)
  assert.throws(() => parseVerdict({ issue: 'a-1', verdict: 'maybe', reason: 'x' }), /approve or request-changes/)
  assert.throws(() => parseVerdict({ issue: 'a-1', verdict: 'approve', reason: 'x', followUps: [''] }), /followUps must be a list/)
})

test('an inline approval refusal is history, not a pending approval or a board move', async () => {
  const h = harness({ labels: ['factory:planning'], plan: fullPlan, deny: ['factory_approve'] })
  await h.ready
  await assert.rejects(h.use('submit_plan', { issue: 'app-a1', plan: '.factory/plans/app-a1.md', reason: 'x' }), /factory_approve denied/)
  assert.deepEqual(h.issue.labels, ['factory:planning'])
  const [event] = h.events
  assert.equal(h.events.length, 1)
  assert.equal(isPhaseMove(event), false)
  for (const key of ['phase', 'outcome', 'to', 'approval']) assert.equal(Object.hasOwn(event, key), false, key)
  assert.deepEqual(event.explanation, {
    rule: 'approval-required', phase: 'planning', outcome: 'advance', decision: 'not-granted',
    evidence: { kind: 'approval-prompt', resource: 'planning:advance' },
  })
})

test('issue history explains approval waits, rejections and apply failures without rewriting legacy events', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'factory-history-'))
  try {
    execFileSync('git', ['init', '-q'], { cwd: directory })
    const id = 'app-1'
    const issue = { id, labels: ['factory:planning'] }
    const beads = { show: () => issue, addLabel: () => assert.fail('must not move'), removeLabel: () => assert.fail('must not move') }
    const legacy = [
      { issue: id, at: '2026-12-08T00:00:00Z', phase: 'triage', outcome: 'advance', to: 'planning' },
      { issue: id, at: '2026-12-08T00:01:00Z', station: 'qualification', mode: 'shadow', verdict: 'unverified', blocked: false },
    ]
    const statePath = factoryStatePath(directory, '.')
    mkdirSync(statePath)
    writeFileSync(factoryStatePath(directory, 'events.jsonl'), legacy.map(event => JSON.stringify(event)).join('\n') + '\n')
    const report = parseReport({ issue: id, phase: 'planning', outcome: 'advance', reason: 'The plan', artifact: '.factory/plans/app-1.md' }, undefined, 'submit_plan')
    await moveIssue(directory, report, { beads })
    const [approval] = pendingApprovals(directory)
    const snapshot = () => readdirSync(statePath).sort().map(name => [name, readFileSync(join(statePath, name), 'utf8')])
    const before = snapshot()
    const pending = await collectIssue(directory, id, { beads })
    assert.deepEqual(snapshot(), before)
    assert.equal(pending.approvals[0].id, approval.id)
    const wait = pending.events.at(-1)
    assert.deepEqual(pending.events.slice(0, -1), legacy)
    assert.deepEqual(pending.events.map(isPhaseMove), [true, false, false])
    const explains = {
      rule: 'approval-required', phase: 'planning', outcome: 'advance',
      evidence: { kind: 'approval', id: approval.id },
    }
    assert.equal(isPhaseMove(wait), false)
    assert.deepEqual(wait.explanation, { ...explains, decision: 'pending' })

    await decideApproval(directory, approval.id, 'reject', { beads, by: 'test person' })
    const after = snapshot()
    const rejected = await collectIssue(directory, id, { beads })
    assert.deepEqual(snapshot(), after)
    assert.equal(rejected.phase, 'planning')
    assert.deepEqual(rejected.approvals, [])
    assert.equal(isPhaseMove(rejected.events.at(-1)), false)
    assert.deepEqual(rejected.events.at(-1).explanation, { ...explains, decision: 'rejected' })

    await moveIssue(directory, report, { beads })
    const [retry] = pendingApprovals(directory)
    issue.labels = ['factory:triage']
    await assert.rejects(decideApproval(directory, retry.id, 'approve', { beads }), /is in phase triage, not planning/)
    assert.equal(readApprovals(directory).find(item => item.id === retry.id).status, 'failed')
    const failed = (await collectIssue(directory, id, { beads })).events.at(-1)
    for (const key of ['phase', 'outcome', 'to']) assert.equal(Object.hasOwn(failed, key), false, key)
    assert.equal(isPhaseMove(failed), false)
    assert.deepEqual(failed.explanation, { ...explains, decision: 'apply-failed', evidence: { kind: 'approval', id: retry.id } })
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test('shadow qualification is advisory and its history cannot match a phase outcome', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'factory-shadow-proof-'))
  try {
    const git = (...args) => execFileSync('git', args, { cwd: directory })
    git('init', '-q')
    writeFileSync(join(directory, 'factory.json'), '{"qualification":"shadow"}')
    git('add', 'factory.json')
    git('-c', 'user.name=Factory', '-c', 'user.email=factory@example.invalid', 'commit', '-qm', 'Shadow mode')
    writeFileSync(join(directory, 'factory.json'), '{"qualification":"enforce"}')
    const issue = { id: 'app-1', issue_type: 'bug', labels: ['factory:building'] }
    const beads = {
      show: () => issue,
      addLabel: (_dir, _id, label) => issue.labels.push(label),
      removeLabel: (_dir, _id, label) => { issue.labels = issue.labels.filter(value => value !== label) },
    }
    const report = parseReport({ issue: issue.id, phase: 'building', outcome: 'review', reason: 'Try the handoff' })
    await moveIssue(directory, report, { beads })
    const { events: [proof, move] } = await collectIssue(directory, issue.id, { beads })
    assert.deepEqual(issue.labels, ['factory:review'])
    assert.equal(proof.verdict, 'unverified')
    assert.equal(proof.blocked, false)
    assert.deepEqual(proof.explanation, {
      rule: 'qualification', mode: 'shadow', phase: 'building', outcome: 'review', decision: 'advisory',
      evidence: { kind: 'bug-proof-receipts', repro: 'receipts/app-1.repro.json', fix: 'receipts/app-1.fix.json' },
    })
    for (const key of ['phase', 'outcome', 'to']) assert.equal(Object.hasOwn(proof, key), false, key)
    assert.equal(isPhaseMove(proof), false)
    assert.equal(isPhaseMove(move), true)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test('the triage station cannot report other phases and other agents cannot report at all', async () => {
  const h = harness({ labels: ['factory:planning'] })
  await h.ready
  await assert.rejects(h.call({ issue: 'app-a1', phase: 'planning', outcome: 'rest', reason: 'x' }, 'factory-triage'), /reports only triage outcomes/)
  await assert.rejects(h.call({ issue: 'app-a1', phase: 'planning', outcome: 'rest', reason: 'x' }, 'code'), /factory or factory-triage or factory-run-triage/)
  await assert.rejects(h.use('factory_record_review_verdict', { issue: 'app-a1', verdict: 'approve', reason: 'x' }, 'code'), /factory or review or factory-run-review agent/)
  assert.deepEqual(h.issue.labels, ['factory:planning'])
})

test('report input is validated before any Beads call', () => {
  assert.throws(() => parseReport({ issue: '../x', phase: 'triage', outcome: 'advance', reason: 'x' }), /Beads issue ID/)
  assert.throws(() => parseReport({ issue: 'a-1', phase: 'building', outcome: 'review', reason: 'x', artifact: '/etc/passwd.md' }), /repo-relative Markdown/)
  assert.throws(() => parseReport({ issue: 'a-1', phase: 'building', outcome: 'replan', reason: 'x', ratings: { severity: 'high' } }), /only from triage/)
  assert.throws(() => parseReport({ issue: 'a-1', phase: 'triage', outcome: 'advance', reason: 'x', ratings: { severity: 'huge' } }), /Invalid severity/)
  assert.throws(() => parseReport({ issue: 'a-1', phase: 'triage', outcome: 'advance', reason: '' }), /reason must be/)
  assert.throws(() => phaseOf(['factory:planning', 'factory:build']), /several Factory phases/)
})

test('events are appended inside the Git directory, invisible to git status', () => {
  const directory = mkdtempSync(join(tmpdir(), 'factory-events-'))
  try {
    execFileSync('git', ['init', '-q'], { cwd: directory })
    appendFactoryEvent(directory, { issue: 'a-1', phase: 'triage' })
    appendFactoryEvent(directory, { issue: 'a-1', phase: 'planning' })
    const path = factoryStatePath(directory, 'events.jsonl')
    assert.match(path, /\.git[\\/]factory[\\/]events\.jsonl$/)
    assert.deepEqual(readFileSync(path, 'utf8').trim().split('\n').map((line) => JSON.parse(line).phase), ['triage', 'planning'])
    assert.equal(execFileSync('git', ['status', '--porcelain'], { cwd: directory, encoding: 'utf8' }), '')
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test('artifacts may live in a dot folder but never under .git', () => {
  assert.equal(parseReport({ issue: 'a-1', phase: 'building', outcome: 'review', reason: 'x', artifact: '.factory/notes/a-1.md' }).artifact, '.factory/notes/a-1.md')
  for (const artifact of ['.git/plan.md', '../plan.md', '.factory/../x.md', '.factory/plans/a-1.txt']) {
    assert.throws(() => parseReport({ issue: 'a-1', phase: 'building', outcome: 'review', reason: 'x', artifact }), /repo-relative Markdown/)
  }
})

test('under the harness (FACTORY_RUN), the plugin records approvals instead of prompting the host', async () => {
  const { hostApprover } = await import('../dist/opencode/board.js')
  const asked = []
  const ctx = { permission: { assert: async (input) => { asked.push(input.action) } } }
  assert.equal(hostApprover(ctx, 'ses_a', undefined, { FACTORY_RUN: 'run-1' }), undefined)
  const approve = hostApprover(ctx, 'ses_a', undefined, {})
  assert.equal(await approve({ phase: 'planning', outcome: 'advance' }), 'approved')
  assert.deepEqual(asked, ['factory_approve'])
})

test('the board reads every card in one Beads call and shares a slow read instead of repeating it', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'factory-board-bulk-'))
  try {
    execFileSync('git', ['init', '-q'], { cwd: directory })
    const events = ['app-1', 'app-2', 'app-gone'].map((issue) => ({ at: '2026-01-01T00:00:00.000Z', issue, outcome: 'advance', to: 'building' }))
    const calls = []
    const showMany = async (_dir, ids) => {
      calls.push(ids)
      return new Map(ids.filter((id) => id !== 'app-gone').map((id) => [id, { id, title: id, status: 'open', labels: ['factory:building'] }]))
    }
    const show = () => assert.fail('show per card must not run when showMany is given')
    const board = await collectBoard(directory, { show, showMany, events, runs: [] })
    assert.deepEqual(calls, [['app-1', 'app-2', 'app-gone']])
    assert.deepEqual(board.columns.building.map((card) => card.id), ['app-1', 'app-2'])
    assert.deepEqual(board.problems, [{ id: 'app-gone', error: 'Beads has no issue app-gone.' }])

    const busy = await collectBoard(directory, { showMany: async () => { throw new Error('Beads command failed. (bd list timed out after 120s)') }, events, runs: [] })
    assert.deepEqual(busy.problems, [{ id: 'beads', error: 'Beads command failed. (bd list timed out after 120s)' }], 'a failed store read is one problem, not one per card')

    let clock = 0
    let started = 0
    let finish
    const slow = { show: () => { started++; return new Promise((resolve) => { finish = resolve }) }, children: () => [], swarm: () => ({}), ready: () => [], isReady: () => true, claim() {}, claimAs() {}, addLabel() {}, removeLabel() {}, close() {}, reopen() {} }
    const beads = cachedBeads(slow, 3000, () => clock)
    const first = beads.show(directory, 'app-1')
    clock = 10000
    const second = beads.show(directory, 'app-1')
    assert.equal(started, 1, 'a read still in flight is shared past the TTL')
    finish({ id: 'app-1' })
    assert.deepEqual(await first, await second)
    await new Promise((resolve) => setImmediate(resolve))
    clock = 12000
    beads.show(directory, 'app-1')
    assert.equal(started, 1, 'the answer is kept for the TTL after it arrives')
    clock = 13001
    beads.show(directory, 'app-1')
    assert.equal(started, 2)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test('intake releases the claim and builds nothing when a dependency reopens between the ready check and the claim', async () => {
  const { intakeIssue } = await import('../dist/core/intake.js')
  const reads = []
  const issues = [{ id: 'app-a1', title: 'x', status: 'open', labels: [], dependencies: [] }, { id: 'app-a1', title: 'x', status: 'in_progress', labels: [], dependencies: [{ id: 'app-b2', status: 'open', dependency_type: 'blocks' }] }]
  const steps = []
  const files = { exists: () => false, write: () => steps.push('write'), remove() {}, ensureIgnored() {} }
  const overrides = {
    git: () => '', files,
    getIssue: async () => { reads.push(1); return issues[Math.min(reads.length - 1, 1)] },
    isReady: async () => true,
    claim: async (_d, key, session) => steps.push(`claim ${key} ${session}`),
    release: async (_d, key, actor) => steps.push(`release ${key} ${actor}`),
    addLabel: async () => steps.push('label'),
  }
  await assert.rejects(intakeIssue('/repo', { key: 'app-a1', session: 'ses_x', overrides }), /became blocked by app-b2 after the ready check.*released the claim/)
  assert.deepEqual(steps, ['claim app-a1 ses_x', 'release app-a1 factory-ses_x'])
})

test('intake keeps the claim when the dependencies are still closed after claiming', async () => {
  const { intakeIssue } = await import('../dist/core/intake.js')
  const steps = []
  const issue = { id: 'app-a1', title: 'x', status: 'open', labels: [], dependencies: [{ id: 'app-b2', status: 'closed', dependency_type: 'blocks' }, { id: 'app-p', status: 'open', dependency_type: 'parent-child' }] }
  const overrides = {
    git: (_d, args) => args.includes('rev-parse') ? '.git/info/exclude' : '', files: { exists: () => false, write() {}, remove() {}, ensureIgnored() {} },
    getIssue: async () => issue, isReady: async () => true, claim: async () => steps.push('claim'), release: async () => steps.push('release'), addLabel: async () => steps.push('label'),
  }
  const result = await intakeIssue('/repo', { key: 'app-a1', session: 'ses_x', overrides })
  assert.match(result.message, /claimed app-a1/)
  assert.deepEqual(steps, ['claim', 'label'])
})

test('a building run does not start without a test command, an approved plan, or a clean first checkout', async () => {
  const { runPhase } = await import('../dist/core/runner.js')
  const { parseFactoryConfig } = await import('../dist/core/config.js')
  const root = mkdtempSync(join(tmpdir(), 'factory-ready-'))
  try {
    execFileSync('git', ['init', '-q'], { cwd: root })
    const withTest = parseFactoryConfig('{"test": ["node", "--test", "{test}"], "runner": {"command": ["x", "{prompt}"]}}')
    const withoutTest = parseFactoryConfig('{"runner": {"command": ["x", "{prompt}"]}}', { requireTest: false })
    const issue = { id: 'app-a1', title: 'x', status: 'open', labels: ['factory:building'] }
    let spawned = 0
    const overrides = (config, gitStatus = () => '') => ({ config, show: async () => issue, gitStatus, spawn: async () => { spawned++; throw new Error('must not spawn') } })
    const events = () => readFileSync(factoryStatePath(root, 'events.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line))
    const approve = (extra = {}) => appendFactoryEvent(root, { issue: 'app-a1', phase: 'planning', outcome: 'advance', to: 'building', ...extra })

    await assert.rejects(runPhase(root, 'app-a1', { overrides: overrides(withoutTest) }), /not ready to build: no test command/)
    await assert.rejects(runPhase(root, 'app-a1', { overrides: overrides(withTest) }), /not ready to build: no approved plan/)
    approve({ status: 'pending' })
    await assert.rejects(runPhase(root, 'app-a1', { overrides: overrides(withTest) }), /no approved plan/)
    approve()
    await assert.rejects(runPhase(root, 'app-a1', { overrides: overrides(withTest, () => ' M src/a.ts\n') }), /not ready to build: the checkout is dirty/)
    assert.equal(spawned, 0)
    const held = events().filter((event) => event.outcome === 'not-ready')
    assert.equal(held.length, 4)
    assert.match(held[0].reason, /test command/)
    assert.equal(held[0].phase, 'building')
    // A dirty checkout passes the check once a build ran before (the review loop leaves uncommitted work) and in a worktree.
    appendFactoryEvent(root, { issue: 'app-a1', phase: 'building', outcome: 'review', to: 'review' })
    await assert.rejects(runPhase(root, 'app-a1', { overrides: overrides(withTest, () => ' M src/a.ts\n') }), /must not spawn|runner/)
    assert.equal(spawned, 1)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
