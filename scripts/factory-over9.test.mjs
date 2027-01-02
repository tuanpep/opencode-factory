// Over9: an unattended queue of planned epics. Real git, in-memory Beads, stand-in agents and GitHub.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { readAutoState, setEpicWatch, startEpic } from '../dist/core/auto.js'
import { moveIssue, parseReport, parseVerdict } from '../dist/core/board.js'
import { parseFactoryConfig } from '../dist/core/config.js'
import { MAX_OVER9_STALLS, planOver9, runOver9 } from '../dist/core/over9.js'
import { COMPLETE } from './factory-auto-fixtures.mjs'

const epic = (id, extra = {}) => ({ id, title: `Epic ${id}`, issue_type: 'epic', ...extra })
const child = (id, file, extra = {}) => ({ id, parent: id.split('.')[0], title: `Child ${id}`, issue_type: 'task', description: `Files: ${file}${COMPLETE}`, ...extra })

function memoryBeads(issues) {
  const db = new Map(issues.map((issue) => [issue.id, { status: 'open', labels: [], blockedBy: [], ...issue }]))
  const get = (id) => {
    const issue = db.get(id)
    if (!issue) throw new Error(`no ${id}`)
    return issue
  }
  const view = (issue) => ({
    ...structuredClone(issue),
    dependencies: issue.blockedBy.map((id) => ({ id, title: get(id).title, status: get(id).status, dependency_type: 'blocks' })),
  })
  const children = (id) => [...db.values()].filter((issue) => issue.parent === id)
  return {
    db,
    list: () => [...db.values()].map(view),
    show: (_dir, id) => view(get(id)),
    isReady: () => true,
    claim: () => {},
    claimAs: (_dir, id, actor) => { Object.assign(get(id), { assignee: actor, status: 'in_progress' }) },
    addLabel: (_dir, id, label) => { if (!get(id).labels.includes(label)) get(id).labels.push(label) },
    removeLabel: (_dir, id, label) => { get(id).labels = get(id).labels.filter((item) => item !== label) },
    close: (_dir, id) => { get(id).status = 'closed' },
    reopen: (_dir, id) => { get(id).status = 'open' },
    children: (_dir, id) => children(id).map(view),
    ready: (_dir, id) => children(id).filter((issue) => issue.status === 'open' && !issue.assignee && issue.blockedBy.every((dep) => get(dep).status === 'closed')).map(view),
    swarm: (_dir, id) => ({ epic_id: id, swarmable: true, errors: null, warnings: null, total_issues: children(id).length, closed_issues: 0, max_parallelism: 2, ready_fronts: [] }),
  }
}

function project() {
  const root = mkdtempSync(join(tmpdir(), 'factory-over9-'))
  const directory = join(root, 'repo')
  execFileSync('git', ['init', '-q', '-b', 'main', directory])
  const git = (...args) => execFileSync('git', args, { cwd: directory, encoding: 'utf8' }).trim()
  git('config', 'user.email', 'factory@example.invalid')
  git('config', 'user.name', 'Factory test')
  writeFileSync(join(directory, 'check.js'), '')
  git('add', '-A')
  git('commit', '-q', '-m', 'base')
  return { root, directory, git, cleanup: () => {
    try { rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }) } catch {}
  } }
}

const configFor = (extra = {}) =>
  parseFactoryConfig(JSON.stringify({ runner: { command: ['agent', '{prompt}'] }, integrate: ['node', 'check.js'], autoApprove: true, ...extra }), { requireTest: false })

function agent(beads, order, edit = () => {}) {
  return async (directory, issue, { workdir }) => {
    const phase = beads.db.get(issue).labels.find((label) => label.startsWith('factory:')).slice(8)
    order.push(`${issue}:${phase}`)
    const actor = { session: `run-${issue}`, agent: phase === 'review' ? 'review' : 'factory' }
    if (phase === 'building') {
      const file = join(workdir, beads.db.get(issue).description.split('\n')[0].slice('Files: '.length))
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, `${issue}\n`)
      await edit(issue, workdir)
      await moveIssue(directory, parseReport({ issue, phase, outcome: 'review', reason: 'Built.' }, 'factory'), { beads, actor })
    } else {
      const { report, extra } = parseVerdict({ issue, verdict: 'approve', reason: 'Looks right.' })
      await moveIssue(directory, report, { beads, actor, extra })
    }
    return { id: `run-${issue}-${phase}`, issue, phase, runner: 'fake', startedAt: '', endedAt: '', exit: 0, timedOut: false, result: 'moved', log: '' }
  }
}

