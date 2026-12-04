import { existsSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export const agentsTemplate = `# Agent map

Project instructions for coding agents. OpenCode injects the plugin workflow separately. Do not paste that workflow into this file.

## Start

- Talk to \`factory\` about the change, investigation, review, or local Beads issue. It routes the work and reports verification.
- Commit, push, or open a pull request only when the user asks.

## Checks

Use the repository's documented test command. Record the command and the result.

## Learned User Preferences

## Learned Workspace Facts
`

export function initRepo(directory) {
  const path = resolve(directory, 'AGENTS.md')
  if (existsSync(path)) return { status: 'unchanged', path }
  writeFileSync(path, agentsTemplate, 'utf8')
  return { status: 'created', path }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const directory = resolve(process.argv[2] ?? process.cwd())
  const result = initRepo(directory)
  console.log(`${result.status}: ${result.path}`)
}
