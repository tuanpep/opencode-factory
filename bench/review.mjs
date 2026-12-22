import { readFileSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { exportCases, score } from './review/model.mjs'
import { renderDashboard } from './review/dashboard.mjs'
import { runControls, sampleResults, sampleSuite } from './review/sample.mjs'

const commands = {
  controls: 'node bench/review.mjs controls',
  export: 'node bench/review.mjs export suite.json new-reviewer-dir private/key.json',
  score: 'node bench/review.mjs score private/key.json adjudications.json private/run.json',
  dashboard: 'node bench/review.mjs dashboard private/report.html private/run.json [private/other-run.json ...]',
  demo: 'node bench/review.mjs demo new-demo-dir',
}
const help = `Offline reviewer benchmark\n\n${Object.values(commands).join('\n')}\n\nSee bench/README.md for the JSON formats and blinding procedure.`

function readJson(file) {
  try { return JSON.parse(readFileSync(file, 'utf8')) }
  catch (error) { throw new Error(`Cannot read JSON from ${file}: ${error.message}`) }
}

function write(file, data) {
  writeFileSync(file, data, { flag: 'wx', mode: 0o600 })
}

const writeJson = (file, data) => write(file, `${JSON.stringify(data, null, 2)}\n`)

function writeRun(path, key, adjudications) {
  const summary = score(key, adjudications)
  // Keep the adjudications for audit; the dashboard derives scores again instead of trusting cached totals.
  writeJson(path, { key, adjudications })
  console.log(JSON.stringify({ path, runId: summary.runId, source: summary.source }))
  return summary
}

function main([command, ...args]) {
  if (!command || command === '--help') return console.log(help)
  if (!Object.hasOwn(commands, command)) throw new Error(`Unknown command. Run node bench/review.mjs --help`)
  if (args.length === 1 && args[0] === '--help') return console.log(commands[command])
  const count = { controls: 0, export: 3, score: 3, dashboard: 2, demo: 1 }[command]
  if (command === 'dashboard' ? args.length < count : args.length !== count) throw new Error(`Usage: ${commands[command]}`)
  if (command === 'controls') return console.log(JSON.stringify(runControls()))
  if (command === 'export') {
    const [suite, reviewerDir, keyPath] = args
    const { packet, key } = exportCases(readJson(suite))
    // Require the key's parent to exist before the new reviewer directory does.
    // Resolve it now so a spelling alias cannot put the key in the reviewer directory.
    const privateDir = realpathSync(dirname(keyPath))
    const privatePath = join(privateDir, basename(keyPath))
    const packetPath = join(reviewerDir, 'packet.json')
    mkdirSync(reviewerDir, { mode: 0o700 })
    writeJson(privatePath, key)
    writeJson(packetPath, packet)
    console.log(JSON.stringify({ packetPath, keyPath }))
    return
  }
  if (command === 'score') return writeRun(args[2], readJson(args[0]), readJson(args[1]))
  if (command === 'dashboard') {
    const [path, ...files] = args
    const scores = files.map((file) => {
      const run = readJson(file)
      try { return score(run?.key, run?.adjudications) }
      catch (error) { throw new Error(`${file}: ${error.message}`) }
    })
    write(path, renderDashboard(scores))
    return console.log(JSON.stringify({ path, runs: scores.length }))
  }
  const [dir] = args
  const control = runControls()
  const { packet, key } = exportCases(sampleSuite)
  mkdirSync(dir, { mode: 0o700 })
  const packetPath = join(dir, 'reviewer', 'packet.json')
  const keyPath = join(dir, 'private', 'key.json')
  mkdirSync(dirname(packetPath), { mode: 0o700 })
  mkdirSync(dirname(keyPath), { mode: 0o700 })
  writeJson(packetPath, packet)
  writeJson(keyPath, key)
  writeJson(join(dir, 'private', 'suite.json'), sampleSuite)
  const scores = [1, 2].map((attempt) => {
    const results = sampleResults(key, attempt)
    writeJson(join(dir, 'private', `adjudications-${attempt}.json`), results)
    return writeRun(join(dir, 'private', `run-${attempt}.json`), key, results)
  })
  const path = join(dir, 'private', 'dashboard.html')
  write(path, renderDashboard(scores))
  console.log(JSON.stringify({ packetPath, keyPath, path, control }))
}

try { main(process.argv.slice(2)) }
catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
