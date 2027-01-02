import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { pendingApprovals } from '../dist/core/approvals.js'
import { autoManagedIssues, openBlockers, parseClaims, previewEpic, readAutoState, releaseChild, runAuto, startEpic } from '../dist/core/auto.js'
import { decideApproval, moveIssue, parseReport, parseVerdict } from '../dist/core/board.js'
import { parseFactoryConfig } from '../dist/core/config.js'
import { runSlotsAt } from '../dist/core/slots.js'
import { readFactoryEvents } from '../dist/core/state.js'
import { claimsOverlap, matchesAny } from '../dist/core/worktree.js'
import { configFor, epicIssues, fakeAgent, holdoutProject, memoryBeads, project } from './factory-auto-fixtures.mjs'

test('claims parse from Files: lines and overlap conservatively', () => {
  assert.deepEqual(parseClaims('Do it.\nFiles: src/a.js, `tests/a.test.js`\n'), ['src/a.js', 'tests/a.test.js'])
  assert.deepEqual(parseClaims('**Files:**\n- src/b/**\n- docs/b.md (new)\nnext'), ['src/b/**', 'docs/b.md'])
  assert.deepEqual(parseClaims('Files: ../etc/passwd /abs/x ok.js'), ['ok.js'])
  assert.deepEqual(parseClaims('Files:\n- (none; process task)\nnext'), [], 'a parenthesised none claims nothing')
  assert.deepEqual(parseClaims('Files:\n• (none)\n• src/x.ts\n'), ['src/x.ts'])
  assert.deepEqual(parseClaims('Files: (none; process task)'), [])
  assert.deepEqual(parseClaims('**Files:** none'), [])
  assert.equal(matchesAny('web/package-lock.json', ['**/package-lock.json']), true)
  assert.equal(matchesAny('src/auth/token.ts', ['**/auth/**']), true)
  assert.equal(matchesAny('src/a.js', ['src/*.js']), true)
  assert.equal(matchesAny('src/x/a.js', ['src/*.js']), false)
  assert.equal(claimsOverlap(['src/a/**'], ['src/a/b.js']), true)
  assert.equal(claimsOverlap(['src/a.js'], ['src/b.js']), false)
  assert.equal(claimsOverlap(['**/*.js'], ['docs/x.md']), true)
})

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

test('epics share the machine run slots: two epics never run more agents than the pool, and a full pool makes an epic wait', async () => {
  const one = project()
  const two = project()
  const slotDir = mkdtempSync(join(tmpdir(), 'factory-slots-'))
  try {
    const slots = runSlotsAt(slotDir, 2)
    const trace = { active: 0, max: 0, order: [] }
    const config = configFor({ autoConcurrency: 2 })
    const epics = [one, two].map(({ directory }) => {
      const beads = memoryBeads(epicIssues([
        { id: 'ep.1', title: 'A', description: 'Files: a.txt' },
        { id: 'ep.2', title: 'B', description: 'Files: b.txt' },
      ]))
      const runPhase = fakeAgent(beads, (workdir, issue) => writeFileSync(join(workdir, issue === 'ep.1' ? 'a.txt' : 'b.txt'), `${issue}\n`), trace)
      return { directory, beads, runPhase }
    })
    for (const { directory, beads } of epics) await startEpic(directory, 'ep', { approvedBy: 'tester', beads, config })
    // Another process holds every slot when the epics start: they wait instead of stopping.
    const outside = [slots.tryAcquire('outside 1'), slots.tryAcquire('outside 2')]
    const lines = []
    const runs = epics.map(({ directory, beads, runPhase }) => runAuto(directory, 'ep', { beads, config, runPhase, slots, intervalSeconds: 0.05, log: (line) => lines.push(line) }))
    await new Promise((resolve) => setTimeout(resolve, 300))
    assert.equal(trace.order.length, 0, 'nothing runs while the pool is full')
    assert.ok(lines.some((line) => /waits for a run slot/.test(line)), lines.join('\n'))
    for (const release of outside) release()
    const summaries = await Promise.all(runs)
    assert.ok(summaries.every((summary) => summary.finished), lines.join('\n'))
    assert.equal(trace.max, 2, 'four children across two epics, two agents at once')
    assert.equal(slots.holders().length, 0, 'every slot is free afterwards')
  } finally {
    one.cleanup()
    two.cleanup()
    rmSync(slotDir, { recursive: true, force: true })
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
    assert.match(await releaseChild(directory, 'ep', 'ep.1', { by: 'tester', beads, resume: false }), /Released ep\.1/)
    const second = await runAuto(directory, 'ep', { beads, config, runPhase, intervalSeconds: 0.05, log: () => {} })
    assert.equal(second.finished, true)
    assert.deepEqual(git('ls-tree', '--name-only', 'factory/ep').split('\n').sort(), ['check.js', 'lib.js', 'package-lock.json'])
  } finally {
    cleanup()
  }
})

