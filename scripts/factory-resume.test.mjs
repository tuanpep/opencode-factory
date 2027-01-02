// `resumeBuilder`: an epic child's rework continues the builder's own session; everything else starts fresh.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { parseFactoryConfig } from '../dist/core/config.js'
import { resumableSession, runPhase } from '../dist/core/runner.js'
import { appendFactoryEvent } from '../dist/core/state.js'
import { project } from './factory-auto-fixtures.mjs'

const config = (extra = {}) => parseFactoryConfig(JSON.stringify({ test: ['node', '{test}'], runner: 'opencode', resumeBuilder: true, ...extra }))

function child(t, { extra = {}, phase = 'building', env = { FACTORY_EPIC: 'ep' } } = {}) {
  const p = project()
  t.after(p.cleanup)
  appendFactoryEvent(p.directory, { at: '2026-01-01T00:00:00.000Z', issue: 'ep.1', phase: 'planning', outcome: 'advance', to: 'building' })
  const commands = []
  let sessions = 0
  const run = async () => {
    const record = await runPhase(p.directory, 'ep.1', {
      runEnv: env,
      overrides: {
        config: config(extra),
        show: () => ({ id: 'ep.1', title: 'A', labels: [`factory:${phase}`] }),
        spawn: async (runner) => {
          commands.push(runner.command)
          const at = runner.command.indexOf('--session')
          return { exit: 0, timedOut: false, session: at < 0 ? `ses_${++sessions}` : runner.command[at + 1] }
        },
      },
    })
    return record
  }
  // The fake agent reports nothing, so mark the stored run as completed, as a real report would.
  const complete = () => {
    const path = join(p.directory, '.git', 'factory', 'runs.jsonl')
    const lines = readFileSync(path, 'utf8').trim().split('\n').map((line) => JSON.parse(line))
    lines.at(-1).result = 'moved'
    writeFileSync(path, `${lines.map((line) => JSON.stringify(line)).join('\n')}\n`)
  }
  const back = (outcome) => appendFactoryEvent(p.directory, { at: new Date().toISOString(), issue: 'ep.1', phase: 'review', outcome, to: 'building' })
  const sessionOf = (command) => command.includes('--session') ? command[command.indexOf('--session') + 1] : undefined
  return { ...p, commands, run, complete, back, sessionOf }
}

test('rework after a rejection or a failed check continues the builder session and records it', async (t) => {
  const p = child(t)
  const first = await p.run()
  assert.equal(p.sessionOf(p.commands[0]), undefined)
  assert.equal(first.resumed, undefined)
  p.complete()
  for (const [index, outcome] of ['request-changes', 'verify-failed'].entries()) {
    p.back(outcome)
    const record = await p.run()
    assert.equal(p.sessionOf(p.commands[index + 1]), 'ses_1')
    assert.equal(record.resumed, true)
    p.complete()
  }
})

test('with the setting off the command is unchanged, and review and single issues never resume', async (t) => {
  for (const options of [{ extra: { resumeBuilder: false } }, { env: {} }, { phase: 'review' }]) {
    const p = child(t, options)
    await p.run()
    p.complete()
    p.back('request-changes')
    await p.run()
    assert.deepEqual(p.commands[1], p.commands[0])
    assert.equal(p.sessionOf(p.commands[1]), undefined)
  }
  assert.equal(JSON.stringify(config({ resumeBuilder: false })).includes('resumeBuilder'), false)
})

test('every reason to start fresh', () => {
  const run = (extra = {}) => ({ issue: 'ep.1', phase: 'building', result: 'moved', session: 'ses_1', workdir: '/w', model: 'a/b', startedAt: '2026-01-02', ...extra })
  const back = (outcome, extra = {}) => ({ issue: 'ep.1', at: '2026-01-03', to: 'building', outcome, ...extra })
  const session = (runs, events = [back('request-changes')], workdir = '/w', model = 'a/b') => resumableSession('ep.1', workdir, model, { runs, events })
  assert.equal(session([run()]), 'ses_1')
  assert.equal(session([]), undefined, 'no run')
  assert.equal(session([run({ session: undefined })]), undefined, 'no session')
  assert.equal(session([run({ result: 'no-outcome' })]), undefined, 'no completed run')
  assert.equal(session([run()], [back('request-changes')], '/other'), undefined, 'another worktree')
  assert.equal(session([run()], [back('request-changes')], '/w', 'c/d'), undefined, 'another model')
  assert.equal(session([run()], [{ issue: 'ep.1', at: '2026-01-02', to: 'planning', outcome: 'replan' }, back('request-changes')]), undefined, 'after a replan')
  assert.equal(session([run()], [back('auto-return')]), undefined, 'another way back')
  assert.equal(session([run(), run({ result: 'no-outcome', resumed: true })]), undefined, 'the resumed run failed')
  assert.equal(session([run(), run({ result: 'tampered' })]), undefined, 'tampered')
})
