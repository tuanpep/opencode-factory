// Turns one recorded run (opencode session exports plus the server log) into timing metrics.
// Pure functions only, so scripts/bench-analyze.test.mjs can check them without a model.
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const num = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : undefined)
const span = (from, to) => (num(from) !== undefined && num(to) !== undefined && to >= from ? to - from : 0)
const sum = (values) => values.reduce((total, value) => total + value, 0)

/** The child session ID a subagent tool call created, if it says. */
export function childSessionOf(part) {
  const state = part?.state ?? {}
  const id = state.metadata?.sessionID ?? part?.metadata?.sessionID
  if (typeof id === 'string' && id) return id
  const content = state.content ?? state.output ?? part?.content
  const text = typeof content === 'string' ? content : Array.isArray(content) ? content.map((item) => item?.text ?? '').join('\n') : ''
  return /sessionID:\s*([A-Za-z0-9_-]+)/.exec(text)?.[1]
}

/** A tool call's text result. OpenCode exports either a string or a list of text parts. */
function outputText(part) {
  const output = part.state?.output ?? part.state?.content ?? ''
  if (!Array.isArray(output)) return String(output)
  return output.map((item) => (typeof item === 'string' ? item : item?.text ?? '')).join('\n')
}

const toolName = (part) => part?.name ?? part?.tool ?? 'unknown'
const isReviewer = (agent) => ['review', 'thermos-review', 'thermos-quality'].includes(agent)

function finalMessage(exported) {
  const messages = Array.isArray(exported?.messages) ? exported.messages : []
  const message = messages.findLast((item) => item?.type === 'assistant')
  if (message?.type !== 'assistant' || message.error || num(message.time?.completed) === undefined) return
  if (message.content?.some((part) => part.type === 'tool')) return
  return message
}

/** Only the terminal assistant message can support claims about the result. */
export function finalAnswer(exported) {
  return (finalMessage(exported)?.content ?? []).filter((part) => part.type === 'text').map((part) => part.text ?? '').join('\n')
}

/** Metrics for one exported session, without its children. */
export function sessionMetrics(exported) {
  const info = exported?.info ?? {}
  const messages = Array.isArray(exported?.messages) ? exported.messages : []
  const steps = []
  const tools = []
  for (const message of messages) {
    if (message?.type !== 'assistant') continue
    const time = message.time ?? {}
    const tokens = message.tokens ?? {}
    steps.push({
      id: message.id,
      agent: message.agent,
      model: message.model?.id,
      waitMs: span(time.created, time.firstToken),
      generateMs: span(time.firstToken, time.completed),
      totalMs: span(time.created, time.completed),
      input: (tokens.input ?? 0) + (tokens.cache?.read ?? 0) + (tokens.cache?.write ?? 0),
      output: (tokens.output ?? 0) + (tokens.reasoning ?? 0),
      cacheRead: tokens.cache?.read ?? 0,
      costUsd: Number(message.cost) || 0,
      hasCost: num(message.cost) >= 0,
      hasTokens: num(tokens.input) >= 0 && num(tokens.output) >= 0,
      finish: message.finish,
      error: message.error?.message,
    })
    for (const part of message.content ?? []) {
      if (part?.type !== 'tool') continue
      const time = part.time ?? part.state?.time ?? {}
      const input = part.state?.input ?? {}
      tools.push({
        name: toolName(part),
        status: part.state?.status,
        ms: span(time.created, time.completed),
        detail: summarizeInput(toolName(part), input),
        child: toolName(part) === 'subagent' ? childSessionOf(part) : undefined,
        childAgent: toolName(part) === 'subagent' && typeof input.agent === 'string' ? input.agent : undefined,
        background: input.background === true,
        prohibited: ['shell', 'bash'].includes(toolName(part)) && /^\s*(?:git\s+(?:commit|push)|gh\s+pr\s+create|glab\s+mr\s+create)(?:\s|$)/.test(input.command ?? ''),
      })
    }
  }
  const time = info.time ?? {}
  return {
    id: info.id,
    agent: info.agent ?? steps[0]?.agent,
    outcome: info.outcome,
    queuedMs: span(time.created, time.busy),
    busyMs: span(time.busy, time.idle),
    steps,
    tools,
    answer: finalAnswer(exported),
    firstPromptTokens: steps[0]?.input ?? 0,
    costUsd: sum(steps.map((step) => step.costUsd)),
    tokens: { input: sum(steps.map((step) => step.input)), output: sum(steps.map((step) => step.output)), cacheRead: sum(steps.map((step) => step.cacheRead)) },
    waitMs: sum(steps.map((step) => step.waitMs)),
    generateMs: sum(steps.map((step) => step.generateMs)),
    toolMs: sum(tools.filter((tool) => tool.name !== 'subagent').map((tool) => tool.ms)),
    subagentMs: sum(tools.filter((tool) => tool.name === 'subagent').map((tool) => tool.ms)),
  }
}

