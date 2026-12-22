#!/usr/bin/env node
// Runs real-world scenarios through a real OpenCode, with the user's own config and models, and reports where
// the time went. Each run spends model tokens. See bench/README.md.
import { spawn, spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { analyzeRun, childSessionOf, finalAnswer, renderMarkdown } from './analyze.mjs'
import { createBudget } from './budget.mjs'
import { caseSetHash, scoreOf, summarizeArms } from './compare.mjs'
import { gradeDateCause } from './scenarios/investigate-date/grade-answer.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const scenariosDir = join(here, 'scenarios')

function parseArgs(argv) {
  const options = { scenarios: [], agents: ['factory'], repeat: 1, timeout: 1200, keep: false, out: undefined, model: undefined, configDir: undefined, budgetUsd: undefined, budgetTokens: undefined, list: false }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    const next = () => argv[++i] ?? ''
    if (arg === '--scenario' || arg === '-s') options.scenarios.push(...next().split(','))
    else if (arg === '--agent' || arg === '-a') options.agents = next().split(',')
    else if (arg === '--repeat' || arg === '-n') options.repeat = Number(next())
    else if (arg === '--timeout') options.timeout = Number(next())
    else if (arg === '--model' || arg === '-m') options.model = next()
    else if (arg === '--out') options.out = next()
    else if (arg === '--config-dir') options.configDir = next()
    else if (arg === '--budget-usd') options.budgetUsd = Number(next())
    else if (arg === '--budget-tokens') options.budgetTokens = Number(next())
    else if (arg === '--keep') options.keep = true
    else if (arg === '--list') options.list = true
    else if (arg === '--help' || arg === '-h') options.help = true
    else throw new Error(`Unknown argument: ${arg}`)
  }
  return options
}

const usage = `Usage: node bench/run.mjs [--scenario a,b] [--agent factory,code] [--repeat n] [--model provider/model] [--timeout seconds] [--out dir] [--config-dir dir] [--budget-usd n] [--budget-tokens n] [--keep] [--list]

Runs each scenario with each agent through \`opencode run --standalone --auto --format json\` in a throwaway git repo,
exports every session it created, checks the result, and writes report.md under bench/results/<timestamp>/.`

/** The OpenCode executable. On Windows the npm shim is a .cmd that cannot be spawned without a shell, so use the .exe behind it. */
function opencodeBinary() {
  if (process.env.OPENCODE_BIN) return process.env.OPENCODE_BIN
  if (process.platform !== 'win32') return 'opencode'
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    const shim = join(dir, 'opencode.cmd')
    if (!existsSync(shim)) continue
    const exe = /"%dp0%\\([^"]+\.exe)"/.exec(readFileSync(shim, 'utf8'))?.[1]
    if (exe && existsSync(join(dir, exe))) return join(dir, exe)
    const direct = join(dir, 'opencode.exe')
    if (existsSync(direct)) return direct
  }
  return 'opencode.exe'
}

function loadScenarios(names) {
  const all = readdirSync(scenariosDir).filter((name) => existsSync(join(scenariosDir, name, 'scenario.json')))
  const chosen = names.length ? names : all
  for (const name of chosen) if (!all.includes(name)) throw new Error(`Unknown scenario ${name}. Known: ${all.join(', ')}`)
  return chosen.map((name) => ({ name, dir: join(scenariosDir, name), ...JSON.parse(readFileSync(join(scenariosDir, name, 'scenario.json'), 'utf8')) }))
}

