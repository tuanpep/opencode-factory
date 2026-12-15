#!/usr/bin/env node
// Offline costs the plugin adds to every OpenCode start and every request, without a model:
// the asset install `setup()` runs on each load, and the system text each agent carries.
// Usage: node bench/startup.mjs [--rounds n] [--json]
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const args = process.argv.slice(2)
const rounds = Number(args[args.indexOf('--rounds') + 1]) || 5
const asJson = args.includes('--json')

const destination = mkdtempSync(join(tmpdir(), 'bench-startup-'))
process.env.OPENCODE_CONFIG_DIR = destination
const { installPlugins, DEFAULT_PLUGINS } = await import('../dist/install.js')
const plugin = (await import('../dist/index.js')).default

function walk(dir) {
  let files = 0
  let bytes = 0
  let modules = 0
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      const inner = walk(path)
      files += inner.files
      bytes += inner.bytes
      modules += entry.name === 'node_modules' ? inner.files : inner.modules
    } else if (entry.isFile()) {
      files++
      bytes += statSync(path).size
    }
  }
  return { files, bytes, modules }
}

// What one install walks: the same folders installPlugins copies.
const source = { files: 0, bytes: 0, modules: 0 }
for (const name of DEFAULT_PLUGINS) {
  for (const sub of ['skills', join('opencode', 'agent'), join('opencode', 'command')]) {
    try {
      const counted = walk(join(root, name, sub))
      source.files += counted.files
      source.bytes += counted.bytes
      source.modules += counted.modules
    } catch {}
  }
}

const time = (fn) => {
  const start = process.hrtime.bigint()
  fn()
  return Number(process.hrtime.bigint() - start) / 1e6
}

const cold = time(() => installPlugins({ destination, configure: false }))
const warm = []
for (let i = 0; i < rounds; i++) warm.push(time(() => installPlugins({ destination, configure: false })))

// The whole setup() with a host that accepts every registration and does nothing.
const noop = async () => {}
const editor = { add() {}, update() {}, get() { return undefined } }
const ctx = {
  session: { get: async () => ({}), create: async () => ({ id: 'x' }), prompt: noop, synthetic: noop, hook: noop },
  tool: { transform: async (edit) => edit(editor), hook: noop },
  command: { transform: async (edit) => edit(editor) },
  agent: { transform: async (edit) => edit(editor) },
}
const setup = []
for (let i = 0; i < rounds; i++) {
  const start = process.hrtime.bigint()
  await plugin.setup(ctx)
  setup.push(Number(process.hrtime.bigint() - start) / 1e6)
}

// System text per agent: its definition, plus WORKFLOW.md for the agents the context hook targets.
const workflow = readFileSync(join(root, 'opencode-workflow', 'WORKFLOW.md'), 'utf8')
const agentsDir = join(destination, 'agents')
const agents = readdirSync(agentsDir)
  .filter((name) => name.endsWith('.md'))
  .map((name) => {
    const id = name.replace(/\.md$/, '')
    const own = readFileSync(join(agentsDir, name), 'utf8').length
    const injected = ['code', 'review', 'factory'].includes(id) ? workflow.length : 0
    return { agent: id, chars: own + injected, approxTokens: Math.round((own + injected) / 4) }
  })
  .sort((a, b) => b.chars - a.chars)

// Every installed skill adds its name and description to the catalog each request can see.
const skillsDir = join(destination, 'skills')
const skills = readdirSync(skillsDir).flatMap((name) => {
  try {
    const text = readFileSync(join(skillsDir, name, 'SKILL.md'), 'utf8')
    const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? ''
    return [{ name, catalogChars: front.length, bodyChars: text.length, explicitOnly: /disable-model-invocation:\s*true/.test(front) }]
  } catch {
    return []
  }
})
const catalog = skills.filter((s) => !s.explicitOnly).reduce((total, s) => total + s.catalogChars, 0)

rmSync(destination, { recursive: true, force: true })

const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]
const result = {
  install: { walkedFiles: source.files, walkedMB: +(source.bytes / 1048576).toFixed(1), nodeModulesFiles: source.modules, coldMs: +cold.toFixed(0), warmMedianMs: +median(warm).toFixed(0) },
  setupMedianMs: +median(setup).toFixed(0),
  skills: { installed: skills.length, modelVisible: skills.filter((s) => !s.explicitOnly).length, catalogApproxTokens: Math.round(catalog / 4) },
  agents,
}

if (asJson) console.log(JSON.stringify(result, null, 2))
else {
  console.log(`Asset install on every plugin load: walks ${result.install.walkedFiles} files (${result.install.walkedMB} MB, ${result.install.nodeModulesFiles} in node_modules)`)
  console.log(`  cold ${result.install.coldMs} ms, warm median ${result.install.warmMedianMs} ms over ${rounds} rounds`)
  console.log(`Full plugin setup(), warm median: ${result.setupMedianMs} ms`)
  console.log(`Skills: ${result.skills.installed} installed, ${result.skills.modelVisible} model-visible, catalog ~${result.skills.catalogApproxTokens} tokens per request`)
  console.log('Agent system text (definition + injected WORKFLOW.md):')
  for (const agent of agents) console.log(`  ${agent.agent.padEnd(16)} ~${agent.approxTokens} tokens`)
}