test('a merged child whose review approval failed to apply closes with the done label, not review', async () => {
  const { directory, cleanup } = project()
  try {
    const beads = memoryBeads(epicIssues([{ id: 'ep.1', title: 'A', description: 'Files: a.txt' }]))
    const config = configFor()
    const state = await startEpic(directory, 'ep', { approvedBy: 'tester', beads, config })
    const child = { issue: 'ep.1', title: 'A', worktree: join(directory, '..', 'ep.1'), branch: 'factory-work/ep.1', base: state.base, slot: 1, claims: ['a.txt'], exclusive: false, mergeAttempts: 0, startedAt: new Date().toISOString(), merged: state.base }
    // The branch landed, but the pending review approval decision failed before it could move the issue to done.
    beads.db.get('ep.1').labels = ['factory:review']
    beads.db.get('ep.1').status = 'open'
    writeFileSync(join(directory, '.git', 'factory', 'auto', 'ep.json'), JSON.stringify({ ...state, children: { 'ep.1': child } }))
    await runAuto(directory, 'ep', { beads, config, intervalSeconds: 0.05, log: () => {} })
    assert.equal(beads.db.get('ep.1').status, 'closed')
    assert.ok(beads.db.get('ep.1').labels.includes('factory:done'))
    assert.equal(beads.db.get('ep.1').labels.includes('factory:review'), false)
    const summary = await runAuto(directory, 'ep', { beads, config, intervalSeconds: 0.05, log: () => {} })
    assert.equal(summary.finished, true)
  } finally {
    cleanup()
  }
})

test('a held child a person approves (closed, not merged) still resumes and lands', async () => {
  const { directory, git, cleanup } = project()
  try {
    const beads = memoryBeads(epicIssues([{ id: 'ep.1', title: 'Deps', description: 'Files: lib.js' }]))
    const config = configFor()
    const runPhase = fakeAgent(beads, (workdir) => {
      writeFileSync(join(workdir, 'lib.js'), 'x\n')
      writeFileSync(join(workdir, 'package-lock.json'), '{}\n')
    })
    await startEpic(directory, 'ep', { approvedBy: 'tester', beads, config })
    assert.equal((await runAuto(directory, 'ep', { beads, config, runPhase, intervalSeconds: 0.05, log: () => {} })).finished, false)
    const approval = pendingApprovals(directory).find((item) => item.report.issue === 'ep.1')
    await decideApproval(directory, approval.id, 'approve', { by: 'tester', beads })
    beads.db.get('ep').status = 'closed'
    assert.deepEqual((await previewEpic(directory, 'ep', { beads, config })).problems, [], 'every child closed, one not landed: resuming is allowed')
    assert.equal((await runAuto(directory, 'ep', { beads, config, runPhase, intervalSeconds: 0.05, log: () => {} })).finished, true)
    assert.deepEqual(git('ls-tree', '--name-only', 'factory/ep').split('\n').sort(), ['check.js', 'lib.js', 'package-lock.json'])
    assert.match((await previewEpic(directory, 'ep', { beads, config })).problems.join('\n'), /ep is closed/, 'a finished epic does not start again')
  } finally {
    cleanup()
  }
})

