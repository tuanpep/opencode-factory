import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { globalConfigDir, installPlugins, loadWorkflowTemplate, mergeConfig, packageRoot, samePath, parseJsonc } from '../dist/install.js'

test('plugin module exports a V2 definition', async () => {
  const mod = await import('../dist/index.js')
  assert.equal(mod.default.id, 'opencode-factory')
  assert.equal(typeof mod.default.setup, 'function')
})

test('V2 setup installs assets and activates workflow without changing config or AGENTS.md', async () => {
  const destination = mkdtempSync(join(tmpdir(), 'opencode-plugins-'))
  const original = process.env.OPENCODE_CONFIG_DIR
  try {
    process.env.OPENCODE_CONFIG_DIR = destination
    const config = join(destination, 'opencode.json')
    writeFileSync(config, '{"plugins":["other"]}\n')
    writeFileSync(join(destination, 'AGENTS.md'), 'user instructions\n')
    writeFileSync(join(destination, 'WORKFLOW.md'), 'my workflow\n')
    mkdirSync(join(destination, 'agents'), { recursive: true })
    writeFileSync(join(destination, 'agents', 'fox.md'), 'existing\n')
    const hooks = []
    const { default: plugin } = await import('../dist/index.js')
    const registrations = []
    const registry = { transform: async (fn) => registrations.push(fn) }
    const toolRegistrations = []
    await plugin.setup({ options: {}, agent: registry, command: registry, tool: { transform: async (fn) => toolRegistrations.push(fn) }, session: { hook: async (name, fn) => hooks.push([name, fn]) } })
    const added = []
    const agents = []
    for (const register of registrations) {
      await register({ update(id, apply) { agents.push(id); apply({}) }, add(command) { added.push(command.name) } })
    }
    assert.deepEqual(added.sort(), ['factory-fix', 'factory-intake', 'factory-repro', 'factory-triage'])
    assert.deepEqual(agents, ['factory-triage'])
    const tools = []
    for (const register of toolRegistrations) register({ add(tool) { tools.push(tool) } })
    assert.deepEqual(tools.map((tool) => tool.name).sort(), [
      'factory-fix',
      'factory-intake',
      'factory-repro',
      'factory-triage',
      'factory_auto',
      'factory_probe',
      'factory_record_review_verdict',
      'factory_report_outcome',
      'submit_plan',
    ])
    for (const tool of tools) {
      await assert.rejects(tool.execute({}, {}), /needs the current factory session/)
      if (['factory-intake', 'factory-triage', 'factory-repro', 'factory-fix', 'factory_auto', 'factory_probe', 'factory_report_outcome', 'submit_plan', 'factory_record_review_verdict'].includes(tool.name)) {
        await assert.rejects(tool.execute({}, { agent: 'deep', sessionID: 'parent', messageID: 'message', id: 'call' }), /requires an authenticated/)
      }
    }
    assert.match(tools.find((tool) => tool.name === 'factory_auto').description, /autoApprove.*hard guards.*injection.suspect.*failures/i)
    assert.equal(hooks.length, 1)
    assert.equal(hooks[0][0], 'context')
    const event = { agent: 'code', system: [{ type: 'text', text: 'existing system' }] }
    hooks[0][1](event)
    assert.equal(event.system[0].text, 'existing system')
    assert.match(event.system[1].text, /# OpenCode development workflow/)
    const pureEvent = { agent: 'pure', system: [{ type: 'text', text: 'existing system' }] }
    hooks[0][1](pureEvent)
    assert.deepEqual(pureEvent.system, [{ type: 'text', text: 'existing system' }])
    for (const agent of ['review', 'factory', 'code']) {
      const event = { agent, system: [] }
      hooks[0][1](event)
      assert.match(event.system[0].text, /# OpenCode development workflow/)
      assert.ok(event.system[0].text.includes("explicitly requests **compact evidence mode**"))
      assert.match(event.system[0].text, /summaries do not replace proof/)
      assert.match(event.system[0].text, /## Engineering principles/)
    }
    const review = { agent: 'review', system: [] }
    hooks[0][1](review)
    assert.doesNotMatch(review.system[0].text, /## Daily loop/)
    assert.doesNotMatch(review.system[0].text, /## Place the change/)
    const codeLoop = { agent: 'code', system: [] }
    hooks[0][1](codeLoop)
    assert.match(codeLoop.system[0].text, /## Daily loop/)
    assert.match(codeLoop.system[0].text, /## Place the change/)
    const factoryLoop = { agent: 'factory', system: [] }
    hooks[0][1](factoryLoop)
    assert.match(factoryLoop.system[0].text, /## Daily loop/)
    for (const agent of ['research', 'worker', 'build']) {
      const event = { agent, system: [] }
      hooks[0][1](event)
      assert.deepEqual(event.system, [], `${agent} should not receive the primary workflow`)
    }
    assert.equal(readFileSync(config, 'utf8'), '{"plugins":["other"]}\n')
    assert.equal(readFileSync(join(destination, 'AGENTS.md'), 'utf8'), 'user instructions\n')
    assert.equal(readFileSync(join(destination, 'WORKFLOW.md'), 'utf8'), 'my workflow\n')
    assert.equal(readFileSync(join(destination, 'agents', 'fox.md'), 'utf8'), 'existing\n')
    assert.equal(existsSync(join(destination, 'agents', 'code.md')), true)
    assert.equal(existsSync(join(destination, 'agents', 'deep.md')), true)
    assert.equal(existsSync(join(destination, 'commands', 'setup-factory.md')), true)
    assert.equal(existsSync(join(destination, 'skills', 'setup-factory', 'SKILL.md')), true)
    assert.equal(existsSync(join(destination, 'commands', 'setup-pstack.md')), false)
    assert.equal(existsSync(join(destination, 'commands', 'init.md')), true)
    assert.equal(existsSync(join(destination, 'commands', 'beads.md')), false)
    assert.equal(existsSync(join(destination, 'skills', 'beads', 'SKILL.md')), false)
    const code = join(destination, 'agents', 'code.md')
    const modified = statSync(code).mtimeMs
    installPlugins({ destination, configure: false, cleanup: false })
    assert.equal(statSync(code).mtimeMs, modified)
  } finally {
    if (original === undefined) delete process.env.OPENCODE_CONFIG_DIR
    else process.env.OPENCODE_CONFIG_DIR = original
    rmSync(destination, { recursive: true, force: true })
  }
})

test('mergeConfig preserves existing configuration and V2 leaf restrictions', () => {
  const template = loadWorkflowTemplate()
  const merged = mergeConfig(
    { providers: { openai: { options: { apiKey: 'sk-live' } } }, default_agent: 'build', permissions: [{ action: 'shell', resource: '*', effect: 'ask' }], agents: { worker: { model: 'openai/model', permissions: [{ action: 'shell', resource: '*', effect: 'ask' }] }, deep: { permissions: [{ action: 'subagent', resource: '*', effect: 'allow' }] } } },
    template,
  )
  assert.equal(merged.providers.openai.options.apiKey, 'sk-live')
  assert.equal(merged.default_agent, 'build')
  assert.deepEqual(merged.permissions, [{ action: 'shell', resource: '*', effect: 'ask' }])
  assert.deepEqual(template.permissions, [{ action: '*', resource: '*', effect: 'allow' }])
  assert.equal(merged.agents.worker.model, 'openai/model')
  assert.deepEqual(merged.agents.worker.permissions.at(-1), { action: 'subagent', resource: '*', effect: 'deny' })
  assert.deepEqual(merged.agents.deep.permissions.at(-1), { action: 'subagent', resource: '*', effect: 'deny' })
  assert.deepEqual(mergeConfig(merged, template), merged)
  assert.equal('permission' in template, false)
  assert.equal('agent' in template, false)
  assert.equal('instructions' in template, false)
  assert.equal('tail_turns' in (template.compaction ?? {}), false)
})

test('workflow can be excluded from plugin context injection', async () => {
  const destination = mkdtempSync(join(tmpdir(), 'opencode-plugins-'))
  const original = process.env.OPENCODE_CONFIG_DIR
  try {
    process.env.OPENCODE_CONFIG_DIR = destination
    const { default: plugin } = await import('../dist/index.js')
    await plugin.setup({ options: { plugins: ['pstack'] }, session: { hook: () => { throw new Error('unexpected hook') } } })
    assert.equal(existsSync(join(destination, 'WORKFLOW.md')), false)
    assert.equal(existsSync(join(destination, 'skills', 'continual-learning')), false)
  } finally {
    if (original === undefined) delete process.env.OPENCODE_CONFIG_DIR
    else process.env.OPENCODE_CONFIG_DIR = original
    rmSync(destination, { recursive: true, force: true })
  }
})

test('installPlugins copies skills, agents, commands, and WORKFLOW.md', () => {
  const destination = mkdtempSync(join(tmpdir(), 'opencode-plugins-'))
  try {
    const result = installPlugins({ destination, plugins: ['pstack', 'thermos', 'opencode-workflow'] })
    assert.equal(result.destination, destination)
    assert.equal(existsSync(join(destination, 'skills', 'architect', 'SKILL.md')), true)
    assert.equal(existsSync(join(destination, 'skills', 'cli-for-agents', 'SKILL.md')), true)
    assert.equal(existsSync(join(destination, 'skills', 'cli-for-agents', 'LICENSE')), true)
    assert.equal(existsSync(join(destination, 'agents', 'code.md')), true)
    assert.equal(existsSync(join(destination, 'agents', 'pure.md')), true)
    assert.equal(existsSync(join(destination, 'agents', 'review.md')), true)
    assert.equal(existsSync(join(destination, 'agents', 'worker.md')), true)
    assert.equal(existsSync(join(destination, 'agents', 'thermos-review.md')), true)
    assert.equal(existsSync(join(destination, 'commands', 'review.md')), true)
    assert.equal(existsSync(join(destination, 'skills', 'factory-triage', 'SKILL.md')), true)
    assert.equal(existsSync(join(destination, 'skills', 'factory-triage', 'references', 'packet-template.md')), true)
    assert.equal(existsSync(join(destination, 'skills', 'factory-repro', 'SKILL.md')), true)
    assert.equal(existsSync(join(destination, 'skills', 'factory-fix', 'SKILL.md')), true)
    assert.equal(existsSync(join(destination, 'WORKFLOW.md')), true)
    const configPath = existsSync(join(destination, 'opencode.json'))
      ? join(destination, 'opencode.json')
      : join(destination, 'opencode.jsonc')
    const config = JSON.parse(readFileSync(configPath, 'utf8'))
    assert.equal(config.default_agent, 'factory')
    for (const name of ['code', 'deep', 'review', 'pure']) {
      assert.match(readFileSync(join(destination, 'agents', `${name}.md`), 'utf8'), /^mode: subagent$/m)
    }
    assert.match(readFileSync(join(destination, 'agents', 'factory.md'), 'utf8'), /^mode: primary$/m)
    assert.deepEqual(config.permissions, [{ action: '*', resource: '*', effect: 'allow' }])
    assert.deepEqual(config.agents.worker.permissions, [{ action: 'subagent', resource: '*', effect: 'deny' }])
    const pure = readFileSync(join(destination, 'agents', 'pure.md'), 'utf8')
    assert.match(pure, /action: skill\s+resource: "\*"\s+effect: deny/)
    for (const name of ['code', 'deep', 'pure', 'worker']) {
      const prompt = readFileSync(join(destination, 'agents', `${name}.md`), 'utf8')
      assert.match(prompt, /action: shell\s+resource: "\*"\s+effect: allow/, `${name} must allow shell commands`)
    }
    const deep = readFileSync(join(destination, 'agents', 'deep.md'), 'utf8')
    assert.match(deep, /action: subagent\s+resource: "\*"\s+effect: deny/)
    assert.match(readFileSync(join(destination, 'commands', 'deep.md'), 'utf8'), /^agent: factory$/m)
    for (const name of ['expert', 'ci-watcher']) assert.equal(existsSync(join(destination, 'agents', `${name}.md`)), true)
    assert.equal(existsSync(join(destination, 'AGENTS.md')), false)
  } finally {
    rmSync(destination, { recursive: true, force: true })
  }
})

test('legacy cleanup does not remove untracked files', () => {
  const destination = mkdtempSync(join(tmpdir(), 'opencode-plugins-'))
  try {
    mkdirSync(join(destination, 'agents'), { recursive: true })
    mkdirSync(join(destination, 'skills', 'weekly-review'), { recursive: true })
    writeFileSync(join(destination, 'agents', 'coding-agent.md'), 'stale\n')
    writeFileSync(join(destination, 'agents', 'fox.md'), 'stale\n')
    writeFileSync(join(destination, 'agents', 'hawk.md'), 'stale\n')
    writeFileSync(join(destination, 'agents', 'wolf.md'), 'stale\n')
    writeFileSync(join(destination, 'agents', 'rigor.md'), 'stale\n')
    writeFileSync(join(destination, 'agents', 'dev.md'), 'stale\n')
    writeFileSync(join(destination, 'agents', 'audit.md'), 'stale\n')
    writeFileSync(join(destination, 'agents', 'pip.md'), 'stale\n')
    writeFileSync(join(destination, 'agents', 'owl.md'), 'stale\n')
    writeFileSync(join(destination, 'agents', 'bear.md'), 'stale\n')
    writeFileSync(join(destination, 'agents', 'playbook.md'), 'stale\n')
    mkdirSync(join(destination, 'commands'), { recursive: true })
    writeFileSync(join(destination, 'commands', 'rigor.md'), 'stale\n')
    writeFileSync(join(destination, 'skills', 'weekly-review', 'SKILL.md'), 'stale\n')
    installPlugins({ destination, plugins: ['pstack'], cleanup: true })
    for (const name of ['coding-agent', 'fox', 'hawk', 'wolf', 'rigor', 'dev', 'audit', 'pip', 'owl', 'bear', 'playbook']) {
      assert.equal(readFileSync(join(destination, 'agents', `${name}.md`), 'utf8'), 'stale\n')
    }
    assert.equal(readFileSync(join(destination, 'commands', 'rigor.md'), 'utf8'), 'stale\n')
    assert.equal(readFileSync(join(destination, 'skills', 'weekly-review', 'SKILL.md'), 'utf8'), 'stale\n')
  } finally {
    rmSync(destination, { recursive: true, force: true })
  }
})

test('ownership refresh and explicit reconciliation preserve custom files', () => {
  const destination = mkdtempSync(join(tmpdir(), 'opencode-plugins-'))
  const root = mkdtempSync(join(tmpdir(), 'opencode-source-'))
  try {
    const agents = join(root, 'pstack', 'opencode', 'agent')
    mkdirSync(agents, { recursive: true })
    mkdirSync(join(root, 'thermos'), { recursive: true })
    mkdirSync(join(destination, 'agents'), { recursive: true })
    writeFileSync(join(agents, 'owned.md'), 'one')
    writeFileSync(join(agents, 'edited.md'), 'one')
    writeFileSync(join(agents, 'legacy.md'), 'one')
    writeFileSync(join(destination, 'agents', 'legacy.md'), 'one')
    installPlugins({ root, destination, plugins: ['pstack'], configure: false })
    writeFileSync(join(destination, 'agents', 'edited.md'), 'custom')
    writeFileSync(join(agents, 'owned.md'), 'two')
    writeFileSync(join(agents, 'legacy.md'), 'two')
    // Same size: a later mtime is what tells the warm-load fingerprint the sources changed, even within one millisecond.
    const later = new Date(Date.now() + 5000)
    for (const name of ['owned.md', 'legacy.md']) utimesSync(join(agents, name), later, later)
    installPlugins({ root, destination, plugins: ['pstack'], configure: false })
    assert.equal(readFileSync(join(destination, 'agents', 'owned.md'), 'utf8'), 'two')
    assert.equal(readFileSync(join(destination, 'agents', 'edited.md'), 'utf8'), 'custom')
    assert.equal(readFileSync(join(destination, 'agents', 'legacy.md'), 'utf8'), 'one')
    installPlugins({ root, destination, plugins: ['thermos'], configure: false })
    assert.equal(existsSync(join(destination, 'agents', 'owned.md')), true)
    // Another project's narrower bundle selection removes nothing that a bundle still ships.
    installPlugins({ root, destination, plugins: ['thermos'], configure: false, reconcile: true })
    assert.equal(readFileSync(join(destination, 'agents', 'owned.md'), 'utf8'), 'two')
    for (const name of ['owned.md', 'edited.md']) rmSync(join(agents, name))
    writeFileSync(join(destination, 'agents', 'mine.md'), 'mine')
    installPlugins({ root, destination, plugins: ['pstack'], configure: false, reconcile: true })
    assert.equal(existsSync(join(destination, 'agents', 'owned.md')), false)
    assert.equal(readFileSync(join(destination, 'agents', 'mine.md'), 'utf8'), 'mine')
    assert.equal(readFileSync(join(destination, 'agents', 'edited.md'), 'utf8'), 'custom')
    assert.equal(readFileSync(join(destination, 'agents', 'legacy.md'), 'utf8'), 'one')
  } finally {
    rmSync(destination, { recursive: true, force: true })
    rmSync(root, { recursive: true, force: true })
  }
})

test('plugin load removes retired assets the user has not changed, and nothing else', async () => {
  const destination = mkdtempSync(join(tmpdir(), 'opencode-plugins-'))
  const original = process.env.OPENCODE_CONFIG_DIR
  try {
    process.env.OPENCODE_CONFIG_DIR = destination
    const put = (path, body) => {
      mkdirSync(join(destination, path, '..'), { recursive: true })
      writeFileSync(join(destination, path), body)
    }
    // As an earlier release left it: two retired files it wrote, one of which the user then edited.
    const owned = ['skills/poteto-mode/SKILL.md', 'agents/learn.md', 'commands/learn.md']
    for (const path of owned) put(path, 'shipped\n')
    const digest = createHash('sha256').update('shipped\n').digest('hex')
    put('.opencode-factory-assets.json', JSON.stringify(Object.fromEntries(owned.map((path) => [path, digest]))))
    put('commands/learn.md', 'my edit\n')
    put('skills/teach/SKILL.md', 'another kit\n')
    const { default: plugin } = await import('../dist/index.js')
    await plugin.setup({ options: { plugins: ['pstack'] } })
    assert.equal(existsSync(join(destination, 'skills', 'poteto-mode', 'SKILL.md')), false)
    assert.equal(existsSync(join(destination, 'agents', 'learn.md')), false)
    assert.equal(readFileSync(join(destination, 'commands', 'learn.md'), 'utf8'), 'my edit\n')
    assert.equal(readFileSync(join(destination, 'skills', 'teach', 'SKILL.md'), 'utf8'), 'another kit\n')
  } finally {
    if (original === undefined) delete process.env.OPENCODE_CONFIG_DIR
    else process.env.OPENCODE_CONFIG_DIR = original
    rmSync(destination, { recursive: true, force: true })
  }
})

test('the context hook clears old tool results for the long-session agents only', async () => {
  const destination = mkdtempSync(join(tmpdir(), 'opencode-plugins-'))
  const saved = { dir: process.env.OPENCODE_CONFIG_DIR, run: process.env.FACTORY_RUN }
  try {
    process.env.OPENCODE_CONFIG_DIR = destination
    delete process.env.FACTORY_RUN
    const hooks = []
    const registry = { transform: async () => {} }
    const { default: plugin } = await import('../dist/index.js')
    await plugin.setup({ options: {}, agent: registry, command: registry, tool: registry, session: { hook: async (name, fn) => hooks.push(fn) } })
    const result = (name, size) => ({ role: 'tool', content: [{ type: 'tool-result', id: name, name, result: { type: 'text', value: 'x'.repeat(size) } }] })
    const session = (agent, size) => {
      const messages = [result('skill', 30_000), result('question', 30_000), result('read', size), result('read', 10), result('read', 10), result('read', 10)]
      hooks[0]({ agent, system: [], messages })
      return messages.map((message) => message.content[0].result.value.length)
    }
    for (const agent of ['factory', 'code', 'deep', 'worker']) {
      const [skillLength, answerLength, oldRead] = session(agent, 500_000)
      assert.deepEqual([skillLength, answerLength], [30_000, 30_000], agent)
      assert.ok(oldRead < 100, agent)
      assert.equal(session(agent, 100_000)[2], 100_000, `${agent}: a short session is untouched`)
    }
    for (const agent of ['review', 'research', 'expert', 'pure', 'build']) assert.equal(session(agent, 500_000)[2], 500_000, agent)
  } finally {
    for (const [key, value] of [['OPENCODE_CONFIG_DIR', saved.dir], ['FACTORY_RUN', saved.run]]) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    rmSync(destination, { recursive: true, force: true })
  }
})

test('install skips node_modules, and a warm load restores a deleted owned file', () => {
  const destination = mkdtempSync(join(tmpdir(), 'opencode-plugins-'))
  const root = mkdtempSync(join(tmpdir(), 'opencode-source-'))
  try {
    const skill = join(root, 'pstack', 'skills', 'demo')
    mkdirSync(join(skill, 'node_modules', 'pkg'), { recursive: true })
    writeFileSync(join(skill, 'SKILL.md'), 'skill\n')
    writeFileSync(join(skill, 'node_modules', 'pkg', 'index.js'), 'ignore\n')
    const copied = join(destination, 'skills', 'demo', 'node_modules', 'pkg', 'index.js')
    mkdirSync(join(destination, 'skills', 'demo', 'node_modules', 'pkg'), { recursive: true })
    const body = 'owned\n'
    writeFileSync(copied, body)
    const digest = createHash('sha256').update(body).digest('hex')
    writeFileSync(join(destination, '.opencode-factory-assets.json'), `${JSON.stringify({ 'skills/demo/node_modules/pkg/index.js': digest })}\n`)
    installPlugins({ root, destination, plugins: ['pstack'], configure: false })
    assert.equal(existsSync(copied), false)
    const owned = join(destination, 'skills', 'demo', 'SKILL.md')
    assert.equal(readFileSync(owned, 'utf8'), 'skill\n')
    const manifest = JSON.parse(readFileSync(join(destination, '.opencode-factory-assets.json'), 'utf8'))
    assert.equal(Object.keys(manifest).some((key) => key.includes('node_modules')), false)
    const modified = statSync(owned).mtimeMs
    installPlugins({ root, destination, plugins: ['pstack'], configure: false })
    assert.equal(statSync(owned).mtimeMs, modified)
    rmSync(owned)
    installPlugins({ root, destination, plugins: ['pstack'], configure: false })
    assert.equal(readFileSync(owned, 'utf8'), 'skill\n')
  } finally {
    rmSync(destination, { recursive: true, force: true })
    rmSync(root, { recursive: true, force: true })
  }
})

test('assets written before a later install error retain ownership', () => {
  const destination = mkdtempSync(join(tmpdir(), 'opencode-plugins-'))
  const root = mkdtempSync(join(tmpdir(), 'opencode-source-'))
  try {
    const bundle = join(root, 'opencode-workflow')
    mkdirSync(bundle)
    writeFileSync(join(bundle, 'opencode.json.template'), '{}')
    writeFileSync(join(bundle, 'WORKFLOW.md'), 'first')
    writeFileSync(join(destination, 'opencode.json'), 'not JSON')
    const options = { root, destination, plugins: ['opencode-workflow'] }
    assert.throws(() => installPlugins(options), SyntaxError)
    writeFileSync(join(bundle, 'WORKFLOW.md'), 'second')
    installPlugins({ ...options, configure: false })
    assert.equal(readFileSync(join(destination, 'WORKFLOW.md'), 'utf8'), 'second')
  } finally {
    rmSync(destination, { recursive: true, force: true })
    rmSync(root, { recursive: true, force: true })
  }
})

test('reconcile rejects redirected owned directories and invalid manifest paths', () => {
  const destination = mkdtempSync(join(tmpdir(), 'opencode-plugins-'))
  const outside = mkdtempSync(join(tmpdir(), 'opencode-outside-'))
  const root = mkdtempSync(join(tmpdir(), 'opencode-source-'))
  try {
    mkdirSync(join(root, 'thermos'))
    writeFileSync(join(outside, 'owned.md'), 'outside')
    symlinkSync(outside, join(destination, 'agents'), 'junction')
    const manifest = join(destination, '.opencode-factory-assets.json')
    writeFileSync(manifest, JSON.stringify({ 'agents/owned.md': 'invalid' }))
    assert.throws(() => installPlugins({ root, destination, plugins: ['thermos'], reconcile: true }), /Unsafe installer directory/)
    assert.equal(readFileSync(join(outside, 'owned.md'), 'utf8'), 'outside')
    writeFileSync(manifest, JSON.stringify({ 'agents/..\\outside': 'invalid' }))
    assert.throws(() => installPlugins({ root, destination, plugins: ['thermos'], reconcile: true }), /Invalid installer asset path/)
  } finally {
    rmSync(destination, { recursive: true, force: true })
    rmSync(outside, { recursive: true, force: true })
    rmSync(root, { recursive: true, force: true })
  }
})

test('globalConfigDir honors OPENCODE_CONFIG_DIR and XDG_CONFIG_HOME', () => {
  const originalConfigDir = process.env.OPENCODE_CONFIG_DIR
  const originalXdg = process.env.XDG_CONFIG_HOME
  try {
    process.env.OPENCODE_CONFIG_DIR = join(tmpdir(), 'opencode-config-dir')
    delete process.env.XDG_CONFIG_HOME
    assert.equal(samePath(globalConfigDir(), join(tmpdir(), 'opencode-config-dir')), true)

    delete process.env.OPENCODE_CONFIG_DIR
    process.env.XDG_CONFIG_HOME = join(tmpdir(), 'xdg-config')
    assert.equal(samePath(globalConfigDir(), join(tmpdir(), 'xdg-config', 'opencode')), true)
  } finally {
    if (originalConfigDir === undefined) {
      delete process.env.OPENCODE_CONFIG_DIR
    } else {
      process.env.OPENCODE_CONFIG_DIR = originalConfigDir
    }
    if (originalXdg === undefined) {
      delete process.env.XDG_CONFIG_HOME
    } else {
      process.env.XDG_CONFIG_HOME = originalXdg
    }
  }
})

test('packageRoot is the repository root', () => {
  assert.equal(existsSync(join(packageRoot(), 'pstack', 'skills', 'architect', 'SKILL.md')), true)
})

test('a fresh installer lock refuses, a stale one is reclaimed, and setup survives either', async () => {
  const destination = mkdtempSync(join(tmpdir(), 'opencode-lock-'))
  const lock = join(destination, '.opencode-factory-install.lock')
  const original = process.env.OPENCODE_CONFIG_DIR
  const warn = console.warn
  const warnings = []
  try {
    mkdirSync(lock)
    assert.throws(() => installPlugins({ destination, plugins: ['thermos'], configure: false }), /Installer lock exists/)
    process.env.OPENCODE_CONFIG_DIR = destination
    console.warn = (message) => warnings.push(message)
    const hooks = []
    const { default: plugin } = await import('../dist/index.js')
    await plugin.setup({ options: { plugins: ['thermos'] }, session: { hook: async (name) => hooks.push(name) } })
    assert.match(warnings.join('\n'), /skipped asset install: Installer lock exists/)
    assert.equal(existsSync(join(destination, 'agents', 'thermos-review.md')), false)
    const old = new Date(Date.now() - 10 * 60 * 1000)
    utimesSync(lock, old, old)
    installPlugins({ destination, plugins: ['thermos'], configure: false })
    assert.equal(existsSync(join(destination, 'agents', 'thermos-review.md')), true)
    assert.equal(existsSync(lock), false)
  } finally {
    console.warn = warn
    if (original === undefined) delete process.env.OPENCODE_CONFIG_DIR
    else process.env.OPENCODE_CONFIG_DIR = original
    rmSync(destination, { recursive: true, force: true })
  }
})

test('JSONC parsing keeps glob strings and comment-like text inside strings', () => {
  const text = '{\n  // owner note\n  "watch": ["src/**/*.ts", "a//b"], /* block */\n  "url": "http://x/*y*/", "q": "say \\"//hi\\"",\n  "list": [1, 2, // trailing\n  ],\n}\n'
  const { value, comments } = parseJsonc(text)
  assert.equal(comments, true)
  assert.deepEqual(value, { watch: ['src/**/*.ts', 'a//b'], url: 'http://x/*y*/', q: 'say "//hi"', list: [1, 2] })
  assert.equal(parseJsonc('{"a": "//not a comment"}').comments, false)
  assert.throws(() => parseJsonc('{"a": /* open'), SyntaxError)
})

test('configure refuses to drop comments from opencode.jsonc and leaves an already merged file alone', () => {
  const destination = mkdtempSync(join(tmpdir(), 'opencode-jsonc-'))
  try {
    const config = join(destination, 'opencode.jsonc')
    const original = '{\n  // keep me\n  "watch": ["src/**/*.ts"],\n}\n'
    writeFileSync(config, original)
    assert.throws(() => installPlugins({ destination, plugins: ['opencode-workflow'] }), /has comments that rewriting would delete/)
    assert.equal(readFileSync(config, 'utf8'), original)
    const merged = mergeConfig({ watch: ['src/**/*.ts'] }, loadWorkflowTemplate())
    const complete = `// keep me\n${JSON.stringify(merged, null, 2)}\n`
    writeFileSync(config, complete)
    installPlugins({ destination, plugins: ['opencode-workflow'] })
    assert.equal(readFileSync(config, 'utf8'), complete)
  } finally {
    rmSync(destination, { recursive: true, force: true })
  }
})

test('a GitHub install needs no build step', () => {
  // OpenCode's embedded npm cannot run a git dependency's build, and npm tries one whenever any of these scripts exist.
  const pkg = JSON.parse(readFileSync(join(packageRoot(), 'package.json'), 'utf8'))
  for (const name of ['build', 'prepare', 'prepack', 'preinstall', 'install', 'postinstall']) {
    assert.equal(pkg.scripts?.[name], undefined, `package.json must not define a "${name}" script`)
  }
  assert.equal(existsSync(join(packageRoot(), 'dist', 'index.js')), true, 'dist/ must be committed; run npm run compile')
})

test('the published package ships the built plugin, its CLI, and every source module it imports', () => {
  const pkg = JSON.parse(readFileSync(join(packageRoot(), 'package.json'), 'utf8'))
  const published = (path) => pkg.files.some((entry) => path === entry || path.startsWith(`${entry}/`))
  assert.equal(pkg.exports['.'].import, './dist/index.js')
  assert.equal(pkg.bin.factory, 'dist/cli/bin.js')
  assert.ok(published('dist/index.js'))
  const seen = new Set()
  const visit = (path) => {
    if (seen.has(path)) return
    seen.add(path)
    assert.ok(existsSync(join(packageRoot(), path)), `${path} is imported but missing`)
    const source = readFileSync(join(packageRoot(), path), 'utf8')
    for (const [, specifier] of source.matchAll(/from '(\.{1,2}\/[^']+)'/g)) {
      assert.match(specifier, /\.ts$/, `${path} imports ${specifier} without its .ts extension`)
      visit(join(path, '..', specifier).split('\\').join('/'))
    }
  }
  visit('src/index.ts')
  visit('src/cli/factory.ts')
  visit('src/cli/bin.ts')
  assert.ok(seen.has('src/opencode/stations.ts'))
  for (const path of seen) assert.ok(published(path.replace(/^src\//, 'dist/').replace(/\.ts$/, '.js')), `${path} is not published`)
})
