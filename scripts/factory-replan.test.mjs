// Under autoApprove, a wrong plan gets a planning session instead of another build of the same plan.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { previewEpic, readAutoState, releaseChild, runAuto, startEpic } from '../dist/core/auto.js'
import { moveIssue, parseReport, parseVerdict } from '../dist/core/board.js'
import { readFactoryEvents } from '../dist/core/state.js'
import { configFor, epicIssues, memoryBeads, project } from './factory-auto-fixtures.mjs'

const COMPLETE = 'Write a.txt.\n\nAcceptance: a.txt exists. Proving test: node check.js.\nFiles: a.txt'

// One child. Each script maps the nth run of a phase to what the agent reports; the default moves it forward.
async function epic(t, { extra = {}, description = COMPLETE, building = () => 'review', review = () => undefined, planning = () => 'advance', before } = {}) {
  const env = project()
  t.after(env.cleanup)
  const beads = memoryBeads(epicIssues([{ id: 'ep.1', title: 'A', description }]))
  const config = configFor({ autoApprove: true, ...extra })
  before?.(beads)
  const order = []
  const prompts = { planning: [], building: [], review: [] }
  const runPhase = async (directory, issue, { workdir, overrides }) => {
    const phase = beads.db.get(issue).labels.find((label) => label.startsWith('factory:')).slice(8)
    order.push(phase)
    const planPath = join(workdir, '.factory', 'plans', `${issue}.md`)
    const plan = phase === 'planning' ? undefined : readFileSync(planPath, 'utf8')
    const n = prompts[phase].push(overrides.buildPrompt({ phase, directory: workdir, events: readFactoryEvents(directory), plan }))
    const run = { id: `run-${order.length}`, issue, phase, runner: 'fake', startedAt: '', endedAt: '', exit: 0, timedOut: false, result: 'moved', log: '' }
    const actor = { session: run.id, agent: `factory-run-${phase}` }
    const report = (outcome, reason, tool) => moveIssue(directory, parseReport({ issue, phase, outcome, reason }, 'factory', tool), { beads, actor })
    if (phase === 'planning') {
      const outcome = planning(n)
      writeFileSync(planPath, `# Plan\n\nNEW PLAN ${n}\n`)
      await report(outcome, outcome === 'rest' ? 'Which file?' : 'Planned.', outcome === 'advance' ? 'submit_plan' : undefined)
    } else if (phase === 'building') {
      writeFileSync(join(workdir, 'a.txt'), `${n}\n`)
      await report(building(n), 'The plan names a missing module.')
    } else {
      const blocking = review(n)
      if (blocking === 'replan') await report('replan', 'The approach cannot work.')
      else {
        const { report: verdict, extra: fields } = parseVerdict({ issue, verdict: blocking ? 'request-changes' : 'approve', reason: 'Checked.', ...(blocking ? { blocking } : {}) })
        await moveIssue(directory, verdict, { beads, actor, extra: fields })
      }
    }
    return run
  }
  const lines = []
  const go = () => runAuto(env.directory, 'ep', { beads, config, runPhase, intervalSeconds: 0.02, log: (line) => lines.push(line) })
  await startEpic(env.directory, 'ep', { approvedBy: 'tester', beads, config })
  const release = () => releaseChild(env.directory, 'ep', 'ep.1', { beads, resume: false })
  return { ...env, beads, order, prompts, lines, go, release, child: () => readAutoState(env.directory, 'ep').children['ep.1'] }
}

const labels = (run) => run.beads.db.get('ep.1').labels