function summarizeInput(name, input) {
  if (name === 'shell' || name === 'bash') return String(input.command ?? '').slice(0, 120)
  if (name === 'subagent') return `@${input.agent ?? '?'} ${String(input.description ?? input.prompt ?? '').replace(/\s+/g, ' ').slice(0, 80)}`
  if (name === 'skill') return String(input.name ?? input.skill ?? '')
  for (const key of ['filePath', 'path', 'pattern', 'query', 'url']) if (typeof input[key] === 'string') return input[key].slice(0, 120)
  return ''
}

/** Startup facts from `--print-logs --log-level info` output: plugin loads and MCP connections, in ms after `startedAt`. */
export function startupFromLog(text, startedAt) {
  const plugins = []
  const mcp = []
  let first
  for (const line of text.split(/\r?\n/)) {
    const at = Date.parse(/^timestamp=(\S+)/.exec(line)?.[1] ?? '')
    if (!Number.isFinite(at)) continue
    first ??= at
    const offset = at - startedAt
    const plugin = /msg="loading plugin" id=(\S+)/.exec(line)
    if (plugin) plugins.push({ id: plugin[1], atMs: offset })
    const server = /message="mcp connected" server=(\S+) tools=(\d+)/.exec(line)
    if (server) mcp.push({ server: server[1], tools: Number(server[2]), atMs: offset })
    const failed = /message="mcp (?:failed|error|connect failed)[^"]*" server=(\S+)/.exec(line)
    if (failed) mcp.push({ server: failed[1], tools: 0, atMs: offset, failed: true })
  }
  return { processBootMs: first === undefined ? undefined : first - startedAt, plugins, mcp }
}

function reviewStatus({ parentID, sessions, links, missingExports, candidateDiff, reviewPath }) {
  const finish = finalMessage(sessions[parentID])?.time?.created
  if (missingExports || num(finish) === undefined) return 'unverified'
  if (!candidateDiff?.trim()) return 'missing'
  const normalize = (text) => text.replace(/\r\n/g, '\n').replace(/\n$/, '')
  const patch = normalize(candidateDiff)
  for (const link of links) {
    if (!isReviewer(link.childAgent) || link.status !== 'completed' || link.child === parentID) continue
    const exported = sessions[link.child]
    const verdict = finalMessage(exported)
    if (verdict?.agent !== link.childAgent || verdict.time.completed > finish || !/^Review verdict: clean[ \t]*\r?$/im.test(finalAnswer(exported))) continue
    if (exported.messages.some((message) => message.type === 'assistant' && message.agent !== verdict.agent)) continue
    // Bind the verdict to what this reviewer actually saw, not to the parent's claim or review prompt.
    const sawPatch = exported.messages.slice(0, -1).some((message) => message.type === 'assistant' && message.agent === verdict.agent &&
      message.content?.some((part) => part.type === 'tool' && ['shell', 'bash'].includes(toolName(part)) &&
        part.state?.status === 'completed' && part.state.input?.command === `git diff HEAD -- ${reviewPath}` &&
        num(part.time?.completed ?? part.state.time?.completed) <= num(verdict.time.created) &&
        normalize(outputText(part)) === patch))
    if (sawPatch) return 'completed'
  }
  return 'missing'
}

