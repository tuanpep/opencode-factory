import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { installPlugins } from '../dist/install.js'

const root = new URL('../', import.meta.url)
const read = (path) => readFileSync(new URL(path, root), 'utf8')
const skill = (id) => read(`pstack/skills/${id}/SKILL.md`)
const frontmatter = (text) => text.split(/^---\s*$/m)[1]

// These are asset-contract checks, not model selection or permission-enforcement tests.
test('factory epic routing describes config approval and the holds that still apply', () => {
  const text = read('opencode-workflow/opencode/agent/factory.md')
  assert.match(text, /autoApprove.*without asking/)
  assert.match(text, /(?:Hard|hard) guards.*injection.suspect.*failures/)
  assert.doesNotMatch(text, /only repeated failures stop a child/)
})

test('orchestrated slash commands target factory and preserve their safeguards', () => {
  for (const id of ['learn', 'poteto-mode']) {
    const text = read(`opencode-workflow/opencode/command/${id}.md`)
    assert.match(frontmatter(text), /^agent: factory$/m, id)
    assert.match(text, /\$ARGUMENTS/, id)
  }
  assert.match(read('opencode-workflow/opencode/command/learn.md'), /Delegate mining and AGENTS\.md edits to `@learn`\. Do not commit unless/)
  assert.match(read('opencode-workflow/opencode/command/poteto-mode.md'), /Load the `poteto-mode` skill in full/)
})

test('build guide invokes skill IDs without advertising nonexistent slash commands', () => {
  const guide = read('pstack/docs/guide/05-build-and-clean.md')
  for (const id of ['tdd', 'deslop', 'unslop', 'no-comments']) {
    assert.doesNotMatch(guide, new RegExp(`(?:^|[\\s\u0060])/${id}(?=[\\s\u0060]|$)`))
    assert.ok(guide.includes(`@${id}`), id)
  }
})

test('heavy workflows and principle references remain explicit-only assets', () => {
  const ids = [
    'architect', 'arena', 'automate-me', 'blast-radius', 'bro',
    'control-ui', 'create-verification-skill', 'figure-it-out', 'fix-ci', 'interrogate',
    'loop-on-ci', 'maintain-verification-skill', 'no-comments', 'poteto-mode',
    'recall', 'reflect', 'review-and-ship', 'setup-factory', 'show-me-your-work', 'swarm', 'tdd',
    'teach', 'technical-writing',
    ...readdirSync(new URL('pstack/skills/', root)).filter((id) => id.startsWith('principle-')),
  ]
  for (const id of ids) {
    assert.match(frontmatter(skill(id)), /^disable-model-invocation: true$/m, id)
  }
})

test('why keeps bounded research in its advertised description and instructions', () => {
  const text = skill('why')
  assert.doesNotMatch(text, /queries (?:each evidence category|all seven) .*parallel|readonly`?: `?false|Default to the full parallel investigation/)
  assert.match(text, /at most two research agents concurrently/)
  assert.match(text, /leaf agent investigates inline and must not spawn children/)
  const investigator = read('pstack/skills/why/references/investigator-prompt.md')
  assert.match(investigator, /read-only leaves and must not spawn children/)
  assert.doesNotMatch(investigator, /one-investigator-per-category design|Cast a wide net first/)
})

test('teaching reuses evidence without mandatory dual investigation or image generation', () => {
  const text = skill('teach')
  assert.match(text, /Do not require both skills or parallel investigations/)
  assert.match(text, /Generate images only when the user explicitly asks/)
  assert.match(text, /Preserve uncertainty and citations/)
})

test('shipping discovery requires intent and the workflow gates each external action', () => {
  const text = skill('review-and-ship')
  assert.match(frontmatter(text), /explicit request to review and ship/)
  assert.match(text, /review alone does not authorize edits or shipping/)
  assert.match(text, /If the user explicitly asked for a commit/)
  assert.match(text, /If the user explicitly asked to push or open or update a PR/)
})

