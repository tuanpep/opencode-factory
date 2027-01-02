import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { pendingApprovals, settleApproval } from '../dist/core/approvals.js'
import { continueEpicAutoAfterBuild, describeAuto, epicShippingPending, readAutoState, runAuto, shipAuto, shipPromise, startEpic } from '../dist/core/auto.js'
import { lockEpic, saveAutoState } from '../dist/core/auto/epic-state.js'
import { mergeChild } from '../dist/core/auto/merge-queue.js'
import { moveIssue, parseVerdict } from '../dist/core/board.js'
import { realGitNet, shipNeedsFix } from '../dist/core/ship.js'
import { runSlotsAt } from '../dist/core/slots.js'
import { readFactoryEvents } from '../dist/core/state.js'
import { addWorktree, worktreeRoot } from '../dist/core/worktree.js'
import { configFor, conflictView, epicIssues, failingView, fakeGh, finishedEpic, fullAuto, memoryBeads, mergedView, openView, project, pushes, shipEvents, withRemote } from './factory-auto-fixtures.mjs'

test('ship config defaults, shorthand, and the draft rule', () => {
  assert.equal(configFor().ship, undefined)
  assert.deepEqual(configFor({ ship: true }).ship, { pr: 'ready', autoMerge: false, remote: 'origin', deleteBranch: true, requireChecks: true, watchMinutes: 60, fixAttempts: 2 })
  assert.throws(() => configFor({ ship: { fixAttempts: 11 } }), /ship.fixAttempts must be an integer from 0 to 10/)
  assert.equal(configFor({ ship: { autoMerge: 'rebase' } }).ship.autoMerge, 'rebase')
  assert.throws(() => configFor({ ship: { pr: 'draft', autoMerge: 'squash' } }), /draft pull request cannot auto-merge/)
  assert.throws(() => configFor({ ship: { autoMerge: 'fast-forward' } }), /ship.autoMerge must be/)
  assert.throws(() => configFor({ ship: { remote: '--upload-pack=x' } }), /ship.remote must name/)
  assert.match(shipPromise(configFor({ ship: { autoMerge: 'squash' } }).ship, 'factory/ep', 'main'), /auto-merge \(squash\), but only if main requires status checks/)
  assert.match(shipPromise(configFor({ ship: true }).ship, 'factory/ep', 'main'), /you merge it/)
})

