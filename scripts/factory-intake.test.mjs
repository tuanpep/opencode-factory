import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test } from 'node:test'
import { registerFactoryIntake, evidenceFields, parseFactoryIntake, renderFactoryPacket, stateName } from '../opencode-workflow/factory-intake.js'
import { createPlaneClient, planeSettingsFromSources } from '../opencode-workflow/plane-client.js'

test('factory intake parses one issue and the explicit comment flag', () => {
  assert.deepEqual(parseFactoryIntake(' DX-123 '), { project: 'DX', number: '123', key: 'DX-123', state: 'Ready', comment: false })
  assert.equal(parseFactoryIntake('DX-123 --state In Progress --comment').comment, true)
  for (const text of ['', 'DX-123 --comment extra', '../DX-123', 'https://plane.example/DX-123', 'DX-0']) {
    assert.throws(() => parseFactoryIntake(text), /Usage: \/factory-intake/)
  }
})

test('factory packet keeps reproduction unavailable unless the issue text labels it', () => {
  const { fields, symptom } = evidenceFields('Save fails\nCommand: npm test -- cart\nExpected: one row\nObserved: two rows\nRevision: abcdef1')
  assert.equal(fields.command, 'npm test -- cart')
  assert.doesNotMatch(symptom, /npm test/)
  const packet = renderFactoryPacket({ key: 'DX-123', title: 'Empty cart', repository: 'shop', symptom, fields })
  assert.match(packet, /Revision: abcdef1/)
  assert.match(packet, /Command: npm test -- cart/)
  assert.match(packet, /> Save fails/)
  assert.doesNotMatch(packet, /run the command\n\nRevision: npm/)
})

test('factory intake writes an ignored packet and starts triage without commenting', async () => {
  const { command, calls, plane, files } = await harness()
  await command.execute({ sessionID: 'parent', prompt: { text: 'DX-123' } })
  assert.equal(plane.comments.length, 0)
  assert.equal(files.written[0].path, join('/repo', 'intake', 'DX-123.md'))
  assert.match(files.written[0].contents, /Issue: DX-123 Empty cart/)
  assert.match(files.written[0].contents, /Command: unavailable/)
  assert.deepEqual(calls.filter(([method]) => method === 'create').map(([, input]) => input.agent), ['factory-triage'])
  assert.match(calls.find(([method]) => method === 'prompt')[1].text, /intake\/DX-123\.md$/)
  assert.match(calls.findLast(([method]) => method === 'synthetic')[1].text, /session triage/)
})

test('factory intake comments only when asked and refuses the wrong state or a dirty checkout', async () => {
  const commented = await harness()
  await commented.command.execute({ sessionID: 'parent', prompt: { text: 'DX-123 --comment' } })
  assert.equal(commented.plane.comments.length, 1)
  assert.match(commented.plane.comments[0].html, /Triage session: triage/)
  assert.doesNotMatch(commented.plane.comments[0].html, /Empty cart|npm test|<script/)

  const wrongState = await harness({ issue: { id: 'issue', project: 'project', name: 'Empty cart', state_detail: { name: 'Backlog' } } })
  await assert.rejects(wrongState.command.execute({ sessionID: 'parent', prompt: { text: 'DX-123' } }), /expected "Ready"/)
  assert.equal(wrongState.files.written.length, 0)

  const dirty = await harness({ status: ' M app.js\n' })
  await assert.rejects(dirty.command.execute({ sessionID: 'parent', prompt: { text: 'DX-123' } }), /dirty/)
  assert.equal(dirty.plane.fetched, 0)
})

test('plane client uses the legacy issue path and keeps secrets out of errors', async () => {
  const settings = planeSettingsFromSources({
    environment: {
      PLANE_API_KEY: '{file:C:/secrets/plane}',
      PLANE_WORKSPACE_SLUG: 'digital-transformation',
      PLANE_API_HOST_URL: 'https://plane.example/api',
    },
    readFile: () => 'secret-token\n',
  })
  assert.equal(settings.host, 'https://plane.example')
  const calls = []
  const client = createPlaneClient({
    ...settings,
    fetch: async (url, options) => {
      calls.push([url, options])
      if (options.method === 'GET') return { ok: true, json: async () => ({ id: 'issue', state_detail: { name: 'Ready' } }) }
      return { ok: false, status: 403, json: async () => ({ detail: settings.apiKey }) }
    },
  })
  assert.equal(stateName(await client.getIssue('DX', '123')), 'Ready')
  assert.equal(calls[0][0], 'https://plane.example/api/v1/workspaces/digital-transformation/issues/DX-123/')
  assert.equal(calls[0][1].headers['X-API-Key'], 'secret-token')
  await assert.rejects(client.comment('project', 'issue', '<p>ok</p>'), /HTTP 403/)
  await assert.rejects(client.comment('project', 'issue', '<p>ok</p>'), (error) => !error.message.includes('secret-token'))
})

async function harness({ issue, status = '' } = {}) {
  const calls = []
  const files = { written: [], ignored: 0, exists: () => false, ensureIgnored() { files.ignored += 1 }, write(path, contents) { files.written.push({ path, contents }) }, remove() {} }
  const plane = {
    fetched: 0,
    comments: [],
    async getIssue() {
      plane.fetched += 1
      return issue ?? { id: 'issue', project: 'project', name: 'Empty cart', state_detail: { name: 'Ready' }, description_stripped: 'Save fails' }
    },
    async listStates() { return [] },
    async comment(projectId, issueId, html) { plane.comments.push({ projectId, issueId, html }) },
  }
  let command
  await registerFactoryIntake({
    command: { transform: async (fn) => fn({ add: (value) => { command = value } }) },
    session: {
      get: async () => ({ location: { directory: '/repo' }, model: { providerID: 'test', id: 'model' } }),
      create: async (input) => { calls.push(['create', input]); return { id: 'triage' } },
      prompt: async (input) => { calls.push(['prompt', input]) },
      synthetic: async (input) => { calls.push(['synthetic', input]) },
    },
  }, {
    plane,
    files,
    git(_directory, args) {
      if (args[0] === 'rev-parse') return '.git/info/exclude\n'
      return status
    },
  })
  return { command, calls, plane, files }
}
