import assert from 'node:assert/strict'
import { test } from 'node:test'
import { assertChildCapacity, childSessionID, registerFactoryLimits, trackChildSession } from '../dist/opencode/limits.js'

async function setup() {
  const hooks = {}
  const sessions = new Map()
  const ctx = {
    tool: { hook: async (name, callback) => { hooks[name] = callback } },
    session: {
      get: async ({ sessionID }) => {
        if (!sessions.has(sessionID)) throw new Error('missing')
        return sessions.get(sessionID)
      },
    },
  }
  await registerFactoryLimits(ctx)
  let next = 0
  const call = (agent, extra = {}, caller = 'factory') => {
    const event = { tool: 'subagent', sessionID: 'parent', agent: caller, messageID: 'm', id: `call-${next++}`, input: { agent, ...extra } }
    return { event, before: () => hooks['execute.before'](event) }
  }
  const finish = (event, result = { content: 'done' }) => hooks['execute.after']({ ...event, status: 'completed', result })
  return { ctx, hooks, sessions, call, finish }
}

test('factory may run at most four children at once', async () => {
  const { call, finish } = await setup()
  const running = []
  for (const agent of ['code', 'code', 'research', 'worker']) {
    const c = call(agent)
    await c.before()
    running.push(c)
  }
  await assert.rejects(call('code').before(), /4 active child sessions \(limit 4\)/)
  await finish(running[0].event)
  await call('code').before()
})

test('research and worker have their own caps inside the total', async () => {
  const { call, finish } = await setup()
  const first = call('research')
  await first.before()
  await call('research').before()
  await assert.rejects(call('research').before(), /2 active @research sessions \(limit 2\)/)
  await finish(first.event)
  await call('research').before()

  const other = await setup()
  for (let i = 0; i < 3; i++) await other.call('worker').before()
  await assert.rejects(other.call('worker').before(), /3 active @worker sessions \(limit 3\)/)
})

test('a failed child frees its slot', async () => {
  const { hooks, call } = await setup()
  const calls = [call('code'), call('code'), call('code'), call('code')]
  for (const c of calls) await c.before()
  await hooks['execute.after']({ ...calls[0].event, status: 'error', error: { message: 'boom' } })
  await call('code').before()
})

test('children count until their session goes idle', async () => {
  const { sessions, call, finish } = await setup()
  for (let i = 0; i < 4; i++) {
    const c = call('worker')
    if (i === 3) { await assert.rejects(c.before(), /@worker/); break }
    await c.before()
    sessions.set(`child-${i}`, { time: {} })
    await finish(c.event, { content: `Working in the background (sessionID: child-${i})` })
  }
  const blocked = call('code')
  await blocked.before()
  await assert.rejects(call('code').before(), /4 active child sessions/)
  sessions.set('child-0', { time: { idle: 1 } })
  await call('code').before()
})

test('continuing a counted child does not take a new slot', async () => {
  const { sessions, call, finish } = await setup()
  const started = []
  for (let i = 0; i < 4; i++) {
    const c = call('code')
    await c.before()
    sessions.set(`child-${i}`, { time: {} })
    await finish(c.event, { content: 'ok', metadata: { sessionID: `child-${i}` } })
    started.push(c)
  }
  await assert.rejects(call('code').before(), /limit 4/)
  await call('code', { sessionID: 'child-2' }).before()
})

test('a resumed child counts again although its last idle time is still set', async () => {
  const { sessions, call, finish } = await setup()
  for (let i = 0; i < 4; i++) {
    const c = call('code')
    await c.before()
    sessions.set(`child-${i}`, { time: { busy: 1 } })
    await finish(c.event, { metadata: { sessionID: `child-${i}`, status: 'running' } })
  }
  sessions.set('child-0', { time: { busy: 1, idle: 2 } })
  const resumed = call('code', { sessionID: 'child-0' })
  await resumed.before()
  sessions.set('child-0', { time: { busy: 3, idle: 2 } })
  await finish(resumed.event, { metadata: { sessionID: 'child-0', status: 'running' } })
  await assert.rejects(call('code').before(), /limit 4/)
  sessions.set('child-0', { time: { busy: 3, idle: 4 } })
  await call('code').before()
})

test('limits apply only to factory and only to the subagent tool', async () => {
  const { hooks, call } = await setup()
  for (let i = 0; i < 6; i++) await call('thermos-review', {}, 'review').before()
  for (let i = 0; i < 4; i++) await call('code').before()
  await hooks['execute.before']({ tool: 'read', sessionID: 'parent', agent: 'factory', id: 'x', input: {} })
})

test('stations count against the same limit', async () => {
  const { ctx, sessions, call } = await setup()
  for (let i = 0; i < 3; i++) await call('code').before()
  await assertChildCapacity(ctx, 'parent', 'factory-triage')
  sessions.set('triage', { time: {} })
  trackChildSession(ctx, 'parent', 'triage', 'factory-triage')
  await assert.rejects(assertChildCapacity(ctx, 'parent', 'factory-triage'), /limit 4/)
  await assert.rejects(call('code').before(), /limit 4/)
  sessions.delete('triage')
  await call('code').before()
})

test('child session id comes from metadata or the background notice', () => {
  assert.equal(childSessionID({ metadata: { sessionID: 'ses_1' } }), 'ses_1')
  assert.equal(childSessionID({ content: 'subagent is working in the background (sessionID: ses_2)' }), 'ses_2')
  assert.equal(childSessionID({ content: [{ type: 'text', text: 'sessionID: ses_3' }] }), 'ses_3')
  assert.equal(childSessionID({ content: 'no id' }), undefined)
})
