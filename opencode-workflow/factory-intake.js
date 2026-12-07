import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { addFactoryTool, authorizeFactory } from './factory-tool.js'
import { openFactoryTriage } from './factory-triage.js'

const usage = 'Usage: /factory-intake <beads-id>'
const issuePattern = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,100}(?:\.[a-zA-Z0-9_-]+)*$/

export function parseFactoryIntake(text) {
  const key = text.trim()
  if (key.length > 200 || !issuePattern.test(key)) throw new Error(usage)
  return { key }
}

export function evidenceFields(description) {
  const fields = { revision: '', command: '', expected: '', observed: '' }
  const symptom = []
  for (const line of description.split(/\r?\n/)) {
    const match = /^(revision|command|expected|observed):\s*(.*)$/i.exec(line.trim())
    const key = match?.[1].toLowerCase()
    if (key && !fields[key]) fields[key] = match[2].trim()
    else symptom.push(line)
  }
  return { fields, symptom: clip(symptom.join('\n').trim(), 4000) }
}

export function renderFactoryPacket({ key, title, repository, symptom, fields }) {
  const body = symptom.trim() ? symptom.trim().split(/\r?\n/).map((line) => `> ${line}`).join('\n') : 'unavailable'
  return [
    '# Factory packet', '', `Issue: ${key}${title ? ` ${title}` : ''}`, `Repository: ${repository}`, '',
    '## Symptom', '', body, '', '## Reproduction', '',
    'The operator records these fields. This command does not run the command.', '',
    `Revision: ${clip(fields.revision, 200) || 'unavailable'}`,
    `Command: ${clip(fields.command, 500) || 'unavailable'}`,
    `Expected: ${clip(fields.expected, 500) || 'unavailable'}`,
    `Observed: ${clip(fields.observed, 500) || 'unavailable'}`, '',
  ].join('\n')
}

export async function runFactoryIntake(ctx, { sessionID, text, attachments = false, overrides = {} }) {
  if (attachments) throw new Error(usage)
  const { key } = parseFactoryIntake(text ?? '')
  const parent = await ctx.session.get({ sessionID })
  const directory = parent.location?.directory
  if (typeof directory !== 'string' || !directory) throw new Error('Factory intake needs a session checkout directory.')
  const git = overrides.git ?? realGit
  const files = overrides.files ?? realFiles
  if (git(directory, ['--no-optional-locks', '-c', 'core.fsmonitor=false', 'status', '--porcelain=v1', '--untracked-files=all']).trim()) {
    throw new Error('Checkout is dirty. Factory intake only writes into a clean disposable checkout.')
  }
  const getIssue = overrides.getIssue ?? readBeadsIssue
  const issue = await getIssue(directory, key)
  if (!issue || issue.id !== key || typeof issue.title !== 'string') throw new Error('Beads returned an invalid issue.')
  if (issue.status === 'closed') throw new Error('Beads issue is closed. Factory intake does not continue.')
  const packet = `intake/${key}.md`
  const packetPath = join(directory, 'intake', `${key}.md`)
  if (files.exists(packetPath)) throw new Error(`Packet already exists: ${packet}`)
  const isReady = overrides.isReady ?? isBeadsIssueReady
  if (!await isReady(directory, key)) throw new Error('Beads issue is not ready or is blocked. Factory intake does not claim it.')
  const claim = overrides.claim ?? claimBeadsIssue
  await claim(directory, key, sessionID)
  try {
    const exclude = git(directory, ['rev-parse', '--git-path', 'info/exclude']).trim()
    const excludePath = /^(?:\/|[A-Za-z]:[\\/])/.test(exclude) ? exclude : join(directory, exclude)
    files.ensureIgnored(excludePath)
    const { fields, symptom } = evidenceFields(typeof issue.description === 'string' ? issue.description : '')
    files.write(packetPath, renderFactoryPacket({ key, title: clip(issue.title.replace(/\s+/g, ' '), 200), repository: basename(directory) || 'unknown', symptom, fields }))
    if (git(directory, ['--no-optional-locks', '-c', 'core.fsmonitor=false', 'status', '--porcelain=v1', '--untracked-files=all']).trim()) {
      files.remove(packetPath)
      throw new Error('Intake packet is visible to git. Add /intake/ to the checkout exclude list and retry.')
    }
    const triageID = await openFactoryTriage(ctx, { sessionID, packet })
    const message = `Factory claimed ${key}, wrote ${packet}, and started triage in child session ${triageID}. Its final reply will be delivered to this session when it finishes. If later work stops, report the retained claim and reason.`
    await ctx.session.synthetic({ sessionID, text: message })
    return message
  } catch (error) {
    throw new Error(`Factory claimed ${key} but intake did not finish. The claim was retained; inspect it before retrying. ${error.message}`, { cause: error })
  }
}

