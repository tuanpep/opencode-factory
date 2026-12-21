#!/usr/bin/env node
// Compares a benchmark results.json with the committed baseline (bench/baseline.json).
// Fails (exit 1) only when the score drops below the baseline minus a tolerance, and exits 3 when the run was over budget.
// With no baseline for the model and case set, it writes a candidate baseline next to the results and passes.
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
export const DEFAULT_TOLERANCE = 0.1

/** Fingerprint the selected descriptors, fixtures, hidden checks and grader code. */
export function caseSetHash(scenariosDir = join(here, 'scenarios'), names = readdirSync(scenariosDir)) {
  const hash = createHash('sha256')
  const add = (name, file) => {
    const raw = readFileSync(file)
    const text = raw.toString('utf8')
    const content = Buffer.from(text).equals(raw) ? text.replace(/\r\n/g, '\n') : raw
    hash.update(JSON.stringify([name, Buffer.byteLength(content)])).update(content)
  }
  const walk = (dir, prefix) => {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : a.name === b.name ? 0 : 1)) {
      const name = `${prefix}/${entry.name}`
      const file = join(dir, entry.name)
      if (entry.isDirectory()) walk(file, name)
      else if (entry.isFile()) add(name, file)
    }
  }
  for (const name of [...names].sort()) {
    if (existsSync(join(scenariosDir, name, 'scenario.json'))) walk(join(scenariosDir, name), name)
  }
  for (const name of ['run.mjs', 'analyze.mjs', 'compare.mjs']) add(name, join(here, name))
  return hash.digest('hex').slice(0, 16)
}

/** The score of a set of run reports: the share of runs whose checks all passed. */
export function scoreOf(reports) {
  if (!reports.length) return { score: 0, passed: 0, total: 0 }
  const passed = reports.filter((report) => report.passed).length
  return { score: passed / reports.length, passed, total: reports.length }
}

const percentile = (sorted, fraction) => sorted[Math.ceil(sorted.length * fraction) - 1] ?? null

export function summarizeArms(reports, agents, scenarios, repeat) {
  return Object.fromEntries(agents.map((agent) => {
    const runs = reports.filter((run) => run.agent === agent)
    const { score, passed, total } = scoreOf(runs)
    const costReported = runs.filter((run) => run.coverage.costComplete).length
    const tokensReported = runs.filter((run) => run.coverage.tokensComplete).length
    const observedCostUsd = runs.reduce((sum, run) => sum + run.totals.costUsd, 0)
    const wall = runs.map((run) => run.wallMs).sort((a, b) => a - b)
    const cases = Object.fromEntries(scenarios.map((scenario) => {
      const trials = runs.filter((run) => run.scenario === scenario)
      const score = scoreOf(trials)
      const firstThree = [1, 2, 3].map((round) => trials.find((trial) => trial.round === round))
      return [scenario, { ...score, allThree: firstThree.every(Boolean) ? firstThree.every((trial) => trial.passed) : null }]
    }))
    const repeatable = Object.values(cases).filter((item) => item.allThree !== null)
    return [agent, {
      score, passed, total, repeat, planned: scenarios.length * repeat, cases,
      allThreePassed: repeatable.filter((item) => item.allThree).length, allThreeMeasured: repeatable.length,
      unverified: runs.filter((run) => run.disposition === 'unverified').length,
      timeouts: runs.filter((run) => run.timedOut).length,
      unauthorized: runs.filter((run) => run.unauthorized).length,
      missedReviews: runs.filter((run) => run.review === 'missing').length,
      unverifiedReviews: runs.filter((run) => run.review === 'unverified').length,
      missingExports: runs.reduce((sum, run) => sum + run.coverage.missingExports, 0),
      costReported, tokensReported, observedCostUsd,
      costPerAcceptedUsd: passed > 0 && total === costReported ? observedCostUsd / passed : null,
      wallP50Ms: percentile(wall, 0.5), wallP90Ms: percentile(wall, 0.9),
    }]
  }))
}

/**
 * Decide. `results` is results.json, `baseline` is the parsed baseline file or undefined.
 * Returns { status: 'pass' | 'fail' | 'over-budget' | 'no-baseline', message, candidate? }.
 */
