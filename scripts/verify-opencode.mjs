import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runTests } from './run-tests.mjs'

const repositoryRoot = dirname(dirname(fileURLToPath(import.meta.url)))

const expectedAgents = {
  pstack: ['research', 'worker', 'expert', 'ci-watcher'],
  thermos: ['thermos-quality', 'thermos-review'],
  'opencode-workflow': [
    'code',
    'deep',
    'pure',
    'review',
    'factory',
    'factory-triage',
    'factory-run-triage',
    'factory-run-planning',
    'factory-run-building',
    'factory-run-review',
  ],
}

const deletedAssets = [
  'pstack/opencode/command/setup-pstack.md',
  'pstack/skills/setup-pstack',
  'opencode-workflow/plane-client.js',
  '.claude-plugin/marketplace.json',
  'cursor-team-kit/.claude-plugin/plugin.json',
  'cursor-team-kit/README.md',
  'cursor-team-kit/LICENSE',
  'opencode-workflow/.claude-plugin/plugin.json',
  'pstack/.claude-plugin/plugin.json',
  'thermos/.claude-plugin/plugin.json',
  'scripts/install-claude.ps1',
  'scripts/install-claude.sh',
  'scripts/install-opencode.ps1',
  'scripts/install-opencode.sh',
  'scripts/merge-opencode-json.py',
  'scripts/check-opencode-install-parity.ps1',
  'scripts/verify-claude.ps1',
  'scripts/verify-claude.sh',
  'cursor-team-kit/agents/ci-watcher.md',
  'pstack/agents/coding-agent.md',
  'pstack/agents/review-agent.md',
  'pstack/agents/poteto-mode.md',
  'pstack/agents/poteto-agent.md',
  'pstack/agents/comment-sicko.md',
  'thermos/agents/thermo-nuclear-code-quality-review-subagent.md',
  'thermos/agents/thermo-nuclear-review-subagent.md',
  'opencode-workflow/opencode/agent/fox.md',
  'opencode-workflow/opencode/agent/hawk.md',
  'opencode-workflow/opencode/agent/wolf.md',
  'opencode-workflow/opencode/command/rigor.md',
  'pstack/opencode/agent/playbook.md',
  'pstack/opencode/agent/comments.md',
  'opencode-workflow/opencode/agent/learn.md',
  'opencode-workflow/opencode/command/learn.md',
  'opencode-workflow/opencode/command/poteto-mode.md',
  'opencode-workflow/skills/continual-learning/SKILL.md',
  'pstack/skills/poteto-mode/SKILL.md',
]

const legacyHostPatterns = [
  /\bClaude Code\b/i,
  /\bclaude\s+mcp\s+list\b/i,
  /(?:~|\$HOME)?\/\.claude(?:\/|\\)/i,
  /\b(?:install|verify)-claude\b/i,
  /\bquick-install-all-plugins\b/i,
]

const errors = []

function walkFiles(root, suffix = '') {
  if (!existsSync(root)) {
    return []
  }
  const files = []
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const path = join(root, entry.name)
    if (entry.isDirectory()) {
      files.push(...walkFiles(path, suffix))
    } else if (entry.isFile() && (!suffix || entry.name.endsWith(suffix))) {
      files.push(path)
    }
  }
  return files
}

function posixPath(path) {
  return relative(repositoryRoot, path).split('\\').join('/')
}

function getFrontmatter(path) {
  const lines = readFileSync(path, 'utf8').split(/\r?\n/)
  if (lines.length < 3 || lines[0] !== '---') {
    errors.push(`${path} is missing opening OpenCode frontmatter`)
    return {}
  }
  const end = lines.indexOf('---', 1)
  if (end < 0) {
    errors.push(`${path} is missing closing OpenCode frontmatter`)
    return {}
  }
  const values = {}
  for (const line of lines.slice(1, end)) {
    if (/^permission\s*:/.test(line)) {
      errors.push(`${path} uses legacy permission: frontmatter instead of V2 permissions:`)
    }
    const match = line.match(/^([A-Za-z][A-Za-z0-9_-]*):\s*(.+)$/)
    if (match) {
      values[match[1]] = match[2].trim()
    }
  }
  return values
}