test('installation preserves explicit-only skills and bounded investigator resources', () => {
  const destination = mkdtempSync(join(tmpdir(), 'opencode-routing-'))
  try {
    installPlugins({ destination, plugins: ['pstack'], configure: false, cleanup: false })
    for (const id of ['architect', 'teach', 'control-ui', 'frontend-ui', 'poteto-mode', 'principle-extend-the-existing-home']) {
      assert.equal(readFileSync(join(destination, 'skills', id, 'SKILL.md'), 'utf8'), skill(id))
    }
    const resource = 'skills/why/references/investigator-prompt.md'
    assert.equal(readFileSync(join(destination, resource), 'utf8'), read(`pstack/${resource}`))
  } finally {
    rmSync(destination, { recursive: true, force: true })
  }
})

test('installation provides the explicit-only feature-workflow ID and its canonical playbook', () => {
  const destination = mkdtempSync(join(tmpdir(), 'opencode-routing-'))
  try {
    installPlugins({ destination, plugins: ['pstack'], configure: false })
    const aliasDir = join(destination, 'skills', 'feature-workflow')
    const alias = readFileSync(join(aliasDir, 'SKILL.md'), 'utf8')
    assert.match(frontmatter(alias), /^name: feature-workflow$/m)
    assert.match(frontmatter(alias), /^disable-model-invocation: true$/m)
    const playbook = 'poteto-mode/playbooks/feature.md'
    assert.ok(alias.includes(`\`../${playbook}\``), 'alias references the installed sibling playbook')
    assert.equal(readFileSync(join(aliasDir, '..', playbook), 'utf8'), read(`pstack/skills/${playbook}`))
  } finally {
    rmSync(destination, { recursive: true, force: true })
  }
})

