import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { autoManagedIssues, parseClaims, readAutoState, releaseChild, runAuto, startEpic } from '../dist/core/auto.js'
import { moveIssue, parseReport, parseVerdict } from '../dist/core/board.js'
import { parseFactoryConfig } from '../dist/core/config.js'
import { readFactoryEvents } from '../dist/core/state.js'
import { claimsOverlap, matchesAny } from '../dist/core/worktree.js'

test('claims parse from Files: lines and overlap conservatively', () => {
  assert.deepEqual(parseClaims('Do it.\nFiles: src/a.js, `tests/a.test.js`\n'), ['src/a.js', 'tests/a.test.js'])
  assert.deepEqual(parseClaims('**Files:**\n- src/b/**\n- docs/b.md (new)\nnext'), ['src/b/**', 'docs/b.md'])
  assert.deepEqual(parseClaims('Files: ../etc/passwd /abs/x ok.js'), ['ok.js'])
  assert.equal(matchesAny('web/package-lock.json', ['**/package-lock.json']), true)
  assert.equal(matchesAny('src/auth/token.ts', ['**/auth/**']), true)
  assert.equal(matchesAny('src/a.js', ['src/*.js']), true)
  assert.equal(matchesAny('src/x/a.js', ['src/*.js']), false)
  assert.equal(claimsOverlap(['src/a/**'], ['src/a/b.js']), true)
  assert.equal(claimsOverlap(['src/a.js'], ['src/b.js']), false)
  assert.equal(claimsOverlap(['**/*.js'], ['docs/x.md']), true)
})

// An in-memory Beads with the calls epic automation makes.
function memoryBeads(issues) {
  const db = new Map(issues.map((issue) => [issue.id, { status: 'open', labels: [], deps: [], ...issue }]))
  const get = (id) => {
    const issue = db.get(id)
    if (!issue) throw new Error(`no ${id}`)
    return issue
  }
  const children = (epic) => [...db.values()].filter((issue) => issue.parent === epic)
  return {
    db,
    show: (_dir, id) => structuredClone(get(id)),
    isReady: () => true,
    claim: () => {},
    claimAs: (_dir, id, actor) => {
      const issue = get(id)
      if (issue.assignee) throw new Error('claimed')
      Object.assign(issue, { assignee: actor, status: 'in_progress' })
    },
    addLabel: (_dir, id, label) => {
      const issue = get(id)
      if (!issue.labels.includes(label)) issue.labels.push(label)
    },
    removeLabel: (_dir, id, label) => {
      const issue = get(id)
      issue.labels = issue.labels.filter((item) => item !== label)
    },
    close: (_dir, id) => {
      get(id).status = 'closed'
    },
    children: (_dir, epic) => children(epic).map((issue) => structuredClone(issue)),
    ready: (_dir, epic) =>
      children(epic)
        .filter((issue) => issue.status === 'open' && !issue.assignee && issue.deps.every((dep) => get(dep).status === 'closed'))
        .map((issue) => structuredClone(issue)),
    swarm: (_dir, epic) => ({ epic_id: epic, swarmable: true, errors: null, warnings: null, total_issues: children(epic).length, closed_issues: 0, max_parallelism: 2, ready_fronts: [] }),
  }
}

function project(files = {}) {
  const root = mkdtempSync(join(tmpdir(), 'factory-auto-'))
  const directory = join(root, 'repo')
  execFileSync('git', ['init', '-q', '-b', 'main', directory])
  const git = (...args) => execFileSync('git', args, { cwd: directory, encoding: 'utf8' }).trim()
  git('config', 'user.email', 'factory@example.invalid')
  git('config', 'user.name', 'Factory test')
  writeFileSync(join(directory, 'check.js'), "if (require('fs').existsSync('broken.txt')) { console.log('broken'); process.exit(1) }\n")
  for (const [name, text] of Object.entries(files)) writeFileSync(join(directory, name), text)
  git('add', '-A')
  git('commit', '-q', '-m', 'base')
  return { root, directory, git, cleanup: () => rmSync(root, { recursive: true, force: true }) }
}