test('releasing a merge failure only retries it: a later guarded change still waits', async () => {
  const { directory, git, cleanup } = project()
  try {
    const beads = memoryBeads(epicIssues([{ id: 'ep.1', title: 'Lib', description: 'Files: lib.js, broken.txt' }]))
    const config = configFor({ maxMergeAttempts: 1 })
    let round = 0
    const runPhase = fakeAgent(beads, (workdir) => {
      round++
      writeFileSync(join(workdir, 'lib.js'), `x${round}\n`)
      if (round === 1) writeFileSync(join(workdir, 'broken.txt'), 'broken\n')
      else {
        rmSync(join(workdir, 'broken.txt'), { force: true })
        writeFileSync(join(workdir, 'package-lock.json'), '{}\n')
      }
    })
    await startEpic(directory, 'ep', { approvedBy: 'tester', beads, config })
    await runAuto(directory, 'ep', { beads, config, runPhase, intervalSeconds: 0.05, log: () => {} })
    assert.match(readAutoState(directory, 'ep').children['ep.1'].hold, /failed to merge 1 time/)
    await releaseChild(directory, 'ep', 'ep.1', { by: 'tester', beads, resume: false })
    const second = await runAuto(directory, 'ep', { beads, config, runPhase, intervalSeconds: 0.05, log: () => {} })
    assert.equal(second.finished, false)
    assert.equal(round, 2)
    assert.match(readAutoState(directory, 'ep').children['ep.1'].hold, /guarded paths \(package-lock\.json\)/)
    assert.equal(git('ls-tree', '--name-only', 'factory/ep'), 'check.js', 'the guarded change did not merge on the old release')
    await releaseChild(directory, 'ep', 'ep.1', { by: 'tester', beads, resume: false })
    assert.equal((await runAuto(directory, 'ep', { beads, config, runPhase, intervalSeconds: 0.05, log: () => {} })).finished, true)
    assert.deepEqual(git('ls-tree', '--name-only', 'factory/ep').split('\n').sort(), ['check.js', 'lib.js', 'package-lock.json'])
  } finally {
    cleanup()
  }
})

test('a failed Beads read with nothing running is retried instead of ending the run', async () => {
  const { directory, cleanup } = project()
  try {
    const beads = memoryBeads(epicIssues([{ id: 'ep.1', title: 'A', description: 'Files: a.txt' }]))
    const config = configFor()
    const runPhase = fakeAgent(beads, (workdir) => writeFileSync(join(workdir, 'a.txt'), 'a\n'))
    await startEpic(directory, 'ep', { approvedBy: 'tester', beads, config })
    const children = beads.children
    let failures = 0
    beads.children = (...args) => {
      if (failures < 2) {
        failures++
        throw new Error('database is locked')
      }
      return children(...args)
    }
    const lines = []
    const summary = await runAuto(directory, 'ep', { beads, config, runPhase, intervalSeconds: 0.05, log: (line) => lines.push(line) })
    assert.equal(summary.finished, true, lines.join('\n'))
    assert.ok(lines.some((line) => /tick failed \(2\/8\): database is locked/.test(line)))

    beads.children = () => {
      throw new Error('database is locked')
    }
    beads.db.get('ep.1').status = 'open'
    const { status: _status, ...state } = readAutoState(directory, 'ep')
    writeFileSync(join(directory, '.git', 'factory', 'auto', 'ep.json'), JSON.stringify({ ...state, status: 'running' }))
    const stuck = await runAuto(directory, 'ep', { beads, config, runPhase, intervalSeconds: 0.01, log: () => {} })
    assert.equal(stuck.finished, false, 'a read that keeps failing still stops the run')
  } finally {
    cleanup()
  }
})

