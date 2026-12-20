import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { ApproverGate, generateApprovalCode, isLoopbackAddress, normalizeCode, parseApproveFrom, remoteAllowed } from '../dist/core/approver-session.js'
import { moveIssue, parseReport } from '../dist/core/board.js'
import { readApprovals } from '../dist/core/approvals.js'
import { findTampering, snapshotFactoryState } from '../dist/core/tamper.js'
import { createApiServer } from '../dist/core/web.js'

const TOKEN = 'secret-token-0123456789'
const FACTORY_CLI = fileURLToPath(new URL('../dist/cli/factory.js', import.meta.url))
const CODE = 'ABCD2345'

// One issue in triage; the memory beads accept the move that approving applies.
function memoryBeads() {
  const labels = { 'app-1': ['factory:triage'], 'app-2': ['factory:triage'] }
  return {
    show: async (_dir, id) => ({ id, title: `T ${id}`, status: 'open', labels: [...(labels[id] ?? [])] }),
    addLabel: async (_dir, id, label) => void labels[id].push(label),
    removeLabel: async (_dir, id, label) => void (labels[id] = labels[id].filter((item) => item !== label)),
    close: async () => {},
    children: async () => [],
    swarm: async () => ({ ready_fronts: [] }),
    ready: async () => [],
    isReady: async () => true,
    claim: async () => {},
    claimAs: async () => {},
    reopen: async () => {},
    labels,
  }
}

async function setup(options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'factory-approvals-'))
  execFileSync('git', ['init', '-q', dir])
  const state = join(dir, '.git', 'factory')
  mkdirSync(join(state, 'runs'), { recursive: true })
  const beads = memoryBeads()
  const approvalIds = {}
  for (const issue of ['app-1', 'app-2']) {
    await moveIssue(dir, parseReport({ issue, phase: 'triage', outcome: 'cancel', reason: 'not worth it' }), { beads })
  }
  for (const approval of readApprovals(dir)) approvalIds[approval.report.issue] = approval.id
  const clock = { ms: Date.parse('2026-12-20T10:00:00Z') }
  const printed = []
  const remote = { address: '127.0.0.1' }
  const web = createApiServer(dir, {
    port: 0,
    token: TOKEN,
    pollSeconds: 0.05,
    overrides: { beads },
    approvals: { enabled: true, now: () => clock.ms, generateCode: () => (printed.length === 0 ? CODE : `ZZZZ${String(printed.length).padStart(4, '0')}`), onCode: (code) => printed.push(code), remoteAddress: () => remote.address, ...options },
  })
  await web.listen()
  const port = Number(new URL(web.url).port)
  web.approver.tick()
  const origin = `http://127.0.0.1:${port}`
  const call = (method, path, { body, headers = {}, json = true } = {}) =>
    new Promise((resolve, reject) => {
      const payload = body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body)
      const req = request({ host: '127.0.0.1', port, path, method, headers: { host: `127.0.0.1:${port}`, authorization: `Bearer ${TOKEN}`, ...(payload !== undefined && json ? { 'content-type': 'application/json' } : {}), ...headers } }, (res) => {
        let text = ''
        res.on('data', (chunk) => { text += chunk })
        res.on('end', () => resolve({ status: res.statusCode, text, headers: res.headers, body: text && text.startsWith('{') ? JSON.parse(text) : undefined }))
      })
      req.on('error', reject)
      if (payload !== undefined) req.write(payload)
      req.end()
    })
  const unlock = async (code = CODE, headers = {}) => {
    const res = await call('POST', '/api/v1/approver/session', { body: { code }, headers: { origin, ...headers } })
    const cookie = String(res.headers['set-cookie'] ?? '').split(';')[0]
    return { res, cookie, csrf: res.body?.csrf }
  }
  let n = 0
  const decide = (id, { cookie, csrf }, { decision = 'reject', issue, note, key = `key-${Date.now()}-${n++}-aaaa`, headers = {} } = {}) =>
    call('POST', `/api/v1/approvals/${encodeURIComponent(id)}/decide`, {
      body: { decision, issue, ...(note ? { note } : {}) },
      headers: { origin, ...(cookie ? { cookie } : {}), ...(csrf ? { 'x-csrf-token': csrf } : {}), 'idempotency-key': key, ...headers },
    })
  const cleanup = () => {
    web.server.closeAllConnections()
    web.server.close()
    rmSync(dir, { recursive: true, force: true })
  }
  return { dir, state, web, call, unlock, decide, clock, printed, remote, approvalIds, beads, origin, cleanup }
}

