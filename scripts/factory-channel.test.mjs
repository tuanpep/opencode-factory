import assert from 'node:assert/strict'
import { execFile, execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { channelRequest, startRunChannel } from '../dist/core/channel.js'
import { runPhase } from '../dist/core/runner.js'
import { appendFactoryEvent, readFactoryEvents } from '../dist/core/state.js'

const run = promisify(execFile)
const CLI = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'cli', 'factory.js')

// The Beads stand-in the e2e test uses: the few commands Factory calls, backed by one JSON file.
const FAKE_BR = `#!/usr/bin/env node
const fs = require('fs')
const file = process.env.FAKE_BR_DB
const db = JSON.parse(fs.readFileSync(file, 'utf8'))
const [cmd, ...rest] = process.argv.slice(2)
const args = rest.filter((arg) => !arg.startsWith('--'))
const flag = (name) => { const i = rest.indexOf(name); return i < 0 ? undefined : rest[i + 1] }
const save = () => fs.writeFileSync(file, JSON.stringify(db))
const out = (value) => fs.writeSync(1, JSON.stringify(value))
const get = (id) => { const issue = db.find((item) => item.id === id); if (!issue) { process.stderr.write('no issue'); process.exit(1) } return issue }
if (cmd === 'list') { const ids = rest.filter((_, i) => rest[i - 1] === '--id'); out({ issues: db.filter((item) => ids.includes(item.id)) }) }
else if (cmd === 'show') out(get(args[0]))
else if (cmd === 'label') { const [op, id, label] = args; const issue = get(id); issue.labels = (issue.labels || []).filter((item) => item !== label); if (op === 'add') issue.labels.push(label); save(); out(issue) }
else if (cmd === 'close') { const issue = get(args[0]); issue.status = 'closed'; save(); out(issue) }
else process.exit(2)
`

// A checkout with a building issue, a test command, and an approved plan, so a building run may start.
function project(label = 'factory:building', phase = 'building') {
  const root = mkdtempSync(join(tmpdir(), 'factory-channel-'))
  const directory = join(root, 'repo')
  const bin = join(root, 'bin')
  mkdirSync(directory)
  mkdirSync(bin)
  const git = (...args) => execFileSync('git', args, { cwd: directory, encoding: 'utf8' })
  git('init', '-q')
  git('config', 'user.email', 'factory@example.invalid')
  git('config', 'user.name', 'Factory test')
  writeFileSync(join(bin, 'br'), FAKE_BR)
  chmodSync(join(bin, 'br'), 0o755)
  writeFileSync(join(directory, 'factory.json'), JSON.stringify({ test: ['node', '--test', '{test}'], runner: { command: [process.execPath, '-e', '0', '{promptFile}'] }, phaseTimeoutSeconds: 60 }))
  git('add', '.')
  git('commit', '-qm', 'base')
  const db = join(root, 'beads.json')
  const issues = ['app-1', 'app-2'].map((id) => ({ id, title: `Issue ${id}`, status: 'open', labels: [label], description: 'x' }))
  writeFileSync(db, JSON.stringify(issues))
  if (phase === 'building') {
    appendFactoryEvent(directory, { at: new Date().toISOString(), issue: 'app-1', session: 'ses_seed', agent: 'person', phase: 'planning', outcome: 'advance', to: 'building', status: 'moved' })
  }
  const saved = { PATH: process.env.PATH, FAKE_BR_DB: process.env.FAKE_BR_DB }
  process.env.PATH = `${bin}${delimiter}${process.env.PATH}`
  process.env.FAKE_BR_DB = db
  const restore = () => {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
  const labels = (id = 'app-1') => JSON.parse(readFileSync(db, 'utf8')).find((item) => item.id === id).labels
  return { directory, labels, restore }
}

function post(env, endpoint, body, { token = env.FACTORY_CHANNEL_TOKEN, method = 'POST' } = {}) {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(body)
    const req = request({ socketPath: env.FACTORY_CHANNEL, path: `/v1/${endpoint}`, method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' } }, (res) => {
      let text = ''
      res.on('data', (chunk) => { text += chunk })
      res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(text) }))
    })
    req.on('error', reject)
    req.end(method === 'POST' ? payload : undefined)
  })
}

const skip = process.platform === 'win32' ? 'the channel test seeds a Unix Beads stand-in' : false

test('an honest run reports only through the channel, moves the issue, and leaves no socket', { skip }, async () => {
  const p = project()
  let seen
  try {
    const result = await runPhase(p.directory, 'app-1', {
      overrides: {
        spawn: async (_runner, { env }) => {
          seen = env
          assert.ok(env.FACTORY_CHANNEL && env.FACTORY_CHANNEL_TOKEN, 'the run env carries the channel')
          assert.ok(existsSync(env.FACTORY_CHANNEL))
          const answer = await channelRequest('report', { issue: 'app-1', phase: 'building', outcome: 'review', reason: 'Implemented.' }, env)
          assert.match(answer, /app-1/)
          return { exit: 0, timedOut: false }
        },
      },
    })
    assert.equal(result.result, 'moved')
    assert.ok(p.labels().includes('factory:review'))
    const event = readFactoryEvents(p.directory).find((item) => item.session === result.id)
    assert.equal(event?.agent, 'factory', 'recorded under the run and its role')
    assert.equal(existsSync(seen.FACTORY_CHANNEL), false, 'the socket is removed after the run')
    await assert.rejects(channelRequest('report', { issue: 'app-1', phase: 'review', outcome: 'x', reason: 'x' }, seen), /not reachable/)
  } finally {
    p.restore()
  }
})

