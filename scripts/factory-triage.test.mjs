import assert from 'node:assert/strict'
import { test } from 'node:test'
import { registerFactoryTriage } from '../dist/opencode/triage.js'

async function register() {
  const calls = []
  const agent = {}
  let command
  await registerFactoryTriage({
    permission: { assert: async () => {} },
    agent: { transform: async (fn) => fn({ update: (id, update) => {
      assert.equal(id, 'factory-triage')
      update(agent)
    } }) },
    command: { transform: async (fn) => fn({ add: (value) => { command = value } }) },
    session: {
      get: async (input) => { calls.push(['get', input]); return { location: { directory: '/fixture' }, model: { providerID: 'test', id: 'model' } } },
      create: async (input) => { calls.push(['create', input]); return { id: 'triage' } },
      prompt: async (input) => { calls.push(['prompt', input]) },
      synthetic: async (input) => { calls.push(['synthetic', input]) },
    },
  })
  return { agent, command, calls }
}

test('factory triage runs in a separate session with a deny-by-default policy', async () => {
  const { agent, command, calls } = await register()
  assert.equal(command.name, 'factory-triage')
  assert.equal(agent.mode, 'primary')
  assert.equal(agent.hidden, true)
  await command.execute({ sessionID: 'parent', prompt: { text: ' intake/issue-42.md ' } })
  assert.deepEqual(calls.map(([method]) => method), ['get', 'create', 'prompt', 'synthetic'])
  const session = calls[1][1]
  assert.equal(session.parentID, 'parent')
  assert.equal(session.location, undefined)
  assert.equal(session.agent, 'factory-triage')
  assert.deepEqual(session.model, { providerID: 'test', id: 'model' })
  assert.deepEqual(session.permissions, agent.permissions)
  const [deny, ...exceptions] = session.permissions
  assert.deepEqual(deny, { action: '*', resource: '*', effect: 'deny' })
  assert.deepEqual(exceptions.filter((rule) => rule.effect === 'allow').map(({ action, resource }) => [action, resource]), [
    ['read', '*'], ['glob', '*'], ['grep', '*'], ['skill', 'factory-triage'], ['shell', 'git rev-parse HEAD'],
    ['shell', 'git --no-optional-locks -c core.fsmonitor=false status --porcelain=v1 --untracked-files=all'],
    ['factory_report_outcome', 'triage:*'],
  ])
  assert.ok(exceptions.some((rule) => rule.action === 'factory_approve' && rule.resource === 'triage:*' && rule.effect === 'ask'))
  assert.ok(exceptions.some((rule) => rule.action === 'read' && rule.resource === '*.env*' && rule.effect === 'deny'))
  assert.equal(calls[2][1].sessionID, 'triage')
  assert.match(calls[2][1].text, /intake\/issue-42\.md$/)
  assert.equal(calls[3][1].sessionID, 'parent')
  assert.match(calls[3][1].text, /session triage/)
})

test('factory triage rejects unsafe arguments and attachments before creating a session', async () => {
  const { command, calls } = await register()
  const inputs = ['', '../issue.md', '/issue.md', 'C:\\issue.md', 'https://example.com/issue.md', 'issue.md then push',
    'issue.md !`echo no`', 'issue.md\nother.md', `${'a'.repeat(240)}.md`].map((text) => ({ text }))
  for (const key of ['files', 'agents', 'skills']) inputs.push({ text: 'issue.md', [key]: [{}] })
  for (const prompt of inputs) {
    await assert.rejects(command.execute({ sessionID: 'parent', prompt }), /Usage: \/factory-triage/)
  }
  assert.deepEqual(calls, [])
})
