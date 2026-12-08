// Fails when the committed dist/ differs from a fresh compile of src/.
// OpenCode installs this plugin from GitHub without running any build, so dist/ must be committed and current.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))

function files(directory) {
  if (!existsSync(directory)) return []
  return readdirSync(directory, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(directory, join(entry.parentPath, entry.name)).split('\\').join('/'))
    .sort()
}

export function compareDist(committed, fresh) {
  const problems = []
  const want = files(fresh)
  const have = new Set(files(committed))
  for (const name of want) {
    if (!have.has(name)) problems.push(`missing dist/${name}`)
    else if (!readFileSync(join(committed, name)).equals(readFileSync(join(fresh, name)))) problems.push(`stale dist/${name}`)
    have.delete(name)
  }
  for (const name of have) problems.push(`extra dist/${name}`)
  return problems
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const out = mkdtempSync(join(tmpdir(), 'factory-dist-'))
  try {
    const tsc = join(root, 'node_modules', 'typescript', 'bin', 'tsc')
    const result = spawnSync(process.execPath, [tsc, '-p', join(root, 'tsconfig.json'), '--outDir', out], { cwd: root, stdio: 'inherit' })
    if (result.status !== 0) {
      console.error('tsc failed; dist/ was not checked.')
      process.exitCode = 1
    } else {
      const problems = compareDist(join(root, 'dist'), out)
      if (problems.length) {
        for (const problem of problems) console.error(problem)
        console.error('dist/ is out of date. Run `npm run compile` and commit dist/.')
        process.exitCode = 1
      } else {
        console.log('dist/ matches src/.')
      }
    }
  } finally {
    rmSync(out, { recursive: true, force: true })
  }
}
