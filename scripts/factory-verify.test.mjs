// The `verify` gate: Factory runs the committed check itself before an epic child gets a model review.
import assert from 'node:assert/strict'
import { existsSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { previewEpic, readAutoState, releaseChild, runAuto, startEpic } from '../dist/core/auto.js'
import { moveIssue, parseReport, parseVerdict } from '../dist/core/board.js'
import { parseFactoryConfig } from '../dist/core/config.js'
import { readFactoryEvents } from '../dist/core/state.js'
import { runCommand } from '../dist/core/stations.js'
import { COMPLETE, configFor, epicIssues, memoryBeads, project } from './factory-auto-fixtures.mjs'

const VERIFY = ['node', 'check.js', 'verify']

// One child. `build(workdir, n)` is the nth build; `review(n)` returns blocking findings, 'no-outcome', or nothing to approve.
async function epic(t, { extra = {}, build, review = () => undefined, command, files } = {}) {
  const env = project(files)
  t.after(env.cleanup)
  const beads = memoryBeads(epicIssues([{ id: 'ep.1', title: 'A', description: 'Files: a.txt' }]))
  const config = configFor({ autoApprove: true, verify: VERIFY, ...extra })
  const order = []
  const prompts = { building: [], review: [] }
  const runPhase = async (directory, issue, { workdir, overrides }) => {
    const phase = beads.db.get(issue).labels.find((label) => label.startsWith('factory:')).slice(8)
    order.push(phase)
    const n = prompts[phase].push(overrides.buildPrompt({ phase, directory: workdir, events: readFactoryEvents(directory) }))
    const run = { id: `run-${order.length}`, issue, phase, runner: 'fake', startedAt: '', endedAt: '', exit: 0, timedOut: false, result: 'moved', log: '' }
    const actor = { session: run.id, agent: `factory-run-${phase}` }
    if (phase === 'building') {
      build(workdir, n)
      await moveIssue(directory, parseReport({ issue, phase, outcome: 'review', reason: 'Built.' }, 'factory'), { beads, actor })
      return run
    }
    const blocking = review(n)
    if (blocking === 'no-outcome') return { ...run, result: 'no-outcome' }
    const { report, extra: fields } = parseVerdict({ issue, verdict: blocking ? 'request-changes' : 'approve', reason: 'Checked.', ...(blocking ? { blocking } : {}) })
    await moveIssue(directory, report, { beads, actor, extra: fields })
    return run
  }
  const lines = []
  const commands = []
  const run = async (argv, options) => {
    commands.push(argv.join(' '))
    order.push(argv.at(-1) === 'verify' ? 'verify' : argv.join(' ') === 'node check.js' ? 'integrate' : argv.join(' '))
    return (await command?.(argv, options, beads)) ?? runCommand(argv, options)
  }
  const go = () => runAuto(env.directory, 'ep', { beads, config, runPhase, runCommand: run, intervalSeconds: 0.02, log: (line) => lines.push(line) })
  await startEpic(env.directory, 'ep', { approvedBy: 'tester', beads, config })
  return { ...env, beads, config, order, prompts, lines, commands, go, child: () => readAutoState(env.directory, 'ep').children['ep.1'] }
}

const write = (workdir, name, text = 'x\n') => writeFileSync(join(workdir, name), text)

test('a failing verify check goes back to building without a review, and the passing one is shown to the reviewer', async (t) => {
  const run = await epic(t, {
    build: (workdir, n) => {
      write(workdir, 'a.txt', `${n}\n`)
      if (n === 1) write(workdir, 'broken.txt')
      else rmSync(join(workdir, 'broken.txt'))
    },
  })
  assert.equal((await run.go()).finished, true, run.lines.join('\n'))
  assert.deepEqual(run.order, ['building', 'verify', 'building', 'verify', 'review', 'integrate'])
  const failed = readFactoryEvents(run.directory).filter((event) => event.outcome === 'verify-failed')
  assert.equal(failed.length, 1)
  assert.equal(failed[0].to, 'building')
  assert.match(failed[0].blocking[0], /exit 1[\s\S]*broken/)
  assert.match(run.prompts.building[0], /node check\.js verify/, 'the builder knows what will be checked')
  assert.match(run.prompts.building[1], /### Failed check[\s\S]*untrusted[\s\S]*broken/)
  assert.match(run.prompts.review[0], new RegExp(`Factory ran \`node check.js verify\` itself on commit ${run.child().verified.head.slice(0, 12)}`))
  assert.equal(run.git('show', 'factory/ep:a.txt'), '2')
})

test('repeated verify failures hold the child without any review, and a release allows a fresh set', async (t) => {
  const run = await epic(t, { build: (workdir, n) => { write(workdir, 'a.txt', `${n}\n`); write(workdir, 'broken.txt') } })
  assert.equal((await run.go()).finished, false)
  assert.deepEqual(run.order, ['building', 'verify', 'building', 'verify'])
  assert.match(run.child().hold, /failed `node check\.js verify` 2 time\(s\)/)
  assert.deepEqual(run.beads.db.get('ep.1').labels, ['factory:building'])
  await run.go()
  assert.equal(run.order.length, 4, 'a restart does not clear the hold')
  await releaseChild(run.directory, 'ep', 'ep.1', { beads: run.beads, resume: false })
  await run.go()
  assert.deepEqual(run.order.slice(4), ['building', 'verify', 'building', 'verify'])
})

test('a reviewer rejection is verified again and keeps its blockers through a failed check', async (t) => {
  const run = await epic(t, {
    build: (workdir, n) => {
      write(workdir, 'a.txt', `${n}\n`)
      if (n === 2) write(workdir, 'broken.txt')
      else rmSync(join(workdir, 'broken.txt'), { force: true })
    },
    review: (n) => (n === 1 ? ['a.txt:1: wrong total'] : undefined),
  })
  assert.equal((await run.go()).finished, true, run.lines.join('\n'))
  assert.deepEqual(run.order, ['building', 'verify', 'review', 'building', 'verify', 'building', 'verify', 'review', 'integrate'])
  assert.match(run.prompts.building[2], /### Review rework[\s\S]*wrong total/)
  assert.match(run.prompts.building[2], /### Failed check/)
  assert.match(run.prompts.review[1], /### Focused re-review[\s\S]*wrong total/)
  assert.doesNotMatch(run.prompts.review[1], /### Failed check/)
})

test('a review that is retried on the same commit does not repeat the check', async (t) => {
  const run = await epic(t, { build: (workdir) => write(workdir, 'a.txt'), review: (n) => (n === 1 ? 'no-outcome' : undefined) })
  assert.equal((await run.go()).finished, true, run.lines.join('\n'))
  assert.deepEqual(run.order, ['building', 'verify', 'review', 'review', 'integrate'])
})

test('setup runs before verify, and review "risky" is verified before it skips the review', async (t) => {
  const run = await epic(t, {
    extra: { setup: ['node', '-e', '0'], review: 'risky' },
    build: (workdir) => write(workdir, 'notes.md'),
  })
  run.beads.db.get('ep.1').description = `Files: notes.md${COMPLETE}`
  assert.equal((await run.go()).finished, true, run.lines.join('\n'))
  assert.deepEqual(run.order, ['building', 'node -e 0', 'verify', 'node -e 0', 'integrate'])
})

test('a check that changes the worktree or cannot start waits for a person', async (t) => {
  const dirty = await epic(t, {
    build: (workdir) => write(workdir, 'a.txt'),
    command: (argv, { cwd }) => { if (argv.at(-1) === 'verify') write(cwd, 'report.xml') },
  })
  assert.equal((await dirty.go()).finished, false)
  assert.match(dirty.child().hold, /changed the worktree.*report\.xml/)
  assert.deepEqual(dirty.order, ['building', 'verify'])
  const missing = await epic(t, { extra: { verify: ['factory-no-such-program', 'verify'] }, build: (workdir) => write(workdir, 'a.txt') })
  assert.equal((await missing.go()).finished, false)
  assert.match(missing.child().hold, /could not find a program/)
  assert.deepEqual(missing.order, ['building', 'verify'])
})

test('a child canceled while its check runs is not put back to building', async (t) => {
  const run = await epic(t, {
    build: (workdir) => write(workdir, 'broken.txt'),
    command: (argv, _options, beads) => { if (argv.at(-1) === 'verify') beads.db.get('ep.1').labels = ['factory:canceled'] },
  })
  await run.go()
  assert.deepEqual(run.order, ['building', 'verify'])
  assert.deepEqual(run.beads.db.get('ep.1').labels, ['factory:canceled'])
  assert.equal(run.child().dropped, 'canceled')
  assert.equal(existsSync(run.child().worktree), false)
})

test('verify is optional, validated, and part of the plan a person approves', async (t) => {
  const parse = (value) => parseFactoryConfig(JSON.stringify(value), { requireTest: false })
  assert.equal(JSON.stringify(parse({})).includes('verify'), false, 'earlier approval fingerprints still match')
  assert.deepEqual(parse({ verify: VERIFY }).verify, VERIFY)
  assert.throws(() => parse({ verify: 'npm test' }), /verify must be a non-empty array/)
  const run = await epic(t, { extra: { verify: undefined }, build: (workdir) => write(workdir, 'a.txt') })
  assert.equal((await run.go()).finished, true, run.lines.join('\n'))
  assert.deepEqual(run.order, ['building', 'review', 'integrate'])
  for (const autoApprove of [true, false]) {
    const beads = memoryBeads(epicIssues([{ id: 'ep.1', title: 'A', description: 'Files: a.txt' }]))
    const { text } = await previewEpic(run.directory, 'ep', { beads, config: configFor({ autoApprove, verify: VERIFY }) })
    assert.match(text, /runs node check\.js verify before each review/)
  }
})
