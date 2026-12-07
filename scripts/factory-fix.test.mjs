import assert from 'node:assert/strict'
import { test } from 'node:test'
import { registerFactoryFix, runFactoryFix } from '../opencode-workflow/factory-fix.js'

test('fix is unavailable to model tools and direct invocation cannot execute or spawn', async () => {
  let command, toolRegistrations = 0, effects = 0
  const ctx = { command: { transform: async fn => fn({ add: value => { command = value } }) }, tool: { transform: async () => { toolRegistrations++ } }, permission: { assert: async () => { effects++ } }, session: { create: async () => { effects++ } } }
  await registerFactoryFix(ctx)
  assert.equal(toolRegistrations, 0)
  await assert.rejects(command.execute({ sessionID: 's', prompt: { text: 'intake/a.md --test *' } }), /verified repro receipt/)
  await assert.rejects(runFactoryFix(), /verified repro receipt/)
  assert.equal(effects, 0)
})