const configFor = (extra = {}) =>
  parseFactoryConfig(JSON.stringify({ runner: { command: ['agent', '{prompt}'] }, integrate: ['node', 'check.js'], autoConcurrency: 2, maxAttempts: 2, ...extra }), { requireTest: false })

// A stand-in agent: building writes the child's file in its worktree, review approves.
function fakeAgent(beads, edit, trace = { active: 0, max: 0, order: [] }) {
  return async (directory, issue, { workdir }) => {
    const phase = beads.db.get(issue).labels.find((label) => label.startsWith('factory:')).slice(8)
    trace.active++
    trace.max = Math.max(trace.max, trace.active)
    trace.order.push(`${issue}:${phase}`)
    await new Promise((resolve) => setTimeout(resolve, 40))
    trace.active--
    const actor = { session: `run-${issue}`, agent: phase === 'review' ? 'review' : 'factory' }
    if (phase === 'building') {
      edit(workdir, issue)
      await moveIssue(directory, parseReport({ issue, phase, outcome: 'review', reason: 'Built.' }, 'factory'), { beads, actor })
    } else {
      const { report, extra } = parseVerdict({ issue, verdict: 'approve', reason: 'Looks right.' })
      await moveIssue(directory, report, { beads, actor, extra })
    }
    return { id: 'run', issue, phase, runner: 'fake', startedAt: '', endedAt: '', exit: 0, timedOut: false, result: 'moved', log: '' }
  }
}

const epicIssues = (children) => [{ id: 'ep', title: 'Epic', issue_type: 'epic' }, ...children.map((child) => ({ parent: 'ep', issue_type: 'task', ...child }))]

test('an approved epic builds independent children in parallel and lands them on the epic branch', async () => {
  const { directory, git, cleanup } = project()
  try {
    const beads = memoryBeads(epicIssues([
      { id: 'ep.1', title: 'A', description: 'Files: a.txt' },
      { id: 'ep.2', title: 'B', description: 'Files: b.txt' },
      { id: 'ep.3', title: 'C', description: 'Files: c.txt', deps: ['ep.1'] },
    ]))
    const config = configFor()
    const names = { 'ep.1': 'a.txt', 'ep.2': 'b.txt', 'ep.3': 'c.txt' }
    const trace = { active: 0, max: 0, order: [] }
    const runPhase = fakeAgent(beads, (workdir, issue) => writeFileSync(join(workdir, names[issue]), `${issue}\n`), trace)
    const mainBefore = git('rev-parse', 'main')
    const state = await startEpic(directory, 'ep', { approvedBy: 'tester', beads, config })
    assert.deepEqual(state.planned, ['ep.1', 'ep.2', 'ep.3'])
    const lines = []
    const summary = await runAuto(directory, 'ep', { beads, config, runPhase, intervalSeconds: 0.05, log: (line) => lines.push(line) })
    assert.equal(summary.finished, true, lines.join('\n'))
    assert.equal(trace.max, 2, 'two children build at once')
    assert.ok(trace.order.indexOf('ep.3:building') > trace.order.indexOf('ep.1:review'), 'the dependent child starts after its blocker')
    assert.equal(git('rev-parse', 'main'), mainBefore, 'the main branch never moves')
    assert.equal(existsSync(join(directory, 'a.txt')), false, 'the main checkout is untouched')
    assert.deepEqual(git('ls-tree', '--name-only', 'factory/ep').split('\n').sort(), ['a.txt', 'b.txt', 'c.txt', 'check.js'])
    for (const id of ['ep.1', 'ep.2', 'ep.3']) {
      assert.equal(beads.db.get(id).status, 'closed')
      assert.ok(beads.db.get(id).labels.includes('factory:done'))
    }
    assert.equal(git('worktree', 'list').split('\n').length, 1, 'child and integration worktrees are removed')
    assert.equal(readAutoState(directory, 'ep').status, 'finished')
    assert.equal(autoManagedIssues(directory).size, 0)
    const approvals = readFactoryEvents(directory).filter((event) => event.outcome === 'approve' && event.to === 'done' && !event.status)
    assert.equal(approvals.length, 3)
    assert.ok(approvals.every((event) => /factory auto \(epic ep approved by tester\)/.test(event.approvedBy)))
  } finally {
    cleanup()
  }
})

