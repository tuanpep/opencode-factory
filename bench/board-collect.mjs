#!/usr/bin/env node
// Measures collectBoard with a simulated slow Beads show (models bd subprocess cost).
// Usage: node bench/board-collect.mjs [--issues n] [--delay-ms n] [--json]
import { performance } from 'node:perf_hooks'
import { collectBoard } from '../dist/core/daemon.js'

const args = process.argv.slice(2)
const issueCount = Number(args[args.indexOf('--issues') + 1]) || 20
const delayMs = Number(args[args.indexOf('--delay-ms') + 1]) || 50
const asJson = args.includes('--json')

const events = Array.from({ length: issueCount }, (_, index) => ({
  issue: `bench-${index}`,
  at: new Date().toISOString(),
}))
let peakConcurrent = 0
let concurrent = 0

const show = async (_directory, key) => {
  concurrent++
  peakConcurrent = Math.max(peakConcurrent, concurrent)
  await new Promise((resolve) => setTimeout(resolve, delayMs))
  concurrent--
  return { id: key, title: key, labels: ['factory:triage'], status: 'open' }
}

const start = performance.now()
const directory = process.cwd()
await collectBoard(directory, { show, events, runs: [] })
const elapsedMs = performance.now() - start

const sequentialEstimate = issueCount * delayMs
const result = {
  issueCount,
  delayMs,
  elapsedMs: Math.round(elapsedMs),
  sequentialEstimateMs: sequentialEstimate,
  peakConcurrent,
  parallel: peakConcurrent > 1,
}

if (asJson) console.log(JSON.stringify(result, null, 2))
else {
  console.log(`collectBoard: ${issueCount} issues, show delay ${delayMs} ms`)
  console.log(`  elapsed ${result.elapsedMs} ms (sequential would be ~${sequentialEstimate} ms)`)
  console.log(`  peak concurrent show calls: ${peakConcurrent}`)
}