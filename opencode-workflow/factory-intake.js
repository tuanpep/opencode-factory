import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { globalConfigDir } from '../install.js'
import { openFactoryTriage } from './factory-triage.js'
import { createPlaneClient, planeSettingsFromSources } from './plane-client.js'

const usage = 'Usage: /factory-intake PROJ-123 [--state Ready] [--comment]'
const issuePattern = /^([A-Za-z][A-Za-z0-9]{0,20})-([1-9][0-9]{0,8})$/
const statePattern = /^[A-Za-z][A-Za-z0-9 _-]{0,40}$/
const labels = new Map([
  ['revision', 'revision'],
  ['command', 'command'],
  ['expected', 'expected'],
  ['observed', 'observed'],
])

export function parseFactoryIntake(text) {
  const tokens = text.trim().split(/\s+/).filter(Boolean)
  const issue = issuePattern.exec(tokens[0] ?? '')
  if (!issue) throw new Error(usage)
  let state = 'Ready'
  let comment = false
  for (let index = 1; index < tokens.length; index += 1) {
    const token = tokens[index]
    if (token === '--comment') {
      comment = true
      continue
    }
    if (token === '--state') {
      const words = []
      while (tokens[index + 1] && !tokens[index + 1].startsWith('--')) {
        words.push(tokens[index + 1])
        index += 1
      }
      state = words.join(' ')
      if (!statePattern.test(state)) throw new Error(usage)
      continue
    }
    throw new Error(usage)
  }
  return { project: issue[1], number: issue[2], key: `${issue[1]}-${issue[2]}`, state, comment }
}

export function stateName(issue, states = []) {
  const detail = issue?.state_detail?.name
  if (typeof detail === 'string' && detail.trim()) return detail.trim()
  if (issue?.state && typeof issue.state === 'object' && typeof issue.state.name === 'string' && issue.state.name.trim()) {
    return issue.state.name.trim()
  }
  const id = typeof issue?.state === 'string' ? issue.state : ''
  const match = states.find((state) => state?.id === id)
  return typeof match?.name === 'string' ? match.name.trim() : ''
}

export function renderFactoryPacket({ key, title, repository, symptom, fields }) {
  const evidence = {
    revision: clip(fields.revision, 200),
    command: clip(fields.command, 500),
    expected: clip(fields.expected, 500),
    observed: clip(fields.observed, 500),
  }
  const body = symptom.trim() ? symptom.trim().split(/\r?\n/).map((line) => `> ${line}`).join('\n') : 'unavailable'
  return [
    '# Factory packet',
    '',
    `Issue: ${key}${title ? ` ${title}` : ''}`,
    `Repository: ${repository}`,
    '',
    '## Symptom',
    '',
    body,
    '',
    '## Reproduction',
    '',
    'The operator records these fields. This command does not run the command.',
    '',
    `Revision: ${evidence.revision || 'unavailable'}`,
    `Command: ${evidence.command || 'unavailable'}`,
    `Expected: ${evidence.expected || 'unavailable'}`,
    `Observed: ${evidence.observed || 'unavailable'}`,
    '',
  ].join('\n')
}

export function evidenceFields(description) {
  const fields = { revision: '', command: '', expected: '', observed: '' }
  const symptom = []
  for (const line of description.split(/\r?\n/)) {
    const match = /^(revision|command|expected|observed):\s*(.*)$/i.exec(line.trim())
    const key = match ? labels.get(match[1].toLowerCase()) : ''
    if (key && !fields[key]) fields[key] = match[2].trim()
    else symptom.push(line)
  }
  return { fields, symptom: clip(symptom.join('\n').trim(), 4000) }
}

export function intakeComment({ key, packet, sessionID }) {
  return [
    '<p>Factory intake started.</p>',
    `<p>Issue: ${escapeHtml(key)}</p>`,
    `<p>Packet: ${escapeHtml(packet)}</p>`,
    `<p>Triage session: ${escapeHtml(sessionID)}</p>`,
    '<p>This comment has no verdict. Open that session for the receipt.</p>',
  ].join('')
}

export function plainIssueText(issue) {
  for (const value of [issue?.description_stripped, issue?.description]) {
    if (typeof value === 'string' && value.trim()) return value
  }
  if (typeof issue?.description_html === 'string') {
    return issue.description_html
      .replace(/<\s*br\s*\/?\s*>/gi, '\n')
      .replace(/<\/\s*p\s*>/gi, '\n')
      .replace(/<[^>]*>/g, ' ')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
  }
  return ''
}

