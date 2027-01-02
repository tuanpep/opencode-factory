// Linear as the tracker: milestones are epics, Todo issues are the plan, Done means the pull request merged.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { parseClaims, readAutoState, runAuto, startEpic } from '../dist/core/auto.js'
import { moveIssue, parseReport, parseVerdict } from '../dist/core/board.js'
import { parseFactoryConfig } from '../dist/core/config.js'
import { intakeIssue } from '../dist/core/intake.js'
import { LINEAR_QUERIES, createLinear, plainLinearText } from '../dist/core/linear.js'
import { runOver9 } from '../dist/core/over9.js'
import { phaseEnvironment } from '../dist/core/run-env.js'
import { trackerFor } from '../dist/core/tracker.js'

const M1 = '11111111-0000-4000-8000-000000000000'
const M2 = '22222222-0000-4000-8000-000000000000'
const STATES = [['backlog', 'Backlog'], ['unstarted', 'Todo'], ['started', 'In Progress'], ['started', 'In Review'], ['completed', 'Done'], ['canceled', 'Canceled']]
  .map(([type, name], position) => ({ id: name, name, type, position }))

// Issue text is complete, so an unattended run builds it without a planning session first.
function fakeLinear(issues) {
  const db = new Map(issues.map((issue, index) => [issue.id, { labels: [], blockedBy: [], priority: 3, state: 'Todo', milestone: M1, uuid: `uuid-${index}`, comments: [], ...issue, description: `${issue.description ?? 'Build it.'}\n\nDone when: the tests pass.` }]))
  const history = []
  const type = (issue) => STATES.find((state) => state.name === issue.state).type
  const brief = (issue) => ({ identifier: issue.id, state: { type: type(issue) }, projectMilestone: issue.milestone ? { id: issue.milestone } : null })
  const view = (issue) => ({
    ...brief(issue), id: issue.uuid, title: issue.title ?? issue.id, description: issue.description, priority: issue.priority, team: { id: 'team' }, project: { id: 'project' },
    labels: { nodes: issue.labels.map((name) => ({ name })) },
    children: { nodes: [...db.values()].filter((item) => item.parentIssue === issue.id).map(brief), pageInfo: { hasNextPage: false } },
    inverseRelations: { nodes: issue.blockedBy.map((id) => ({ type: 'blocks', issue: brief(db.get(id)) })), pageInfo: { hasNextPage: false } },
  })
  const answer = {
    [LINEAR_QUERIES.project]: () => ({ project: { id: 'project', projectMilestones: { nodes: [{ id: M2, name: 'Second', sortOrder: 2 }, { id: M1, name: 'First', sortOrder: 1 }], pageInfo: { hasNextPage: false } } } }),
    [LINEAR_QUERIES.issue]: ({ id }) => ({ issue: view(db.get(id)) }),
    [LINEAR_QUERIES.issues]: ({ filter, after }) => {
      const all = [...db.values()].filter((issue) => !filter.projectMilestone || issue.milestone === filter.projectMilestone.id.eq)
        .filter((issue) => !filter.number || filter.number.in.includes(Number(issue.id.split('-')[1])))
      const start = Number(after ?? 0)
      return { issues: { nodes: all.slice(start, start + 2).map(view), pageInfo: { hasNextPage: start + 2 < all.length, endCursor: String(start + 2) } } }
    },
    [LINEAR_QUERIES.states]: () => ({ team: { states: { nodes: STATES } } }),
    [LINEAR_QUERIES.update]: ({ id, input }) => {
      const issue = [...db.values()].find((item) => item.uuid === id)
      issue.state = input.stateId
      history.push(`${issue.id}:${issue.state}`)
      return { issueUpdate: { success: true } }
    },
    [LINEAR_QUERIES.create]: ({ input }) => {
      const id = `AGE-${100 + db.size}`
      // Linear stores rich text, so Markdown comes back reformatted.
      db.set(id, { id, uuid: `uuid-${id}`, title: input.title, description: input.description.replaceAll('- ', '* '), labels: [], blockedBy: [], priority: input.priority, state: input.stateId, milestone: input.projectMilestoneId, comments: [] })
      return { issueCreate: { success: true, issue: { identifier: id } } }
    },
    [LINEAR_QUERIES.comment]: ({ input }) => {
      [...db.values()].find((item) => item.uuid === input.issueId).comments.push(input.body)
      return { commentCreate: { success: true } }
    },
  }
  const fetch = async (_url, { headers, body }) => {
    assert.equal(headers.authorization, 'lin_key')
    const { query, variables } = JSON.parse(body)
    return new Response(JSON.stringify({ data: answer[query](variables) }))
  }
  const clock = { skew: 0 }
  return { db, history, clock, tracker: createLinear({ project: 'project' }, { fetch, key: () => 'lin_key', now: () => Date.now() + clock.skew }) }
}

