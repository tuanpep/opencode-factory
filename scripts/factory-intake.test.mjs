import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test } from 'node:test'
import { registerFactoryIntake, evidenceFields, parseFactoryIntake, renderFactoryPacket } from '../opencode-workflow/factory-intake.js'

test('factory intake accepts Beads IDs and rejects paths and arguments', () => {
  assert.deepEqual(parseFactoryIntake(' app-a1b2.1 '), { key: 'app-a1b2.1' })
  for (const text of ['', '../app-a1', 'app-a1 --comment', '-bad', 'app/a1', 'app-a1\nother']) {
    assert.throws(() => parseFactoryIntake(text), /Usage: \/factory-intake/)
  }
})

test('factory packet retains only labelled reproduction evidence', () => {
  const { fields, symptom } = evidenceFields('Save fails\nCommand: npm test -- cart\nExpected: one row\nObserved: two rows\nRevision: abcdef1')
  const packet = renderFactoryPacket({ key: 'app-a1', title: 'Empty cart', repository: 'shop', symptom, fields })
  assert.match(packet, /Revision: abcdef1/)
  assert.match(packet, /Command: npm test -- cart/)
  assert.match(packet, /> Save fails/)
})

test('intake reads Beads, writes an ignored packet, and starts triage', async () => {
  const { command, calls, files } = await harness()
  await command.execute({ sessionID: 'parent', prompt: { text: 'app-a1.1' } })
  assert.equal(files.written[0].path, join('/repo', 'intake', 'app-a1.1.md'))
  assert.match(files.written[0].contents, /Issue: app-a1.1 Empty cart/)
  assert.match(files.written[0].contents, /Command: unavailable/)
  assert.equal(files.ignored, 1)
  assert.deepEqual(calls.filter(([method]) => ['ready', 'claim'].includes(method)).map(([method]) => method), ['ready', 'claim'])
  assert.equal(calls.find(([method]) => method === 'create')[1].parentID, 'parent')
  assert.match(calls.find(([method]) => method === 'prompt')[1].text, /intake\/app-a1\.1\.md$/)
})

test('blocked or contested issues do not start triage', async () => {
  const blocked = await harness({ ready: false })
  await assert.rejects(blocked.command.execute({ sessionID: 'parent', prompt: { text: 'app-a1.1' } }), /not ready/)
  assert.equal(blocked.calls.some(([method]) => method === 'claim'), false)
  const contested = await harness({ claimError: true })
  await assert.rejects(contested.command.execute({ sessionID: 'parent', prompt: { text: 'app-a1.1' } }), /already claimed/)
  assert.equal(contested.files.written.length, 0)
  assert.equal(contested.calls.some(([method]) => method === 'create'), false)
})

test('reports a retained claim when packet creation fails', async () => {
  const h = await harness({ writeError: true })
  await assert.rejects(h.command.execute({ sessionID: 'parent', prompt: { text: 'app-a1.1' } }), /claim was retained/)
})

test('intake refuses a dirty checkout, a closed issue and mismatched IDs', async () => {
  const dirty = await harness({ status: ' M app.js\n' })
  await assert.rejects(dirty.command.execute({ sessionID: 'parent', prompt: { text: 'app-a1.1' } }), /dirty/)
  assert.equal(dirty.calls.some(([method]) => method === 'issue'), false)
  for (const issue of [{ id: 'app-a1.1', title: 'x', status: 'closed' }, { id: 'wrong', title: 'x', status: 'open' }]) {
    const h = await harness({ issue })
    await assert.rejects(h.command.execute({ sessionID: 'parent', prompt: { text: 'app-a1.1' } }), /closed|invalid issue/)
    assert.equal(h.files.written.length, 0)
  }
})

async function harness({ issue, status = '', ready = true, claimError = false, writeError = false } = {}) {
  const calls = []
  const files = { written: [], ignored: 0, exists: () => false, ensureIgnored() { files.ignored += 1 }, write(path, contents) { if (writeError) throw new Error('disk error'); files.written.push({ path, contents }) }, remove() {} }
  let command
  await registerFactoryIntake({
    permission: { assert: async () => {} },
    command: { transform: async (fn) => fn({ add: (value) => { command = value } }) },
    session: {
      get: async () => ({ location: { directory: '/repo' }, model: { providerID: 'test', id: 'model' } }),
      create: async (input) => { calls.push(['create', input]); return { id: 'triage' } },
      prompt: async (input) => { calls.push(['prompt', input]) },
      synthetic: async (input) => { calls.push(['synthetic', input]) },
    },
  }, {
    getIssue: async (directory, key) => { calls.push(['issue', { directory, key }]); return issue ?? { id: key, title: 'Empty cart', status: 'open', description: 'Save fails' } },
    isReady: async () => { calls.push(['ready']); return ready },
    claim: async () => { calls.push(['claim']); if (claimError) throw new Error('already claimed') },
    files,
    git(_directory, args) { return args[0] === 'rev-parse' ? '.git/info/exclude\n' : status },
  })
  return { command, calls, files }
}
