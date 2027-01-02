// A single issue that ships gets the same `verify` check before its review as an epic child.
import assert from 'node:assert/strict'
import { existsSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { runPhase } from '../dist/core/runner.js'
import { prepareSingle, releaseSingle } from '../dist/core/single.js'
import { readSingleState } from '../dist/core/single-state.js'
import { runSlotsAt } from '../dist/core/slots.js'
import { appendFactoryEvent, readFactoryEvents } from '../dist/core/state.js'
import { runCommand } from '../dist/core/stations.js'
import { configFor, memoryBeads, project } from './factory-auto-fixtures.mjs'

async function single(t, { extra = {}, command } = {}) {
  const env = project()
  t.after(env.cleanup)
  const beads = memoryBeads([{ id: 'app-1', title: 'Add a file', description: 'Add a.txt.', issue_type: 'task', labels: ['factory:review'] }])
  const config = configFor({ verify: ['node', 'check.js'], ship: {}, test: ['node', '{test}'], ...extra })
  appendFactoryEvent(env.directory, { at: new Date().toISOString(), issue: 'app-1', phase: 'planning', outcome: 'advance', to: 'building' })
  const { worktree } = await prepareSingle(env.directory, beads.show(env.directory, 'app-1'), { config })
  const slots = runSlotsAt(join(env.root, 'slots'), 1)
  const sessions = []
  const commands = []
  const run = () => runPhase(env.directory, 'app-1', {
    runSlot: slots,
    overrides: {
      config, show: beads.show, beads,
      spawn: async (_runner, { prompt, phase }) => { sessions.push({ phase, prompt }); return { exit: 0, timedOut: false } },
      runCommand: async (argv, options) => {
        commands.push(argv.join(' '))
        assert.equal(slots.holders().length, 1, 'the check holds a run slot')
        return (await command?.(argv, options)) ?? runCommand(argv, options)
      },
    },
  })
  const setPhase = (phase) => { beads.db.get('app-1').labels = [`factory:${phase}`] }
  return { ...env, beads, worktree, sessions, commands, run, setPhase, state: () => readSingleState(env.directory, 'app-1'), labels: () => beads.db.get('app-1').labels }
}

const broken = (dir) => writeFileSync(join(dir, 'broken.txt'), 'x\n')

test('a failing check returns the issue to building without a review session, and the next build shows it', async (t) => {
  const p = await single(t)
  broken(p.worktree)
  await assert.rejects(p.run(), /went back to building without a review/)
  assert.deepEqual(p.sessions, [])
  assert.deepEqual(p.labels(), ['factory:building'])
  assert.equal(readFactoryEvents(p.directory).filter((event) => event.outcome === 'verify-failed').length, 1)
  await p.run()
  assert.match(p.sessions[0].prompt, /### Failed check[\s\S]*untrusted[\s\S]*broken/)
})

test('the review prompt names the commit that passed, and a retry does not repeat the check', async (t) => {
  const p = await single(t)
  writeFileSync(join(p.worktree, 'a.txt'), 'x\n')
  await p.run()
  await p.run()
  assert.deepEqual(p.commands, ['node check.js'])
  for (const { prompt } of p.sessions) assert.match(prompt, new RegExp(`Factory ran \`node check.js\` itself on commit ${p.state().verified.head.slice(0, 12)}`))
})

test('repeated failures hold the issue in every phase until a person releases it', async (t) => {
  const p = await single(t)
  broken(p.worktree)
  await assert.rejects(p.run(), /without a review/)
  p.setPhase('review')
  await assert.rejects(p.run(), /is held: failed `node check\.js` 2 time\(s\)/)
  await assert.rejects(p.run(), /is held.*Nothing started/)
  assert.deepEqual(p.commands.length, 2)
  assert.match(releaseSingle(p.directory, 'app-1', 'tester'), /Released app-1/)
  assert.equal(p.state().releasedHead, undefined, 'releasing the check waives no guard')
  rmSync(join(p.worktree, 'broken.txt'))
  p.setPhase('review')
  await p.run()
  assert.equal(p.sessions.length, 1)
})

test('a check that changes the worktree or cannot start holds the issue', async (t) => {
  const dirty = await single(t, { command: (_argv, { cwd }) => { writeFileSync(join(cwd, 'report.xml'), 'x') } })
  await assert.rejects(dirty.run(), /is held:.*changed the worktree.*report\.xml/)
  assert.deepEqual(dirty.sessions, [])
  const missing = await single(t, { extra: { verify: ['factory-no-such-program'] } })
  await assert.rejects(missing.run(), /is held:.*could not find a program/)
  assert.deepEqual(missing.sessions, [])
  assert.deepEqual(missing.labels(), ['factory:review'])
})

test('an issue that does not ship is reviewed with no check', async (t) => {
  const env = project()
  t.after(env.cleanup)
  broken(env.directory)
  const beads = memoryBeads([{ id: 'app-1', title: 'A', labels: ['factory:review'] }])
  let sessions = 0
  await runPhase(env.directory, 'app-1', {
    overrides: {
      config: configFor({ verify: ['node', 'check.js'] }), show: beads.show,
      runCommand: () => assert.fail('no check runs'),
      spawn: async () => { sessions++; return { exit: 0, timedOut: false } },
    },
  })
  assert.equal(sessions, 1)
  assert.equal(existsSync(join(env.root, 'repo-factory')), false)
})