test('a finished epic pushes its branch, opens a pull request, turns on auto-merge, and closes when it merges', async () => {
  const { directory, git, remoteGit, beads, fake, summary, lines, cleanup } = await finishedEpic({ ship: { autoMerge: 'squash' } }, { views: [openView, mergedView] })
  try {
    assert.equal(summary.finished, true, lines.join('\n'))
    const ship = summary.state.ship
    assert.equal(ship.status, 'merged', lines.join('\n'))
    assert.deepEqual(ship.pr, { number: 7, url: 'https://github.com/acme/app/pull/7' })
    assert.equal(ship.mergeCommit, 'a'.repeat(40))
    const create = fake.calls.find((args) => args[1] === 'create')
    assert.deepEqual(create.slice(0, 6), ['pr', 'create', '--base', 'main', '--head', 'factory/ep'])
    assert.match(create[create.indexOf('--body') + 1], /`ep\.1` \| A \| merged/)
    const merge = fake.calls.find((args) => args[1] === 'merge')
    assert.deepEqual(merge.slice(0, 4), ['pr', 'merge', openView.url, '--auto'])
    assert.equal(merge[4], '--squash')
    assert.equal(merge[6], ship.pushed, 'auto-merge is pinned to the pushed commit')
    assert.equal(beads.db.get('ep').status, 'closed', 'the epic closes in Beads once it merges')
    assert.throws(() => remoteGit('rev-parse', '--verify', 'refs/heads/factory/ep'), 'the remote epic branch is deleted after the merge')
    assert.equal(git('branch', '--list', 'factory/ep'), '', 'the local epic branch is deleted after the merge')
    assert.throws(() => remoteGit('rev-parse', '--verify', 'refs/heads/main'), 'Factory never pushes the base branch')
    const outcomes = readFactoryEvents(directory).filter((event) => event.source === 'ship').map((event) => event.outcome)
    assert.deepEqual(outcomes, ['ship-pushed', 'pr-opened', 'auto-merge-on', 'pr-merged'])
    assert.match(summary.text, /Shipped: #7/)
  } finally {
    cleanup()
  }
})

for (const interruption of ['before close', 'after close before acknowledgement', 'after confirmation', 'close not confirmed']) {
  test(`epic closure recovery: ${interruption}`, async () => {
    const { directory, beads, config, cleanup } = await finishedEpic({ ship: true }, { views: [openView] })
    try {
      let attempts = 0
      let closes = 0
      const close = beads.close
      beads.close = (dir, id, reason) => {
        attempts++
        assert.equal(readAutoState(dir, id).ship.closePending, true, 'merge and closure intent are durable before a Beads write')
        if (attempts === 1 && interruption === 'before close') throw new Error('interrupted before close')
        if (attempts === 1 && interruption === 'close not confirmed') return
        close(dir, id, reason)
        closes++
        if (attempts === 1 && interruption === 'after close before acknowledgement') throw new Error('lost close response')
      }
      const gh = fakeGh({ views: [mergedView] })
      const first = await shipAuto(directory, 'ep', { beads, config, gh: gh.gh, watch: false, log: () => {} })
      const pending = interruption !== 'after confirmation'
      assert.equal(first.ship.status, 'merged')
      assert.equal(first.ship.closePending, pending)
      const noShip = configFor()
      const state = readAutoState(directory, 'ep')
      assert.equal(epicShippingPending(state, noShip), pending, 'local closure does not depend on current ship config')
      if (pending) {
        assert.match(first.text, /closure pending.*factory auto ep/i)
        assert.match(describeAuto(state), /closure pending/i)
        const { factoryAuto } = await import('../dist/opencode/auto.js')
        let spawned = false
        const ctx = { session: { get: async () => ({ location: { directory } }) } }
        await factoryAuto(ctx, { sessionID: 'ses_a', input: { action: 'start', epic: 'ep' }, overrides: {
          env: {}, deps: { beads, config: noShip }, spawn: () => { spawned = true; return { pid: 1, log: 'log' } },
        } })
        assert.equal(spawned, true, 'OpenCode start routes pending closure through the resume path')
      } else {
        beads.reopen(directory, 'ep')
      }
      const remoteCalls = []
      const unexpectedRemote = async (args) => { remoteCalls.push(args); throw new Error('unexpected remote call') }
      const resume = { beads, config: noShip, gh: unexpectedRemote, gitNet: unexpectedRemote, log: () => {} }
      for (let i = 0; i < 2; i++) {
        assert.match(await continueEpicAutoAfterBuild(directory, 'ep', resume), /merged into main/)
        assert.equal(readAutoState(directory, 'ep').ship.closePending, false)
        assert.equal(beads.db.get('ep').status, pending ? 'closed' : 'open')
      }
      beads.reopen(directory, 'ep')
      assert.equal((await shipAuto(directory, 'ep', resume)).ship.closePending, false)
      assert.equal(beads.db.get('ep').status, 'open', 'a deliberate reopen after confirmation is not closed again')
      assert.equal(closes, 1)
      assert.equal(attempts, interruption === 'before close' || interruption === 'close not confirmed' ? 2 : 1)
      assert.deepEqual(remoteCalls, [])
    } finally {
      cleanup()
    }
  })
}

test('epic closure recovery: a closed PR or a historical merge never authorizes closure', async () => {
  const { directory, beads, config, cleanup } = await finishedEpic({ ship: true }, { views: [openView] })
  try {
    let closes = 0
    beads.close = () => { closes++ }
    const gh = fakeGh({ views: [{ ...openView, state: 'CLOSED' }] })
    const opts = { beads, config, gh: gh.gh, watch: false, log: () => {} }
    const closed = await shipAuto(directory, 'ep', opts)
    assert.equal(closed.ship.status, 'closed')
    assert.equal(closed.ship.closePending, undefined)
    assert.equal(epicShippingPending(readAutoState(directory, 'ep'), config), false)
    const state = readAutoState(directory, 'ep')
    state.ship.status = 'merged'
    saveAutoState(directory, state)
    const remoteCalls = gh.calls.length
    assert.match(await continueEpicAutoAfterBuild(directory, 'ep', opts), /closure was not recorded.*decide/i)
    assert.equal(gh.calls.length, remoteCalls)
    assert.equal(beads.db.get('ep').status, 'open')
    assert.equal(closes, 0)
  } finally {
    cleanup()
  }
})

test('first PR receipt precedes the merge request and merged closure intent precedes branch deletion', async () => {
  const { directory, root, git, cleanup } = project()
  try {
    withRemote(root, directory, git)
    const beads = memoryBeads(epicIssues([{ id: 'ep.1', title: 'A', description: 'Files: a.txt' }]))
    const config = configFor({ ship: { autoMerge: 'squash', requireChecks: false } })
    const state = await startEpic(directory, 'ep', { beads, config, approvedBy: 'tester' })
    saveAutoState(directory, { ...state, status: 'finished' })
    const fake = fakeGh({ views: [mergedView] })
    const gh = async (args) => {
      if (args[1] === 'merge') assert.equal(readAutoState(directory, 'ep').ship?.pr?.url, mergedView.url)
      return fake.gh(args)
    }
    const gitNet = async (args, options) => {
      if (args.includes('--delete')) {
        const { ship } = readAutoState(directory, 'ep')
        assert.equal(ship.status, 'merged')
        assert.equal(ship.closePending, true)
      }
      return realGitNet(args, options)
    }
    const result = await shipAuto(directory, 'ep', { beads, config, gh, gitNet, watch: false, log: () => {} })
    assert.equal(result.ship.closePending, false)
    assert.equal(git('branch', '--list', 'factory/ep'), '')
  } finally { cleanup() }
})

test('merge slot misses do not read Beads, commit the child, or repeat guard waivers', async (t) => {
  const { directory, root, git, cleanup } = project()
  t.after(cleanup)
  const id = 'ep.1'
  const beads = memoryBeads(epicIssues([{ id, title: 'A', description: 'Files: a.txt' }]))
  const config = configFor({ autoApprove: true, guardedPaths: ['a.txt'] })
  const state = await startEpic(directory, 'ep', { beads, config, approvedBy: 'tester' })
  const worktree = join(worktreeRoot(directory), id)
  const branch = `factory-work/${id}`
  addWorktree(directory, worktree, branch, state.base)
  state.children[id] = { issue: id, title: 'A', worktree, branch, base: state.base, claims: ['a.txt'], mergeAttempts: 0 }
  beads.close(directory, id)
  writeFileSync(join(worktree, 'a.txt'), 'change\n')

  const { show, children } = beads
  let reads = 0
  beads.show = (...args) => { reads++; return show(...args) }
  beads.children = (...args) => { reads++; return children(...args) }
  const slots = runSlotsAt(join(root, 'slots'), 1)
  const runtime = { directory, toplevel: directory, epic: 'ep', state, beads, config, slots, log: () => {}, now: () => new Date(), noted: new Set() }
  const waivers = () => readFactoryEvents(directory).filter((event) => event.outcome === 'auto-approve-merge')
  const release = slots.tryAcquire('outside')
  assert.ok(release)
  try {
    assert.equal(await mergeChild(runtime, id), 'waits')
    assert.equal(await mergeChild(runtime, id), 'waits')
    assert.equal(reads, 0)
    assert.equal(git('rev-parse', branch), state.base)
    assert.equal(waivers().length, 0)
  } finally { release() }

  // A cancellation while queued must be read after capacity returns; the early exit must release the slot.
  beads.addLabel(directory, id, 'factory:canceled')
  await mergeChild(runtime, id)
  assert.equal(reads, 3)
  assert.equal(git('rev-parse', branch), state.base)
  assert.equal(slots.holders().length, 0)

  beads.removeLabel(directory, id, 'factory:canceled')
  await mergeChild({ ...runtime, runCommand: async () => ({ exit: 0, output: '' }) }, id)
  assert.equal(reads, 9, 'authorize before preflight and again before advancing the ref')
  assert.equal(git('show', `${state.branch}:a.txt`), 'change')
  assert.equal(waivers().length, 1)
  assert.equal(slots.holders().length, 0)
})

for (const change of ['review', 'cancellation', 'epic scope', 'child scope', 'committed policy']) {
  test(`checked merge refuses changed ${change} before moving the ref`, async () => {
    const { directory, git, cleanup } = project()
    try {
      const beads = memoryBeads(epicIssues([{ id: 'ep.1', title: 'A', description: 'Files: a.txt' }]))
      const config = configFor()
      const opts = { beads, config, approvedBy: 'tester' }
      const state = await startEpic(directory, 'ep', opts)
      const worktree = join(worktreeRoot(directory), 'ep.1')
      const branch = 'factory-work/ep.1'
      addWorktree(directory, worktree, branch, state.base)
      const child = { issue: 'ep.1', title: 'A', worktree, branch, base: state.base, claims: ['a.txt'], mergeAttempts: 0 }
      state.children[child.issue] = child
      beads.addLabel(directory, child.issue, 'factory:review')
      const { report, extra } = parseVerdict({ issue: child.issue, verdict: 'approve', reason: 'Reviewed' })
      await moveIssue(directory, report, { beads, extra, actor: { agent: 'review' } })
      writeFileSync(join(worktree, 'a.txt'), 'a')
      const runtime = { directory, toplevel: directory, epic: 'ep', state, beads, config, now: () => new Date(), log: () => {}, noted: new Set(), slots: { tryAcquire: () => () => {} } }
      if (change === 'committed policy') {
        const { readFactoryConfig } = await import('../dist/core/config.js')
        writeFileSync(join(directory, 'factory.json'), JSON.stringify({ runner: { command: ['agent', '{prompt}'] }, integrate: ['node', 'check.js'], autoConcurrency: 2, maxAttempts: 2 }))
        git('add', 'factory.json')
        git('commit', '-qm', 'original policy')
        runtime.currentConfig = () => readFactoryConfig(directory, { requireTest: false })
        assert.deepEqual(runtime.currentConfig(), config)
      }
      const checked = async () => ({ exit: 0, output: '' })
      const lock = join(directory, '.git', 'refs', 'heads', 'factory', 'ep.lock')
      if (change === 'child scope') {
        writeFileSync(lock, '')
        try { await mergeChild({ ...runtime, runCommand: checked }, child.issue) } finally { rmSync(lock) }
        const loaded = readAutoState(directory, 'ep')
        delete loaded.children[child.issue].hold
        beads.db.get(child.issue).description = 'Files: b.txt'
        await mergeChild({ ...runtime, state: loaded, runCommand: async () => assert.fail('replayed the check') }, child.issue)
      } else {
        await mergeChild({ ...runtime, runCommand: async () => {
          if (change === 'review') settleApproval(directory, pendingApprovals(directory)[0].id, 'rejected')
          if (change === 'cancellation') beads.db.get(child.issue).labels = ['factory:canceled']
          if (change === 'epic scope') beads.db.get('ep').title = 'New scope'
          if (change === 'committed policy') {
            writeFileSync(join(directory, 'factory.json'), '{"integrate":["node","other.js"]}')
            git('add', 'factory.json')
            git('commit', '-qm', 'change policy')
          }
          return checked()
        } }, child.issue)
      }
      assert.equal(git('rev-parse', state.branch), state.base)
      assert.match(readAutoState(directory, 'ep').children[child.issue].hold, /approval|canceled|scope/i)
    } finally { cleanup() }
  })
}

test('stale lock takeover cannot outrun a competing recovery owner', async () => {
  const { directory, cleanup } = project()
  try {
    const dir = join(directory, '.git', 'factory', 'auto')
    mkdirSync(dir, { recursive: true })
    const lock = join(dir, 'ep.lock')
    writeFileSync(lock, '2147483647')
    writeFileSync(`${lock}.recovery`, String(process.pid))
    assert.throws(() => lockEpic(directory, 'ep'), /recovery/)
    assert.equal(readFileSync(lock, 'utf8'), '2147483647')
    rmSync(`${lock}.recovery`)
    const release = lockEpic(directory, 'ep')
    assert.throws(() => lockEpic(directory, 'ep'), /already running/)
    release()
  } finally { cleanup() }
})

test('plan approval cannot write while the epic journal writer owns the lock', async () => {
  const { directory, cleanup } = project()
  try {
    const beads = memoryBeads(epicIssues([{ id: 'ep.1', title: 'A' }]))
    const config = configFor()
    const original = await startEpic(directory, 'ep', { beads, config, approvedBy: 'first' })
    const unlock = lockEpic(directory, 'ep')
    try {
      await assert.rejects(startEpic(directory, 'ep', { beads, config, approvedBy: 'second' }), /already running/)
      assert.equal(readAutoState(directory, 'ep').approvedBy, original.approvedBy)
    } finally { unlock() }
  } finally { cleanup() }
})

test('a closed child that cannot merge is tried once per run and then waits, instead of retrying forever', async () => {
  const { directory, cleanup } = project()
  try {
    const beads = memoryBeads(epicIssues([{ id: 'ep.1', title: 'A', description: 'Files: a.txt' }]))
    const config = configFor()
    const state = await startEpic(directory, 'ep', { beads, config, approvedBy: 'tester' })
    const worktree = join(worktreeRoot(directory), 'ep.1')
    addWorktree(directory, worktree, 'factory-work/ep.1', state.base)
    state.children['ep.1'] = { issue: 'ep.1', title: 'A', worktree, branch: 'factory-work/ep.1', base: state.base, claims: ['a.txt'], mergeAttempts: 0 }
    saveAutoState(directory, state)
    writeFileSync(join(worktree, 'a.txt'), 'a\n')
    beads.close(directory, 'ep.1')
    let checks = 0
    // The guard stops a regression from looping: the old scheduler never gave timers a turn.
    const runCommand = async () => {
      if (++checks > 5) throw new Error('the failed merge is retried without end')
      return { exit: checks === 2 ? 0 : 1, output: 'combined check failed' }
    }
    const run = () => runAuto(directory, 'ep', { beads, config, runCommand, intervalSeconds: 0.02, log: () => {} })
    const first = await run()
    assert.equal(first.finished, false)
    assert.equal(checks, 1)
    assert.match(readAutoState(directory, 'ep').children['ep.1'].hold, /did not merge/)
    assert.equal((await run()).finished, true, 'running the epic again tries the closed child once more')
    assert.equal(checks, 2)
  } finally { cleanup() }
})

test('integration artifacts are retained without stranding the next merge or epic completion', async () => {
  const { directory, cleanup } = project()
  try {
    const beads = memoryBeads(epicIssues([{ id: 'ep.1', title: 'A', description: 'Files: a.txt' }, { id: 'ep.2', title: 'B', description: 'Files: b.txt' }]))
    const config = configFor()
    const state = await startEpic(directory, 'ep', { beads, config, approvedBy: 'tester' })
    const paths = []
    const runtime = { directory, toplevel: directory, epic: 'ep', state, beads, config, now: () => new Date(), log: () => {}, noted: new Set(), slots: { tryAcquire: () => () => {} },
      runCommand: async (_args, { cwd }) => {
        paths.push(cwd)
        writeFileSync(join(cwd, 'artifact'), 'keep')
        return { exit: 0, output: '' }
      },
    }
    const initialIntegration = state.integration
    for (const [id, file] of [['ep.1', 'a.txt'], ['ep.2', 'b.txt']]) {
      const branch = `factory-work/${id}`
      const worktree = join(worktreeRoot(directory), id)
      addWorktree(directory, worktree, branch, state.base)
      state.children[id] = { issue: id, title: id, worktree, branch, base: state.base, claims: [file], mergeAttempts: 0 }
      beads.close(directory, id)
      writeFileSync(join(worktree, file), 'change')
      await mergeChild(runtime, id)
    }
    const summary = await runAuto(directory, 'ep', { beads, config, intervalSeconds: 0.02, log: () => {} })
    assert.equal(summary.finished, true, summary.text)
    assert.equal(paths.length, 2)
    assert.equal(paths[0], initialIntegration)
    assert.notEqual(paths[0], paths[1])
    for (const path of paths) assert.equal(readFileSync(join(path, 'artifact'), 'utf8'), 'keep')
    assert.match(summary.text, /cleanup (debt|pending)/i)
  } finally { cleanup() }
})

test('without required checks on the base branch, auto-merge stays off and the pull request waits for a person', async () => {
  const { remoteGit, beads, fake, summary, cleanup } = await finishedEpic({ ship: { autoMerge: 'squash' } }, { required: false, views: [openView] })
  try {
    const ship = summary.state.ship
    assert.equal(ship.status, 'waiting')
    assert.match(ship.note, /requires no status checks/)
    assert.equal(fake.calls.some((args) => args[1] === 'merge'), false, 'gh pr merge is never called')
    assert.equal(remoteGit('rev-parse', 'refs/heads/factory/ep'), ship.pushed, 'the branch is still pushed and the pull request opened')
    assert.equal(beads.db.get('ep').status, 'open')
  } finally {
    cleanup()
  }
})

test('with requireChecks off, a pull request GitHub calls clean is merged directly, pinned to the pushed commit', async () => {
  const { beads, fake, summary, lines, cleanup } = await finishedEpic({ ship: { autoMerge: 'squash', requireChecks: false } }, { required: false, cleanStatus: true, views: [mergedView] })
  try {
    assert.equal(summary.state.ship.status, 'merged', lines.join('\n'))
    const merges = fake.calls.filter((args) => args[1] === 'merge')
    assert.equal(merges.length, 2)
    assert.equal(merges[1].includes('--auto'), false)
    assert.deepEqual(merges[1].slice(3), ['--squash', '--match-head-commit', summary.state.ship.pushed])
    assert.equal(beads.db.get('ep').status, 'closed')
  } finally {
    cleanup()
  }
})

test('with requireChecks off, a base branch without protection is merged directly, pinned to the pushed commit', async () => {
  const { beads, fake, summary, lines, cleanup } = await finishedEpic({ ship: { autoMerge: 'squash', requireChecks: false } }, { required: false, unprotected: true, views: [mergedView] })
  try {
    assert.equal(summary.state.ship.status, 'merged', lines.join('\n'))
    const merges = fake.calls.filter((args) => args[1] === 'merge')
    assert.equal(merges.length, 2)
    assert.deepEqual(merges[1].slice(3), ['--squash', '--match-head-commit', summary.state.ship.pushed])
    assert.equal(beads.db.get('ep').status, 'closed')
  } finally {
    cleanup()
  }
})

test('with requireChecks on, a refused auto-merge is never merged directly', async () => {
  const { fake, summary, cleanup } = await finishedEpic({ ship: { autoMerge: 'squash' } }, { unprotected: true, views: [openView] })
  try {
    assert.equal(summary.state.ship.status, 'waiting')
    assert.match(summary.state.ship.note, /Protected branch rules not configured/, 'the failure note stays when the pull request shows nothing else')
    assert.equal(fake.calls.filter((args) => args[1] === 'merge').length, 1)
  } finally {
    cleanup()
  }
})

test('a refused merge still records a conflict, once GitHub has worked out mergeability', async () => {
  const views = [{ ...conflictView, mergeable: 'UNKNOWN' }, conflictView]
  const { directory, summary, lines, cleanup } = await finishedEpic({ ship: { autoMerge: 'squash', requireChecks: false } }, { unprotected: true, mergeError: 'Pull request is not mergeable', views })
  try {
    const ship = summary.state.ship
    assert.equal(ship.status, 'waiting', lines.join('\n'))
    assert.equal(ship.conflict, true)
    assert.match(ship.note, /it conflicts with main/)
    assert.equal(shipNeedsFix(ship), true)
    assert.deepEqual(shipEvents(directory), ['ship-pushed', 'pr-opened', 'ship-waiting'])
  } finally {
    cleanup()
  }
})

test('full auto starts a fix round when the merge is refused and checks fail', async () => {
  const edit = (workdir, issue) => writeFileSync(join(workdir, issue === 'ep.1' ? 'a.txt' : `${issue}.txt`), `${issue}\n`)
  const { beads, summary, lines, cleanup } = await finishedEpic(fullAuto({ fixAttempts: 1 }), { mergeFails: true, views: [failingView] }, { edit })
  try {
    assert.equal(summary.state.ship.fixRounds, 1, lines.join('\n'))
    assert.match(beads.db.get('ep.2').title, /Fix failing checks on #7: lint/)
  } finally {
    cleanup()
  }
})