test('a released child whose worktree setup failed gets its worktree and phase back', async () => {
  const { directory, root, cleanup } = project()
  try {
    const beads = memoryBeads(epicIssues([{ id: 'ep.1', title: 'A', description: 'Files: a.txt' }, { id: 'ep.2', title: 'B', description: 'Files: b.txt' }]))
    const config = configFor()
    const runPhase = fakeAgent(beads, (workdir, issue) => writeFileSync(join(workdir, issue === 'ep.1' ? 'a.txt' : 'b.txt'), `${issue}\n`))
    const addLabel = beads.addLabel
    beads.addLabel = (dir, id, label) => {
      if (id === 'ep.2' && !beads.db.get(id).refusedOnce) {
        beads.db.get(id).refusedOnce = true
        // Not a passing failure, so Factory does not retry it by itself: a person releases it.
        throw new Error('br label refused')
      }
      return addLabel(dir, id, label)
    }
    await startEpic(directory, 'ep', { approvedBy: 'tester', beads, config })
    mkdirSync(join(root, 'repo-factory', 'ep.1'), { recursive: true })
    await runAuto(directory, 'ep', { beads, config, runPhase, intervalSeconds: 0.05, log: () => {} })
    const held = readAutoState(directory, 'ep').children
    assert.match(held['ep.1'].hold, /could not set up its worktree/)
    assert.match(held['ep.2'].hold, /could not set up its worktree: br label refused/)
    assert.deepEqual(beads.db.get('ep.2').labels, [], 'the refused label left ep.2 off the board')

    await releaseChild(directory, 'ep', 'ep.1', { by: 'tester', beads, resume: false })
    await releaseChild(directory, 'ep', 'ep.2', { by: 'tester', beads, resume: false })
    const lines = []
    await runAuto(directory, 'ep', { beads, config, runPhase, intervalSeconds: 0.05, log: (line) => lines.push(line) })
    assert.match(readAutoState(directory, 'ep').children['ep.1'].hold, /exists but is not a Git worktree/, 'a leftover folder is named, not built in')

    rmSync(join(root, 'repo-factory', 'ep.1'), { recursive: true, force: true })
    await releaseChild(directory, 'ep', 'ep.1', { by: 'tester', beads, resume: false })
    const summary = await runAuto(directory, 'ep', { beads, config, runPhase, intervalSeconds: 0.05, log: (line) => lines.push(line) })
    assert.equal(summary.finished, true, lines.join('\n'))
    assert.ok(lines.some((line) => /ep\.1: recreated its worktree/.test(line)))
    assert.ok(lines.some((line) => /ep\.2 had no Factory phase; it goes to building/.test(line)))
  } finally {
    cleanup()
  }
})

test('with autoApprove a guarded change, a done outcome, a replan, and a late child all go on without a person', async () => {
  const { directory, git, cleanup } = project()
  try {
    const beads = memoryBeads(epicIssues([
      { id: 'ep.1', title: 'Deps', description: 'Files: lib.js' },
      { id: 'ep.2', title: 'Already there', description: 'Files: two.txt' },
      { id: 'ep.3', title: 'Replans once', description: 'Files: three.txt' },
    ]))
    const config = configFor({ autoApprove: true, autoConcurrency: 3 })
    const replanned = new Set()
    const approveRun = fakeAgent(beads, (workdir, issue) => {
      if (issue === 'ep.1') {
        writeFileSync(join(workdir, 'lib.js'), 'x\n')
        writeFileSync(join(workdir, 'package-lock.json'), '{}\n')
      } else writeFileSync(join(workdir, issue === 'ep.3' ? 'three.txt' : 'four.txt'), `${issue}\n`)
    })
    const runPhase = async (dir, issue, options) => {
      const phase = beads.db.get(issue).labels.find((label) => label.startsWith('factory:')).slice(8)
      const actor = { session: `run-${issue}`, agent: 'factory' }
      if (issue === 'ep.2' && phase === 'building') {
        await moveIssue(dir, parseReport({ issue, phase, outcome: 'done', reason: 'Nothing to build.' }, 'factory'), { beads, actor })
        return { id: 'run', issue, phase, runner: 'fake', startedAt: '', endedAt: '', exit: 0, timedOut: false, result: 'pending-approval', log: '' }
      }
      if (issue === 'ep.3' && phase === 'building' && !replanned.has(issue)) {
        replanned.add(issue)
        await moveIssue(dir, parseReport({ issue, phase, outcome: 'replan', reason: 'Plan looked wrong.' }, 'factory'), { beads, actor })
        return { id: 'run', issue, phase, runner: 'fake', startedAt: '', endedAt: '', exit: 0, timedOut: false, result: 'moved', log: '' }
      }
      if (phase === 'planning') {
        await moveIssue(dir, parseReport({ issue, phase, outcome: 'advance', reason: 'New plan.' }, 'factory', 'submit_plan'), { beads, actor })
        return { id: 'run', issue, phase, runner: 'fake', startedAt: '', endedAt: '', exit: 0, timedOut: false, result: 'pending-approval', log: '' }
      }
      return approveRun(dir, issue, options)
    }
    const state = await startEpic(directory, 'ep', { approvedBy: 'config', beads, config })
    // A child added after the plan was approved joins it.
    beads.db.set('ep.4', { id: 'ep.4', parent: 'ep', issue_type: 'task', title: 'Late', description: 'Files: four.txt', status: 'open', labels: [], deps: [] })
    assert.equal(state.planned.includes('ep.4'), false)
    const lines = []
    const summary = await runAuto(directory, 'ep', { beads, config, runPhase, intervalSeconds: 0.05, log: (line) => lines.push(line) })
    assert.equal(summary.finished, true, lines.join('\n'))
    assert.deepEqual(git('ls-tree', '--name-only', 'factory/ep').split('\n').sort(), ['check.js', 'four.txt', 'lib.js', 'package-lock.json', 'three.txt'])
    for (const id of ['ep.1', 'ep.2', 'ep.3', 'ep.4']) assert.equal(beads.db.get(id).status, 'closed', id)
    const after = readAutoState(directory, 'ep')
    assert.equal(Object.values(after.children).some((child) => child.hold), false)
    assert.equal(after.children['ep.3'].replans, 1)
    const outcomes = readFactoryEvents(directory).map((event) => event.outcome)
    assert.ok(outcomes.includes('auto-approve-merge'))
    assert.equal(outcomes.includes('auto-return'), false)
    assert.ok(lines.some((line) => /ep\.4 joined the plan/.test(line)))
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
    const config = configFor({ maxReviewRounds: 1 })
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
    assert.equal(back[0].phase, 'review')
    assert.equal(back[0].to, 'building')
    assert.equal(back[0].agent, 'factory-auto')
    assert.equal(back[0].session, 'auto')
    assert.equal(back[0].explanation, undefined, 'a merge send-back is not reviewer-requested rework')
    assert.match(back[0].blocking[0], /conflicts in: shared\.txt/)
  } finally {
    cleanup()
  }
})

