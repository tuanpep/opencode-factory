import assert from 'node:assert/strict'
import { test } from 'node:test'
import { containerNotes, factoryNotes, inspectHost, pluginAllowed, pluginSource, sandboxNotes } from './check-host.mjs'

const assets = { expectedWorkflow: 'workflow', expectedCode: 'code', expectedPure: 'pure' }

test('flags v1 host, legacy config and stale assets without modifying anything', () => {
  const findings = inspectHost({ version: '1.18.34', config: { plugin: ['github:tuanpep/opencode-pstack'], permission: { '*': 'allow' } }, installedWorkflow: 'old', installedCode: 'old', installedPure: 'pure', ...assets })
  assert.match(findings.join('\n'), /Unsupported OpenCode host/)
  assert.match(findings.join('\n'), /Legacy config keys/)
  assert.match(findings.join('\n'), /WORKFLOW.md differs/)
  assert.match(findings.join('\n'), /code.md differs/)
})

test('accepts v2 with one plugin and matching installed assets', () => {
  assert.deepEqual(inspectHost({ version: '2.0.0', config: { plugins: ['github:tuanpep/opencode-pstack'] }, installedWorkflow: 'workflow', installedCode: 'code', installedPure: 'pure', ...assets }), [])
})

test('ignores platform line endings but reports missing installed agents', () => {
  assert.deepEqual(inspectHost({ version: '2.0.0', config: {}, installedWorkflow: 'a\r\nb', installedCode: 'a\r\nb', installedPure: 'pure', expectedWorkflow: 'a\nb', expectedCode: 'a\nb', expectedPure: 'pure' }), [])
  assert.match(inspectHost({ version: '2.0.0', ...assets }).join('\n'), /Installed code.md is missing/)
})

test('flags duplicate v2 plugin registrations', () => {
  const findings = inspectHost({ version: '2.0.0', config: { plugins: ['github:tuanpep/opencode-pstack', { package: 'github:tuanpep/opencode-pstack' }] }, ...assets })
  assert.match(findings.join('\n'), /Multiple opencode-factory/)
})

test('accepts V2 instructions but flags a possible Factory workflow duplicate for inspection', () => {
  const host = { version: '2.4.4', installedWorkflow: 'workflow', installedCode: 'code', installedPure: 'pure', ...assets }
  assert.deepEqual(inspectHost({ ...host, config: { instructions: ['RULES.md'] } }), [])
  assert.match(inspectHost({ ...host, config: { instructions: ['.opencode/WORKFLOW.md'] } }).join('\n'), /Check whether it duplicates/)
})

test('flags a plugin.use policy that blocks the Factory plugin and accepts an exact allow', () => {
  const host = { version: '2.5.0', installedWorkflow: 'workflow', installedCode: 'code', installedPure: 'pure', ...assets }
  const plugins = ['github:tuanpep/opencode-factory']
  const deny = { action: 'plugin.use', resource: '*', effect: 'deny' }
  const blocked = inspectHost({ ...host, config: { plugins, policies: [deny] } }).join('\n')
  assert.match(blocked, /plugin\.use policy blocks github:tuanpep\/opencode-factory/)
  assert.match(blocked, /"resource": "github:tuanpep\/opencode-factory", "effect": "allow"/)
  const wildcard = { action: 'plugin.use', resource: 'github:tuanpep/*', effect: 'allow' }
  assert.match(inspectHost({ ...host, config: { plugins, policies: [deny, wildcard] } }).join('\n'), /policy blocks/)
  const exact = { action: 'plugin.use', resource: 'github:tuanpep/opencode-factory', effect: 'allow' }
  assert.deepEqual(inspectHost({ ...host, config: { plugins, policies: [deny, exact] } }), [])
  assert.match(inspectHost({ ...host, config: { plugins, policies: [exact, deny] } }).join('\n'), /policy blocks/)
  assert.deepEqual(inspectHost({ ...host, config: { plugins, policies: [{ action: 'mcp.use', resource: '*', effect: 'deny' }] } }), [])
})

test('matches plugin sources the way npm records them', () => {
  assert.equal(pluginSource('tuanpep/opencode-factory').source, 'github:tuanpep/opencode-factory')
  assert.equal(pluginSource({ package: 'https://github.com/tuanpep/opencode-factory' }).source, 'git+https://github.com/tuanpep/opencode-factory.git')
  const local = pluginSource('/home/me/opencode-factory')
  assert.deepEqual([local.source, local.remote], ['/home/me/opencode-factory', false])
  assert.equal(pluginAllowed([{ action: 'plugin.use', resource: '*', effect: 'deny' }, { action: 'plugin.use', resource: '/home/me/*', effect: 'allow' }], local), true)
  assert.equal(pluginAllowed([{ action: 'plugin.use', resource: 'github:tuanpep/opencode-factory', effect: 'deny' }], pluginSource('tuanpep/opencode-factory')), false)
})