export async function registerFactoryIntake(ctx, overrides = {}) {
  const run = (sessionID, text, attachments = false) => runFactoryIntake(ctx, { sessionID, text, attachments, overrides })
  await ctx.command.transform((editor) => editor.add({
    name: 'factory-intake',
    description: 'Read one local Beads issue, write an intake packet, and start triage.',
    async execute({ sessionID, prompt }) {
      await authorizeFactory(ctx, sessionID, 'factory-intake')
      await run(sessionID, prompt.text ?? '', Boolean(prompt.files?.length || prompt.agents?.length || prompt.skills?.length))
    },
  }))
  await addFactoryTool(ctx, {
    name: 'factory-intake',
    description: 'Read one local Beads issue, write an intake packet, and start triage.',
    properties: { issue: { type: 'string', description: 'Beads issue ID, such as app-a1b2.' } },
    required: ['issue'],
    run(sessionID, input) { return run(sessionID, input.issue) },
  })
}

export function readBeadsIssue(directory, key) {
  const data = runBeads(directory, ['show', key, '--json', '--readonly', '--sandbox'])
  const issues = Array.isArray(data) ? data : [data]
  if (issues.length !== 1) throw new Error('Beads did not return exactly one issue.')
  return issues[0]
}

export function isBeadsIssueReady(directory, key) {
  const issues = runBeads(directory, ['ready', '--json', '--readonly', '--sandbox', '--limit', '0'])
  if (!Array.isArray(issues)) throw new Error('Beads returned an invalid ready queue.')
  return issues.some((issue) => issue?.id === key)
}

export function claimBeadsIssue(directory, key, sessionID) {
  if (!/^ses_[a-zA-Z0-9_-]+$/.test(sessionID)) throw new Error('Factory needs a valid session ID to claim Beads work.')
  runBeads(directory, ['update', key, '--claim', '--actor', `factory-${sessionID}`, '--json', '--sandbox'])
}

function runBeads(directory, args) {
  const result = spawnSync('bd', args, { cwd: directory, encoding: 'utf8', timeout: 30000, windowsHide: true })
  if (result.error || result.status !== 0) throw new Error('Beads command failed. Check bd, the local repository, issue readiness, and ownership; no claim is forcibly overwritten.')
  try { return JSON.parse(result.stdout) } catch { throw new Error('Beads returned invalid JSON; check issue ownership before retrying.') }
}

function clip(value, max) {
  const text = typeof value === 'string' ? value.trim() : ''
  return text.length > max ? `${text.slice(0, max)}…` : text
}

function realGit(directory, args) {
  const result = spawnSync('git', args, { cwd: directory, encoding: 'utf8', timeout: 10000, windowsHide: true })
  if (result.error || result.status !== 0) throw new Error(`git ${args[0]} failed in the checkout.`)
  return result.stdout ?? ''
}

const realFiles = {
  exists: existsSync,
  write(path, contents) {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, contents, { flag: 'wx' })
  },
  remove(path) {
    try { unlinkSync(path) } catch (error) { if (error.code !== 'ENOENT') throw error }
  },
  ensureIgnored(path) {
    const current = existsSync(path) ? readFileSync(path, 'utf8') : ''
    if (current.split(/\r?\n/).some((line) => line.trim() === '/intake/')) return
    const prefix = current.trim() ? `${current.replace(/\s*$/, '')}\n` : ''
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, `${prefix}# factory intake packets\n/intake/\n`)
  },
}