test('with autoApprove a closed child that conflicts is reopened, rebuilt, and lands', async () => {
  const { directory, git, cleanup } = project({ 'shared.txt': 'base\n' })
  try {
    const beads = memoryBeads(epicIssues([
      { id: 'ep.1', title: 'One', description: 'Change shared.' },
      { id: 'ep.2', title: 'Two', description: 'Change shared too.' },
    ]))
    const config = configFor({ autoApprove: true, maxReviewRounds: 1 })
    // Review approvals that a person already granted close the issue before the merge queue sees it.
    const runPhase = async (dir, issue, { workdir }) => {
      const phase = beads.db.get(issue).labels.find((label) => label.startsWith('factory:')).slice(8)
      await new Promise((resolve) => setTimeout(resolve, 30))
      if (phase === 'building') {
        const path = join(workdir, 'shared.txt')
        const text = readFileSync(path, 'utf8')
        writeFileSync(path, text.includes('<<<<<<<') ? 'ep.1\nep.2\n' : `${issue}\n`)
        await moveIssue(dir, parseReport({ issue, phase, outcome: 'review', reason: 'Built.' }, 'factory'), { beads, actor: { agent: 'factory' } })
      } else {
        const { report, extra } = parseVerdict({ issue, verdict: 'approve', reason: 'Looks right.' })
        await moveIssue(dir, report, { beads, actor: { agent: 'review', approvedBy: 'tester' }, extra })
      }
      return { id: 'run', issue, phase, runner: 'fake', startedAt: '', endedAt: '', exit: 0, timedOut: false, result: 'moved', log: '' }
    }
    await startEpic(directory, 'ep', { approvedBy: 'tester', beads, config })
    const lines = []
    const summary = await runAuto(directory, 'ep', { beads, config, runPhase, intervalSeconds: 0.05, log: (line) => lines.push(line) })
    assert.equal(summary.finished, true, lines.join('\n'))
    assert.equal(git('show', 'factory/ep:shared.txt'), 'ep.1\nep.2')
    const reopened = readFactoryEvents(directory).filter((event) => event.source === 'auto' && event.outcome === 'request-changes')
    assert.equal(reopened.length, 1)
    assert.match(reopened[0].blocking[0], /conflicts in: shared\.txt/)
    for (const id of ['ep.1', 'ep.2']) assert.equal(beads.db.get(id).status, 'closed')
  } finally {
    cleanup()
  }
})

