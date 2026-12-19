import { readFileSync, existsSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { globalConfigDir, packageRoot, parseJsonc } from '../dist/install.js'
import { beadsVersionWarning, readBeadsVersion } from '../dist/core/beads.js'
import { readFactoryConfig } from '../dist/core/config.js'
import { setupWarning } from '../dist/core/auto.js'

// What npm records for a plugin source, which is what OpenCode 2.5+ matches `plugin.use` policies against.
export function pluginSource(entry) {
  const spec = typeof entry === 'string' ? entry : entry?.package
  if (typeof spec !== 'string') return undefined
  const url = /^(?:git\+)?https:\/\/github\.com\/([^/\s]+)\/([^/\s#]+?)(?:\.git)?(?:#.*)?$/.exec(spec)
  if (url) return { source: `git+https://github.com/${url[1]}/${url[2]}.git`, remote: true, written: spec }
  const short = /^(?:github:)?([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:#.*)?$/.exec(spec)
  if (short && !spec.startsWith('.')) return { source: `github:${short[1]}/${short[2]}`, remote: true, written: spec }
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(spec) && !spec.startsWith('file:')) return { source: spec, remote: true, written: spec }
  return { source: spec.replace(/^file:\/\//, ''), remote: false, written: spec }
}

function globMatch(pattern, text) {
  const regex = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*').replaceAll('?', '.')
  return new RegExp(`^${regex}$`).test(text)
}

// OpenCode policies: the last matching statement wins, and nothing matching means allow. A wildcard never
// matches a Git or URL source; only a bare `*` does. A deny also matches the plugin as written in config.
export function pluginAllowed(policies, plugin) {
  let effect = 'allow'
  for (const rule of Array.isArray(policies) ? policies : []) {
    if (rule?.action !== 'plugin.use' || typeof rule.resource !== 'string') continue
    const { resource } = rule
    const matches =
      resource === '*' ||
      resource === plugin.source ||
      (!plugin.remote && globMatch(resource, plugin.source)) ||
      (rule.effect === 'deny' && (resource === plugin.written || (!plugin.remote && globMatch(resource, plugin.written))))
    if (matches) effect = rule.effect
  }
  return effect === 'allow'
}

// Notes on the committed Factory config in this repository; they never fail the host check.
export function factoryNotes(config) {
  if (!config) return []
  return config.integrate && !config.setup ? [setupWarning(config, `the epic's integrate worktree (<repo>-factory/<epic>.integrate)`)] : []
}

export function inspectHost({ version, config = {}, beadsVersion, installedWorkflow, installedCode, installedPure, expectedWorkflow, expectedCode, expectedPure }) {
  const findings = []
  const differs = (installed, expected) => installed?.replaceAll('\r\n', '\n') !== expected.replaceAll('\r\n', '\n')
  const major = Number(/^\D*(\d+)\./.exec(version)?.[1])
  if (!Number.isInteger(major) || major < 2) {
    findings.push(`Unsupported OpenCode host ${version}: this package targets V2; installation alone does not activate V2 hooks or permissions.`)
  }
  const legacy = ['plugin', 'agent', 'permission', 'subagent_depth'].filter((key) => Object.hasOwn(config, key))
  if (legacy.length) findings.push(`Legacy config keys detected: ${legacy.join(', ')}. Review before migrating; no configuration was changed.`)
  if (Array.isArray(config.instructions) && config.instructions.some((entry) => typeof entry === 'string' && /(?:^|[\\/])WORKFLOW\.md$/i.test(entry))) {
    findings.push('instructions names a WORKFLOW.md file. Check whether it duplicates the active Factory context hook before changing it.')
  }
  const plugins = Array.isArray(config.plugins) ? config.plugins : []
  const pluginEntry = (entry) => {
    const text = JSON.stringify(entry)
    return text.includes('opencode-factory') || text.includes('opencode-pstack')
  }
  if (plugins.filter(pluginEntry).length > 1) {
    findings.push('Multiple opencode-factory plugin entries detected. Keep one after confirming which package is active.')
  }
  for (const plugin of plugins.filter(pluginEntry).map(pluginSource).filter(Boolean)) {
    if (!pluginAllowed(config.policies, plugin)) {
      findings.push(
        `A plugin.use policy blocks ${plugin.written}. OpenCode 2.5+ matches a Git or local plugin only by its exact source; wildcards other than a bare * do not match it. ` +
          `Add { "action": "plugin.use", "resource": "${plugin.source}", "effect": "allow" } after the deny statement in policies.`,
      )
    }
  }
  // Beads is optional for OpenCode-only use, so a missing bd is reported by run() as a note, not a finding.
  if (beadsVersion !== undefined) {
    const warning = beadsVersionWarning(beadsVersion)
    if (warning) findings.push(warning)
  }
  if (installedWorkflow !== undefined && differs(installedWorkflow, expectedWorkflow)) {
    findings.push('Installed WORKFLOW.md differs from the bundled copy. V2 injects the bundled text; avoid treating the installed copy as authoritative.')
  }
  if (installedCode === undefined) findings.push('Installed code.md is missing.')
  else if (differs(installedCode, expectedCode)) findings.push('Installed code.md differs from the bundled agent.')
  if (installedPure === undefined) findings.push('Installed pure.md is missing.')
  else if (differs(installedPure, expectedPure)) findings.push('Installed pure.md differs from the bundled agent.')
  return findings
}

function optionalRead(path) {
  return existsSync(path) ? readFileSync(path, 'utf8') : undefined
}

function run() {
  const root = packageRoot()
  const destination = globalConfigDir()
  const configPath = ['opencode.json', 'opencode.jsonc'].map((name) => join(destination, name)).find(existsSync)
  let config = {}
  if (configPath) {
    try {
      config = parseJsonc(readFileSync(configPath, 'utf8')).value
    } catch {
      console.error(`Cannot parse ${configPath} as JSON or JSONC; inspect it manually.`)
      process.exitCode = 1
      return
    }
  }
  let version
  try {
    const result = spawnSync('opencode --version', { encoding: 'utf8', timeout: 10000, shell: true })
    if (result.error || result.status !== 0) throw result.error ?? new Error(result.stderr)
    version = result.stdout.trim()
  } catch {
    console.error('Cannot execute opencode --version. Install a supported OpenCode V2 host before smoke testing.')
    process.exitCode = 1
    return
  }
  const beadsVersion = readBeadsVersion(process.cwd())
  const findings = inspectHost({
    version,
    config,
    beadsVersion,
    installedWorkflow: optionalRead(join(destination, 'WORKFLOW.md')),
    installedCode: optionalRead(join(destination, 'agents', 'code.md')),
    installedPure: optionalRead(join(destination, 'agents', 'pure.md')),
    expectedWorkflow: readFileSync(join(root, 'opencode-workflow', 'WORKFLOW.md'), 'utf8'),
    expectedCode: readFileSync(join(root, 'opencode-workflow', 'opencode', 'agent', 'code.md'), 'utf8'),
    expectedPure: readFileSync(join(root, 'opencode-workflow', 'opencode', 'agent', 'pure.md'), 'utf8'),
  })
  console.log(`Host: OpenCode ${version}; config: ${destination}`)
  console.log(beadsVersion === undefined ? `Note: ${beadsVersionWarning(undefined)}` : `Beads: ${beadsVersion.trim()}`)
  let factoryConfig
  try {
    factoryConfig = readFactoryConfig(process.cwd(), { requireTest: false })
  } catch (error) {
    console.log(`Note: ${error instanceof Error ? error.message : String(error)}`)
  }
  for (const note of factoryNotes(factoryConfig)) console.log(`Note: ${note}`)
  if (findings.length) {
    for (const finding of findings) console.error(`- ${finding}`)
    process.exitCode = 1
  } else {
    console.log('No obvious version, legacy-config, or installed-asset mismatch. Verify the live V2 hook and permissions in an isolated session before relying on them.')
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) run()