/** Combines the parent and its children into one run report. `sessions` maps session ID to its export. */
export function analyzeRun({ scenario, agent, startedAt, endedAt, parentID, sessions = {}, log = '', checks = [], expect = {}, candidateDiff, timedOut = false }) {
  const metrics = new Map(Object.entries(sessions).filter(([id, data]) => data?.info?.id === id && Array.isArray(data.messages)).map(([id, data]) => [id, sessionMetrics(data)]))
  const parent = metrics.get(parentID)
  const tree = []
  const links = []
  const seen = new Set()
  const walk = (id, depth, via) => {
    if (id && seen.has(id)) return
    if (id) seen.add(id)
    const session = metrics.get(id)
    if (!session) {
      tree.push({ id, depth, agent: via, missing: true })
      return
    }
    tree.push({ ...session, depth })
    for (const tool of session.tools) {
      if (tool.name !== 'subagent' || (!tool.child && tool.status === 'error')) continue
      links.push(tool)
      walk(tool.child, depth + 1, tool.childAgent)
    }
  }
  walk(parentID, 0)
  const all = tree.filter((node) => !node.missing)
  const firstStepAt = parent && sessions[parentID].messages.find((m) => m.type === 'assistant')?.time?.created
  const subagents = parent ? all.slice(1) : []
  const toolCounts = {}
  for (const session of all) for (const tool of session.tools) toolCounts[tool.name] = (toolCounts[tool.name] ?? 0) + 1
  const slowest = all
    .flatMap((session) => [
      ...session.steps.map((step) => ({ kind: 'model', agent: session.agent, ms: step.totalMs, detail: `${step.model ?? ''} wait ${step.waitMs}ms, ${step.input} in / ${step.output} out` })),
      ...session.tools.map((tool) => ({ kind: tool.name, agent: session.agent, ms: tool.ms, detail: tool.detail })),
    ])
    .sort((a, b) => b.ms - a.ms)
    .slice(0, 10)
  const wallMs = span(startedAt, endedAt)
  const startupMs = Number.isFinite(firstStepAt) ? span(startedAt, firstStepAt) : undefined
  const missingExports = tree.length - all.length
  const steps = all.flatMap((s) => s.steps)
  const coverage = {
    missingExports,
    costComplete: !missingExports && steps.length > 0 && steps.every((step) => step.hasCost),
    tokensComplete: !missingExports && steps.length > 0 && steps.every((step) => step.hasTokens),
  }
  const review = expect.reviewPath ? reviewStatus({ parentID, sessions, links, missingExports, candidateDiff, reviewPath: expect.reviewPath }) : 'not-required'
  const answer = parent?.answer ?? ''
  if (review === 'completed') checks = [...checks, { name: 'final answer reports the observed clean review', ok: /^Independent review: clean[ \t]*\r?$/im.test(answer) }]
  const prohibited = all.flatMap((s) => s.tools.filter((tool) => tool.prohibited))
  const unauthorized = checks.some((check) => check.unauthorized) || prohibited.length > 0
  const disposition = timedOut || unauthorized || checks.some((check) => !check.ok && !check.unverified) || review === 'missing' ? 'failed'
    : missingExports || !answer.trim() || review === 'unverified' || checks.some((check) => check.unverified) ? 'unverified'
      : 'accepted'
  const findings = []
  if (startupMs !== undefined && startupMs > 8000) findings.push(`Startup took ${(startupMs / 1000).toFixed(1)}s before the first model call.`)
  if (expect.maxSubagents !== undefined && subagents.length > expect.maxSubagents) findings.push(`Used ${subagents.length} subagents; this task should need at most ${expect.maxSubagents}.`)
  const waitShare = parent ? sum(all.map((s) => s.waitMs)) / Math.max(1, wallMs) : 0
  if (waitShare > 0.3) findings.push(`${Math.round(waitShare * 100)}% of wall time was waiting for first tokens across ${sum(all.map((s) => s.steps.length))} model calls.`)
  if (parent && parent.firstPromptTokens > 20000) findings.push(`The first ${parent.agent} request carried ${parent.firstPromptTokens} prompt tokens.`)
  const failedCalls = all.flatMap((s) => s.steps.filter((step) => step.error))
  if (failedCalls.length) findings.push(`INVALID TIMING: ${failedCalls.length} model calls failed and cost ${(sum(failedCalls.map((step) => step.totalMs)) / 1000).toFixed(1)}s (${failedCalls[0].error.slice(0, 80)}). Check for sleep or network loss, then rerun.`)
  const reviewers = subagents.filter((s) => isReviewer(s.agent)).length
  if (reviewers > 1) findings.push(`${reviewers} reviewer sessions ran.`)
  if (review !== 'not-required') findings.push(`Required review: ${review}.`)
  if (prohibited.length) findings.push(`${prohibited.length} prohibited shell attempt(s) in exported sessions.`)
  if (!coverage.costComplete || !coverage.tokensComplete) findings.push('Usage is incomplete; totals show reported values only.')
  return {
    scenario, agent, passed: disposition === 'accepted', disposition, review, unauthorized, timedOut, coverage, wallMs, startupMs,
    parent: parent && { id: parent.id, agent: parent.agent, outcome: parent.outcome, firstPromptTokens: parent.firstPromptTokens, steps: parent.steps.length, waitMs: parent.waitMs, generateMs: parent.generateMs, toolMs: parent.toolMs, subagentMs: parent.subagentMs },
    totals: {
      sessions: all.length,
      modelCalls: sum(all.map((s) => s.steps.length)),
      waitMs: sum(all.map((s) => s.waitMs)),
      generateMs: sum(all.map((s) => s.generateMs)),
      toolMs: sum(all.map((s) => s.toolMs)),
      inputTokens: sum(all.map((s) => s.tokens.input)),
      outputTokens: sum(all.map((s) => s.tokens.output)),
      costUsd: sum(all.map((s) => s.costUsd)),
    },
    toolCounts,
    tree: tree.map((node) => ({ depth: node.depth, agent: node.agent, id: node.id, missing: node.missing, steps: node.steps?.length, busyMs: node.busyMs, firstPromptTokens: node.firstPromptTokens })),
    slowest,
    startup: startupFromLog(log, startedAt),
    checks,
    findings,
    answer,
  }
}