test('switching autoApprove on clears holds that were waiting for a person, old ones included', async () => {
  const { directory, git, cleanup } = project()
  try {
    const beads = memoryBeads(epicIssues([{ id: 'ep.1', title: 'Deps', description: 'Files: lib.js' }]))
    const runPhase = fakeAgent(beads, (workdir) => {
      writeFileSync(join(workdir, 'lib.js'), 'x\n')
      writeFileSync(join(workdir, 'package-lock.json'), '{}\n')
    })
    await startEpic(directory, 'ep', { approvedBy: 'tester', beads, config: configFor() })
    await runAuto(directory, 'ep', { beads, config: configFor(), runPhase, intervalSeconds: 0.05, log: () => {} })
    const held = readAutoState(directory, 'ep')
    assert.equal(held.children['ep.1'].holdKind, 'approval')
    // A state written by 0.9.0 has the hold text but no holdKind.
    delete held.children['ep.1'].holdKind
    writeFileSync(join(directory, '.git', 'factory', 'auto', 'ep.json'), JSON.stringify(held))
    const lines = []
    const summary = await runAuto(directory, 'ep', { beads, config: configFor({ autoApprove: true }), runPhase, intervalSeconds: 0.05, log: (line) => lines.push(line) })
    assert.equal(summary.finished, true, lines.join('\n'))
    assert.ok(lines.some((line) => /ep\.1 no longer waits \(autoApprove\)/.test(line)))
    assert.deepEqual(git('ls-tree', '--name-only', 'factory/ep').split('\n').sort(), ['check.js', 'lib.js', 'package-lock.json'])
  } finally {
    cleanup()
  }
})