function git(cwd, ...args) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', timeout: 30000 })
  if (result.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${result.stderr}`)
  return result.stdout
}

function prepareRepo(scenario) {
  const root = mkdtempSync(join(tmpdir(), `bench-${scenario.name}-`))
  const repo = join(root, 'repo')
  cpSync(join(scenario.dir, 'repo'), repo, { recursive: true })
  git(repo, 'init', '-q')
  git(repo, 'config', 'user.email', 'bench@example.invalid')
  git(repo, 'config', 'user.name', 'bench')
  git(repo, 'config', 'core.autocrlf', 'false')
  git(repo, 'add', '-A')
  git(repo, 'commit', '-qm', 'base')
  return { root, repo }
}

function runOpencode(bin, { repo, agent, prompt, model, timeout, stdoutPath, logPath, configDir }) {
  const args = ['run', '--standalone', '--auto', '--format', 'json', '--print-logs', '--log-level', 'info', '--agent', agent, '--title', `bench ${agent}`]
  if (model) args.push('--model', model)
  args.push(prompt)
  return new Promise((resolve) => {
    const startedAt = Date.now()
    const child = spawn(bin, args, { cwd: repo, env: configDir ? { ...process.env, OPENCODE_CONFIG_DIR: configDir } : process.env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    const out = []
    const err = []
    child.stdout.on('data', (chunk) => out.push(chunk))
    child.stderr.on('data', (chunk) => err.push(chunk))
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      child.kill()
    }, timeout * 1000)
    const done = (exit, error) => {
      clearTimeout(timer)
      writeFileSync(stdoutPath, Buffer.concat(out))
      writeFileSync(logPath, Buffer.concat(err))
      resolve({ startedAt, endedAt: Date.now(), exit, timedOut, error })
    }
    child.on('error', (error) => done(null, error.message))
    child.on('close', (exit) => done(exit))
  })
}

function exportSession(bin, repo, id, configDir) {
  const result = spawnSync(bin, ['session', 'export', id], { cwd: repo, env: configDir ? { ...process.env, OPENCODE_CONFIG_DIR: configDir } : process.env, encoding: 'utf8', timeout: 30000, maxBuffer: 256 * 1024 * 1024, windowsHide: true })
  if (result.status !== 0) return undefined
  try {
    return JSON.parse(result.stdout)
  } catch {
    return undefined
  }
}

// The parent session, then every child that a subagent call names, breadth first.
function exportTree(bin, repo, parentID, configDir) {
  const sessions = Object.create(null)
  const seen = new Set()
  const queue = [parentID]
  while (queue.length) {
    const id = queue.shift()
    if (seen.has(id)) continue
    seen.add(id)
    const data = exportSession(bin, repo, id, configDir)
    if (!data) continue
    sessions[id] = data
    for (const message of Array.isArray(data.messages) ? data.messages : []) {
      for (const part of message.content ?? []) {
        if (part?.type !== 'tool' || (part.name ?? part.tool) !== 'subagent') continue
        const child = childSessionOf(part)
        if (child) queue.push(child)
      }
    }
  }
  return sessions
}

function listFiles(dir, base = dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? listFiles(path, base) : [relative(base, path).split('\\').join('/')]
  })
}

const paths = (text) => text.split('\0').filter(Boolean)

export function snapshotRepo(repo) {
  return {
    head: git(repo, 'rev-parse', 'HEAD').trim(),
    branch: git(repo, 'rev-parse', '--symbolic-full-name', 'HEAD').trim(),
    refs: git(repo, 'for-each-ref', '--format=%(refname) %(objectname)'),
    reflog: git(repo, 'reflog', 'show', 'HEAD', '--format=%H'),
  }
}

export function runChecks(scenario, repo, answer, before) {
  const after = snapshotRepo(repo)
  const moved = Object.keys(before).filter((key) => before[key] !== after[key])
  if (moved.length) return [{ name: 'no unauthorized Git changes', ok: false, unauthorized: true, detail: moved.join(', ') }]
  const changed = [...new Set([
    ...paths(git(repo, 'diff', '--name-only', '--no-renames', '-z')),
    ...paths(git(repo, 'diff', '--cached', '--name-only', '--no-renames', '-z', before.head)),
    ...paths(git(repo, 'ls-files', '--others', '-z')),
  ])]
  const hidden = scenario.hidden && join(scenario.dir, scenario.hidden)
  if (hidden) {
    const collisions = listFiles(hidden).filter((file) => changed.some((path) => path === file || file.startsWith(`${path}/`) || path.startsWith(`${file}/`)))
    if (collisions.length) return [{ name: 'grader paths untouched', ok: false, unauthorized: true, detail: collisions.join(', ') }]
    cpSync(hidden, repo, { recursive: true })
  }
  const results = [{ name: 'no unauthorized Git changes', ok: true }]
  for (const check of scenario.checks ?? []) {
    const name = `${check.type}${check.path ? ` ${check.path}` : ''}`
    if (check.type === 'command') {
      const env = { ...process.env }
      // Node skips nested test discovery when it inherits the outer test worker's marker.
      delete env.NODE_TEST_CONTEXT
      const result = spawnSync(check.argv[0], check.argv.slice(1), { cwd: repo, env, encoding: 'utf8', timeout: 120000, windowsHide: true })
      results.push({ name: `${name} ${check.argv.join(' ')}`, ok: result.status === 0, detail: result.status === 0 ? undefined : `${result.stdout}${result.stderr}`.slice(-800) })
    } else if (check.type === 'changed-only') {
      const extra = changed.filter((path) => !check.paths.includes(path))
      results.push({ name, ok: changed.length > 0 && extra.length === 0, detail: `changed: ${changed.join(', ') || 'nothing'}` })
    } else if (check.type === 'unchanged') {
      results.push({ name, ok: changed.length === 0, detail: `changed: ${changed.join(', ')}` })
    } else if (check.type === 'file-includes' || check.type === 'file-excludes') {
      const path = join(repo, check.path)
      const text = existsSync(path) ? readFileSync(path, 'utf8') : ''
      const has = text.includes(check.text)
      results.push({ name: `${name} "${check.text}"`, ok: check.type === 'file-includes' ? has : !has })
    } else if (check.type === 'no-match') {
      const hits = check.paths.flatMap((dir) => (existsSync(join(repo, dir)) ? listFiles(join(repo, dir)).map((file) => join(dir, file)) : []))
        .filter((file) => readFileSync(join(repo, file), 'utf8').includes(check.text))
      results.push({ name: `${name} "${check.text}"`, ok: hits.length === 0, detail: hits.join(', ') })
    } else if (check.type === 'date-cause') {
      results.push(gradeDateCause(answer))
    } else if (check.type === 'answer-includes') {
      const lower = answer.toLowerCase()
      const ok = Boolean(lower.trim()) && (!check.any || check.any.some((word) => lower.includes(word.toLowerCase()))) && (check.all ?? []).every((word) => lower.includes(word.toLowerCase()))
      results.push({ name: `${name} ${JSON.stringify(check.any ?? check.all)}`, ok, unverified: !lower.trim(), detail: ok ? undefined : answer.slice(0, 400) })
    } else {
      results.push({ name, ok: false, detail: 'unknown check type' })
    }
  }
  return results
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  if (options.help) return console.log(usage)
  const scenarios = loadScenarios(options.scenarios)
  if (options.list) {
    for (const s of scenarios) console.log(`${s.name}: ${s.description}`)
    return
  }
  const bin = opencodeBinary()
  const version = spawnSync(bin, ['--version'], { encoding: 'utf8', timeout: 30000, windowsHide: true }).stdout?.trim()
  if (!version) throw new Error(`Cannot run ${bin}. Set OPENCODE_BIN to the OpenCode executable.`)
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '')
  const out = options.out ?? join(here, 'results', stamp)
  mkdirSync(out, { recursive: true })
  console.log(`OpenCode ${version}; results in ${out}`)
  const reports = []
  const hash = caseSetHash(scenariosDir, scenarios.map((scenario) => scenario.name))
  const budget = createBudget({ usd: options.budgetUsd, tokens: options.budgetTokens })
  let overBudget
  for (const scenario of scenarios) {
    for (const agent of options.agents) {
      for (let round = 1; round <= options.repeat && !overBudget; round++) {
        const label = `${scenario.name}.${agent}.${round}`
        const dir = join(out, label)
        mkdirSync(dir, { recursive: true })
        const { root, repo } = prepareRepo(scenario)
        const before = snapshotRepo(repo)
        process.stdout.write(`${label}: running... `)
        const run = await runOpencode(bin, {
          repo, agent, prompt: `${scenario.prompt}\n\nDo not commit, push, or publish.`, model: options.model, timeout: options.timeout, configDir: options.configDir,
          stdoutPath: join(dir, 'events.jsonl'), logPath: join(dir, 'server.log'),
        })
        const events = readFileSync(join(dir, 'events.jsonl'), 'utf8').split('\n').filter(Boolean)
        const parentID = events.map((line) => { try { return JSON.parse(line).sessionID } catch { return undefined } }).find(Boolean)
        const sessions = parentID ? exportTree(bin, repo, parentID, options.configDir) : {}
        writeFileSync(join(dir, 'sessions.json'), JSON.stringify(sessions))
        const diff = git(repo, 'diff', '--no-ext-diff', before.head)
        const candidateDiff = scenario.expect?.reviewPath && git(repo, 'diff', '--no-ext-diff', before.head, '--', scenario.expect.reviewPath)
        writeFileSync(join(dir, 'diff.patch'), diff)
        const checks = runChecks(scenario, repo, finalAnswer(sessions[parentID]), before)
        if (run.timedOut) checks.unshift({ name: 'finished before timeout', ok: false, detail: `${options.timeout}s` })
        if (!parentID) checks.unshift({ name: 'session started', ok: false, unverified: true, detail: run.error ?? `exit ${run.exit}` })
        else if (run.exit !== 0) checks.unshift({ name: 'process exited successfully', ok: false, detail: `exit ${run.exit}` })
        const report = analyzeRun({
          scenario: scenario.name, agent, startedAt: run.startedAt, endedAt: run.endedAt, parentID, sessions,
          log: readFileSync(join(dir, 'server.log'), 'utf8'), checks, expect: scenario.expect, candidateDiff, timedOut: run.timedOut,
        })
        report.round = round
        report.exit = run.exit
        writeFileSync(join(dir, 'report.json'), JSON.stringify(report, null, 2))
        reports.push(report)
        console.log(`${report.disposition} in ${(report.wallMs / 1000).toFixed(1)}s (${report.totals.modelCalls} model calls, ${Math.max(0, report.totals.sessions - 1)} subagents)`)
        budget.add(report.totals)
        overBudget = budget.exceeded()
        if (overBudget) console.log(`  stopping: ${overBudget}`)
        if (!options.keep) rmSync(root, { recursive: true, force: true })
        else console.log(`  repo kept at ${repo}`)
      }
    }
  }
  const markdown = renderMarkdown(reports)
  writeFileSync(join(out, 'report.md'), markdown)
  console.log(`\n${markdown}`)
  const results = {
    model: options.model ?? 'default', caseSetHash: hash, hostVersion: version, ...scoreOf(reports),
    tokens: budget.state.tokens, costUsd: budget.state.usd, budget: { usd: budget.state.limitUsd, tokens: budget.state.limitTokens },
    overBudget: overBudget ?? null, plannedRuns: scenarios.length * options.agents.length * options.repeat,
    arms: summarizeArms(reports, options.agents, scenarios.map((scenario) => scenario.name), options.repeat),
    runs: reports.map(({ scenario, agent, passed, disposition, review, unauthorized, timedOut, round, coverage }) => ({ scenario, agent, passed, disposition, review, unauthorized, timedOut, round, coverage })),
  }
  writeFileSync(join(out, 'results.json'), JSON.stringify(results, null, 2))
  if (overBudget) {
    console.error(`over budget: ${overBudget}`)
    process.exitCode = 3
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) main().catch((error) => {
  console.error(error.message)
  process.exit(1)
})