function getAgentPermissions(path) {
  const lines = readFileSync(path, 'utf8').split(/\r?\n/)
  const end = lines.indexOf('---', 1)
  const start = lines.indexOf('permissions:', 1)
  if (start < 0 || end < 0 || start >= end) {
    errors.push(`${path} is missing V2 permissions: frontmatter`)
    return []
  }
  const rules = []
  for (let index = start + 1; index < end && lines[index].startsWith('  '); index += 3) {
    const action = lines[index]?.match(/^  - action: ([a-z_*]+)$/)?.[1]
    const resource = lines[index + 1]?.match(/^    resource: (?:"([^"]+)"|([^\s].*))$/)
    const effect = lines[index + 2]?.match(/^    effect: (allow|ask|deny)$/)?.[1]
    if (!action || !resource || !effect) {
      errors.push(`${path} has an invalid V2 permission rule near line ${index + 1}`)
      return []
    }
    rules.push({ action, resource: resource[1] ?? resource[2], effect })
  }
  if (rules.length === 0) {
    errors.push(`${path} has no V2 permission rules`)
  }
  return rules
}

function permissionEffect(rules, action, resource) {
  // V2 starts with an allow-all rule; later matching rules override earlier ones.
  let effect = 'allow'
  for (const rule of rules) {
    const matches = (pattern, value) => {
      const glob = pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\\\*/g, '.*').replace(/\\\?/g, '.')
      return new RegExp(`^${glob}$`).test(value) || (action === 'shell' && pattern.endsWith(' *') && value === pattern.slice(0, -2))
    }
    if (matches(rule.action, action) && matches(rule.resource, resource)) {
      effect = rule.effect
    }
  }
  return effect
}

