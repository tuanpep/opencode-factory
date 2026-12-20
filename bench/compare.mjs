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

/** A hash of every scenario.json, so a changed case set invalidates old baselines. */
export function caseSetHash(scenariosDir = join(here, 'scenarios')) {
  const hash = createHash('sha256')
  for (const name of readdirSync(scenariosDir).sort()) {
    const file = join(scenariosDir, name, 'scenario.json')
    if (existsSync(file)) hash.update(`${name}\n${readFileSync(file, 'utf8').replace(/\r\n/g, '\n')}\n`)
  }
  return hash.digest('hex').slice(0, 16)
}

/** The score of a set of run reports: the share of runs whose checks all passed. */
export function scoreOf(reports) {
  if (!reports.length) return { score: 0, passed: 0, total: 0 }
  const passed = reports.filter((report) => report.passed).length
  return { score: passed / reports.length, passed, total: reports.length }
}

/**
 * Decide. `results` is results.json, `baseline` is the parsed baseline file or undefined.
 * Returns { status: 'pass' | 'fail' | 'over-budget' | 'no-baseline', message, candidate? }.
 */
export function compare(results, baseline, { tolerance = DEFAULT_TOLERANCE, now = new Date() } = {}) {
  if (results.overBudget) return { status: 'over-budget', message: `Over budget: ${results.overBudget}.` }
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
    `| ${results.model} | ${results.score.toFixed(2)} | ${results.passed}/${results.total} | ${results.tokens} | ${results.costUsd ? `$${results.costUsd.toFixed(4)}` : 'not reported'} | ${results.overBudget ? 'over' : 'ok'} | ${verdict.status} |`,
    '',
    verdict.message,
  ]
  if (results.runs?.length) {
    lines.push('', '| Scenario | Agent | Passed |', '|---|---|---|')
    for (const run of results.runs) lines.push(`| ${run.scenario} | ${run.agent} | ${run.passed ? 'yes' : '**no**'} |`)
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