const events = (state) => readFileSync(join(state, 'events.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line))

test('the code is 40 bits of an unambiguous alphabet and folds look-alikes', () => {
  const codes = new Set(Array.from({ length: 200 }, generateApprovalCode))
  assert.equal(codes.size, 200)
  for (const code of codes) assert.match(code, /^[0-9A-HJKMNP-TV-Z]{8}$/)
  assert.equal(normalizeCode('abcd-2o45'), 'ABCD2045')
})

test('unlock, then approve: the audit row names the channel and a credential prefix, never the secret', async () => {
  const t = await setup()
  try {
    assert.deepEqual(t.printed, [CODE], 'the code reached only the terminal callback')
    const info = await t.call('GET', '/api/v1/approver')
    assert.deepEqual(info.body, { enabled: true, locked: true, channels: ['code'] })
    const { res, cookie, csrf } = await t.unlock('abcd-2345')
    assert.equal(res.status, 200)
    const setCookie = String(res.headers['set-cookie'])
    assert.match(setCookie, /^factory_approver=[A-Za-z0-9_-]{43}; HttpOnly; SameSite=Strict; Path=\/api\/v1/)
    assert.equal(res.text.includes(cookie.split('=')[1]), false, 'the secret is only in the cookie')
    assert.match(res.body.credential, /^session:[0-9a-f]{8}$/)
    assert.equal((await t.call('GET', '/api/v1/approver')).body.locked, false)
    assert.equal((await t.unlock()).res.status, 401, 'the code works once')

    const before = snapshotFactoryState(t.dir)
    const decided = await t.decide(t.approvalIds['app-1'], { cookie, csrf }, { decision: 'approve', issue: 'app-1', note: 'ship it' })
    assert.equal(decided.status, 200, decided.text)
    assert.equal(decided.body.approval.status, 'approved')
    assert.equal(decided.body.approval.decidedBy, 'person (console)')
    assert.equal(decided.body.approval.channel, 'console')
    assert.match(decided.body.message, /moved app-1 from triage to canceled/)
    assert.ok(t.beads.labels['app-1'].includes('factory:canceled'))

    const moved = events(t.state).find((event) => event.approval === t.approvalIds['app-1'] && event.to === 'canceled' && event.status !== 'pending')
    assert.equal(moved.approvedBy, 'person (console)')
    assert.equal(moved.channel, 'console')
    assert.equal(moved.credential, res.body.credential)
    assert.equal(moved.remote, '127.0.0.1')
    const everything = [readFileSync(join(t.state, 'events.jsonl'), 'utf8'), readFileSync(join(t.state, 'approvals.json'), 'utf8')].join('\n')
    assert.equal(everything.includes(cookie.split('=')[1]), false, 'the session secret is never recorded')
    assert.equal(everything.includes(csrf), false)
    assert.equal(everything.includes(CODE), false, 'the code is never recorded')
    assert.deepEqual(await findTampering(t.dir, before, { retries: 0 }), [], 'a console decision made during no run is not tampering')
  } finally {
    t.cleanup()
  }
})

test('a reject records the channel too, and notes stay bounded', async () => {
  const t = await setup()
  try {
    const session = await t.unlock()
    assert.equal((await t.decide(t.approvalIds['app-1'], session, { issue: 'app-1', note: 'x'.repeat(1001) })).body.error, 'bad_request')
    const done = await t.decide(t.approvalIds['app-1'], session, { issue: 'app-1', note: 'not now' })
    assert.equal(done.status, 200)
    const row = events(t.state).find((event) => event.status === 'rejected')
    assert.equal(row.channel, 'console')
    assert.equal(row.agent, 'person (console)')
    assert.equal(readApprovals(t.dir).find((item) => item.id === t.approvalIds['app-1']).channel, 'console')
  } finally {
    t.cleanup()
  }
})

test('five wrong codes burn the code; the right one is refused during the backoff; a new code is printed', async () => {
  const t = await setup()
  try {
    for (let attempt = 1; attempt <= 4; attempt++) {
      const res = (await t.unlock('WRONG000')).res
      assert.equal(res.status, 401)
      assert.equal(res.body.error, 'bad_code')
      assert.equal(res.body.remaining, 5 - attempt)
    }
    const burn = (await t.unlock('WRONG000')).res
    assert.equal(burn.body.remaining, 0)
    assert.equal(t.printed.length, 2, 'a fresh code is printed on the burn')
    const locked = (await t.unlock(CODE)).res
    assert.equal(locked.status, 429)
    assert.equal(locked.body.error, 'locked_out')
    assert.ok(Number(locked.headers['retry-after']) > 0)
    assert.equal(events(t.state).filter((event) => event.source === 'console.approver.locked').length, 1)
    t.clock.ms += 61_000
    assert.equal((await t.unlock(CODE)).res.status, 401, 'the burned code never works again')
    assert.equal((await t.unlock(t.printed[1])).res.status, 200, 'the new code does')
  } finally {
    t.cleanup()
  }
})

test('session attempts are limited per address', async () => {
  const t = await setup()
  try {
    for (let attempt = 0; attempt < 6; attempt++) await t.unlock('WRONG000')
    const res = (await t.unlock('WRONG000')).res
    assert.equal(res.status, 429)
    assert.equal(res.body.error, 'rate_limited')
  } finally {
    t.cleanup()
  }
})

test('an expired code is refused and a new one is printed', async () => {
  const t = await setup()
  try {
    t.clock.ms += 5 * 60_000 + 1
    const res = (await t.unlock(CODE)).res
    assert.equal(res.status, 401)
    assert.equal(res.body.error, 'code_expired')
    assert.equal(t.printed.length, 2)
    assert.equal((await t.unlock(t.printed[1])).res.status, 200)
  } finally {
    t.cleanup()
  }
})

test('the session ends after 15 idle minutes, and DELETE needs the session itself', async () => {
  const t = await setup()
  try {
    const session = await t.unlock()
    t.clock.ms += 16 * 60_000
    const res = await t.decide(t.approvalIds['app-1'], session, { issue: 'app-1' })
    assert.equal(res.status, 401)
    assert.equal(res.body.error, 'session_expired')
    t.web.approver.tick() // the serve process does this on a timer
    const second = await t.unlock(t.printed.at(-1))
    assert.equal(second.res.status, 200, 'a new code was printed when the session ended')
    assert.equal((await t.call('DELETE', '/api/v1/approver/session', { headers: { origin: t.origin } })).status, 204)
    assert.equal((await t.call('GET', '/api/v1/approver')).body.locked, false, 'the read token alone cannot lock the person out')
    assert.equal((await t.call('DELETE', '/api/v1/approver/session', { headers: { origin: t.origin, cookie: second.cookie } })).status, 204)
    assert.equal((await t.call('GET', '/api/v1/approver')).body.locked, true)
    assert.equal((await t.decide(t.approvalIds['app-1'], second, { issue: 'app-1' })).body.error, 'no_session')
  } finally {
    t.cleanup()
  }
})

test('CSRF: a missing or wrong token is refused and recorded', async () => {
  const t = await setup()
  try {
    const session = await t.unlock()
    const missing = await t.decide(t.approvalIds['app-1'], { cookie: session.cookie }, { issue: 'app-1' })
    assert.equal(missing.status, 403)
    assert.equal(missing.body.error, 'bad_csrf')
    const wrong = await t.decide(t.approvalIds['app-1'], { cookie: session.cookie, csrf: 'x'.repeat(session.csrf.length) }, { issue: 'app-1' })
    assert.equal(wrong.body.error, 'bad_csrf')
    assert.equal(readApprovals(t.dir).find((item) => item.id === t.approvalIds['app-1']).status, 'pending')
    assert.ok(events(t.state).some((event) => event.source === 'console.approver.refused' && event.reason === 'bad_csrf'))
    const noCookie = await t.decide(t.approvalIds['app-1'], { csrf: session.csrf }, { issue: 'app-1' })
    assert.equal(noCookie.body.error, 'no_session')
    const forged = await t.decide(t.approvalIds['app-1'], { cookie: `factory_approver=${'a'.repeat(43)}`, csrf: session.csrf }, { issue: 'app-1' })
    assert.equal(forged.body.error, 'no_session')
  } finally {
    t.cleanup()
  }
})

test('a cross-origin or originless request is refused, for the session and for decide', async () => {
  const t = await setup()
  try {
    assert.equal((await t.unlock(CODE, { origin: 'http://evil.example' })).res.body.error, 'bad_origin')
    const none = await t.call('POST', '/api/v1/approver/session', { body: { code: CODE } })
    assert.equal(none.body.error, 'bad_origin')
    const session = await t.unlock()
    assert.equal(session.res.status, 200, 'the refused tries did not burn the code')
    const evil = await t.decide(t.approvalIds['app-1'], session, { issue: 'app-1', headers: { origin: 'http://evil.example' } })
    assert.equal(evil.status, 403)
    assert.equal(evil.body.error, 'bad_origin')
    const console4202 = await t.decide(t.approvalIds['app-1'], session, { issue: 'app-1', headers: { origin: 'http://localhost:4202' } })
    assert.equal(console4202.body.error, 'bad_origin', 'the session is bound to the origin that unlocked it')
  } finally {
    t.cleanup()
  }
})

test('the Console origin can unlock and decide when it opened the session', async () => {
  const t = await setup()
  try {
    const unlocked = await t.unlock(CODE, { origin: 'http://localhost:4202' })
    assert.equal(unlocked.res.status, 200)
    const res = await t.decide(t.approvalIds['app-1'], unlocked, { issue: 'app-1', headers: { origin: 'http://localhost:4202' } })
    assert.equal(res.status, 200)
  } finally {
    t.cleanup()
  }
})

test('non-loopback clients are refused unless named exactly', async () => {
  assert.equal(isLoopbackAddress('127.0.0.1'), true)
  assert.equal(isLoopbackAddress('::1'), true)
  assert.equal(isLoopbackAddress('::ffff:127.0.0.1'), true)
  assert.equal(isLoopbackAddress('172.20.0.1'), false)
  assert.equal(remoteAllowed('172.20.0.1', []), false)
  assert.equal(remoteAllowed('172.20.0.1', ['172.20.0.1']), true)
  assert.equal(remoteAllowed('::ffff:172.20.0.1', ['172.20.0.1']), true)
  assert.equal(remoteAllowed(undefined, ['172.20.0.1']), false)
  for (const bad of ['0.0.0.0', '::', '10.0.0.0/8', '*', 'localhost', '']) assert.throws(() => parseApproveFrom([bad]), /exact IP address/, bad)
  assert.deepEqual(parseApproveFrom(['172.20.0.1', '[fe80::1]']), ['172.20.0.1', 'fe80::1'])

  const t = await setup()
  try {
    t.remote.address = '172.20.0.1'
    const res = await t.unlock()
    assert.equal(res.res.status, 403)
    assert.equal(res.res.body.error, 'not_local')
    const decided = await t.decide(t.approvalIds['app-1'], { cookie: 'factory_approver=x', csrf: 'y' }, { issue: 'app-1' })
    assert.equal(decided.body.error, 'not_local')
    assert.equal(t.printed.length, 1, 'the code was not touched')
  } finally {
    t.cleanup()
  }
  const named = await setup({ approveFrom: ['172.20.0.1'] })
  try {
    named.remote.address = '172.20.0.1'
    const session = await named.unlock()
    assert.equal(session.res.status, 200)
    assert.equal((await named.decide(named.approvalIds['app-1'], session, { issue: 'app-1' })).status, 200)
    assert.equal(events(named.state).find((event) => event.status === 'rejected').remote, '172.20.0.1')
  } finally {
    named.cleanup()
  }
})

test('a run for the issue blocks the decision; other issues do not', async () => {
  const t = await setup()
  try {
    const session = await t.unlock()
    writeFileSync(join(t.state, 'runs', 'app-1.active.json'), JSON.stringify({ id: 'run-20261220100000-abcdef', issue: 'app-1', phase: 'planning', startedAt: new Date().toISOString(), log: 'l', workdir: t.dir, pid: process.pid }))
    const blocked = await t.decide(t.approvalIds['app-1'], session, { issue: 'app-1' })
    assert.equal(blocked.status, 409)
    assert.equal(blocked.body.error, 'run_active')
    assert.equal(readApprovals(t.dir).find((item) => item.id === t.approvalIds['app-1']).status, 'pending')
    assert.ok(events(t.state).some((event) => event.source === 'console.approver.refused' && event.reason === 'run_active' && event.issue === 'app-1'))
    assert.equal((await t.decide(t.approvalIds['app-2'], session, { issue: 'app-2' })).status, 200, 'another issue is not blocked')
    rmSync(join(t.state, 'runs', 'app-1.active.json'))
    assert.equal((await t.decide(t.approvalIds['app-1'], session, { issue: 'app-1' })).status, 200)
  } finally {
    t.cleanup()
  }
})

test('ten decisions a minute per session', async () => {
  const t = await setup()
  try {
    const session = await t.unlock()
    writeFileSync(join(t.state, 'runs', 'app-1.active.json'), JSON.stringify({ id: 'run-20261220100000-abcdef', issue: 'app-1', phase: 'planning', startedAt: new Date().toISOString(), log: 'l', workdir: t.dir, pid: process.pid }))
    for (let index = 0; index < 10; index++) assert.equal((await t.decide(t.approvalIds['app-1'], session, { issue: 'app-1' })).body.error, 'run_active')
    const limited = await t.decide(t.approvalIds['app-1'], session, { issue: 'app-1' })
    assert.equal(limited.status, 429)
    assert.equal(limited.body.error, 'rate_limited')
    assert.ok(Number(limited.headers['retry-after']) > 0)
    t.clock.ms += 61_000
    assert.equal((await t.decide(t.approvalIds['app-1'], session, { issue: 'app-1' })).body.error, 'run_active')
  } finally {
    t.cleanup()
  }
})

test('the same Idempotency-Key replays one decision; another key on a settled approval is a conflict', async () => {
  const t = await setup()
  try {
    const session = await t.unlock()
    const first = await t.decide(t.approvalIds['app-1'], session, { decision: 'approve', issue: 'app-1', key: 'same-key-0001' })
    const second = await t.decide(t.approvalIds['app-1'], session, { decision: 'approve', issue: 'app-1', key: 'same-key-0001' })
    assert.equal(first.status, 200)
    assert.equal(second.status, 200)
    assert.equal(second.text, first.text)
    assert.equal(second.headers['idempotent-replay'], 'true')
    assert.equal(events(t.state).filter((event) => event.approval === t.approvalIds['app-1'] && event.to === 'canceled' && event.status !== 'pending').length, 1, 'one decision, one event')
    const other = await t.decide(t.approvalIds['app-1'], session, { decision: 'approve', issue: 'app-1', key: 'other-key-0002' })
    assert.equal(other.status, 409)
    assert.equal(other.body.error, 'already_decided')
    assert.match(other.body.message, /already approved by person \(console\)/)
    const mismatch = await t.decide(t.approvalIds['app-1'], session, { decision: 'reject', issue: 'app-1', key: 'same-key-0001' })
    assert.equal(mismatch.body.error, 'idempotency_mismatch')
  } finally {
    t.cleanup()
  }
})

test('refusals: typed issue mismatch, bad body, no key, unknown approval, bad token', async () => {
  const t = await setup()
  try {
    const session = await t.unlock()
    const id = t.approvalIds['app-1']
    const mismatch = await t.decide(id, session, { issue: 'app-2' })
    assert.equal(mismatch.status, 400)
    assert.equal(mismatch.body.error, 'issue_mismatch')
    assert.equal(readApprovals(t.dir).find((item) => item.id === id).status, 'pending')
    assert.equal((await t.decide(id, session, { decision: 'maybe', issue: 'app-1' })).body.error, 'bad_request')
    assert.equal((await t.decide(id, session, { issue: 'app-1', headers: { 'idempotency-key': '' } })).body.error, 'bad_request')
    const form = await t.call('POST', `/api/v1/approvals/${id}/decide`, { body: 'decision=approve', json: false, headers: { origin: t.origin, cookie: session.cookie, 'x-csrf-token': session.csrf, 'idempotency-key': 'form-key-0001', 'content-type': 'text/plain' } })
    assert.equal(form.body.error, 'bad_request')
    assert.equal((await t.decide('app-9.advance.000000', session, { issue: 'app-9' })).body.error, 'no_approval')
    const noToken = await t.call('POST', `/api/v1/approvals/${id}/decide`, { body: {}, headers: { authorization: 'Bearer nope', origin: t.origin } })
    assert.equal(noToken.status, 403)
    assert.equal((await t.call('GET', '/api/v1/approver', { headers: { authorization: 'Bearer nope' } })).status, 403)
    assert.equal((await t.call('GET', `/api/v1/approvals/${id}/decide`)).status, 405)
    assert.equal((await t.call('POST', '/api/v1/board', { body: {} })).status, 405, 'the rest of the API still only reads')
  } finally {
    t.cleanup()
  }
})

test('a failed apply returns 502 and leaves the approval failed', async () => {
  const t = await setup()
  try {
    const session = await t.unlock()
    t.beads.labels['app-1'] = ['factory:building']
    const res = await t.decide(t.approvalIds['app-1'], session, { decision: 'approve', issue: 'app-1' })
    assert.equal(res.status, 502)
    assert.equal(res.body.error, 'apply_failed')
    assert.equal(readApprovals(t.dir).find((item) => item.id === t.approvalIds['app-1']).status, 'failed')
  } finally {
    t.cleanup()
  }
})

test('approvals off: the routes answer 503 and the info route says why', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'factory-approvals-off-'))
  execFileSync('git', ['init', '-q', dir])
  try {
    for (const approvals of [undefined, { enabled: false, reason: 'no terminal' }, { enabled: true, check: () => 'approver directory changed' }]) {
      const web = createApiServer(dir, { port: 0, token: TOKEN, approvals })
      await web.listen()
      const port = Number(new URL(web.url).port)
      const call = (method, path, body) =>
        new Promise((resolve, reject) => {
          const req = request({ host: '127.0.0.1', port, path, method, headers: { host: `127.0.0.1:${port}`, authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' } }, (res) => {
            let text = ''
            res.on('data', (chunk) => { text += chunk })
            res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(text || '{}') }))
          })
          req.on('error', reject)
          req.end(body)
        })
      const info = await call('GET', '/api/v1/approver')
      assert.equal(info.body.enabled, false)
      assert.ok(info.body.reason)
      assert.equal(info.body.locked, false)
      const session = await call('POST', '/api/v1/approver/session', '{"code":"AAAAAAAA"}')
      assert.equal(session.status, 503)
      assert.equal(session.body.error, 'approvals_disabled')
      assert.equal((await call('POST', '/api/v1/approvals/x/decide', '{}')).body.error, 'approvals_disabled')
      web.server.close()
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a changed approver directory ends the session and disables approvals', async () => {
  let reason
  const t = await setup({ check: () => reason })
  try {
    const session = await t.unlock()
    reason = 'Approvals are off: the approver directory changed while serving. Restart factory serve.'
    const res = await t.decide(t.approvalIds['app-1'], session, { issue: 'app-1' })
    assert.equal(res.status, 503)
    reason = undefined
    assert.equal((await t.decide(t.approvalIds['app-1'], session, { issue: 'app-1' })).body.error, 'no_session', 'the session did not come back')
  } finally {
    t.cleanup()
  }
})