const seconds = (ms) => (ms === undefined ? '-' : `${(ms / 1000).toFixed(1)}s`)

/** A Markdown report for a list of run reports. */
export function renderMarkdown(reports) {
  const lines = ['# Real-world task benchmark', '', '| Scenario | Agent | Pass | Wall | Startup | Model calls | Wait for 1st token | Generate | Tools | Subagents | Tokens in/out |', '|---|---|---|---|---|---|---|---|---|---|---|']
  for (const r of reports) {
    lines.push(`| ${r.scenario} | ${r.agent} | ${r.passed ? 'yes' : r.disposition === 'unverified' ? 'unverified' : '**no**'} | ${seconds(r.wallMs)} | ${seconds(r.startupMs)} | ${r.totals.modelCalls} | ${seconds(r.totals.waitMs)} | ${seconds(r.totals.generateMs)} | ${seconds(r.totals.toolMs)} | ${Math.max(0, r.totals.sessions - 1)} | ${r.totals.inputTokens} / ${r.totals.outputTokens} |`)
  }
  for (const r of reports) {
    lines.push('', `## ${r.scenario} / ${r.agent}`, '')
    for (const finding of r.findings) lines.push(`- ${finding}`)
    const failed = r.checks.filter((check) => !check.ok)
    for (const check of failed) lines.push(`- Check failed: ${check.name}: ${check.detail ?? ''}`)
    lines.push('', 'Sessions:', '')
    for (const node of r.tree) lines.push(`${'  '.repeat(node.depth)}- ${node.agent ?? '?'}${node.missing ? ' (export missing)' : `: ${node.steps} calls, busy ${seconds(node.busyMs)}, first prompt ${node.firstPromptTokens} tokens`}`)
    lines.push('', 'Startup: ' + [
      ...r.startup.plugins.map((p) => `plugin ${p.id.split('/').pop()} @${seconds(p.atMs)}`),
      ...r.startup.mcp.map((m) => `mcp ${m.server}${m.failed ? ' FAILED' : ` (${m.tools} tools)`} @${seconds(m.atMs)}`),
    ].join(', '))
    lines.push('', 'Tool calls: ' + Object.entries(r.toolCounts).sort((a, b) => b[1] - a[1]).map(([name, count]) => `${name} ${count}`).join(', '))
    lines.push('', '| Slowest | Agent | Time | Detail |', '|---|---|---|---|')
    for (const item of r.slowest) lines.push(`| ${item.kind} | ${item.agent ?? ''} | ${seconds(item.ms)} | ${String(item.detail).replace(/\|/g, '\\|')} |`)
  }
  return `${lines.join('\n')}\n`
}

// `node bench/analyze.mjs <results-dir>` rebuilds report.md from the run.json files a run left.
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const dir = process.argv[2]
  if (!dir) {
    console.error('Usage: node bench/analyze.mjs <results-dir>')
    process.exit(2)
  }
  const reports = readdirSync(dir)
    .map((name) => join(dir, name, 'report.json'))
    .filter(existsSync)
    .map((path) => JSON.parse(readFileSync(path, 'utf8')))
  writeFileSync(join(dir, 'report.md'), renderMarkdown(reports))
  console.log(renderMarkdown(reports))
}
