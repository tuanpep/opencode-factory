import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { CONFIG_PATH, CONFIG_PATHS, parseFactoryConfig, readCommittedFile, type FactoryConfig } from './config.ts'
import { git, tryGit } from './git.ts'
import { errorMessage, isRecord } from './types.ts'

// Editing `factory.json` from the web board. Factory trusts only the committed copy, so a save writes the file and
// commits that one path at once: HEAD stays the single source of truth and the change is in the history.

export interface SettingsSource {
  /** The config path at HEAD, or `factory.json` when none is committed yet. */
  path: string
  /** The committed text, or undefined when none is committed. */
  text: string | undefined
  /** The committed JSON object (an empty object when none). */
  raw: Record<string, unknown>
  /** The effective settings, defaults filled in, or undefined when the committed file does not parse. */
  config: FactoryConfig | undefined
  /** Why the committed file does not parse. */
  problem: string | undefined
  /** The blob id at HEAD (`none` when absent). A save names it, so a commit made since the page loaded is not overwritten. */
  base: string
  /** The branch HEAD is on, or undefined when detached. */
  branch: string | undefined
}

export const NO_BASE = 'none'

function topLevel(directory: string): string {
  const root = tryGit(directory, ['rev-parse', '--show-toplevel'], { timeout: 10000 })?.trim()
  if (!root) throw new Error('The web board is not in a Git checkout, so it cannot read or commit factory.json.')
  return root
}

export function readSettings(directory: string): SettingsSource {
  const root = topLevel(directory)
  const branch = tryGit(root, ['symbolic-ref', '--quiet', '--short', 'HEAD'], { timeout: 10000 })?.trim() || undefined
  for (const path of CONFIG_PATHS) {
    const text = readCommittedFile(root, path)
    if (text === undefined) continue
    const base = tryGit(root, ['rev-parse', `HEAD:${path}`], { timeout: 10000 })?.trim() || NO_BASE
    let raw: Record<string, unknown> = {}
    try {
      const parsed: unknown = JSON.parse(text)
      if (isRecord(parsed)) raw = parsed
    } catch {}
    try {
      return { path, text, raw, config: parseFactoryConfig(text, { path, requireTest: false }), problem: undefined, base, branch }
    } catch (error) {
      return { path, text, raw, config: undefined, problem: errorMessage(error), base, branch }
    }
  }
  return { path: CONFIG_PATH, text: undefined, raw: {}, config: parseFactoryConfig('{}', { requireTest: false }), problem: undefined, base: NO_BASE, branch }
}

const lines = (value: string | null | undefined) =>
  String(value ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)

const names = (value: string | null | undefined) =>
  String(value ?? '')
    .split(/[\s,]+/)
    .map((name) => name.trim())
    .filter(Boolean)

/** Reads the form's fields into a config object. Keys the form does not know are kept from `raw`; a blank field drops its key, so the default applies. */
export function settingsFromForm(form: URLSearchParams, raw: Record<string, unknown>): Record<string, unknown> {
  const next: Record<string, unknown> = { ...raw }
  const set = (key: string, value: unknown) => {
    if (value === undefined) delete next[key]
    else next[key] = value
  }
  const argv = (key: string) => {
    const parts = lines(form.get(key))
    set(key, parts.length ? parts : undefined)
  }
  const integer = (key: string) => {
    const text = form.get(key)?.trim() ?? ''
    if (!text) return set(key, undefined)
    const value = Number(text)
    // A value that is not a number is kept as text, so the schema names the field in its error.
    set(key, Number.isFinite(value) ? value : text)
  }
  argv('test')
  argv('setup')
  argv('integrate')
  for (const key of ['timeoutSeconds', 'concurrency', 'maxAttempts', 'phaseTimeoutSeconds', 'autoConcurrency', 'maxRuns', 'maxMergeAttempts', 'stuckMinutes']) integer(key)
  const env = names(form.get('env'))
  set('env', env.length ? env : undefined)
  set('autoApprove', form.get('autoApprove') === 'on' ? true : undefined)
  const guarded = lines(form.get('guardedPaths'))
  set('guardedPaths', guarded.length ? guarded : undefined)

  const runner = form.get('runner') ?? ''
  if (runner === 'command') {
    const runnerEnv = names(form.get('runner.env'))
    set('runner', {
      command: lines(form.get('runner.command')),
      ...(form.get('runner.stdin') === 'on' ? { stdin: true } : {}),
      ...(runnerEnv.length ? { env: runnerEnv } : {}),
    })
  } else set('runner', runner || undefined)

  if (form.get('ship') === 'on') {
    const merge = form.get('ship.autoMerge') ?? ''
    const watch = form.get('ship.watchMinutes')?.trim() ?? ''
    const fixes = form.get('ship.fixAttempts')?.trim() ?? ''
    const ship: Record<string, unknown> = {
      pr: form.get('ship.pr') === 'draft' ? 'draft' : 'ready',
      autoMerge: merge === 'squash' || merge === 'merge' || merge === 'rebase' ? merge : false,
      remote: form.get('ship.remote')?.trim() || 'origin',
      deleteBranch: form.get('ship.deleteBranch') === 'on',
      requireChecks: form.get('ship.requireChecks') === 'on',
    }
    if (watch) ship.watchMinutes = Number.isFinite(Number(watch)) ? Number(watch) : watch
    if (fixes) ship.fixAttempts = Number.isFinite(Number(fixes)) ? Number(fixes) : fixes
    set('ship', ship)
  } else set('ship', undefined)
  return next
}