export async function registerFactoryIntake(ctx, overrides = {}) {
  await ctx.command.transform((editor) => {
    editor.add({
      name: 'factory-intake',
      description: 'Write one Ready Plane issue into an ignored intake packet and start factory triage. Use --comment to post a receipt-free note.',
      async execute({ sessionID, prompt }) {
        if (prompt.files?.length || prompt.agents?.length || prompt.skills?.length) throw new Error(usage)
        const request = parseFactoryIntake(prompt.text ?? '')
        const parent = await ctx.session.get({ sessionID })
        const directory = parent.location?.directory
        if (typeof directory !== 'string' || !directory) throw new Error('Factory intake needs a session checkout directory.')
        const git = overrides.git ?? realGit
        const files = overrides.files ?? realFiles
        if (git(directory, ['--no-optional-locks', '-c', 'core.fsmonitor=false', 'status', '--porcelain=v1']).trim()) {
          throw new Error('Checkout is dirty. Factory intake only writes into a clean disposable checkout.')
        }
        const plane = overrides.plane ?? defaultPlane()
        const issue = await plane.getIssue(request.project, request.number)
        let name = stateName(issue)
        const projectId = recordId(issue?.project)
        const issueId = recordId(issue?.id)
        if (!name && typeof issue?.state === 'string' && projectId) {
          name = stateName(issue, await plane.listStates(projectId))
        }
        if (!name) throw new Error('Plane issue has no state name.')
        if (name.toLowerCase() !== request.state.toLowerCase()) {
          throw new Error(`Issue state is ${JSON.stringify(name)}, expected ${JSON.stringify(request.state)}.`)
        }
        if (request.comment && (!projectId || !issueId)) throw new Error('Plane issue has no project or issue id to comment on.')
        const packet = `intake/${request.key}.md`
        const packetPath = join(directory, 'intake', `${request.key}.md`)
        if (files.exists(packetPath)) throw new Error(`Packet already exists: ${packet}`)
        const exclude = git(directory, ['rev-parse', '--git-path', 'info/exclude']).trim()
        const excludePath = exclude.startsWith('/') || /^[A-Za-z]:[\\/]/.test(exclude) ? exclude : join(directory, exclude)
        files.ensureIgnored(excludePath)
        const { fields, symptom } = evidenceFields(plainIssueText(issue))
        const title = typeof issue?.name === 'string' ? issue.name.replace(/\s+/g, ' ').trim() : ''
        files.write(packetPath, renderFactoryPacket({
          key: request.key,
          title: clip(title, 200),
          repository: basename(directory) || 'unknown',
          symptom,
          fields,
        }))
        if (git(directory, ['--no-optional-locks', '-c', 'core.fsmonitor=false', 'status', '--porcelain=v1']).trim()) {
          files.remove(packetPath)
          throw new Error('Intake packet is visible to git. Add /intake/ to the checkout exclude list and retry.')
        }
        const triageID = await openFactoryTriage(ctx, { sessionID, packet })
        let commentNote = ''
        if (request.comment) {
          try {
            await plane.comment(projectId, issueId, intakeComment({ key: request.key, packet, sessionID: triageID }))
          } catch (error) {
            commentNote = ` Plane comment failed: ${error.message}`
          }
        }
        await ctx.session.synthetic({
          sessionID,
          text: `Factory intake wrote ${packet} and started triage in session ${triageID}. Open that session for the receipt.${commentNote}`,
        })
      },
    })
  })
}

function recordId(value) {
  if (typeof value === 'string' && value.trim()) return value.trim()
  if (value && typeof value.id === 'string' && value.id.trim()) return value.id.trim()
  return ''
}

function clip(value, max) {
  const text = typeof value === 'string' ? value.trim() : ''
  return text.length > max ? `${text.slice(0, max)}…` : text
}

function escapeHtml(value) {
  return value.replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character])
}

function realGit(directory, args) {
  const result = spawnSync('git', args, { cwd: directory, encoding: 'utf8', timeout: 10000, windowsHide: true })
  if (result.error || result.status !== 0) throw new Error(`git ${args[0]} failed in the checkout.`)
  return result.stdout ?? ''
}

const realFiles = {
  exists: existsSync,
  write(path, contents) {
    mkdirSync(join(path, '..'), { recursive: true })
    writeFileSync(path, contents.endsWith('\n') ? contents : `${contents}\n`, { flag: 'wx' })
  },
  remove(path) {
    try {
      unlinkSync(path)
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
  },
  ensureIgnored(path) {
    const current = existsSync(path) ? readFileSync(path, 'utf8') : ''
    if (current.split(/\r?\n/).some((line) => line.trim() === '/intake/')) return
    const prefix = current.trim() ? `${current.replace(/\s*$/, '')}\n` : ''
    mkdirSync(join(path, '..'), { recursive: true })
    writeFileSync(path, `${prefix}# factory intake packets\n/intake/\n`)
  },
}

function defaultPlane() {
  const configPath = join(globalConfigDir(), 'opencode.json')
  let environment = {}
  if (existsSync(configPath)) {
    const config = JSON.parse(readFileSync(configPath, 'utf8'))
    environment = config?.mcp?.servers?.plane?.environment ?? {}
  }
  const settings = planeSettingsFromSources({
    env: process.env,
    environment,
    readFile: (path) => readFileSync(path, 'utf8'),
  })
  return createPlaneClient({ ...settings, fetch: globalThis.fetch })
}