test('the stream announces the decision with its channel', async () => {
  const t = await setup()
  try {
    const session = await t.unlock()
    const port = Number(new URL(t.web.url).port)
    const seen = new Promise((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port, path: '/api/v1/stream', headers: { host: `127.0.0.1:${port}`, authorization: `Bearer ${TOKEN}` } }, (res) => {
        let text = ''
        res.on('data', (chunk) => {
          text += chunk
          const match = /event: approval\.decided\ndata: (.*)\n/.exec(text)
          if (match) {
            req.destroy()
            resolve(JSON.parse(match[1]))
          }
        })
      })
      req.on('error', (error) => (error.code === 'ECONNRESET' ? undefined : reject(error)))
      req.end()
    })
    await new Promise((resolve) => setTimeout(resolve, 200))
    await t.decide(t.approvalIds['app-2'], session, { issue: 'app-2' })
    const data = await Promise.race([seen, new Promise((_, reject) => setTimeout(() => reject(new Error('no approval.decided event')), 5000))])
    assert.equal(data.status, 'rejected')
    assert.equal(data.channel, 'console')
  } finally {
    t.cleanup()
  }
})

test('the gate prints codes only to its callback, one session at a time', () => {
  const printed = []
  let now = 0
  const gate = new ApproverGate({ now: () => now, generateCode: () => (printed.length ? 'BBBBBBBB' : 'AAAAAAAA'), onCode: (code) => printed.push(code) })
  gate.tick()
  const one = gate.redeem('AAAAAAAA', 'o')
  assert.equal(one.ok, true)
  gate.tick()
  assert.equal(printed.length, 1, 'no new code while a session is active')
  gate.issue()
  const two = gate.redeem('BBBBBBBB', 'o')
  assert.equal(two.ok, true)
  assert.ok('missing' in gate.lookup(one.secret), 'a new login revokes the old session')
  assert.ok('session' in gate.lookup(two.secret))
  now += 9 * 3_600_000
  assert.ok('missing' in gate.lookup(two.secret), 'eight hours is the limit')
})