for (const [plugin, requiredAgents] of Object.entries(expectedAgents)) {
  const pluginRoot = join(repositoryRoot, plugin)
  const skillsRoot = join(pluginRoot, 'skills')
  const agentsRoot = join(pluginRoot, 'opencode', 'agent')

  if (!existsSync(skillsRoot) || !statSync(skillsRoot).isDirectory()) {
    errors.push(`${plugin} is missing skills/`)
    continue
  }

  for (const skillFile of walkFiles(skillsRoot).filter((path) => path.endsWith('SKILL.md'))) {
    const frontmatter = getFrontmatter(skillFile)
    const name = frontmatter.name
    const description = frontmatter.description
    const directoryName = skillFile.split(/[/\\]/).at(-2)
    if (!name || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name)) {
      errors.push(`${skillFile} has an invalid OpenCode skill name`)
    }
    if (name !== directoryName) {
      errors.push(`${skillFile} has a name that does not match its directory`)
    }
    if (!description) {
      errors.push(`${skillFile} has no description`)
    }
  }

  if (existsSync(agentsRoot) && statSync(agentsRoot).isDirectory()) {
    const agentFiles = readdirSync(agentsRoot).filter((name) => name.endsWith('.md'))
    const agentNames = agentFiles.map((name) => name.replace(/\.md$/i, ''))
    for (const requiredAgent of requiredAgents) {
      if (!agentNames.includes(requiredAgent)) {
        errors.push(`${plugin} is missing OpenCode agent ${requiredAgent}`)
      }
    }
    for (const agentFile of agentFiles) {
      const path = join(agentsRoot, agentFile)
      const frontmatter = getFrontmatter(path)
      if (!frontmatter.description) {
        errors.push(`${path} has no OpenCode agent description`)
      }
      // Factory is the one visible primary agent. The factory-run-<phase> agents are primary so `opencode run --agent`
      // can start them, and hidden so nobody picks them by hand.
      const phaseAgent = plugin === 'opencode-workflow' && /^factory-run-(triage|planning|building|review)\.md$/.test(agentFile)
      const expectedMode = plugin === 'opencode-workflow' && (agentFile === 'factory.md' || phaseAgent) ? 'primary' : 'subagent'
      if (frontmatter.mode !== expectedMode) {
        errors.push(`${path} must use mode: ${expectedMode}; Factory and the hidden factory-run-<phase> agents are the only primary agents in the bundled Markdown definitions.`)
      }
      if (phaseAgent && String(frontmatter.hidden) !== 'true') errors.push(`${path} must set hidden: true; phase agents run only under factory run.`)
      if ((plugin === 'opencode-workflow' && agentFile === 'review.md') ||
          (plugin === 'pstack' && agentFile === 'research.md')) {
        const rules = getAgentPermissions(path)
        const expected = [
          ['read', 'README.md', 'allow'],
          ['shell', 'git status', 'allow'],
          ['shell', 'git status --short', 'allow'],
          ['shell', 'git status --short --branch', 'allow'],
          ['shell', 'git status --porcelain=v1', 'allow'],
          ['shell', 'git diff', 'allow'],
          ['shell', 'git diff --stat', 'allow'],
          ['shell', 'git diff --name-only', 'allow'],
          ['shell', 'git diff --check', 'allow'],
          ['shell', 'git diff --cached', 'allow'],
          ['shell', 'git diff --cached --stat', 'allow'],
          ['edit', 'README.md', 'deny'],
          ['shell', 'git status && touch changed.txt', 'deny'],
          ['shell', 'git diff --output=changed.txt', 'deny'],
          ['shell', 'git diff --check && touch changed.txt', 'deny'],
          ['shell', 'git log --format=%H', 'deny'],
          ['shell', 'rm -rf src', 'deny'],
        ]
        if (agentFile === 'research.md') {
          expected.push(['subagent', 'explore', 'deny'])
          expected.push(['shell', 'git log', 'allow'])
          expected.push(['shell', 'git log -1 --oneline', 'allow'])
          expected.push(['shell', 'node skills/architect/scripts/fetch-sources.mjs https://example.com', 'allow'])
          expected.push(['shell', 'curl https://example.com', 'deny'])
          expected.push(['shell', 'node /home/u/.config/opencode/skills/architect/scripts/fetch-sources.mjs https://example.com', 'allow'])
          expected.push(['shell', 'node.exe C:\\Users\\u\\.config\\opencode\\skills\\architect\\scripts\\fetch-sources.mjs https://example.com', 'allow'])
          expected.push(['shell', "node -e 'require(\"fs\").rmSync(\"src\")' skills/architect/scripts/fetch-sources.mjs x", 'deny'])
          expected.push(['shell', 'node /tmp/evil.js skills/architect/scripts/fetch-sources.mjs x', 'deny'])
          expected.push(['shell', 'node --require /tmp/evil.js skills/architect/scripts/fetch-sources.mjs x', 'deny'])
          expected.push(['shell', 'node evil/fetch-sources.mjs https://example.com', 'deny'])
          expected.push(['shell', 'node skills/architect/scripts/fetch-sources.mjs https://example.com; rm -rf src', 'deny'])
          expected.push(['shell', 'node skills/architect/scripts/fetch-sources.mjs https://example.com && rm -rf src', 'deny'])
          expected.push(['shell', 'node skills/architect/scripts/fetch-sources.mjs $(rm -rf src)', 'deny'])
          expected.push(['shell', 'node skills/architect/scripts/fetch-sources.mjs https://example.com > src/index.js', 'deny'])
        } else {
          expected.push(['shell', 'git diff main -- src/index.ts', 'allow'])
          expected.push(['shell', 'git show main:src/index.ts', 'allow'])
          expected.push(['shell', 'git show main', 'deny'])
          expected.push(['shell', 'git diff main > changed.txt', 'deny'])
          expected.push(['shell', 'git diff main | tee changed.txt', 'deny'])
          expected.push(['shell', 'git diff <(touch changed.txt) README.md', 'deny'])
          expected.push(['subagent', 'worker', 'deny'])
          expected.push(['subagent', 'code', 'deny'])
          expected.push(['subagent', 'thermos-review', 'deny'])
          expected.push(['subagent', 'thermos-quality', 'deny'])
        }
        for (const [action, resource, effect] of expected) {
          if (permissionEffect(rules, action, resource) !== effect) {
            errors.push(`${path} must ${effect} ${action} on ${resource}`)
          }
        }
      }
      if (plugin === 'thermos') {
        const rules = getAgentPermissions(path)
        for (const [action, resource, effect] of [
          ['edit', 'README.md', 'deny'],
          ['subagent', 'thermos-review', 'deny'],
          ['shell', 'git diff', 'allow'],
          ['shell', 'git diff main...HEAD', 'allow'],
          ['shell', 'git status --short', 'allow'],
          ['shell', 'gh pr view 1 --comments', 'allow'],
          ['shell', 'git diff --output=changed.txt', 'deny'],
          ['shell', 'git diff && touch changed.txt', 'deny'],
          ['shell', 'git log > changed.txt', 'deny'],
          ['shell', 'git diff <(touch changed.txt) README.md', 'deny'],
          ['shell', 'rm -rf src', 'deny'],
        ]) {
          if (permissionEffect(rules, action, resource) !== effect) {
            errors.push(`${path} must ${effect} ${action} on ${resource}`)
          }
        }
        if (/### Changed file contents/.test(readFileSync(path, 'utf8'))) {
          errors.push(`${path} must read the diff itself, not require the parent to paste file contents`)
        }
      }
    }
  } else if (requiredAgents.length > 0) {
    errors.push(`${plugin} is missing opencode/agent/`)
  }

  const commandsRoot = join(pluginRoot, 'opencode', 'command')
  if (existsSync(commandsRoot) && statSync(commandsRoot).isDirectory()) {
    for (const commandFile of readdirSync(commandsRoot).filter((name) => name.endsWith('.md'))) {
      const path = join(commandsRoot, commandFile)
      const frontmatter = getFrontmatter(path)
      if (!frontmatter.description) {
        errors.push(`${path} has no OpenCode command description`)
      }
    }
  }
}

