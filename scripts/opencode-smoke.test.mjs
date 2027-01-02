// Loads the committed dist/ in a real OpenCode V2 host, isolated from the user's config, with a test-only plugin
// that answers model requests (scripts/smoke/fake-model). No provider, network, or tokens.
// Opt-in: FACTORY_TEST_OPENCODE=1 node --test scripts/opencode-smoke.test.mjs
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { probeBwrap } from '../dist/core/sandbox.js'
import { createApiServer } from '../dist/core/web.js'
import { runPhase } from '../dist/core/runner.js'
import { appendFactoryEvent } from '../dist/core/state.js'

const root = fileURLToPath(new URL('../', import.meta.url))
const fakeModel = join(root, 'scripts', 'smoke', 'fake-model')
const REPLY = 'FACTORY_SMOKE_OK'

function hostVersion() {
  const result = spawnSync('opencode', ['--version'], { encoding: 'utf8', timeout: 15000, shell: process.platform === 'win32' })
  if (result.error || result.status !== 0) return undefined
  return /(\d+)\.(\d+)\.(\d+)/.exec(result.stdout)?.slice(1).map(Number)
}

// event.response on session.http.request arrived in OpenCode 2.4.4.
function supported(version) {
  if (!version) return false
  const [major, minor, patch] = version
  return major > 2 || (major === 2 && (minor > 4 || (minor === 4 && patch >= 4)))
}

const enabled = process.env.FACTORY_TEST_OPENCODE === '1'
const version = enabled ? hostVersion() : undefined
const skip = !enabled ? 'set FACTORY_TEST_OPENCODE=1 to run against a real OpenCode host' : !supported(version) ? 'needs OpenCode 2.4.4 or later on PATH' : false
const hasBeads = enabled && spawnSync('br', ['--version'], { encoding: 'utf8', timeout: 15000, shell: process.platform === 'win32' }).status === 0
const skipBeads = skip || (hasBeads ? false : 'needs Beads (br) on PATH')

// A temporary home with its own OpenCode config: this plugin, the fake model plugin, and a provider it answers for.
function isolatedHost(home) {
  const config = join(home, 'config')
  mkdirSync(config, { recursive: true })
  writeFileSync(
    join(config, 'opencode.json'),
    JSON.stringify({
      $schema: 'https://opencode.ai/config.json',
      plugins: [root, fakeModel],
      providers: {
        smoke: {
          name: 'Smoke',
          package: '@opencode/ai/providers/openai-compatible',
          settings: { baseURL: 'http://127.0.0.1:9/v1', apiKey: 'smoke' },
          models: { echo: { name: 'Echo' }, planner: { name: 'Planner' } },
        },
      },
      model: 'smoke/echo',
      small_model: 'smoke/echo',
      autoupdate: false,
      share: 'disabled',
    }, null, 2),
  )
  const env = {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    XDG_CONFIG_HOME: join(home, 'xdg-config'),
    XDG_DATA_HOME: join(home, 'xdg-data'),
    XDG_STATE_HOME: join(home, 'xdg-state'),
    XDG_CACHE_HOME: join(home, 'xdg-cache'),
    OPENCODE_CONFIG_DIR: config,
    FACTORY_SMOKE_LOG: join(home, 'requests.jsonl'),
  }
  return { config, env }
}