function project() {
  const root = mkdtempSync(join(tmpdir(), 'factory-linear-'))
  const directory = join(root, 'repo')
  const remote = join(root, 'remote.git')
  execFileSync('git', ['init', '-q', '-b', 'main', directory])
  const git = (...args) => execFileSync('git', args, { cwd: directory, encoding: 'utf8' }).trim()
  git('config', 'user.email', 'factory@example.invalid')
  git('config', 'user.name', 'Factory test')
  writeFileSync(join(directory, 'check.js'), '')
  git('add', '-A')
  git('commit', '-q', '-m', 'base')
  execFileSync('git', ['init', '-q', '--bare', remote])
  git('remote', 'add', 'origin', remote)
  git('push', '-q', 'origin', 'main')
  return { directory, remote, git, cleanup: () => { try { rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }) } catch {} } }
}

const settings = { runner: { command: ['agent', '{prompt}'] }, integrate: ['node', 'check.js'], autoApprove: true, ship: { autoMerge: 'squash' }, linear: { project: 'project' } }
const config = parseFactoryConfig(JSON.stringify(settings), { requireTest: false })

function agent(beads, order, onBuild = () => {}) {
  return async (directory, issue, { workdir }) => {
    const phase = (await beads.show(directory, issue)).labels.find((label) => label.startsWith('factory:')).slice(8)
    order.push(`${issue}:${phase}`)
    const actor = { session: `run-${issue}`, agent: phase === 'review' ? 'review' : 'factory' }
    if (phase === 'building') {
      writeFileSync(join(workdir, `${issue}.txt`), `${issue}\n`)
      await onBuild(issue, workdir)
      await moveIssue(directory, parseReport({ issue, phase, outcome: 'review', reason: 'Built.' }, 'factory'), { beads, actor })
    } else {
      const { report, extra } = parseVerdict({ issue, verdict: 'approve', reason: 'Looks right.' })
      await moveIssue(directory, report, { beads, actor, extra })
    }
    return { id: 'run', issue, phase, runner: 'fake', startedAt: '', endedAt: '', exit: 0, timedOut: false, result: 'moved', log: '' }
  }
}

