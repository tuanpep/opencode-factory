import assert from 'node:assert/strict'
import { test } from 'node:test'
import { assertFixCheckout, assertOneCommand, fixPermissions, parseFactoryFix, registerFactoryFix } from '../opencode-workflow/factory-fix.js'

const head = 'a'.repeat(40)

test('factory fix requires one test command and a safe checkout', () => {
  assert.throws(() => parseFactoryFix('intake/DX-123.md'), /Usage/)
  const parsed = parseFactoryFix(' intake/DX-123.md --test node --test test/cart.test.js ')
  assert.equal(parsed.packet, 'intake/DX-123.md')
  assert.equal(parsed.testCommand, 'node --test test/cart.test.js')
  assert.equal(assertOneCommand(parsed.testCommand), parsed.testCommand)
  assert.throws(() => assertOneCommand('node --test a && git push'), /shell operators/)
  assert.doesNotThrow(() => assertFixCheckout('?? test/cart.test.js\n M src/cart.js\n'))
  assert.throws(() => assertFixCheckout('?? .env\n'), /env file/)
  assert.throws(() => assertFixCheckout(' M src/.env.local\n'), /env file/)
})

test('factory fix allows the named test and not the packet command', async () => {
  const { command, calls } = await harness(packet())
  await command.execute({ sessionID: 'parent', prompt: { text: 'intake/DX-123.md --test node --test test/cart.test.js' } })
  const session = calls.find(([method]) => method === 'create')[1]
  assert.equal(session.agent, 'factory-fix')
  assert.equal(session.parentID, undefined)
  const allowed = session.permissions.filter((rule) => rule.action === 'shell' && rule.effect === 'allow').map((rule) => rule.resource)
  assert.ok(allowed.includes('node --test test/cart.test.js'))
  assert.equal(allowed.includes('npm test -- cart'), false)
  assert.match(calls.find(([method]) => method === 'prompt')[1].text, /node --test test\/cart\.test\.js/)
  assert.equal(fixPermissions('node --test a').some((rule) => rule.resource === 'git commit*' && rule.effect === 'deny'), true)
})

test('factory fix refuses a revision mismatch, an env path, and a chained test before creating a session', async () => {
  const mismatch = await harness(packet('bbbbbbb'))
  await assert.rejects(mismatch.command.execute({ sessionID: 'parent', prompt: { text: 'intake/DX-123.md --test node --test test/cart.test.js' } }), /does not match HEAD/)
  assert.equal(mismatch.calls.some(([method]) => method === 'create'), false)

  const secret = await harness(packet(), { status: '?? .env\n' })
  await assert.rejects(secret.command.execute({ sessionID: 'parent', prompt: { text: 'intake/DX-123.md --test node --test test/cart.test.js' } }), /env file/)
  assert.equal(secret.calls.length, 0)

  const chained = await harness(packet())
  await assert.rejects(chained.command.execute({ sessionID: 'parent', prompt: { text: 'intake/DX-123.md --test node --test a && git push' } }), /shell operators/)
  assert.equal(chained.calls.some(([method]) => method === 'create'), false)
})

function packet(revision = head) {
  return `Revision: ${revision}\nCommand: npm test -- cart\nExpected: one row\nObserved: two rows\n`
}

async function harness(text, { status = '?? test/cart.test.js\n' } = {}) {
  const calls = []
  let command
  await registerFactoryFix({
    agent: { transform: async (fn) => fn({ update(_id, apply) { apply({}) } }) },
    command: { transform: async (fn) => fn({ add: (value) => { command = value } }) },
    session: {
      get: async () => ({ location: { directory: '/repo' }, model: { providerID: 'test', id: 'model' } }),
      create: async (input) => { calls.push(['create', input]); return { id: 'fix' } },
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
