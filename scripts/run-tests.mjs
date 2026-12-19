// Runs scripts/*.test.mjs. The files are listed here because Windows shells and Node 20 do not expand the glob.
// Tests import dist/, the code OpenCode loads, so they run on every Node version the package supports.
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const scripts = dirname(fileURLToPath(import.meta.url))

export function runTests() {
  const files = readdirSync(scripts)
    .filter((name) => name.endsWith('.test.mjs'))
    .map((name) => join(scripts, name))
  // Tests use their own run-slot pool, so they neither wait for nor block agents running on this machine.
  const env = { ...process.env, FACTORY_SLOTS_DIR: mkdtempSync(join(tmpdir(), 'factory-slots-')), FACTORY_MAX_RUNS: '64' }
  return spawnSync(process.execPath, ['--test', ...files], { cwd: dirname(scripts), stdio: 'inherit', env }).status ?? 1
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exitCode = runTests()