test('flags Beads versions older than the tested minimum and the untested 1.2.0 and 1.2.1', () => {
  const host = { version: '2.5.0', installedWorkflow: 'workflow', installedCode: 'code', installedPure: 'pure', ...assets }
  assert.deepEqual(inspectHost({ ...host, beadsVersion: 'bd version 1.3.4 (7ef2fd05e)' }), [])
  assert.deepEqual(inspectHost({ ...host, beadsVersion: 'bd version 1.4.0' }), [])
  assert.match(inspectHost({ ...host, beadsVersion: 'bd version 0.60.0' }).join('\n'), /older than 1\.3\.0/)
  assert.match(inspectHost({ ...host, beadsVersion: 'bd version 1.2.1' }).join('\n'), /without release testing/)
  assert.match(inspectHost({ ...host, beadsVersion: 'bd version 1.2.2' }).join('\n'), /older than 1\.3\.0/)
  assert.match(inspectHost({ ...host, beadsVersion: 'garbage' }).join('\n'), /Cannot read the Beads version/)
})

test('notes a Factory config that sets integrate without setup', () => {
  assert.match(factoryNotes({ path: 'factory.json', integrate: ['bun', 'run', 'check'] }).join('\n'), /factory\.json sets integrate \(bun run check\) but no setup/)
  assert.deepEqual(factoryNotes({ path: 'factory.json', integrate: ['bun', 'run', 'check'], setup: ['bun', 'install'] }), [])
  assert.deepEqual(factoryNotes({ path: 'factory.json' }), [])
  assert.deepEqual(factoryNotes(undefined), [])
})

test('sandboxNotes reports ready, missing, and blocked bwrap and what the configured mode would do', () => {
  const none = { sandbox: { mode: 'none', required: false }, autoApprove: true }
  const bwrap = { sandbox: { mode: 'bwrap', required: false } }
  assert.match(sandboxNotes(none, { state: 'ready', version: '0.11.1' }).join('\n'), /bwrap 0\.11\.1 ready[\s\S]*no OS boundary\. autoApprove is on/)
  assert.match(sandboxNotes(bwrap, { state: 'ready', version: '0.11.1' }).join('\n'), /"bwrap" would run/)
  assert.match(sandboxNotes(bwrap, { state: 'missing', detail: 'bwrap is not installed.' }).join('\n'), /bwrap missing[\s\S]*fall back to "none"/)
  const blocked = sandboxNotes({ sandbox: { mode: 'bwrap', required: true } }, { state: 'blocked', detail: 'bwrap: No permissions to create new namespace', kernel: ['kernel.apparmor_restrict_unprivileged_userns = 1 (blocks bwrap)'] }).join('\n')
  assert.match(blocked, /blocked: bwrap: No permissions[\s\S]*apparmor_restrict[\s\S]*runs would be refused/)
  assert.match(sandboxNotes(undefined, { state: 'unsupported', detail: 'bwrap needs Linux.' }).join('\n'), /unsupported[\s\S]*mode "none"/)
})

test('containerNotes reports the engine and image, and what the container mode would do', () => {
  const config = (extra = {}) => ({ sandbox: { mode: 'container', required: false, image: 'img@sha256:1', ...extra } })
  assert.deepEqual(containerNotes({ sandbox: { mode: 'bwrap' } }, { state: 'ready', engine: 'docker' }), [])
  assert.match(containerNotes(config(), { state: 'ready', engine: 'podman', version: 'Version: 5.0.1' }).join('\n'), /engine podman \(Version: 5\.0\.1\) ready; image img@sha256:1 is present[\s\S]*would run/)
  assert.match(containerNotes(config(), { state: 'no-image', engine: 'docker', detail: 'docker has no image "img".' }).join('\n'), /docker.*ready, but docker has no image[\s\S]*fall back to "none"/)
  assert.match(containerNotes(config({ required: true }), { state: 'no-engine', detail: 'No container engine is ready.' }).join('\n'), /No container engine is ready[\s\S]*required: runs would be refused/)
  assert.deepEqual(sandboxNotes(config(), { state: 'missing', detail: 'bwrap is not installed.' }).filter((line) => /would/.test(line)), [])
})
