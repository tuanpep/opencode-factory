import assert from 'node:assert/strict'
import { test } from 'node:test'
import { registerFactoryRepro, assertReproEvidence, parseFactoryPacket, reproPermissions, revisionMatches } from '../opencode-workflow/factory-repro.js'

const head = 'a'.repeat(40)

test('factory repro accepts one recorded command and a matching revision', () => {
  const fields = parseFactoryPacket([
    'Revision: unavailable',
    'Revision: abcdef1',
    'Command: npm test -- cart',
    'Expected: one row',
    'Observed: two rows',
  ].join('\n'))
  assert.equal(fields.revision, 'unavailable')
  assert.throws(() => assertReproEvidence(fields), /missing Revision/)
  const ready = { revision: head, command: 'npm test -- cart', expected: 'one row', observed: 'two rows' }
  assert.deepEqual(assertReproEvidence(ready), ready)
  assert.equal(revisionMatches(head, head.slice(0, 7)), true)
  assert.equal(revisionMatches(head, 'b'.repeat(7)), false)
  for (const command of ['npm test && rm -rf .', 'npm test; git push', 'npm test | tee out', '$(whoami)']) {
    assert.throws(() => assertReproEvidence({ ...ready, command }), /shell operators/)
  }
})

test('factory repro starts a session that can run only the packet command', async () => {
  const { command, calls } = await harness(packet())
  await command.execute({ sessionID: 'parent', prompt: { text: ' intake/DX-123.md ' } })
  const session = calls.find(([method]) => method === 'create')[1]
  assert.equal(session.agent, 'factory-repro')
  assert.equal(session.parentID, undefined)
  const shell = session.permissions.filter((rule) => rule.action === 'shell')
  assert.deepEqual(shell.filter((rule) => rule.effect === 'allow').map((rule) => rule.resource), [
    'git rev-parse HEAD',
    'git --no-optional-locks -c core.fsmonitor=false status --porcelain=v1',
    'npm test -- cart',
  ])
  assert.ok(shell.some((rule) => rule.effect === 'deny' && rule.resource === 'git commit*'))
  assert.match(calls.find(([method]) => method === 'prompt')[1].text, /intake\/DX-123\.md/)
  assert.equal(reproPermissions('npm test').some((rule) => rule.resource === 'gh *' && rule.effect === 'deny'), true)
})

test('factory repro refuses a dirty tree, a revision mismatch, and a chained command before creating a session', async () => {
  const dirty = await harness(packet(), { status: ' M app.js\n' })
  await assert.rejects(dirty.command.execute({ sessionID: 'parent', prompt: { text: 'intake/DX-123.md' } }), /dirty/)
  assert.equal(dirty.calls.length, 0)

  const mismatch = await harness(packet('bbbbbbb'))
  await assert.rejects(mismatch.command.execute({ sessionID: 'parent', prompt: { text: 'intake/DX-123.md' } }), /does not match HEAD/)
  assert.equal(mismatch.calls.some(([method]) => method === 'create'), false)

  const chained = await harness(packet(head, 'npm test && git push'))
  await assert.rejects(chained.command.execute({ sessionID: 'parent', prompt: { text: 'intake/DX-123.md' } }), /shell operators/)
  assert.equal(chained.calls.some(([method]) => method === 'create'), false)
})

function packet(revision = head, command = 'npm test -- cart') {
  return `Revision: ${revision}\nCommand: ${command}\nExpected: one row\nObserved: two rows\n`
}

async function harness(text, { status = '' } = {}) {
  const calls = []
  let command
  await registerFactoryRepro({
    agent: { transform: async (fn) => fn({ update(_id, apply) { apply({}) } }) },
    command: { transform: async (fn) => fn({ add: (value) => { command = value } }) },
    session: {
      get: async () => ({ location: { directory: '/repo' }, model: { providerID: 'test', id: 'model' } }),
      create: async (input) => { calls.push(['create', input]); return { id: 'repro' } },
      prompt: async (input) => { calls.push(['prompt', input]) },
      synthetic: async (input) => { calls.push(['synthetic', input]) },
    },
  }, {
    readFile: () => text,
    git(_directory, args) {
      if (args[0] === 'rev-parse') return `${head}\n`
      return status
    },
  })
  return { command, calls }
}