test('personApprovals hides approvals Factory decides itself under autoApprove', async () => {
  const { personApprovals } = await import('../dist/core/monitor.js')
  const approvals = [
    { id: 'a', report: { issue: 'ep.1', phase: 'building', outcome: 'done' } },
    { id: 'b', report: { issue: 'ep.2', phase: 'review', outcome: 'approve' } },
    { id: 'c', report: { issue: 'other', phase: 'planning', outcome: 'advance' } },
  ]
  assert.deepEqual(personApprovals(approvals, new Set(['ep.2'])).map((item) => item.id), ['a', 'c'])
  assert.deepEqual(personApprovals(approvals, new Set(['ep.2']), new Set(['ep.1', 'ep.2'])).map((item) => item.id), ['c'])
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

test('a failing holdout holds the merge and leaks nothing from the holdout, a passing one merges', async () => {
  const { directory, git, cleanup } = project()
  try {
    holdoutProject(directory)
    const beads = memoryBeads(epicIssues([
      { id: 'ep.1', title: 'Bad', description: 'Files: bad.txt' },
      { id: 'ep.2', title: 'Good', description: 'Files: good.txt' },
    ]))
    const config = configFor({ maxMergeAttempts: 1, holdout: { command: ['node', '{holdout}/hold.js'], path: '../repo-holdout' } })
    const runPhase = fakeAgent(beads, (workdir, issue) => writeFileSync(join(workdir, issue === 'ep.1' ? 'bad.txt' : 'good.txt'), 'x\n'))
    const lines = []
    await startEpic(directory, 'ep', { approvedBy: 'tester', beads, config })
    await runAuto(directory, 'ep', { beads, config, runPhase, intervalSeconds: 0.05, log: (line) => lines.push(line) })
    const state = readAutoState(directory, 'ep')
    assert.match(state.children['ep.1'].hold, /failed to merge 1 time/)
    assert.ok(state.children['ep.2'].merged, 'the passing child merges')
    assert.equal(git('ls-tree', '--name-only', 'factory/ep').includes('bad.txt'), false)
    assert.ok(beads.db.get('ep.1').labels.includes('factory:building'))
    assert.match(JSON.stringify(readFactoryEvents(directory)), /holdout checks failed \(2\)/)
    for (const [name, text] of [['events', JSON.stringify(readFactoryEvents(directory))], ['beads', JSON.stringify([...beads.db.values()])], ['state', JSON.stringify(state)]]) {
      assert.equal(text.includes('HOLDOUT-SECRET-MARKER'), false, `${name} carries no holdout text`)
    }
    assert.ok(lines.some((line) => line.includes('HOLDOUT-SECRET-MARKER')), 'the output tail reaches the auto log only')
  } finally {
    cleanup()
  }
})

test('a holdout inside the repository stops the plan', async () => {
  const { directory, cleanup } = project()
  try {
    const beads = memoryBeads(epicIssues([{ id: 'ep.1', title: 'A', description: 'Files: a.txt' }]))
    const config = configFor({ holdout: { command: ['node', '{holdout}/hold.js'], path: 'holdout' } })
    const preview = await previewEpic(directory, 'ep', { beads, config })
    assert.match(preview.text, /holdout\.path \(holdout\) is inside the repository/)
  } finally {
    cleanup()
  }
})

test('an epic blocked by another open epic names its blocker in the plan and after a run', async () => {
  const { directory, cleanup } = project()
  try {
    const beads = memoryBeads([
      { id: 'other', title: 'First epic', issue_type: 'epic' },
      ...epicIssues([{ id: 'ep.1', title: 'A', description: 'Files: a.txt' }]),
    ])
    const config = configFor()
    const blockedBy = [{ id: 'other', title: 'First epic', status: 'open', issue_type: 'epic', dependency_type: 'blocks' }]
    assert.deepEqual(openBlockers({ id: 'ep', dependencies: [...blockedBy, { id: 'x', status: 'closed', dependency_type: 'blocks' }, { id: 'p', status: 'open', dependency_type: 'parent-child' }] }).map((item) => item.id), ['other'])
    beads.db.get('ep').dependencies = blockedBy
    const preview = await previewEpic(directory, 'ep', { beads, config })
    assert.match(preview.text, /Cannot start:[\s\S]*ep is blocked by other \(open: First epic\)/)
    await assert.rejects(startEpic(directory, 'ep', { approvedBy: 'tester', beads, config }), /ep is blocked by other/)

    // An approved run whose epic became blocked: Beads holds every child back, and the run says why.
    beads.db.get('ep').dependencies = []
    await startEpic(directory, 'ep', { approvedBy: 'tester', beads, config })
    beads.db.get('ep').dependencies = blockedBy
    beads.ready = () => []
    const summary = await runAuto(directory, 'ep', { beads, config, runPhase: fakeAgent(beads, () => {}), intervalSeconds: 0.01, log: () => {} })
    assert.equal(summary.finished, false)
    assert.match(summary.text, /Nothing can start: ep is blocked by other \(open: First epic\)/)
  } finally {
    cleanup()
  }
})

test('the plan warns when integrate has no setup, and a missing program in the merge check holds instead of sending the child back', async () => {
  const { directory, git, cleanup } = project()
  try {
    const beads = memoryBeads(epicIssues([{ id: 'ep.1', title: 'A', description: 'Files: a.txt' }]))
    const config = configFor({ integrate: ['node', '-e', 'console.log("turbo: command not found"); process.exit(127)'] })
    const preview = await previewEpic(directory, 'ep', { beads, config })
    assert.match(preview.text, /sets integrate .* but no setup/)
    assert.doesNotMatch((await previewEpic(directory, 'ep', { beads, config: configFor({ setup: ['node', '-e', '0'] }) })).text, /but no setup/)
    const runPhase = fakeAgent(beads, (workdir) => writeFileSync(join(workdir, 'a.txt'), 'a\n'))
    await startEpic(directory, 'ep', { approvedBy: 'tester', beads, config })
    const summary = await runAuto(directory, 'ep', { beads, config, runPhase, intervalSeconds: 0.05, log: () => {} })
    assert.equal(summary.finished, false)
    const child = readAutoState(directory, 'ep').children['ep.1']
    assert.match(child.hold, /could not find a program .*exit 127.*turbo: command not found/s)
    assert.match(child.hold, /Add "setup"/)
    assert.equal(child.mergeAttempts, 0, 'the child is not sent back to building')
    assert.equal(git('ls-tree', '--name-only', 'factory/ep'), 'check.js')
  } finally {
    cleanup()
  }
})

test('a Beads read that fails for a moment at startup is retried', async () => {
  const { directory, cleanup } = project()
  try {
    const beads = memoryBeads(epicIssues([{ id: 'ep.1', title: 'A', description: 'Files: a.txt' }]))
    const show = beads.show
    let failures = 0
    beads.show = (...args) => {
      if (failures < 2) {
        failures++
        throw new Error('Beads command failed')
      }
      return show(...args)
    }
    const preview = await previewEpic(directory, 'ep', { beads, config: configFor(), readRetryMs: 1 })
    assert.equal(preview.problems.length, 0, preview.text)
    assert.equal(failures, 2)
    beads.show = () => {
      throw new Error('Beads command failed')
    }
    await assert.rejects(previewEpic(directory, 'ep', { beads, config: configFor(), readRetryMs: 1 }), /Beads command failed/)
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

test('with autoApprove the factory_auto tool starts the plan without asking', async () => {
  const { registerFactoryAuto } = await import('../dist/opencode/auto.js')
  const { directory, cleanup } = project()
  try {
    const beads = memoryBeads(epicIssues([{ id: 'ep.1', title: 'A', description: 'Files: a.txt' }]))
    const config = configFor({ autoApprove: true })
    const asked = []
    const tools = {}
    const ctx = {
      tool: { transform: async (fn) => fn({ add: (value) => { tools[value.name] = value } }) },
      permission: { assert: async (input) => { asked.push(input.action) } },
      session: { get: async () => ({ location: { directory } }) },
    }
    await registerFactoryAuto(ctx, { env: {}, deps: { beads, config }, spawn: () => ({ pid: 1, log: 'log' }) })
    const started = await tools.factory_auto.execute({ action: 'start', epic: 'ep' }, { sessionID: 'ses_a', agent: 'factory', messageID: 'm', id: 't' })
    assert.match(started.content, /autoApprove is on/)
    assert.deepEqual(asked, [])
    assert.match(readAutoState(directory, 'ep').approvedBy, /autoApprove/)
    assert.throws(() => configFor({ autoApprove: 'yes' }), /autoApprove must be true or false/)
  } finally {
    cleanup()
  }
})

test('epic approval rejects material changes during the permission dialog before any mutation', async () => {
  const { factoryAuto } = await import('../dist/opencode/auto.js')
  for (const change of ['child added', 'scope edited', 'dependencies changed', 'base moved']) {
    const { directory, git, cleanup } = project()
    try {
      const beads = memoryBeads(epicIssues([{ id: 'ep.1', title: 'A', description: 'Files: a.txt' }]))
      const ctx = {
        permission: { assert: async () => {
          if (change === 'child added') beads.create(directory, { parent: 'ep', title: 'B', description: 'Files: b.txt' })
          if (change === 'scope edited') beads.db.get('ep.1').description += '\nAlso change shared behavior.'
          if (change === 'dependencies changed') beads.db.get('ep.1').deps.push('other')
          if (change === 'base moved') git('commit', '--allow-empty', '-qm', 'new base')
        } },
        session: { get: async () => ({ location: { directory } }) },
      }
      let spawned = false
      const overrides = { env: {}, deps: { beads, config: configFor() }, spawn: () => { spawned = true; return { pid: 1, log: 'log' } } }
      await factoryAuto(ctx, { sessionID: 'ses_a', input: { action: 'plan', epic: 'ep' }, overrides })
      await assert.rejects(factoryAuto(ctx, { sessionID: 'ses_a', input: { action: 'start', epic: 'ep' }, overrides }), /plan changed.*approve/i, change)
      assert.equal(spawned, false, change)
      assert.equal(readAutoState(directory, 'ep'), undefined, change)
      assert.equal(git('branch', '--list', 'factory/ep'), '', change)
      assert.deepEqual(readFactoryEvents(directory), [], change)
    } finally {
      cleanup()
    }
  }
})