// GitHub that squash-merges on the third read. `failFirst` fails the checks of the first push.
function fakeGitHub(remote, { failFirst = false, onOpen = () => {} } = {}) {
  const pulls = []
  const ok = (value) => ({ exit: 0, stdout: typeof value === 'string' ? value : JSON.stringify(value), stderr: '' })
  const bare = (...args) => execFileSync('git', ['--git-dir', remote, '-c', 'user.name=GitHub', '-c', 'user.email=gh@example.invalid', ...args], { encoding: 'utf8' }).trim()
  return async (args) => {
    const key = args.slice(0, 2).join(' ')
    if (key === 'pr list') return ok([])
    if (key === 'pr create') {
      pulls.push({ head: args[args.indexOf('--head') + 1], reads: 0 })
      onOpen()
      return ok(`https://github.com/acme/app/pull/${pulls.length}\n`)
    }
    if (args[0] === 'api') return args[1].includes('/rules/branches/') ? ok([{ type: 'required_status_checks' }]) : { exit: 1, stdout: '', stderr: 'none' }
    if (key === 'pr merge' || key === 'run view') return ok('')
    const pull = pulls[Number(args[2].split('/').at(-1)) - 1]
    const head = bare('rev-parse', `refs/heads/${pull.head}`)
    pull.first ??= head
    const base = { url: args[2], headRefOid: head, mergeable: 'MERGEABLE' }
    if (failFirst && head === pull.first) return ok({ ...base, state: 'OPEN', autoMergeRequest: {}, statusCheckRollup: [{ name: 'ci', status: 'COMPLETED', conclusion: 'FAILURE' }] })
    if (++pull.reads < 3) return ok({ ...base, state: 'OPEN', autoMergeRequest: {}, statusCheckRollup: [] })
    pull.oid ??= bare('commit-tree', `${head}^{tree}`, '-p', 'refs/heads/main', '-m', 'squash')
    bare('update-ref', 'refs/heads/main', pull.oid)
    return ok({ ...base, state: 'MERGED', mergedAt: '2026-12-31T00:00:00Z', mergeCommit: { oid: pull.oid } })
  }
}

const fast = { intervalSeconds: 0.02, pollSeconds: 0.02, readRetryMs: 1, log: () => {} }

test('over9 builds Linear milestones in order and marks issues Done only when their pull request merges', async () => {
  const { directory, remote, cleanup } = project()
  try {
    const linear = fakeLinear([
      { id: 'AGE-1' },
      { id: 'AGE-2', blockedBy: ['AGE-1'] },
      { id: 'AGE-3', state: 'Backlog' },
      { id: 'AGE-4', state: 'In Progress' },
      { id: 'AGE-5', milestone: M2, blockedBy: ['AGE-2'] },
      { id: 'AGE-6', milestone: null },
    ])
    const order = []
    const opened = []
    let sawFirst
    const runPhase = agent(linear.tracker, order, (issue, workdir) => { if (issue === 'AGE-5') sawFirst = existsSync(join(workdir, 'AGE-2.txt')) })
    const gh = fakeGitHub(remote, { onOpen: () => opened.push(`${linear.db.get('AGE-1').state}/${linear.db.get('AGE-2').state}`) })
    const { results, text } = await runOver9(directory, { ...fast, beads: linear.tracker, config, runPhase, gh })
    assert.deepEqual(results.map(({ epic, status }) => [epic, status]), [['milestone-11111111', 'done'], ['milestone-22222222', 'done']], text)
    assert.equal(opened[0], 'In Review/In Review', 'landed on the epic branch is not Done')
    assert.deepEqual([1, 2, 3, 4, 5, 6].map((n) => linear.db.get(`AGE-${n}`).state), ['Done', 'Done', 'Backlog', 'In Progress', 'Done', 'Todo'])
    assert.deepEqual(linear.history.filter((entry) => entry.startsWith('AGE-1:')), ['AGE-1:In Progress', 'AGE-1:In Progress', 'AGE-1:In Review', 'AGE-1:Done'])
    assert.match(linear.db.get('AGE-1').comments.join(), /pull\/1 merged into main/)
    assert.equal(linear.db.get('AGE-1').comments.length, 1)
    assert.ok(order.indexOf('AGE-5:building') > order.indexOf('AGE-2:review'))
    assert.equal(sawFirst, true, 'the second milestone starts from the shipped first one')
    assert.match(text, /Not in Todo, so not built: AGE-3, AGE-4/)
  } finally { cleanup() }
})

