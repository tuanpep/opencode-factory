import assert from 'node:assert/strict'
import { test } from 'node:test'
import { registerFactoryRepro, runFactoryRepro } from '../opencode-workflow/factory-repro.js'
import { addFactoryTool } from '../opencode-workflow/factory-tool.js'

test('repro is unavailable to model tools and direct invocation cannot execute or spawn', async () => {
  let command, toolRegistrations = 0, effects = 0
  const ctx = { command: { transform: async fn => fn({ add: value => { command = value } }) }, tool: { transform: async () => { toolRegistrations++ } }, permission: { assert: async () => { effects++ } }, session: { create: async () => { effects++ } } }
  await registerFactoryRepro(ctx)
  assert.equal(toolRegistrations, 0)
  await assert.rejects(command.execute({ sessionID: 's', prompt: { text: 'intake/a.md; malicious' } }), /disabled/)
  await assert.rejects(runFactoryRepro(), /disabled/)
  assert.equal(effects, 0)
})

test('model tool checks factory identity and both host permissions before running', async () => {
  let tool, ran = false
  const checks = []
  const ctx = { tool: { transform: async fn => fn({ add: value => { tool = value } }) }, permission: { assert: async input => { checks.push(input); if (input.action === 'subagent') throw Error('denied') } } }
  await addFactoryTool(ctx, { name: 'factory-intake', properties: {}, required: [], run: async () => { ran = true } })
  await assert.rejects(tool.execute({}, { sessionID: 's', agent: 'other', messageID: 'm', id: 't' }), /factory agent/)
  await assert.rejects(tool.execute({}, { sessionID: 's', agent: 'factory', messageID: 'm', id: 't' }), /denied/)
  assert.equal(ran, false)
  assert.deepEqual(checks.map(c => [c.action, c.resources]), [['factory-intake', ['start']], ['subagent', ['factory-triage']]])
  assert.deepEqual(checks[0].source, { type: 'tool', messageID: 'm', id: 't' })
})

test('station permission denial stops before side effects', async () => {
  let tool, ran = false
  const ctx = { tool: { transform: async fn => fn({ add: value => { tool = value } }) }, permission: { assert: async () => { throw Error('station denied') } } }
  await addFactoryTool(ctx, { name: 'factory-intake', properties: {}, required: [], run: async () => { ran = true } })
  await assert.rejects(tool.execute({}, { sessionID: 's', agent: 'factory', messageID: 'm', id: 't' }), /station denied/)
  assert.equal(ran, false)
})
