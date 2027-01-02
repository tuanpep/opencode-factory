// Runs scripts/*.test.mjs. The files are listed here because Windows shells and Node 20 do not expand the glob.
// Tests import dist/, the code OpenCode loads, so they run on every Node version the package supports.
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const scripts = dirname(fileURLToPath(import.meta.url))

export function runTests(selected) {
  const available = readdirSync(scripts).filter(name => name.endsWith('.test.mjs'))
  const names = selected === undefined ? available : [...new Set(selected.map(name => name.replace(/^scripts[\\/]/, '')))]
  for (const name of names) {
    if (!available.includes(name)) {
      console.error(`Unknown test file: ${name}. Use a filename from scripts/*.test.mjs.`)
      return 1
    }
  }
  if (!names.length) {
    console.log('No tests selected. To include tests: npm run check:fast -- scripts/factory-daemon.test.mjs')
    return 0
  }
  const files = names.map(name => join(scripts, name))
  // Tests use their own run-slot pool, so they neither wait for nor block agents running on this machine.
  // Git reports resolved paths, as Factory uses in production. A linked or short temporary path (Windows: RUNNER~1) would
  // not match the worktrees Git lists, so the tests get the resolved one.
  const temp = realpathSync.native(tmpdir())
  const env = { ...process.env, TMPDIR: temp, TEMP: temp, TMP: temp, FACTORY_SLOTS_DIR: mkdtempSync(join(temp, 'factory-slots-')), FACTORY_MAX_RUNS: '64' }
  return spawnSync(process.execPath, ['--test', ...files], { cwd: dirname(scripts), stdio: 'inherit', env }).status ?? 1
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const named = process.argv.slice(2)
  process.exitCode = runTests(named.length ? named : undefined)
}