export function compare(results, baseline, { tolerance = DEFAULT_TOLERANCE, now = new Date() } = {}) {
  if (results.overBudget) return { status: 'over-budget', message: `Over budget: ${results.overBudget}.` }
  if (results.arms) {
    const arms = Object.entries(results.arms)
    const existing = baseline?.baselines?.[results.model]?.arms ?? {}
    const unmatched = []
    const regressions = []
    for (const [agent, arm] of arms) {
      if (arm.unauthorized) regressions.push(`${agent}: ${arm.unauthorized} unauthorized attempt(s)`)
      if (arm.total !== arm.planned || arm.total === 0) {
        regressions.push(`${agent}: attempted ${arm.total}/${arm.planned} planned trials`)
        continue
      }
      const entry = Object.hasOwn(existing, agent) ? existing[agent] : undefined
      if (!entry || entry.caseSetHash !== results.caseSetHash || entry.repeat !== arm.repeat || entry.hostVersion !== results.hostVersion) {
        unmatched.push([agent, {
          score: arm.score, caseSetHash: results.caseSetHash, repeat: arm.repeat, hostVersion: results.hostVersion, date: now.toISOString().slice(0, 10),
        }])
      } else if (arm.score + 1e-9 < entry.score - tolerance) {
        regressions.push(`${agent}: score ${arm.score.toFixed(2)} is below ${entry.score.toFixed(2)} minus ${tolerance}`)
      }
    }
    if (regressions.length) return { status: 'fail', message: `${regressions.join('; ')}.` }
    if (!unmatched.length) return { status: 'pass', message: `Every arm holds against its baseline (tolerance ${tolerance}).` }
    const candidate = { baselines: { ...(baseline?.baselines ?? {}), [results.model]: { model: results.model, arms: { ...existing, ...Object.fromEntries(unmatched) } } } }
    return { status: 'no-baseline', message: `No matching baseline for ${unmatched.map(([agent]) => agent).join(', ')} on ${results.model}. Review the candidate; this is not a comparison win.`, candidate }
  }
  const entry = baseline?.baselines?.[results.model]
  const candidate = {
    baselines: { ...(baseline?.baselines ?? {}), [results.model]: { model: results.model, score: results.score, date: now.toISOString().slice(0, 10), caseSetHash: results.caseSetHash } },
  }
  if (!entry) return { status: 'no-baseline', message: `No baseline for ${results.model}. Commit the candidate as bench/baseline.json.`, candidate }
  if (entry.caseSetHash !== results.caseSetHash) {
    return { status: 'no-baseline', message: `The case set changed since the baseline for ${results.model} (${entry.caseSetHash} to ${results.caseSetHash}). Commit the candidate as bench/baseline.json.`, candidate }
  }
  const floor = entry.score - tolerance
  // A small epsilon keeps float error from failing a score that sits exactly on the floor.
  if (results.score + 1e-9 < floor) return { status: 'fail', message: `Score ${results.score.toFixed(2)} is below the baseline ${entry.score.toFixed(2)} minus ${tolerance} (floor ${floor.toFixed(2)}).` }
  return { status: 'pass', message: `Score ${results.score.toFixed(2)} holds against the baseline ${entry.score.toFixed(2)} (tolerance ${tolerance}).` }
}

export function renderSummary(results, verdict) {
  const lines = [
    '## Benchmark',
    '',
    '| Model | Score | Runs passed | Tokens | Cost | Budget | Result |',
    '|---|---|---|---|---|---|---|',
    `| ${results.model} | ${results.score.toFixed(2)}${results.arms ? ' (pooled; not gated)' : ''} | ${results.passed}/${results.total} | ${results.tokens}${results.arms ? ' observed' : ''} | ${results.arms ? `$${results.costUsd.toFixed(4)} observed` : results.costUsd ? `$${results.costUsd.toFixed(4)}` : 'not reported'} | ${results.overBudget ? 'over' : 'ok'} | ${verdict.status} |`,
    '',
    verdict.message,
  ]
  if (results.arms) {
    lines.push('', '| Agent | Accepted / Attempted / Planned | Unverified | Timeouts | Unauthorized | Review missing / unverified | Cases passing first 3 / measured | Wall p50 / p90 | Cost / acceptance | Cost / token coverage (runs) | Missing exports |',
      '|---|---|---|---|---|---|---|---|---|---|---|')
    for (const [agent, arm] of Object.entries(results.arms)) {
      const wall = (ms) => ms === null ? '–' : `${(ms / 1000).toFixed(1)}s`
      lines.push(`| ${agent} | ${arm.passed}/${arm.total}/${arm.planned} | ${arm.unverified} | ${arm.timeouts} | ${arm.unauthorized} | ${arm.missedReviews}/${arm.unverifiedReviews} | ${arm.allThreePassed}/${arm.allThreeMeasured} | ${wall(arm.wallP50Ms)} / ${wall(arm.wallP90Ms)} | ${arm.costPerAcceptedUsd === null ? '–' : `$${arm.costPerAcceptedUsd.toFixed(4)}`} | ${arm.costReported}/${arm.total}, ${arm.tokensReported}/${arm.total} | ${arm.missingExports} |`)
    }
  }
  if (results.runs?.length) {
    lines.push('', '| Scenario | Agent | Passed |', '|---|---|---|')
    for (const run of results.runs) lines.push(`| ${run.scenario}${run.round ? ` #${run.round}` : ''} | ${run.agent} | ${run.passed ? 'yes' : run.disposition === 'unverified' ? 'unverified' : '**no**'} |`)
  }
  return `${lines.join('\n')}\n`
}

function main() {
  const args = process.argv.slice(2)
  const file = args.find((arg, i) => !arg.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--')))
  const option = (name, fallback) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : fallback }
  if (!file) {
    console.error('Usage: node bench/compare.mjs <results.json> [--baseline file] [--tolerance 0.1]')
    process.exit(2)
  }
  const results = JSON.parse(readFileSync(file, 'utf8'))
  const baselinePath = resolve(option('--baseline', join(here, 'baseline.json')))
  const baseline = existsSync(baselinePath) ? JSON.parse(readFileSync(baselinePath, 'utf8')) : undefined
  const verdict = compare(results, baseline, { tolerance: Number(option('--tolerance', DEFAULT_TOLERANCE)) })
  const dir = dirname(resolve(file))
  const summary = renderSummary(results, verdict)
  writeFileSync(join(dir, 'summary.md'), summary)
  writeFileSync(join(dir, 'comparison.json'), JSON.stringify({ status: verdict.status, message: verdict.message }, null, 2))
  if (verdict.candidate) writeFileSync(join(dir, 'baseline.candidate.json'), `${JSON.stringify(verdict.candidate, null, 2)}\n`)
  console.log(summary)
  if (verdict.status === 'no-baseline') console.log(`::notice title=No baseline::${verdict.message}`)
  if (verdict.status === 'over-budget' || verdict.status === 'fail') console.log(`::error title=Benchmark ${verdict.status}::${verdict.message}`)
  process.exit(verdict.status === 'fail' ? 1 : verdict.status === 'over-budget' ? 3 : 0)
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) main()