test('a guarded change waits for a person, and a release lets it merge', async () => {
  const { directory, git, cleanup } = project()
  try {
    const beads = memoryBeads(epicIssues([{ id: 'ep.1', title: 'Deps', description: 'Files: lib.js' }]))
    const config = configFor()
    const runPhase = fakeAgent(beads, (workdir) => {
      writeFileSync(join(workdir, 'lib.js'), 'x\n')
      writeFileSync(join(workdir, 'package-lock.json'), '{}\n')
    })
    await startEpic(directory, 'ep', { approvedBy: 'tester', beads, config })
    const first = await runAuto(directory, 'ep', { beads, config, runPhase, intervalSeconds: 0.05, log: () => {} })
    assert.equal(first.finished, false)
    const child = readAutoState(directory, 'ep').children['ep.1']
    assert.match(child.hold, /guarded paths \(package-lock\.json\)/)
    assert.match(child.hold, /outside its claim/)
    assert.equal(git('ls-tree', '--name-only', 'factory/ep'), 'check.js', 'nothing merged yet')
    assert.match(await releaseChild(directory, 'ep', 'ep.1', { by: 'tester', beads }), /Released ep\.1/)
    const second = await runAuto(directory, 'ep', { beads, config, runPhase, intervalSeconds: 0.05, log: () => {} })
    assert.equal(second.finished, true)
    assert.deepEqual(git('ls-tree', '--name-only', 'factory/ep').split('\n').sort(), ['check.js', 'lib.js', 'package-lock.json'])
  } finally {
    cleanup()
  }
})

test('a merge conflict sends the child back to building with the conflict to resolve', async () => {
  const { directory, git, cleanup } = project({ 'shared.txt': 'base\n' })
  try {
    const beads = memoryBeads(epicIssues([
      { id: 'ep.1', title: 'One', description: 'Change shared.' },
      { id: 'ep.2', title: 'Two', description: 'Change shared too.' },
    ]))
    const config = configFor()
    const runPhase = fakeAgent(beads, (workdir, issue) => {
      const path = join(workdir, 'shared.txt')
      const text = readFileSync(path, 'utf8')
      // The second round resolves the conflict by keeping both lines.
      writeFileSync(path, text.includes('<<<<<<<') ? 'ep.1\nep.2\n' : `${issue}\n`)
    })
    await startEpic(directory, 'ep', { approvedBy: 'tester', beads, config })
    const lines = []
    const summary = await runAuto(directory, 'ep', { beads, config, runPhase, intervalSeconds: 0.05, log: (line) => lines.push(line) })
    assert.equal(summary.finished, true, lines.join('\n'))
    assert.equal(git('show', 'factory/ep:shared.txt'), 'ep.1\nep.2')
    const back = readFactoryEvents(directory).filter((event) => event.outcome === 'request-changes')
    assert.equal(back.length, 1)
    assert.match(back[0].blocking[0], /conflicts in: shared\.txt/)
  } finally {
    cleanup()
  }
})

