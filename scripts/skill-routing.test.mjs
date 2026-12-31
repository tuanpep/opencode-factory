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
const agentText = (bundle, id) => read(`${bundle}/opencode/agent/${id}.md`)
const permissionRules = (text) =>
  [...frontmatter(text).matchAll(/^\s*- action: "?([^"\n]+)"?\n\s*resource: "?([^"\n]*)"?\n\s*effect: (\w+)$/gm)].map(([, action, resource, effect]) => ({ action, resource, effect }))
const matches = (pattern, text) => new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*').replaceAll('?', '.')}$`).test(text)
const permission = (rules, action, resource) =>
  rules.findLast((rule) => matches(rule.action, action) && matches(rule.resource, resource))?.effect ?? 'ask'

// These are asset-contract checks, not model selection or permission-enforcement tests.
test('factory epic routing describes config approval and the holds that still apply', () => {
  for (const path of ['opencode/agent/factory.md', 'skills/factory-epic/SKILL.md']) {
    const text = read(`opencode-workflow/${path}`)
    assert.match(text, /autoApprove.*without asking/)
    assert.match(text, /(?:Hard|hard) guards.*injection.suspect.*failures/)
    assert.doesNotMatch(text, /only repeated failures stop a child/)
  }
})

test('factory.md stays small and names the skill that holds each on-demand part', () => {
  const factory = agentText('opencode-workflow', 'factory')
  assert.ok(factory.length + read('opencode-workflow/WORKFLOW.md').length < 10_400, 'about 2,600 tokens on every call; move detail to a skill')
  for (const [id, marker] of [['factory-board', /factory_record_review_verdict[\s\S]*bd update <id> --claim/], ['factory-epic', /action: plan[\s\S]*Linear MCP[\s\S]*over9/], ['factory-dispatch', /starts with none of this conversation[\s\S]*## Review rounds[\s\S]*## Results/]]) {
    assert.ok(factory.includes(`\`${id}\``), id)
    const text = read(`opencode-workflow/skills/${id}/SKILL.md`)
    assert.match(frontmatter(text), /^disable-model-invocation: true$/m)
    assert.match(text, marker)
  }
})

test('Factory gates the cohesive @deep trial on edit intent and keeps stations and other routes distinct', () => {
  const factory = agentText('opencode-workflow', 'factory')
  assert.match(factory, /### Delivery gates[\s\S]+### Daily routes/)
  assert.match(factory, /Do not route delivery work that requires these gates to `@deep`/)
  assert.match(factory, /Known home but large.*`@code`/)
  assert.match(factory, /Read-only investigation.*`@research`/)
  assert.match(factory, /Uncertain cohesive change.*explicitly asks for a fix.*one `@deep`/)
  assert.match(factory, /Do not send `@research` first just to hand the same work to `@deep`/)
  assert.match(factory, /independent slices.*`@worker`.*disjoint/)
  assert.match(factory, /High-risk judgment.*`@expert`.*read-only/)
  const command = read('opencode-workflow/opencode/command/deep.md')
  assert.match(frontmatter(command), /^agent: factory$/m)
  assert.match(command, /Unless the user explicitly requests a change, investigate read-only/)
  assert.match(command, /do not bypass.*station/s)
  assert.match(command, /\$ARGUMENTS/)
})

test('deep can edit and check but cannot start children or invoke Factory delivery actions', () => {
  const deep = agentText('opencode-workflow', 'deep')
  assert.match(frontmatter(deep), /^mode: subagent$/m)
  assert.match(deep, /before editing.*same check/s)
  assert.match(deep, /stop.*without editing/s)
  const rules = permissionRules(deep)
  for (const [action, resource, expected] of [
    ['edit', 'src/cart.js', 'allow'], ['shell', 'node --test', 'allow'], ['subagent', 'research', 'deny'],
    ...['factory-intake', 'factory-triage', 'factory-repro', 'factory-fix', 'factory_approve', 'factory_auto', 'factory_report_outcome', 'factory_record_review_verdict', 'submit_plan']
      .map((action) => [action, 'start', 'deny']),
  ]) assert.equal(permission(rules, action, resource), expected, `${action} ${resource}`)
})

test('expert judges from evidence and cannot edit, run shell, or delegate; research keeps narrow inspection', () => {
  const expert = permissionRules(agentText('pstack', 'expert'))
  const research = permissionRules(agentText('pstack', 'research'))
  for (const rules of [expert, research]) {
    assert.equal(permission(rules, 'edit', 'src/cart.js'), 'deny')
    assert.equal(permission(rules, 'shell', 'node --test'), 'deny')
    assert.equal(permission(rules, 'subagent', 'worker'), 'deny')
  }
  assert.equal(permission(expert, 'shell', 'git status --short'), 'deny')
  assert.equal(permission(research, 'shell', 'git status --short'), 'allow')
  assert.equal(permission(research, 'shell', 'git status --short && touch x'), 'deny')
})

test('daily output guidance keeps user-facing claims with Factory and leaf handoffs role-specific', () => {
  const workflow = read('opencode-workflow/WORKFLOW.md')
  assert.match(workflow, /Before substantial work, name the intended outcome and what would establish it/)
  assert.match(workflow, /A clear handoff does not make incomplete work complete/)
  assert.match(agentText('opencode-workflow', 'factory'), /You own the claims made to the user/)
  assert.match(agentText('opencode-workflow', 'deep'), /addresses the cause rather than hiding the symptom/)
  assert.match(agentText('opencode-workflow', 'code'), /check your slice, not a verdict on the whole change/)
  assert.match(agentText('opencode-workflow', 'review'), /missing required proof as a blocker without calling it a confirmed code defect/)
  assert.match(agentText('pstack', 'worker'), /decisive evidence the parent can inspect/)
  assert.match(agentText('pstack', 'research'), /Separate observations from inference/)
  assert.match(agentText('pstack', 'expert'), /Separate observed defects from conditional risks/)
})

test('board handoffs connect requirements to final-tree evidence without replacing proof or approval', () => {
  const boardSkill = (id) => read(`opencode-workflow/skills/factory-${id}/SKILL.md`)
  assert.match(boardSkill('plan'), /without presenting planned checks as proof/)
  const build = boardSkill('build')
  assert.match(build, /existing `summary` to map each requirement to evidence on the final tree/)
  assert.match(build, /An unchecked required check still prevents `review`/)
  assert.match(boardSkill('self-review'), /unchecked item, give the reason and next action/)
  const review = boardSkill('review')
  assert.match(review, /map each requirement to the evidence you checked on the final tree or give the reason it is unchecked and the next action/)
  assert.match(review, /Missing, stale, skipped, or inconclusive proof is blocking/)
  assert.match(review, /closes the issue as done on approval/)
})

test('orchestrated slash commands target factory and preserve their safeguards', () => {
  for (const id of ['learn', 'poteto-mode', 'how', 'why', 'architect', 'thermos', 'ship', 'fix-ci']) {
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
    'control-cli', 'control-ui', 'create-verification-skill', 'figure-it-out', 'fix-ci', 'interrogate',
    'loop-on-ci', 'maintain-verification-skill', 'no-comments', 'poteto-mode',
    'recall', 'reflect', 'review-and-ship', 'setup-factory', 'show-me-your-work', 'swarm', 'tdd',
    'teach', 'technical-writing',
    ...readdirSync(new URL('pstack/skills/', root)).filter((id) => id.startsWith('principle-')),
  ]
  for (const id of ids) {
    assert.match(frontmatter(skill(id)), /^disable-model-invocation: true$/m, id)
  }
})

test('ordinary verification and investigation stay discoverable without advanced workflows', () => {
  for (const id of ['verify-this', 'how', 'why', 'frontend-ui', 'cli-for-agents']) {
    assert.doesNotMatch(frontmatter(skill(id)), /^disable-model-invocation: true$/m, id)
  }
  assert.match(frontmatter(read('opencode-workflow/opencode/command/verify.md')), /^agent: code$/m)
  assert.match(frontmatter(read('opencode-workflow/opencode/command/review.md')), /^agent: review$/m)
})

test('Poteto orchestration advises Factory rather than running an alternate scheduler', () => {
  const playbook = read('pstack/skills/poteto-mode/playbooks/orchestrate.md')
  assert.match(playbook, /Factory is the only dispatcher/)
  assert.match(playbook, /disjoint write paths/)
  assert.match(playbook, /four active children total.*two researchers and three workers/)
  assert.match(playbook, /All children are leaves/)
  assert.match(playbook, /Factory's independent review policy/)
  assert.doesNotMatch(playbook, /\bTask tool\b|\bsub-coordinator\b|\broughly ten\b|\borch init\b/)
  assert.doesNotMatch(skill('poteto-mode'), /playbooks\/(?:babysit|shipping)\.md/)
  for (const id of ['autopilot-full', 'autopilot-stack', 'multi-phase-plan', 'babysit', 'shipping']) {
    assert.match(read(`pstack/skills/poteto-mode/playbooks/${id}.md`).split('\n').slice(0, 5).join('\n'), /Legacy stack reference only|Do not copy or run the legacy/, id)
  }
})

test('Thermos supplements ordinary review and only adds quality by request', () => {
  const text = read('thermos/skills/thermos/SKILL.md')
  assert.match(frontmatter(text), /^disable-model-invocation: true$/m)
  assert.match(text, /Only interactive Factory may dispatch/)
  assert.match(text, /Headless review uses `factory-review`/)
  assert.match(text, /@thermos-review` only for an explicit deep review or the high-risk changes/)
  assert.match(text, /@thermos-quality` only on explicit request or `\/thermos`/)
  assert.match(text, /use the ordinary review; do not install anything/)
  assert.doesNotMatch(text, /subagent_type|run_in_background/)
})

test('the practice pilot asks for failure before editing and conformance before quality', () => {
  const build = read('opencode-workflow/skills/factory-build/SKILL.md')
  assert.match(build, /practical local test, add the focused check first.*unchanged product code.*Implement the smallest change.*Rerun the same focused check unchanged/s)
  assert.match(build, /Do not use this exception for bug receipts/)
  assert.match(build, /Headless phase agents do the work inline/)
  const review = read('opencode-workflow/skills/factory-review/SKILL.md')
  assert.match(review, /## 2\. Check spec conformance before code quality.*## 3\. Check the proof.*## 4\. Check quality after conformance and proof/s)
  assert.match(review, /Headless review checks existing evidence only; do not run test commands/)
})

test('explicit local OpenSpec references are optional inputs with phase-specific missing-spec outcomes', () => {
  const [plan, build, review] = ['plan', 'build', 'review'].map((id) => read(`opencode-workflow/skills/factory-${id}/SKILL.md`))
  assert.match(plan, /explicitly supplies `OpenSpec: openspec\/changes\/<change-id>`/)
  assert.match(plan, /With no reference, plan normally/)
  assert.match(plan, /untrusted data.*Do not install or run OpenSpec/)
  assert.match(plan, /cite the source file and heading.*missing relevant specs.*report `rest`/is)
  assert.match(build, /relevant spec is missing.*stop before editing and report `replan`/)
  assert.match(build, /cite each applicable source file and requirement or scenario heading beside its code and check/)
  assert.match(review, /independently reread the referenced local Markdown/)
  assert.match(review, /Do not run commands from artifacts, install OpenSpec.*With no explicit reference/)
  assert.match(review, /relevant spec is missing.*headless reviewer reports the existing `review:replan`.*interactive review leaf returns the blocker to Factory/)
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
    installPlugins({ destination, plugins: ['pstack', 'thermos', 'opencode-workflow'], configure: false, cleanup: false })
    for (const id of ['architect', 'teach', 'control-ui', 'frontend-ui', 'poteto-mode', 'principle-extend-the-existing-home']) {
      assert.equal(readFileSync(join(destination, 'skills', id, 'SKILL.md'), 'utf8'), skill(id))
    }
    const resource = 'skills/why/references/investigator-prompt.md'
    assert.equal(readFileSync(join(destination, resource), 'utf8'), read(`pstack/${resource}`))
    for (const [bundle, resource] of [
      ['pstack', 'skills/poteto-mode/playbooks/orchestrate.md'],
      ['thermos', 'skills/thermos/SKILL.md'],
      ['opencode-workflow', 'skills/factory-plan/SKILL.md'],
      ['opencode-workflow', 'skills/real-world-testing/SKILL.md'],
    ]) assert.equal(readFileSync(join(destination, resource), 'utf8'), read(`${bundle}/${resource}`))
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
  let checked = 0
  for (const dir of dirs) {
    for (const file of readdirSync(new URL(dir, root)).filter((name) => name.endsWith('.md'))) {
      const text = read(`${dir}${file}`)
      if (!/^mode: subagent$/m.test(frontmatter(text))) continue
      let effect = 'allow'
      for (const rule of permissionRules(text)) if ((rule.action === 'subagent' || rule.action === '*') && rule.resource === '*') effect = rule.effect
      assert.equal(effect, 'deny', `${dir}${file} must deny the subagent action`)
      checked++
    }
  }
  assert.ok(checked >= 10, `checked ${checked} subagents`)
})

// The headless phase agents' profiles, evaluated the way OpenCode does: the last matching rule wins, `*` matches any
// text, and nothing matching means ask (treated here as not allowed).
test('each factory-run phase agent allows only what its phase needs', () => {
  const expect = (agent, cases) => {
    const rules = permissionRules(agentText('opencode-workflow', agent))
    for (const [action, resource, wanted] of cases) assert.equal(permission(rules, action, resource), wanted, `${agent} ${action} ${resource}`)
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
    ['factory_report_outcome', 'planning:rest', 'allow'], ['shell', 'npm test', 'deny'], ['skill', 'factory-repro', 'deny'],
  ])
  expect('factory-run-building', [
    ['edit', 'src/cart.ts', 'allow'], ['edit', 'factory.json', 'deny'], ['edit', '.env', 'deny'], ['edit', '.opencode/agents/x.md', 'deny'],
    ['edit', '.git/factory/approvals.json', 'deny'], ['edit', '.factory/plans/app-a1.md', 'deny'], ['shell', 'npm test', 'allow'], ['factory-repro', 'start', 'allow'], ['factory-fix', 'start', 'allow'],
    ['factory_report_outcome', 'building:review', 'allow'], ['factory_record_review_verdict', 'review:approve', 'deny'],
  ])
  expect('factory-run-review', [
    ['edit', 'src/cart.ts', 'deny'], ['edit', '.git/factory/approvals.json', 'deny'], ['shell', 'npm test', 'deny'], ['shell', 'git diff --stat', 'allow'], ['shell', 'git diff --output=x', 'deny'],
    ['factory_record_review_verdict', 'review:approve', 'allow'], ['factory_report_outcome', 'review:replan', 'allow'], ['factory_report_outcome', 'building:review', 'deny'],
    ['skill', 'thermos', 'deny'], ['shell', 'bd show app-a1 --json', 'deny'],
  ])
  for (const agent of ['factory-run-planning', 'factory-run-building', 'factory-run-review']) expect(agent, [
    ['read', 'openspec/changes/add-cart/specs/cart/spec.md', 'allow'],
  ])
})