test('a failing check becomes a Linear fix issue, although Linear reformats its text', async () => {
  const { directory, remote, cleanup } = project()
  try {
    const linear = fakeLinear([{ id: 'AGE-1' }])
    const { results, text } = await runOver9(directory, { ...fast, beads: linear.tracker, config, runPhase: agent(linear.tracker, []), gh: fakeGitHub(remote, { failFirst: true }) })
    assert.equal(results[0].status, 'done', text)
    const fix = [...linear.db.values()].at(-1)
    assert.match(fix.title, /Fix failing checks on #1/)
    assert.equal(fix.priority, 1)
    assert.equal(fix.state, 'Done')
  } finally { cleanup() }
})

test('closing an issue in Linear drops the build; it never releases a hard guard', async () => {
  const { directory, git, cleanup } = project()
  try {
    const linear = fakeLinear([{ id: 'AGE-1', description: 'Files: factory.json' }])
    const beads = linear.tracker
    const epic = 'milestone-11111111'
    const options = { beads, config, intervalSeconds: 0.02, log: () => {}, runPhase: agent(beads, [], (_issue, workdir) => writeFileSync(join(workdir, 'factory.json'), '{}\n')) }
    await startEpic(directory, epic, { approvedBy: 'tester', ...options })
    await runAuto(directory, epic, options)
    assert.match(readAutoState(directory, epic).children['AGE-1'].hold, /hard guard/)
    const tip = git('rev-parse', `factory/${epic}`)
    linear.db.get('AGE-1').state = 'Done'
    linear.clock.skew = 10_000 // past the read cache
    assert.deepEqual((await beads.show(directory, 'AGE-1')).labels, ['factory:canceled'])
    await runAuto(directory, epic, { ...options, gh: async () => ({ exit: 1, stdout: '', stderr: 'offline' }) }).catch(() => {})
    const child = readAutoState(directory, epic).children['AGE-1']
    assert.equal(child.merged, undefined)
    assert.match(child.dropped, /canceled/)
    assert.equal(git('rev-parse', `factory/${epic}`), tip)
  } finally { cleanup() }
})

test('issue text, labels, priorities and relations read safely', async () => {
  const { directory, cleanup } = project()
  try {
    assert.deepEqual(parseClaims(plainLinearText('Files: src/\\*\\*, [README.md](<http://README.md>), src/a\\_b.ts')), ['src/**', 'README.md', 'src/a_b.ts'])
    assert.equal(plainLinearText('See [docs](https://example.com)'), 'See [docs](https://example.com)')
    const { db, tracker } = fakeLinear([
      { id: 'AGE-1', labels: ['Bug', 'factory:done'], priority: 1 },
      { id: 'AGE-2', blockedBy: ['AGE-3'] }, { id: 'AGE-3', blockedBy: ['AGE-2'] },
      { id: 'AGE-4', parentIssue: 'AGE-5', state: 'Backlog' }, { id: 'AGE-5' },
    ])
    const bug = await tracker.show(directory, 'AGE-1')
    assert.deepEqual([bug.issue_type, bug.priority, bug.labels, bug.status], ['bug', 0, ['Bug'], 'open'], 'a phase label typed in Linear is ignored')
    const swarm = await tracker.swarm(directory, 'milestone-11111111')
    assert.equal(swarm.swarmable, false)
    assert.match(swarm.errors[0], /cycle: AGE-2, AGE-3/)
    assert.match(swarm.warnings.join('\n'), /AGE-5 is left out: it waits for AGE-4/)
    db.get('AGE-1').state = 'Backlog'
    await assert.rejects(tracker.claimAs(directory, 'AGE-1', 'factory-auto'), /no longer in Todo/)
  } finally { cleanup() }
})

test('the key stays out of agents and errors, and the config selects the tracker', async () => {
  const { directory, git, cleanup } = project()
  try {
    assert.deepEqual(phaseEnvironment({ LINEAR_API_KEY: 'x', PATH: '/bin' }, 'scrub'), { env: { PATH: '/bin' }, removed: ['LINEAR_API_KEY'] })
    const failing = (response) => createLinear({ project: 'p' }, { key: () => 'lin_secret', fetch: async () => response })
    await assert.rejects(failing(new Response('{}', { status: 429 })).show(directory, 'AGE-1'), (error) => /rate limit/.test(error.message) && !/lin_secret/.test(error.message))
    await assert.rejects(createLinear({ project: 'p' }, { key: () => undefined }).show(directory, 'AGE-1'), /needs LINEAR_API_KEY/)
    assert.throws(() => parseFactoryConfig(JSON.stringify({ ...settings, ship: undefined }), { requireTest: false }), /linear needs "ship"/)
    assert.throws(() => parseFactoryConfig(JSON.stringify({ ...settings, linear: {} }), { requireTest: false }), /linear.project/)
    const beads = trackerFor(directory)
    writeFileSync(join(directory, 'factory.json'), JSON.stringify(settings))
    git('add', '-A')
    git('commit', '-qm', 'linear')
    assert.notEqual(trackerFor(directory), beads)
    await assert.rejects(intakeIssue(directory, { key: 'AGE-1', session: 'ses_a' }), /plans in Linear/)
  } finally { cleanup() }
})

test('a rate limit is a wait: Factory sends nothing until it passes and does not count a failure', async () => {
  const { directory, cleanup } = project()
  try {
    let sent = 0
    let now = 1_000_000
    const limited = createLinear({ project: 'project' }, { key: () => 'lin_key', now: () => now, fetch: async () => {
      sent++
      return new Response('{}', { status: 429, headers: { 'retry-after': '90' } })
    } })
    await assert.rejects(async () => limited.show(directory, 'AGE-1'), /rate limit reached; Factory waits 90s/)
    now += 30_000
    await assert.rejects(async () => limited.show(directory, 'AGE-1'), /waits 60s/)
    assert.equal(sent, 1)
    now += 61_000
    await assert.rejects(async () => limited.show(directory, 'AGE-1'), /waits 90s/)
    assert.equal(sent, 2)

    const linear = fakeLinear([{ id: 'AGE-1', description: 'Files: a.txt' }])
    const epic = 'milestone-11111111'
    const log = []
    const options = { config, intervalSeconds: 0.02, log: (line) => log.push(line), runPhase: agent(linear.tracker, []) }
    await startEpic(directory, epic, { approvedBy: 'tester', ...options, beads: linear.tracker })
    let refusals = 12 // more than the scheduler's limit of failed passes in a row
    const beads = { ...linear.tracker, children: (...args) => {
      if (refusals-- > 0) throw Object.assign(new Error('rate limit reached'), { retryAfterSeconds: 0.01 })
      return linear.tracker.children(...args)
    } }
    await runAuto(directory, epic, { ...options, beads, gh: async () => ({ exit: 1, stdout: '', stderr: 'offline' }) }).catch(() => {})
    assert.ok(readAutoState(directory, epic).children['AGE-1'].merged, 'the build went on after the limit passed')
    assert.equal(log.filter((line) => line.includes('rate limit')).length, 1, 'said once')
    assert.ok(!log.some((line) => line.startsWith('tick failed')))
  } finally { cleanup() }
})

test('while an agent runs and nothing else can start, Factory reads Linear less often', async () => {
  const { directory, cleanup } = project()
  try {
    const linear = fakeLinear([{ id: 'AGE-1', description: 'Files: a.txt' }])
    const epic = 'milestone-11111111'
    let reads = 0
    let during
    const beads = { ...linear.tracker, children: (...args) => { reads++; return linear.tracker.children(...args) } }
    const work = agent(linear.tracker, [])
    const options = { beads, config, intervalSeconds: 0.1, log: () => {}, runPhase: async (...args) => {
      const before = reads
      await new Promise((resolve) => setTimeout(resolve, 1_000))
      during ??= reads - before
      return work(...args)
    } }
    await startEpic(directory, epic, { approvedBy: 'tester', ...options })
    await runAuto(directory, epic, { ...options, gh: async () => ({ exit: 1, stdout: '', stderr: 'offline' }) }).catch(() => {})
    assert.ok(readAutoState(directory, epic).children['AGE-1'].merged)
    assert.ok(during >= 1 && during <= 4, `${during} reads in ten intervals`)
  } finally { cleanup() }
})