test('a merged result that fails the integrate check goes back, then waits after maxMergeAttempts', async () => {
  const { directory, git, cleanup } = project()
  try {
    const beads = memoryBeads(epicIssues([{ id: 'ep.1', title: 'Break', description: 'Files: broken.txt' }]))
    const config = configFor({ maxMergeAttempts: 1 })
    const runPhase = fakeAgent(beads, (workdir) => writeFileSync(join(workdir, 'broken.txt'), 'x\n'))
    await startEpic(directory, 'ep', { approvedBy: 'tester', beads, config })
    const summary = await runAuto(directory, 'ep', { beads, config, runPhase, intervalSeconds: 0.05, log: () => {} })
    assert.equal(summary.finished, false)
    const child = readAutoState(directory, 'ep').children['ep.1']
    assert.match(child.hold, /failed to merge 1 time/)
    assert.ok(beads.db.get('ep.1').labels.includes('factory:building'))
    assert.equal(git('ls-tree', '--name-only', 'factory/ep'), 'check.js')
    assert.equal(autoManagedIssues(directory).has('ep.1'), true, 'the plain daemon leaves it alone')
  } finally {
    cleanup()
  }
})

test('a start refuses a plan with no integrate command or a child already on the board', async () => {
  const { directory, cleanup } = project()
  try {
    const beads = memoryBeads(epicIssues([{ id: 'ep.1', title: 'A', labels: ['factory:triage'] }]))
    const config = parseFactoryConfig(JSON.stringify({ runner: { command: ['agent', '{prompt}'] } }), { requireTest: false })
    await assert.rejects(startEpic(directory, 'ep', { approvedBy: 'tester', beads, config }), (error) => {
      assert.match(error.message, /no integrate command/)
      assert.match(error.message, /ep\.1 is already on the Factory board/)
      return true
    })
    assert.equal(readAutoState(directory, 'ep'), undefined)
  } finally {
    cleanup()
  }
})

test('the factory_auto tool asks the person once to approve, then starts the run in the background', async () => {
  const { registerFactoryAuto } = await import('../dist/opencode/auto.js')
  const { directory, cleanup } = project()
  try {
    const beads = memoryBeads(epicIssues([{ id: 'ep.1', title: 'A', description: 'Files: a.txt' }]))
    const config = configFor()
    const asked = []
    const spawned = []
    const tools = {}
    const ctx = {
      tool: { transform: async (fn) => fn({ add: (value) => { tools[value.name] = value } }) },
      permission: { assert: async (input) => { asked.push(`${input.action} ${input.resources[0]}`) } },
      session: { get: async () => ({ location: { directory } }) },
    }
    const spawn = (dir, epic) => {
      spawned.push(epic)
      return { pid: 1, log: 'log' }
    }
    await registerFactoryAuto(ctx, { env: {}, deps: { beads, config }, spawn })
    const use = (input) => tools.factory_auto.execute(input, { sessionID: 'ses_a', agent: 'factory', messageID: 'm', id: 't' })
    assert.match((await use({ action: 'plan', epic: 'ep' })).content, /Approving lets Factory/)
    assert.deepEqual(asked, [], 'plan only reads')
    const started = await use({ action: 'start', epic: 'ep' })
    assert.match(started.content, /building ep in the background/)
    assert.deepEqual(asked, ['factory_auto approve:ep'])
    assert.deepEqual(spawned, ['ep'])
    assert.match(readAutoState(directory, 'ep').approvedBy, /opencode session ses_a/)
    await use({ action: 'start', epic: 'ep' })
    assert.deepEqual(asked, ['factory_auto approve:ep'], 'a resume of an approved plan does not ask again')
    assert.match((await use({ action: 'status' })).content, /Epic ep → factory\/ep/)
    await assert.rejects(tools.factory_auto.execute({ action: 'start', epic: 'ep' }, { sessionID: 'ses_a', agent: 'code', messageID: 'm', id: 't' }), /requires an authenticated factory agent/)

    const headless = {}
    await registerFactoryAuto({ ...ctx, tool: { transform: async (fn) => fn({ add: (value) => { headless[value.name] = value } }) } }, { env: { FACTORY_RUN: 'run-1' }, deps: { beads, config }, spawn })
    await assert.rejects(headless.factory_auto.execute({ action: 'start', epic: 'ep' }, { sessionID: 'ses_a', agent: 'factory', messageID: 'm', id: 't' }), /phase run cannot start/)
  } finally {
    cleanup()
  }
})