const workflowRoot = join(repositoryRoot, 'opencode-workflow')
if (!existsSync(join(workflowRoot, 'WORKFLOW.md'))) {
  errors.push('opencode-workflow is missing WORKFLOW.md')
}
const templatePath = join(workflowRoot, 'opencode.json.template')
if (!existsSync(templatePath)) {
  errors.push('opencode-workflow is missing opencode.json.template')
} else {
  try {
    const template = JSON.parse(readFileSync(templatePath, 'utf8'))
    if (template.default_agent !== 'factory') errors.push('The workflow template must default to factory.')
  } catch (error) {
    errors.push(`opencode-workflow opencode.json.template is not valid JSON: ${error}`)
  }
}

const workflowText = readFileSync(join(workflowRoot, 'WORKFLOW.md'), 'utf8')
const workflowLines = workflowText.replace(/\n$/, '').split(/\r?\n/).length
if (workflowLines > 73) {
  errors.push(`WORKFLOW.md is ${workflowLines} lines. Keep it at or under 73. Put new guidance in a skill or script.`)
}
if (!workflowText.includes('Run `/architect`')) {
  errors.push('WORKFLOW.md is missing the /architect gate for a new project, package, or top-level module')
}
const architectCommand = join(workflowRoot, 'opencode', 'command', 'architect.md')
if (!existsSync(architectCommand)) {
  errors.push('opencode-workflow is missing opencode/command/architect.md')
} else if (!readFileSync(architectCommand, 'utf8').includes('Load the `architect` skill')) {
  errors.push('architect command does not load the architect skill')
}

for (const [command, agent] of [['deep', 'factory'], ['review', 'review'], ['thermos', 'factory']]) {
  const path = join(workflowRoot, 'opencode', 'command', `${command}.md`)
  if (!existsSync(path) || getFrontmatter(path).agent !== agent) {
    errors.push(`/${command} must target ${agent}.`)
  }
}

const setupCommand = join(repositoryRoot, 'pstack', 'opencode', 'command', 'setup-factory.md')
if (!existsSync(setupCommand) || !readFileSync(setupCommand, 'utf8').includes('Load the `setup-factory` skill')) {
  errors.push('Missing /setup-factory command or its skill reference.')
}
if (!existsSync(join(repositoryRoot, 'pstack', 'skills', 'setup-factory', 'SKILL.md'))) {
  errors.push('Missing setup-factory skill.')
}

for (const relativePath of deletedAssets) {
  if (existsSync(join(repositoryRoot, relativePath))) {
    errors.push(`Retired asset is present: ${relativePath}`)
  }
}

const supportedFiles = [
  'README.md',
  'opencode-workflow/README.md',
  'pstack/README.md',
  'thermos/README.md',
  ...walkFiles(join(repositoryRoot, 'pstack', 'docs'), '.md').map(posixPath),
  ...['opencode-workflow', 'pstack', 'thermos'].flatMap((plugin) =>
    ['skills', 'opencode'].flatMap((folder) => walkFiles(join(repositoryRoot, plugin, folder), '.md').map(posixPath)),
  ),
]

for (const relativePath of new Set(supportedFiles)) {
  const path = join(repositoryRoot, relativePath)
  if (!existsSync(path)) {
    continue
  }
  const content = readFileSync(path, 'utf8')
  for (const pattern of legacyHostPatterns) {
    if (pattern.test(content)) {
      errors.push(`Actionable legacy-host reference in ${relativePath} matches '${pattern}'.`)
    }
  }
}

const focused = process.argv[2] === '--focused'
if (runTests(focused ? process.argv.slice(3) : undefined) !== 0) {
  errors.push('OpenCode plugin install tests failed')
}

if (errors.length > 0) {
  for (const error of errors) {
    console.error(error)
  }
  process.exit(1)
}

console.log(`Validated OpenCode skill and agent assets for ${Object.keys(expectedAgents).join(', ')}.`)