test('frontend verification does not require advanced control tooling', () => {
  const frontend = skill('frontend-ui')
  assert.match(frontmatter(frontend), /Not for backend-only changes, non-UI TypeScript, or read-only explanations/)
  assert.match(frontend, /No separate control skill or new automation framework is required/)
  assert.match(frontend, /load its `browser` skill when available/)
  const control = skill('control-ui')
  assert.match(control, /bind it to loopback/)
  assert.match(control, /Close only processes/)
  assert.doesNotMatch(control, /\/tmp\/|chromium\.launch\(/)
})

test('placement allows cohesive extraction while preserving ownership and behavior', () => {
  const text = skill('principle-extend-the-existing-home')
  assert.doesNotMatch(text, /new file is justified only when neighbors/)
  assert.match(text, /Safe extraction within the owner/)
  assert.match(text, /Move one responsibility at a time/)
  assert.match(text, /Preserve public interfaces, error behavior, side-effect ordering, and state lifetime/)
  assert.match(text, /avoid circular imports/)
  assert.match(text, /Compilation alone does not prove equivalence/)
  assert.match(text, /not frontend bundle splitting/)
})

test('quality review requires structural evidence rather than a file-size finding', () => {
  const text = read('thermos/skills/thermo-nuclear-code-quality-review/SKILL.md')
  assert.match(text, /A line count alone is not a finding/)
  assert.match(text, /name the existing owner, responsibility to move, proposed interface, and behavior checks/)
  assert.match(text, /does not authorize implementation/)
  assert.doesNotMatch(text, /Do not let a PR push a file from under 1k|file crossing 1000 lines due to the PR/)
})

// OpenCode 2.6 raised the default subagent nesting from 1 to 2. Factory's child limits count children per parent,
// so they hold only while every shipped subagent is a leaf. Rules are read in order; the last match wins.
test('every shipped subagent denies spawning further subagents', () => {
  const dirs = ['pstack/opencode/agent/', 'thermos/opencode/agent/', 'opencode-workflow/opencode/agent/']
  const rules = (text) =>
    [...frontmatter(text).matchAll(/^\s*- action: "?([^"\n]+)"?\n\s*resource: "?([^"\n]*)"?\n\s*effect: (\w+)$/gm)].map(([, action, resource, effect]) => ({ action, resource, effect }))
  let checked = 0
  for (const dir of dirs) {
    for (const file of readdirSync(new URL(dir, root)).filter((name) => name.endsWith('.md'))) {
      const text = read(`${dir}${file}`)
      if (!/^mode: subagent$/m.test(frontmatter(text))) continue
      let effect = 'allow'
      for (const rule of rules(text)) if ((rule.action === 'subagent' || rule.action === '*') && rule.resource === '*') effect = rule.effect
      assert.equal(effect, 'deny', `${dir}${file} must deny the subagent action`)
      checked++
    }
  }
  assert.ok(checked >= 10, `checked ${checked} subagents`)
})

// The headless phase agents' profiles, evaluated the way OpenCode does: the last matching rule wins, `*` matches any
// text, and nothing matching means ask (treated here as not allowed).
test('each factory-run phase agent allows only what its phase needs', () => {
  const rules = (text) =>
    [...frontmatter(text).matchAll(/^\s*- action: "?([^"\n]+)"?\n\s*resource: "?([^"\n]*)"?\n\s*effect: (\w+)$/gm)].map(([, action, resource, effect]) => ({ action, resource, effect }))
  const glob = (pattern, text) => new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*').replaceAll('?', '.')}$`).test(text)
  const effect = (agent, action, resource) => {
    let result = 'ask'
    for (const rule of rules(read(`opencode-workflow/opencode/agent/${agent}.md`))) {
      if (glob(rule.action, action) && glob(rule.resource, resource)) result = rule.effect
    }
    return result
  }
  const expect = (agent, cases) => {
    for (const [action, resource, wanted] of cases) assert.equal(effect(agent, action, resource), wanted, `${agent} ${action} ${resource}`)
  }
  const common = [
    ['subagent', 'code', 'deny'], ['question', '*', 'deny'], ['factory_approve', 'triage:advance', 'deny'], ['webfetch', 'https://example.com', 'deny'],
    ['read', 'src/cart.ts', 'allow'], ['read', '.env.local', 'deny'], ['factory_auto', 'start', 'deny'],
    // The approver directory (default location; a custom FACTORY_APPROVER_DIR is not covered, see Known gaps).
    ['read', '/home/u/.config/opencode-factory/approver/key', 'deny'], ['glob', '/home/u/.config/opencode-factory/approver', 'deny'],
    ['grep', '/home/u/.config/opencode-factory/approver/x', 'deny'], ['edit', '/home/u/.config/opencode-factory/approver/x', 'deny'],
  ]
  for (const agent of ['factory-run-triage', 'factory-run-planning', 'factory-run-building', 'factory-run-review']) expect(agent, common)
  expect('factory-run-triage', [
    ['edit', 'src/cart.ts', 'deny'], ['edit', '.git/factory/approvals.json', 'deny'], ['shell', 'git status', 'allow'], ['shell', 'git log --oneline', 'allow'], ['shell', 'rm -rf src', 'deny'],
    ['shell', 'git status && touch x', 'deny'], ['factory_report_outcome', 'triage:advance', 'allow'],
    ['shell', 'git --no-optional-locks -c core.fsmonitor=false status --porcelain=v1 --untracked-files=all', 'allow'], ['factory_report_outcome', 'building:review', 'deny'],
  ])
  expect('factory-run-planning', [
    ['edit', '.factory/plans/app-a1.md', 'allow'], ['edit', 'src/cart.ts', 'deny'], ['edit', '.git/factory/approvals.json', 'deny'], ['edit', '.factory/other.md', 'deny'], ['submit_plan', 'planning:advance', 'allow'],
    ['factory_report_outcome', 'planning:rest', 'allow'], ['shell', 'npm test', 'deny'],
  ])
  expect('factory-run-building', [
    ['edit', 'src/cart.ts', 'allow'], ['edit', 'factory.json', 'deny'], ['edit', '.env', 'deny'], ['edit', '.opencode/agents/x.md', 'deny'],
    ['edit', '.git/factory/approvals.json', 'deny'], ['edit', '.factory/plans/app-a1.md', 'deny'], ['shell', 'npm test', 'allow'], ['factory-repro', 'start', 'allow'], ['factory-fix', 'start', 'allow'],
    ['factory_report_outcome', 'building:review', 'allow'], ['factory_record_review_verdict', 'review:approve', 'deny'],
  ])
  expect('factory-run-review', [
    ['edit', 'src/cart.ts', 'deny'], ['edit', '.git/factory/approvals.json', 'deny'], ['shell', 'npm test', 'deny'], ['shell', 'git diff --stat', 'allow'], ['shell', 'git diff --output=x', 'deny'],
    ['factory_record_review_verdict', 'review:approve', 'allow'], ['factory_report_outcome', 'review:replan', 'allow'], ['factory_report_outcome', 'building:review', 'deny'],
  ])
})