const fast = { intervalSeconds: 0.02, pollSeconds: 0.02, readRetryMs: 1, log: () => {} }
const statuses = (results) => Object.fromEntries(results.map((result) => [result.epic, result.status]))

test('a held epic does not stop the queue, and its hard guard is not released', async () => {
  const { directory, git, cleanup } = project()
  try {
    const beads = memoryBeads([
      epic('a', { priority: 2 }), child('a.1', 'a.txt'),
      epic('b', { priority: 0 }), child('b.1', '.github/workflows/ci.yml'), child('b.2', 'b.txt'), child('b.3', 'c.txt', { blockedBy: ['b.1'] }),
      epic('later', { status: 'deferred' }), child('later.1', 'x.txt'),
      { id: 'loose', title: 'No epic', issue_type: 'task' },
    ])
    const order = []
    const main = git('rev-parse', 'main')
    const { results, report, text } = await runOver9(directory, { ...fast, beads, config: configFor(), runPhase: agent(beads, order) })
    assert.deepEqual(results.map((result) => result.epic), ['b', 'a'], 'priority order; a deferred epic is not planned work')
    assert.deepEqual(statuses(results), { a: 'done', b: 'held' })
    assert.equal(readAutoState(directory, 'b').children['b.1'].merged, undefined)
    assert.ok(readAutoState(directory, 'b').children['b.2'].merged, 'the independent child still lands')
    assert.ok(!order.some((entry) => entry.startsWith('b.3')), 'work behind the hold does not start')
    assert.equal(git('rev-parse', 'main'), main)
    assert.equal(readFileSync(report, 'utf8'), text)
    assert.match(text, /## Held for you[\s\S]*hard guard[\s\S]*## Done[\s\S]*### a/)
    assert.match((await planOver9(directory, { beads, config: configFor() })).text, /belong to no epic: loose/)
  } finally { cleanup() }
})

test('a dependent epic waits for its blocker to ship, then builds from the shipped base', async () => {
  const { root, directory, git, cleanup } = project()
  try {
    const remote = join(root, 'remote.git')
    execFileSync('git', ['init', '-q', '--bare', remote])
    git('remote', 'add', 'origin', remote)
    git('push', '-q', 'origin', 'main')
    const main = git('rev-parse', 'main')
    // The dependent comes first in the queue, so it needs a second look after its blocker ships.
    const beads = memoryBeads([epic('b', { priority: 0, blockedBy: ['a'] }), child('b.1', 'b.txt'), epic('a'), child('a.1', 'a.txt')])
    const order = []
    let sawBlockerWork
    const runPhase = agent(beads, order, (issue, workdir) => { if (issue === 'b.1') sawBlockerWork = existsSync(join(workdir, 'a.txt')) })
    // GitHub squash-merges a pull request on its second read, like CI finishing between two passes.
    const pulls = []
    const ok = (value) => ({ exit: 0, stdout: typeof value === 'string' ? value : JSON.stringify(value), stderr: '' })
    const gh = async (args) => {
      const key = args.slice(0, 2).join(' ')
      if (key === 'pr list') return ok([])
      if (key === 'pr create') {
        pulls.push({ head: args[args.indexOf('--head') + 1], reads: 0 })
        return ok(`https://github.com/acme/app/pull/${pulls.length}\n`)
      }
      if (args[0] === 'api') return args[1].includes('/rules/branches/') ? ok([{ type: 'required_status_checks' }]) : { exit: 1, stdout: '', stderr: 'none' }
      if (key === 'pr merge') return ok('')
      if (key === 'pr view') {
        const pull = pulls[Number(args[2].split('/').at(-1)) - 1]
        if (++pull.reads < 2) return ok({ state: 'OPEN', autoMergeRequest: {}, statusCheckRollup: [], mergeable: 'MERGEABLE', url: args[2] })
        const bare = (...rest) => execFileSync('git', ['--git-dir', remote, '-c', 'user.name=GitHub', '-c', 'user.email=gh@example.invalid', ...rest], { encoding: 'utf8' }).trim()
        pull.oid ??= bare('commit-tree', `refs/heads/${pull.head}^{tree}`, '-p', 'refs/heads/main', '-m', 'squash')
        bare('update-ref', 'refs/heads/main', pull.oid)
        return ok({ state: 'MERGED', mergedAt: '2026-12-31T00:00:00Z', mergeCommit: { oid: pull.oid }, url: args[2] })
      }
      return { exit: 1, stdout: '', stderr: `unexpected gh ${args.join(' ')}` }
    }
    const config = configFor({ ship: { autoMerge: 'squash' } })
    const { results, text } = await runOver9(directory, { ...fast, beads, config, runPhase, gh })
    assert.deepEqual(statuses(results), { a: 'done', b: 'done' }, text)
    assert.ok(order.indexOf('b.1:building') > order.indexOf('a.1:review'))
    assert.equal(sawBlockerWork, true, 'b was cut from the base that has a, not from the stale local HEAD')
    assert.equal(git('rev-parse', 'main'), main, 'the local branch never moves')
    assert.equal(beads.db.get('b').status, 'closed')

    git('commit', '--allow-empty', '-qm', 'local only')
    await assert.rejects(planOver9(directory, { beads, config, epics: ['b'] }), /Push them first/)
  } finally { cleanup() }
})

test('the deadline lets the running phase finish and starts nothing else; a rerun resumes', async () => {
  const { directory, cleanup } = project()
  try {
    const beads = memoryBeads([epic('a'), child('a.1', 'a.txt'), epic('b'), child('b.1', 'b.txt')])
    const order = []
    const slow = agent(beads, order, () => new Promise((resolve) => setTimeout(resolve, 1500)))
    const base = { ...fast, beads, config: configFor() }
    const first = await runOver9(directory, { ...base, runPhase: slow, hours: 1 / 3600 })
    assert.deepEqual(order, ['a.1:building'])
    assert.deepEqual(statuses(first.results), { a: 'retry', b: 'queued' })
    assert.match(first.text, /hour limit/)
    const second = await runOver9(directory, { ...base, runPhase: agent(beads, order) })
    assert.deepEqual(statuses(second.results), { a: 'done', b: 'done' })
    assert.equal(order.filter((entry) => entry === 'a.1:building').length, 1, 'finished work is not repeated')
  } finally { cleanup() }
})

test('an epic that keeps failing is given up on without blocking the rest', async () => {
  const { directory, cleanup } = project()
  try {
    const beads = memoryBeads([epic('a', { priority: 0 }), child('a.1', 'a.txt'), epic('b'), child('b.1', 'b.txt')])
    const swarm = beads.swarm
    let failures = 0
    let armed = false
    beads.swarm = (directory, id) => {
      if (armed && id === 'a') { failures++; throw new Error('store is broken') }
      return swarm(directory, id)
    }
    const log = (line) => { if (line.startsWith('over9 queue')) armed = true }
    const { results, text } = await runOver9(directory, { ...fast, log, beads, config: configFor(), runPhase: agent(beads, []) })
    assert.deepEqual(statuses(results), { a: 'retry', b: 'done' })
    assert.ok(failures >= MAX_OVER9_STALLS)
    assert.match(text, /## Unfinished[\s\S]*store is broken/)
  } finally { cleanup() }
})

test('over9 needs committed autoApprove, honours an operator stop, and refuses a phase run', async () => {
  const { directory, cleanup } = project()
  try {
    const beads = memoryBeads([epic('a'), child('a.1', 'a.txt')])
    await assert.rejects(runOver9(directory, { ...fast, beads, config: configFor({ autoApprove: false }) }), /"autoApprove": true/)
    await assert.rejects(runOver9(directory, { ...fast, beads, config: configFor(), hours: 25 }), /at most 24/)
    const order = []
    await startEpic(directory, 'a', { approvedBy: 'tester', beads, config: configFor() })
    setEpicWatch(directory, 'a', 0)
    const { results } = await runOver9(directory, { ...fast, beads, config: configFor(), runPhase: agent(beads, order) })
    assert.deepEqual(statuses(results), { a: 'blocked' })
    assert.deepEqual(order, [])
    const cli = fileURLToPath(new URL('../dist/cli/factory.js', import.meta.url))
    const inside = spawnSync(process.execPath, [cli, 'over9'], { cwd: directory, encoding: 'utf8', env: { ...process.env, FACTORY_RUN: 'run-1' } })
    assert.equal(inside.status, 1)
    assert.match(inside.stderr, /phase run cannot start over9/)
  } finally { cleanup() }
})

test('the report names every change merged without an independent review', async () => {
  const { directory, cleanup } = project()
  try {
    const beads = memoryBeads([epic('a'), child('a.1', 'docs/a.md'), child('a.2', 'src/a.js')])
    const order = []
    const { text } = await runOver9(directory, { ...fast, epics: ['a'], beads, config: configFor({ review: 'risky' }), runPhase: agent(beads, order) })
    assert.deepEqual(order.filter((step) => step.endsWith(':review')), ['a.2:review'])
    assert.match(text, /## Merged without an independent review\n\n- a\.1: Child a\.1 \(\w{12}\)\n$/)
  } finally {
    cleanup()
  }
})

test('the dry run names issues that are too vague to build without a person', async () => {
  const { directory, cleanup } = project()
  try {
    const good = 'Return 404 for a missing user.\n\n## Acceptance criteria\n- GET /users/0 returns 404\n\nFiles: src/users.ts\n\nProving test: scripts/users.test.mjs'
    const beads = memoryBeads([
      epic('a'), child('a.1', '', { description: good }),
      child('a.2', '', { description: `${good}\n\nWhich status code do we want for a deleted user?` }),
      child('a.3', '', { description: 'Make it faster.' }), child('a.4', '', { description: '' }),
      child('a.5', '', { description: `${good}\n\nSee https://example.com/a?b=c and \`x ?? y\`.\n\`\`\`ts\nconst z = a ??\n  b\n\`\`\`` }),
    ])
    const { text } = await planOver9(directory, { beads, config: configFor() })
    const warnings = text.slice(text.indexOf('Improve before an unattended run'))
    assert.match(warnings, /a\.2 .*: an open question$/m)
    assert.match(warnings, /a\.3 .*: no acceptance criteria, no Files: claim, no proving test$/m)
    assert.match(warnings, /a\.4 .*: no description$/m)
    assert.doesNotMatch(warnings, /a\.1 |a\.5 /)
  } finally { cleanup() }
})

test('the report lists the merged code to read first, largest first, without tests or docs', async () => {
  const { directory, cleanup } = project()
  try {
    const beads = memoryBeads([epic('a'), child('a.1', 'src/small.js'), child('a.2', 'src/big.js'), child('a.3', 'notes.md'), child('a.4', 'check.js')])
    const lines = (count) => Array.from({ length: count }, (_, index) => `// ${index}\n`).join('')
    const { text } = await runOver9(directory, { ...fast, beads, config: configFor(), runPhase: agent(beads, [], (issue, workdir) => {
      if (issue === 'a.2') writeFileSync(join(workdir, 'src/big.js'), lines(80))
      if (issue === 'a.3') writeFileSync(join(workdir, 'notes.md'), lines(200))
      if (issue === 'a.4') writeFileSync(join(workdir, 'check.js'), lines(3))
    }) })
    const section = text.slice(text.indexOf('## Read these first'), text.indexOf('## Done'))
    assert.match(section, /a\.2: Child a\.2: 80 new lines of code, 1 new file\. `git diff [0-9a-f]{12}\^1 [0-9a-f]{12}`\n- a\.1: Child a\.1: 1 new line of code, 1 new file/)
    assert.doesNotMatch(section, /a\.3|a\.4/, 'docs and a small edit are not worth a morning read')
  } finally { cleanup() }
})