test('a real OpenCode host loads the plugin, installs assets, and injects the workflow for factory', { skip, timeout: 180000 }, () => {
  const home = mkdtempSync(join(tmpdir(), 'factory-opencode-smoke-'))
  try {
    const { config, env } = isolatedHost(home)
    const project = join(home, 'project')
    const log = env.FACTORY_SMOKE_LOG
    mkdirSync(project, { recursive: true })
    spawnSync('git', ['init', '-q'], { cwd: project })
    const result = spawnSync(
      'opencode',
      ['run', '--standalone', '--archived', '--agent', 'factory', '--model', 'smoke/echo', `Reply with ${REPLY}.`],
      { cwd: project, env, encoding: 'utf8', timeout: 150000, shell: process.platform === 'win32' },
    )
    const output = `${result.stdout}\n${result.stderr}`
    assert.equal(result.status, 0, output)
    assert.ok(output.includes(REPLY), `the fake model's reply reaches the user\n${output}`)

    for (const file of ['WORKFLOW.md', 'agents/factory.md', 'agents/code.md', 'agents/factory-triage.md', 'skills/factory-fix/SKILL.md']) {
      assert.ok(existsSync(join(config, file)), `installed ${file}`)
    }

    assert.ok(existsSync(log), 'the fake model plugin saw a model request')
    const requests = readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line))
    const factory = requests.filter((request) => request.agent === 'factory')
    assert.ok(factory.length > 0, `a model request ran as factory; agents seen: ${requests.map((r) => r.agent).join(', ')}`)
    const body = JSON.stringify(factory.at(-1).body)
    for (const heading of ['## Daily loop', '## Place the change', '## Guardrails']) {
      assert.ok(body.includes(heading), `the context hook injected ${heading}`)
    }
    // The agent prose names the tools too, so look for a registration: a direct tool, or a Code Mode catalog line.
    const last = factory.at(-1).body
    const direct = (last.tools ?? []).some((tool) => tool?.function?.name === 'factory_report_outcome')
    // 2.4 lists `- factory_report_outcome (1 tool, …)`; 2.6 lists `- tools.factory_report_outcome // …`.
    const catalog = /^- (?:tools\.)?factory_report_outcome\b/m.test(body.replaceAll('\\n', '\n'))
    assert.ok(direct || catalog, 'the Factory tools are registered with the host')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('factory run drives each phase as an OpenCode session whose agent permissions hold', { skip: skipBeads, timeout: 300000 }, async () => {
  const home = mkdtempSync(join(tmpdir(), 'factory-session-runner-'))
  try {
    const { env: hostEnv } = isolatedHost(home)
    const env = { ...hostEnv, GIT_AUTHOR_NAME: 'Smoke', GIT_AUTHOR_EMAIL: 'smoke@example.com', GIT_COMMITTER_NAME: 'Smoke', GIT_COMMITTER_EMAIL: 'smoke@example.com' }
    const project = join(home, 'project')
    mkdirSync(project, { recursive: true })
    const sh = (command, args, extra = {}) => {
      const result = spawnSync(command, args, { cwd: project, env: { ...env, ...extra }, encoding: 'utf8', timeout: 200000 })
      assert.equal(result.status, 0, `${command} ${args.join(' ')}\n${result.stdout}\n${result.stderr}`)
      return result.stdout
    }
    const factory = (args, extra) => sh(process.execPath, [join(root, 'dist', 'cli', 'factory.js'), ...args, '--dir', project], extra)
    sh('git', ['init', '-q', '-b', 'main'])
    sh('br', ['init', '--prefix', 'smk'])
    const issue = JSON.parse(sh('br', ['create', 'Cart total ignores discounts', '--json'])).id
    writeFileSync(join(project, 'factory.json'), JSON.stringify({ runner: 'opencode', phaseTimeoutSeconds: 180, models: { planning: 'smoke/planner' } }, null, 2))
    sh('git', ['add', 'factory.json', '.beads'])
    sh('git', ['commit', '-q', '-m', 'Add factory.json'])
    factory(['intake', issue])

    const script = (name, turns) => {
      const path = join(home, `${name}.json`)
      writeFileSync(path, JSON.stringify(turns))
      return { FACTORY_SMOKE_SCRIPT: path }
    }
    const lastRun = () => readFileSync(join(project, '.git', 'factory', 'runs.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line)).at(-1)

    // Triage: a read-only session that ends with the plugin's tool, recorded against the Factory run.
    const triaged = factory(['run', issue], script('triage', [
      { tool: 'write', args: { path: 'src/cart.ts', content: 'export {}' } },
      { tool: 'factory_report_outcome', args: { issue, phase: 'triage', outcome: 'advance', reason: 'Reproducible from the packet.' } },
      { text: 'Triage done.' },
    ]))
    assert.match(triaged, /triage: moved \(advance → planning\)/)
    assert.match(triaged, /OpenCode session: ses_/)
    const triage = lastRun()
    assert.equal(triage.result, 'moved')
    assert.match(triage.session, /^ses_/)
    const triageLog = readFileSync(triage.log, 'utf8')
    assert.match(triageLog, /→ write src\/cart\.ts \[error\]/, 'triage cannot edit')
    assert.match(triageLog, /→ factory_report_outcome .*\[completed\]/)
    assert.ok(!existsSync(join(project, 'src', 'cart.ts')))
    assert.ok(existsSync(triage.log.replace(/\.log$/, '.events.jsonl')))
    const web = createApiServer(project, { port: 0, token: 'smoke-session-token' })
    await web.listen()
    try {
      const url = `${web.url}/api/v1/runs/${triage.id}/session`
      const unauthorized = await fetch(url, { signal: AbortSignal.timeout(5000) })
      assert.equal(unauthorized.status, 403)
      await unauthorized.body?.cancel()
      const response = await fetch(url, { headers: { authorization: 'Bearer smoke-session-token' }, signal: AbortSignal.timeout(5000) })
      assert.equal(response.status, 200)
      const body = await response.text()
      const transcript = JSON.parse(body)
      assert.equal(transcript.status, 'available')
      assert.equal(transcript.session, triage.session)
      assert.ok(transcript.entries.some((entry) => entry.tool === 'write' && entry.status === 'error'))
      assert.ok(transcript.entries.some((entry) => entry.tool === 'factory_report_outcome' && entry.status === 'ok'))
      assert.doesNotMatch(body, /Triage done|src\/cart\.ts|Reproducible from the packet/)
    } finally {
      web.server.close()
    }
    const runsDir = join(project, '.git', 'factory', 'runs')
    // Live activity: the runner's stream file and the plugin's host file, written from inside the run's own server.
    const activity = JSON.parse(readFileSync(join(runsDir, `${triage.id}.activity.json`), 'utf8'))
    assert.equal(activity.session, triage.session)
    assert.equal(activity.tools, 2)
    assert.equal(activity.toolErrors, 1, 'the denied write counts as a failed tool call')
    assert.equal(activity.tool.name, 'factory_report_outcome')
    assert.equal(typeof activity.cost, 'number', 'step_finish carries a cost')
    const hostActivity = JSON.parse(readFileSync(join(runsDir, `${triage.id}.host.json`), 'utf8'))
    assert.equal(hostActivity.session, triage.session, 'the plugin sees its own session inside the standalone server')
    assert.equal(hostActivity.state, 'finished')
    assert.ok(hostActivity.steps >= 1)
    assert.deepEqual({ tools: triage.usage.tools, toolErrors: triage.usage.toolErrors }, { tools: 2, toolErrors: 1 }, 'the run record keeps the totals')

    // Planning: may write only under .factory/plans/; submitting the plan waits for a person.
    const plan = ['Goal', 'Scope', 'Steps', 'Proving test', 'Risks', 'Assumptions', 'Open questions'].map((h) => `## ${h}\n\nSmoke.\n`).join('\n')
    const planned = factory(['run', issue], script('planning', [
      { tool: 'write', args: { path: 'src/cart.ts', content: 'export {}' } },
      { tool: 'write', args: { path: `.factory/plans/${issue}.md`, content: plan } },
      { tool: 'submit_plan', args: { issue, plan: `.factory/plans/${issue}.md`, reason: 'Apply discounts before tax.' } },
      { text: 'Plan submitted.' },
    ]))
    assert.match(planned, /planning: pending-approval/)
    const planning = lastRun()
    const requests = readFileSync(env.FACTORY_SMOKE_LOG, 'utf8').trim().split('\n').map((line) => JSON.parse(line))
    const modelsOf = (agent) => [...new Set(requests.filter((request) => request.agent === agent).map((request) => request.body.model))]
    assert.deepEqual([modelsOf('factory-run-triage'), modelsOf('factory-run-planning')], [['echo'], ['planner']], 'only the configured phase changes model')
    assert.equal(planning.result, 'pending-approval')
    assert.match(readFileSync(planning.log, 'utf8'), /→ write src\/cart\.ts \[error\]/, 'planning cannot edit source')
    assert.ok(!existsSync(join(project, 'src', 'cart.ts')))
    assert.ok(existsSync(join(project, '.factory', 'plans', `${issue}.md`)))
    const events = readFileSync(join(project, '.git', 'factory', 'events.jsonl'), 'utf8')
    assert.ok(events.includes(`"session":"${planning.id}"`), 'the move is recorded under the Factory run ID')
    const triageMove = events.trim().split('\n').map((line) => JSON.parse(line)).find((event) => event.session === triage.id && event.to === 'planning')
    assert.equal(triageMove?.hostSession, triage.session, 'a move keeps the OpenCode session beside the run ID')
    const approvals = readFileSync(join(project, '.git', 'factory', 'approvals.json'), 'utf8')
    assert.ok(approvals.includes(planning.session), 'a pending approval keeps it too')
  } finally {
    rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})

// `resumeBuilder`: rework continues the builder's own session with `--session`, and reports for the new run.
test('a real OpenCode host accepts a resumed building run and records its outcome', { skip: skipBeads, timeout: 300000 }, async () => {
  const home = mkdtempSync(join(tmpdir(), 'factory-session-resume-'))
  try {
    const { env: hostEnv } = isolatedHost(home)
    const env = { ...hostEnv, GIT_AUTHOR_NAME: 'Smoke', GIT_AUTHOR_EMAIL: 'smoke@example.com', GIT_COMMITTER_NAME: 'Smoke', GIT_COMMITTER_EMAIL: 'smoke@example.com' }
    const project = join(home, 'project')
    mkdirSync(project, { recursive: true })
    const sh = (command, args) => {
      const result = spawnSync(command, args, { cwd: project, env, encoding: 'utf8', timeout: 100000 })
      assert.equal(result.status, 0, `${command} ${args.join(' ')}\n${result.stdout}\n${result.stderr}`)
      return result.stdout
    }
    sh('git', ['init', '-q', '-b', 'main'])
    sh('br', ['init', '--prefix', 'smk'])
    const issue = JSON.parse(sh('br', ['create', 'Add a note', '--json'])).id
    writeFileSync(join(project, 'factory.json'), JSON.stringify({ runner: 'opencode', phaseTimeoutSeconds: 180, resumeBuilder: true, test: ['node', '--test', '{test}'] }))
    sh('git', ['add', 'factory.json', '.beads'])
    sh('br', ['label', 'add', issue, 'factory:building'])
    // A first build outside a worktree needs a clean checkout.
    sh('git', ['add', '-A'])
    sh('git', ['commit', '-q', '-m', 'Add factory.json'])
    appendFactoryEvent(project, { at: new Date().toISOString(), issue, phase: 'planning', outcome: 'advance', to: 'building' })

    const build = async (name, turns) => {
      const path = join(home, `${name}.json`)
      writeFileSync(path, JSON.stringify(turns))
      return runPhase(project, issue, { env: { ...env, FACTORY_SMOKE_SCRIPT: path }, runEnv: { FACTORY_EPIC: 'smoke' } })
    }
    const report = { tool: 'factory_report_outcome', args: { issue, phase: 'building', outcome: 'review', reason: 'Built.' } }
    const first = await build('first', [report, { text: 'Done.' }])
    assert.equal(first.result, 'moved', readFileSync(first.log, 'utf8'))

    sh('br', ['label', 'remove', issue, 'factory:review'])
    sh('br', ['label', 'add', issue, 'factory:building'])
    appendFactoryEvent(project, { at: new Date().toISOString(), issue, phase: 'review', outcome: 'request-changes', to: 'building' })
    // The resumed request already holds the first run's tool result, so its first turn is the second entry.
    const second = await build('second', [{ text: 'Unused.' }, report, { text: 'Done again.' }])
    assert.equal(second.resumed, true)
    assert.equal(second.result, 'moved', readFileSync(second.log, 'utf8'))
    assert.equal(second.session, first.session)
  } finally {
    rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})

// The same session runner under sandbox "bwrap": an empty home, a per-run store, and the report through the channel.
const sandboxProbe = enabled && process.env.FACTORY_TEST_SANDBOX === '1' ? probeBwrap() : undefined
const skipSandbox = skipBeads || (process.env.FACTORY_TEST_SANDBOX !== '1' ? 'set FACTORY_TEST_SANDBOX=1 as well to run under bwrap' : sandboxProbe.state === 'ready' ? false : `bwrap is ${sandboxProbe.state}: ${sandboxProbe.detail}`)

test('factory run under sandbox bwrap: a real OpenCode session reports through the channel and leaves no store', { skip: skipSandbox, timeout: 300000 }, () => {
  const home = mkdtempSync(join(tmpdir(), 'factory-session-sandbox-'))
  try {
    const { env: hostEnv } = isolatedHost(home)
    const env = { ...hostEnv, GIT_AUTHOR_NAME: 'Smoke', GIT_AUTHOR_EMAIL: 'smoke@example.com', GIT_COMMITTER_NAME: 'Smoke', GIT_COMMITTER_EMAIL: 'smoke@example.com' }
    const project = join(home, 'project')
    mkdirSync(project, { recursive: true })
    const sh = (command, args, extra = {}) => {
      const result = spawnSync(command, args, { cwd: project, env: { ...env, ...extra }, encoding: 'utf8', timeout: 200000 })
      assert.equal(result.status, 0, `${command} ${args.join(' ')}\n${result.stdout}\n${result.stderr}`)
      return result.stdout
    }
    const factory = (args, extra) => sh(process.execPath, [join(root, 'dist', 'cli', 'factory.js'), ...args, '--dir', project], extra)
    sh('git', ['init', '-q', '-b', 'main'])
    sh('br', ['init', '--prefix', 'smk'])
    const issue = JSON.parse(sh('br', ['create', 'Cart total ignores discounts', '--json'])).id
    writeFileSync(join(project, 'factory.json'), JSON.stringify({ runner: 'opencode', sandbox: { mode: 'bwrap', required: true, network: 'full' }, phaseTimeoutSeconds: 180 }, null, 2))
    sh('git', ['add', 'factory.json', '.beads'])
    sh('git', ['commit', '-q', '-m', 'Add factory.json'])
    factory(['intake', issue])
    // The plugin installs its agents and skills into the config on load, and the sandbox binds the config read-only:
    // load it once outside the sandbox, as a person's first OpenCode session does.
    sh('opencode', ['run', '--standalone', '--archived', '--agent', 'factory', '--model', 'smoke/echo', `Reply with ${REPLY}.`])
    // The sandbox has a private /tmp, so the fake model's script goes inside the worktree.
    const script = join(project, 'triage.json')
    writeFileSync(script, JSON.stringify([
      { tool: 'factory_report_outcome', args: { issue, phase: 'triage', outcome: 'advance', reason: 'Reproducible from the packet.' } },
      { text: 'Triage done.' },
    ]))
    const output = factory(['run', issue], { FACTORY_SMOKE_SCRIPT: script })
    assert.match(output, /triage: moved \(advance → planning\)/)
    const runsDir = join(project, '.git', 'factory', 'runs')
    const last = readFileSync(join(project, '.git', 'factory', 'runs.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line)).at(-1)
    assert.equal(last.result, 'moved')
    assert.equal(last.sandbox, 'bwrap')
    assert.match(last.session, /^ses_/)
    assert.ok(!existsSync(join(runsDir, `${last.id}.data`)), 'the per-run store is removed after a reported outcome')
  } finally {
    rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})