export interface SaveSettingsOptions {
  /** The blob id the page was showing; the save is refused when HEAD's copy has changed since. */
  base: string
  /** Who saved, for the commit message. */
  by?: string
}

export interface SaveSettingsResult {
  path: string
  commit: string
  changed: boolean
}

/**
 * Validates `text` as a Factory config, writes it to the committed config path, and commits only that path.
 * Refuses when the file has uncommitted edits, when HEAD's copy changed since `base`, when HEAD is detached, or
 * inside a run. A failed commit puts the previous file back.
 */
export function saveSettings(directory: string, text: string, { base, by = 'web board' }: SaveSettingsOptions): SaveSettingsResult {
  if (process.env.FACTORY_RUN) throw new Error('A Factory run cannot change factory.json.')
  const current = readSettings(directory)
  const root = topLevel(directory)
  const { path } = current
  if (current.base !== base) throw new Error(`${path} changed at HEAD since this page loaded. Reload the settings page and make the change again.`)
  if (!current.branch) throw new Error('HEAD is detached. Check out a branch before saving settings, so the commit lands on it.')

  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    throw new Error(`The new ${path} is not valid JSON.`)
  }
  if (!isRecord(value)) throw new Error(`${path} must be a JSON object.`)
  // Throws the schema's message, which names the setting.
  parseFactoryConfig(JSON.stringify(value), { path, requireTest: false })
  const next = `${JSON.stringify(value, null, 2)}\n`

  const file = join(root, path)
  const existed = existsSync(file)
  const before = existed ? readFileSync(file, 'utf8') : undefined
  if (before !== current.text) throw new Error(`${path} has uncommitted changes in the checkout. Commit or discard them first.`)
  const staged = tryGit(root, ['diff', '--cached', '--name-only', '--', path], { timeout: 10000 })
  if (staged?.trim()) throw new Error(`${path} has staged changes. Commit or unstage them first.`)
  if (current.text !== undefined && next === current.text) {
    return { path, commit: git(root, ['rev-parse', '--short', 'HEAD'], { timeout: 10000 }).trim(), changed: false }
  }

  writeFileSync(file, next)
  try {
    if (!existed) git(root, ['add', '--', path], { timeout: 10000 })
    const result = runGit(root, ['commit', '--quiet', '-m', `chore(factory): update ${path} from the ${by}`, '--', path])
    if (result.error) throw new Error(`git commit failed: ${result.error}`)
  } catch (error) {
    if (before === undefined) {
      tryGit(root, ['rm', '--cached', '--quiet', '--', path], { timeout: 10000 })
      rmSync(file, { force: true })
    } else writeFileSync(file, before)
    throw error
  }
  return { path, commit: git(root, ['rev-parse', '--short', 'HEAD'], { timeout: 10000 }).trim(), changed: true }
}

/** Runs git and returns its first lines of error output, or undefined when it succeeds. */
function runGit(directory: string, args: string[]): { error: string | undefined } {
  const result = spawnSync('git', args, { cwd: directory, encoding: 'utf8', timeout: 60000, windowsHide: true })
  if (!result.error && result.status === 0) return { error: undefined }
  const message = result.error ? errorMessage(result.error) : result.stderr || result.stdout || `exit ${result.status}`
  return { error: message.trim().split('\n').slice(0, 6).join('\n') }
}