test('the CLI inside a run reports through the channel, not by writing state', { skip }, async () => {
  const p = project('factory:review', 'review')
  try {
    const result = await runPhase(p.directory, 'app-1', {
      overrides: {
        spawn: async (_runner, { env, directory }) => {
          const { stdout } = await run(process.execPath, [CLI, 'verdict', 'app-1', 'request-changes', '--reason', 'Broken.', '--blocking', 'Fails on empty input'], { cwd: directory, env })
          assert.match(stdout, /app-1/)
          return { exit: 0, timedOut: false }
        },
      },
    })
    assert.equal(result.result, 'moved')
    assert.ok(p.labels().includes('factory:building'), 'request-changes sends the issue back to building')
  } finally {
    p.restore()
  }
})

test('the channel refuses a wrong token, another issue, and actions the run may not take', { skip }, async () => {
  const p = project()
  const answers = {}
  try {
    const result = await runPhase(p.directory, 'app-1', {
      overrides: {
        spawn: async (_runner, { env }) => {
          const good = { issue: 'app-1', phase: 'building', outcome: 'review', reason: 'x' }
          answers.token = await post(env, 'report', good, { token: 'wrong' })
          answers.noToken = await post(env, 'report', good, { token: '' })
          answers.get = await post(env, 'report', good, { method: 'GET' })
          answers.otherIssue = await post(env, 'report', { ...good, issue: 'app-2' })
          answers.otherPhase = await post(env, 'report', { ...good, phase: 'review', outcome: 'done' })
          answers.verdict = await post(env, 'verdict', { issue: 'app-1', verdict: 'approve', reason: 'x' })
          answers.plan = await post(env, 'submit-plan', { issue: 'app-1', plan: '.factory/plans/app-1.md', reason: 'x' })
          answers.reproOther = await post(env, 'repro', { issue: 'app-2', test: 'a.test.js' })
          answers.unknown = await post(env, 'approve', { issue: 'app-1' })
          answers.badBody = await post(env, 'report', { issue: 'app-1' })
          answers.labelsAfter = [...p.labels()]
          return { exit: 0, timedOut: false }
        },
      },
    })
    assert.equal(answers.token.status, 401)
    assert.equal(answers.noToken.status, 401)
    assert.equal(answers.get.status, 405, 'only POST is accepted')
    assert.equal(answers.otherIssue.status, 403)
    assert.match(answers.otherIssue.body.error, /works on app-1; it cannot act on app-2/)
    assert.equal(answers.otherPhase.status, 403)
    assert.equal(answers.verdict.status, 403, 'a building run cannot record a review verdict')
    assert.equal(answers.plan.status, 403, 'a building run cannot submit a plan')
    assert.equal(answers.reproOther.status, 403)
    assert.equal(answers.unknown.status, 404, 'there is no approve endpoint')
    assert.equal(answers.badBody.status, 400)
    assert.deepEqual(answers.labelsAfter, ['factory:building'], 'no refused request moved anything')
    assert.equal(result.result, 'no-outcome')
  } finally {
    p.restore()
  }
})

test('a run that is not building, planning, or review gets only its own endpoints; the socket is private and size-limited', { skip }, async () => {
  const p = project('factory:triage', 'triage')
  const channel = await startRunChannel({ directory: p.directory, run: 'run-20261220000000-abcdef', issue: 'app-1', phase: 'triage', role: 'factory-triage' })
  const env = { FACTORY_CHANNEL: channel.socketPath, FACTORY_CHANNEL_TOKEN: channel.token }
  try {
    assert.ok(channel.socketPath.length < 100)
    assert.equal((await post(env, 'repro', { issue: 'app-1', test: 'a.test.js' })).status, 403)
    assert.equal((await post(env, 'fix', { issue: 'app-1' })).status, 403)
    assert.equal((await post(env, 'verdict', { issue: 'app-1', verdict: 'approve', reason: 'x' })).status, 403)
    assert.equal((await post(env, 'report', { issue: 'app-1', phase: 'triage', outcome: 'advance', reason: 'x'.repeat(2 * 1024 * 1024) })).status, 413)
    const ok = await post(env, 'report', { issue: 'app-1', phase: 'triage', outcome: 'advance', reason: 'Clear.' })
    assert.equal(ok.status, 200, JSON.stringify(ok.body))
  } finally {
    await channel.close()
    p.restore()
  }
  assert.equal(existsSync(channel.socketPath), false)
})