test('a replan runs a planning session and the next build follows the new plan', async (t) => {
  const run = await epic(t, { building: (n) => (n === 1 ? 'replan' : 'review') })
  assert.equal((await run.go()).finished, true, run.lines.join('\n'))
  assert.deepEqual(run.order, ['building', 'planning', 'building', 'review'])
  assert.match(run.prompts.planning[0], /### Replan[\s\S]*untrusted[\s\S]*missing module[\s\S]*The plan that proved wrong[\s\S]*Write a\.txt/)
  assert.match(run.prompts.building[1], /NEW PLAN 1/)
  assert.doesNotMatch(run.prompts.building[1], /Factory wrote this file from the Beads issue/)
  assert.match(run.prompts.review[0], /NEW PLAN 1/)
  assert.equal(run.child().replans, 1)
})

test('blockers from before a replan still reach the next build and review', async (t) => {
  const run = await epic(t, {
    building: (n) => (n === 2 ? 'replan' : 'review'),
    review: (n) => (n === 1 ? ['a.txt:1: wrong total'] : undefined),
  })
  assert.equal((await run.go()).finished, true, run.lines.join('\n'))
  assert.deepEqual(run.order, ['building', 'review', 'building', 'planning', 'building', 'review'])
  assert.match(run.prompts.planning[0], /Reviewer blockers:[\s\S]*wrong total/)
  assert.match(run.prompts.building[2], /### Review rework[\s\S]*wrong total/)
  assert.match(run.prompts.review[1], /### Focused re-review[\s\S]*wrong total/)
})

test('a second replan holds the child, also after a restart, and a release allows one more', async (t) => {
  const run = await epic(t, { building: (n) => (n <= 2 ? 'replan' : 'review') })
  assert.equal((await run.go()).finished, false)
  assert.deepEqual(run.order, ['building', 'planning', 'building'])
  assert.match(run.child().hold, /asked to replan again/)
  await run.go()
  assert.equal(run.order.length, 3, 'a restart does not reset the replan count')
  await run.release()
  assert.deepEqual(labels(run), ['factory:planning'])
  assert.equal((await run.go()).finished, true, run.lines.join('\n'))
  assert.deepEqual(run.order.slice(3), ['planning', 'building', 'review'])
})

test('a reviewer can ask to replan', async (t) => {
  const run = await epic(t, { review: (n) => (n === 1 ? 'replan' : undefined) })
  assert.equal((await run.go()).finished, true, run.lines.join('\n'))
  assert.deepEqual(run.order, ['building', 'review', 'planning', 'building', 'review'])
})

test('a planner that stops for a person holds the child, and a release plans again', async (t) => {
  const run = await epic(t, { building: (n) => (n === 1 ? 'replan' : 'review'), planning: (n) => (n === 1 ? 'rest' : 'advance') })
  assert.equal((await run.go()).finished, false)
  await run.go()
  assert.deepEqual(run.order, ['building', 'planning'], 'it does not go back to building')
  assert.match(run.child().hold, /planning session stopped[\s\S]*Which file/)
  assert.deepEqual(labels(run), ['factory:intake'])
  await run.release()
  assert.equal((await run.go()).finished, true, run.lines.join('\n'))
  assert.deepEqual(run.order.slice(2), ['planning', 'building', 'review'])
})

// `epicIssues` completes every description, so these set the thin text on the issue itself.
const thin = (t, description, options = {}) => epic(t, { ...options, before: (beads) => { beads.db.get('ep.1').description = description } })

test('a thin child is planned first, which does not use up its replan', async (t) => {
  const run = await thin(t, 'Write a.txt.\nFiles: a.txt', { building: (n) => (n === 1 ? 'replan' : 'review') })
  assert.equal((await run.go()).finished, true, run.lines.join('\n'))
  assert.deepEqual(run.order, ['planning', 'building', 'planning', 'building', 'review'])
  assert.match(run.prompts.planning[0], /### Plan first[\s\S]*no acceptance criteria, no proving test/)
  assert.match(run.prompts.building[0], /NEW PLAN 1/)
  assert.equal(run.child().replans, 1)
})

test('a missing Files: claim alone does not cost a planning session', async (t) => {
  const run = await thin(t, 'Write a.txt.\nAcceptance: a.txt exists. Proving test: node check.js.')
  assert.equal((await run.go()).finished, true, run.lines.join('\n'))
  assert.deepEqual(run.order, ['building', 'review'])
})

test('a child without a description waits for a person, and a release plans it', async (t) => {
  const run = await thin(t, '')
  assert.equal((await run.go()).finished, false)
  assert.deepEqual(run.order, [])
  assert.match(run.child().hold, /^no description:/)
  await run.release()
  assert.equal((await run.go()).finished, true, run.lines.join('\n'))
  assert.deepEqual(run.order, ['planning', 'building', 'review'])
})

test('the preview names the children that are planned first or wait', async (t) => {
  const env = project()
  t.after(env.cleanup)
  const beads = memoryBeads(epicIssues([{ id: 'ep.1', title: 'A' }, { id: 'ep.2', title: 'B' }, { id: 'ep.3', title: 'C' }]))
  beads.db.get('ep.2').description = 'Make it faster.'
  beads.db.get('ep.3').description = ''
  const { text } = await previewEpic(env.directory, 'ep', { beads, config: configFor({ autoApprove: true }) })
  assert.match(text, /Planned first, because the issue text is thin: ep\.2 \(no acceptance criteria, no proving test\)\./)
  assert.match(text, /Waits for you, because it has no description: ep\.3\./)
})

test('without autoApprove, a replan still waits for a person', async (t) => {
  const run = await epic(t, { extra: { autoApprove: false }, building: () => 'replan' })
  assert.equal((await run.go()).finished, false)
  assert.deepEqual(run.order, ['building'])
  assert.match(run.child().hold, /moved to planning/)
})