test('the channel server has no approve route', () => {
  const source = readFileSync(fileURLToPath(new URL('../dist/core/channel.js', import.meta.url)), 'utf8')
  assert.doesNotMatch(source, /\/approvals|decideApproval|approver/)
})

test('factory serve --approvals without a terminal serves read-only and says so; under FACTORY_RUN it refuses', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'factory-approvals-cli-'))
  execFileSync('git', ['init', '-q', dir])
  const tokenFile = join(dir, 'token')
  try {
    const refused = spawnSync(process.execPath, [FACTORY_CLI, 'serve', '--approvals', '--port', '0', '--dir', dir], { env: { ...process.env, FACTORY_RUN: 'run-x' }, encoding: 'utf8' })
    assert.notEqual(refused.status, 0)
    assert.match(refused.stderr, /phase run cannot start the API server/)

    const child = spawn(process.execPath, [FACTORY_CLI, 'serve', '--approvals', '--port', '0', '--token-file', tokenFile, '--dir', dir], { env: { ...process.env, FACTORY_RUN: '' }, stdio: ['pipe', 'pipe', 'pipe'] })
    let out = ''
    child.stdout.on('data', (chunk) => { out += chunk })
    try {
      const deadline = Date.now() + 15_000
      while (!/Factory API: (\S+)\/api\/v1/.test(out) || !out.includes('Ctrl-C')) {
        if (Date.now() > deadline) throw new Error(`serve did not start: ${out}`)
        await new Promise((resolve) => setTimeout(resolve, 50))
      }
      assert.match(out, /Approvals are off: factory serve has no interactive terminal/)
      assert.match(out, /read-only/)
      assert.doesNotMatch(out, /unlock code/)
      const base = /Factory API: (\S+)\/api\/v1/.exec(out)[1]
      const token = readFileSync(tokenFile, 'utf8').trim()
      const info = await fetch(`${base}/api/v1/approver`, { headers: { authorization: `Bearer ${token}` } }).then((res) => res.json())
      assert.equal(info.enabled, false)
      assert.match(info.reason, /no interactive terminal/)
      const session = await fetch(`${base}/api/v1/approver/session`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', origin: base }, body: '{"code":"AAAAAAAA"}' })
      assert.equal(session.status, 503)
    } finally {
      child.kill('SIGTERM')
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
    assert.equal(existsSync(dir), false)
  }
})
