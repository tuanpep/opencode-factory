// Task-local harness edits and the cross-task library that remembers them.
// Each task still starts from the checked-in factory instructions. The library stores adopted
// files plus a cue, a lesson, and the execution contrast that justified them. A proposal is
// kept only when a probe's expected and observed texts differ, and only after a person approves.
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { tryGit } from './git.ts'
import { appendJsonLine, writeJsonAtomic } from './json.ts'
import { isRecord } from './types.ts'

export const DOMAINS = ['bug-with-test', 'known-home', 'unknown-cause', 'workflow'] as const
export type Domain = (typeof DOMAINS)[number]
export const SCOPES = ['invariant', 'domain'] as const
export type Scope = (typeof SCOPES)[number]
/** Parallel width: two invariant proposals and two domain proposals, then a selective compose. */
export const MAX_K = 2
const TEXT_MAX = 4_000
const BODY_MAX = 80_000
const INDEX_MAX = 8_000

const COMPONENT_PATHS = [
  'factory.md',
  'WORKFLOW.md',
  'code.md',
  'review.md',
  'factory-triage/SKILL.md',
  'factory-plan/SKILL.md',
  'factory-build/SKILL.md',
  'factory-repro/SKILL.md',
  'factory-fix/SKILL.md',
  'factory-self-review/SKILL.md',
  'factory-review/SKILL.md',
  'overlay.md',
] as const

export type ComponentPath = (typeof COMPONENT_PATHS)[number]

export interface Experience {
  cue: string
  lesson: string
  evidence: string
}

export interface ProposalFile {
  path: ComponentPath
  body: string
}

interface Slot {
  scope: Scope
  index: 1 | 2
  files: ProposalFile[]
}

interface Proposal {
  id: string
  domain: Domain
  diagnosis: string
  slots: Slot[]
}

interface Probe {
  scope: Scope
  index: 1 | 2
  command: string
  expected: string
  observed: string
  changed: boolean
}

interface Keep {
  scope: Scope
  index: 1 | 2
}

export interface StagedCompose {
  id: string
  domain: Domain
  decision: 'base' | 'adopt'
  keep: Keep[]
  experience?: Experience
  files: ProposalFile[]
}

interface ReuseRecord {
  at: string
  domain: Domain
  task: string
  entry: string
  note: string
}

const idPattern = /^[a-z0-9][a-z0-9-]{0,63}$/

function text(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${label} must be non-empty text.`)
  if (value.length > TEXT_MAX) throw new Error(`${label} is longer than ${TEXT_MAX} characters.`)
  return value.trim()
}

function isDomain(value: string): value is Domain {
  return DOMAINS.some((domain) => domain === value)
}

export function parseDomain(value: unknown): Domain {
  if (typeof value === 'string' && isDomain(value)) return value
  throw new Error(`domain must be one of ${DOMAINS.join(', ')}.`)
}

export function parseScope(value: unknown): Scope {
  if (value === 'invariant' || value === 'domain') return value
  throw new Error('scope must be invariant or domain.')
}

function parseIndex(value: unknown): 1 | 2 {
  const index = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN
  if (index === 1 || index === 2) return index
  throw new Error(`index must be 1 or ${MAX_K}.`)
}

function parseId(value: unknown): string {
  if (typeof value === 'string' && idPattern.test(value)) return value
  throw new Error('id must be a short lowercase slug (letters, digits, hyphens).')
}

export function parseExperience(value: unknown): Experience {
  if (!isRecord(value)) throw new Error('experience needs cue, lesson, and evidence.')
  return { cue: text(value.cue, 'cue'), lesson: text(value.lesson, 'lesson'), evidence: text(value.evidence, 'evidence') }
}

function isComponentPath(value: string): value is ComponentPath {
  return COMPONENT_PATHS.some((path) => path === value)
}

function componentScope(path: ComponentPath): Scope {
  switch (path) {
    case 'factory.md':
    case 'WORKFLOW.md':
    case 'code.md':
    case 'review.md':
      return 'invariant'
    case 'factory-triage/SKILL.md':
    case 'factory-plan/SKILL.md':
    case 'factory-build/SKILL.md':
    case 'factory-repro/SKILL.md':
    case 'factory-fix/SKILL.md':
    case 'factory-self-review/SKILL.md':
    case 'factory-review/SKILL.md':
    case 'overlay.md':
      return 'domain'
    default: {
      const neverPath: never = path
      return neverPath
    }
  }
}

function parseComponent(value: unknown, scope: Scope): ComponentPath {
  if (typeof value !== 'string' || !isComponentPath(value)) {
    throw new Error(`unknown component ${String(value)}. Expected one of ${COMPONENT_PATHS.join(', ')}.`)
  }
  const owner = componentScope(value)
  if (owner !== scope) throw new Error(`${value} belongs to the ${owner} scope, not ${scope}.`)
  return value
}

function parseFiles(value: unknown, scope: Scope): ProposalFile[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > 8) throw new Error('a proposal needs 1 to 8 files.')
  const seen = new Set<string>()
  return value.map((item) => {
    if (!isRecord(item)) throw new Error('each file needs a path and a body.')
    const path = parseComponent(item.path, scope)
    if (seen.has(path)) throw new Error(`duplicate component ${path}.`)
    seen.add(path)
    if (typeof item.body !== 'string' || !item.body.trim()) throw new Error(`${path} has an empty body.`)
    if (item.body.length > BODY_MAX) throw new Error(`${path} is longer than ${BODY_MAX} characters.`)
    return { path, body: item.body }
  })
}

function checkoutTarget(component: ComponentPath): string | undefined {
  switch (component) {
    case 'factory.md':
      return join('opencode-workflow', 'opencode', 'agent', 'factory.md')
    case 'WORKFLOW.md':
      return join('opencode-workflow', 'WORKFLOW.md')
    case 'code.md':
      return join('opencode-workflow', 'opencode', 'agent', 'code.md')
    case 'review.md':
      return join('opencode-workflow', 'opencode', 'agent', 'review.md')
    case 'factory-triage/SKILL.md':
      return join('opencode-workflow', 'skills', 'factory-triage', 'SKILL.md')
    case 'factory-plan/SKILL.md':
      return join('opencode-workflow', 'skills', 'factory-plan', 'SKILL.md')
    case 'factory-build/SKILL.md':
      return join('opencode-workflow', 'skills', 'factory-build', 'SKILL.md')
    case 'factory-repro/SKILL.md':
      return join('opencode-workflow', 'skills', 'factory-repro', 'SKILL.md')
    case 'factory-fix/SKILL.md':
      return join('opencode-workflow', 'skills', 'factory-fix', 'SKILL.md')
    case 'factory-self-review/SKILL.md':
      return join('opencode-workflow', 'skills', 'factory-self-review', 'SKILL.md')
    case 'factory-review/SKILL.md':
      return join('opencode-workflow', 'skills', 'factory-review', 'SKILL.md')
    case 'overlay.md':
      return undefined
    default: {
      const neverComponent: never = component
      return neverComponent
    }
  }
}

function factoryRoot(directory: string): string {
  const root = resolve(directory, '.factory')
  const rootRelative = relative(resolve(directory), root)
  if (rootRelative.startsWith('..') || rootRelative === '') throw new Error('refusing to write outside the checkout.')
  return root
}

function inside(root: string, target: string): string {
  const resolved = resolve(target)
  const fromRoot = relative(root, resolved)
  if (fromRoot.startsWith('..') || resolve(root, fromRoot) !== resolved) throw new Error('refusing to write outside .factory.')
  return resolved
}

function candidateDir(directory: string, id: string): string {
  return inside(factoryRoot(directory), join(factoryRoot(directory), 'candidates', id))
}

function libraryDir(directory: string, domain: Domain): string {
  return inside(factoryRoot(directory), join(factoryRoot(directory), 'library', domain))
}

function entryDir(directory: string, domain: Domain, id: string): string {
  return inside(libraryDir(directory, domain), join(libraryDir(directory, domain), 'harnesses', id))
}

function readJson<T>(path: string): T | undefined {
  if (!existsSync(path)) return undefined
  const value: unknown = JSON.parse(readFileSync(path, 'utf8'))
  return value as T
}

function hideFactoryDir(directory: string): void {
  const output = tryGit(directory, ['rev-parse', '--git-path', 'info/exclude'], { timeout: 10000 })
  if (output === undefined) return
  const exclude = output.trim()
  const path = exclude.startsWith('/') || /^[A-Za-z]:[\\/]/.test(exclude) ? exclude : join(directory, exclude)
  let current = ''
  try {
    current = existsSync(path) ? readFileSync(path, 'utf8') : ''
  } catch {
    return
  }
  if (current.split(/\r?\n/).some((line) => line.trim() === '/.factory/')) return
  const prefix = current.trim() ? `${current.replace(/\s*$/, '')}\n` : ''
  try {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, `${prefix}# factory harness library\n/.factory/\n`)
  } catch {
    // A missing exclude list must not block the library write.
  }
}

function oneLine(value: string): string {
  return value.replace(/\s+/g, ' ').slice(0, 160)
}

function writeExperience(directory: string, domain: Domain, id: string, experience: Experience, files: ProposalFile[]): string[] {
  hideFactoryDir(directory)
  const dir = entryDir(directory, domain, id)
  mkdirSync(join(dir, 'harness'), { recursive: true })
  const flat = (value: string) => value.replace(/\s+/g, ' ')
  const markdown = `# ${id}\n\n- Cue: ${flat(experience.cue)}\n- Lesson: ${flat(experience.lesson)}\n- Evidence: ${flat(experience.evidence)}\n`
  writeFileSync(join(dir, 'EXPERIENCE.md'), markdown)
  writeJsonAtomic(join(dir, 'experience.json'), experience)
  for (const file of files) {
    const path = join(dir, 'harness', file.path)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, file.body)
  }
  return rebuildIndex(directory, domain)
}

function rebuildIndex(directory: string, domain: Domain): string[] {
  const dir = libraryDir(directory, domain)
  const names = libraryEntries(directory, domain)
  const lines = [`# ${domain}`, '']
  for (const id of names) {
    const experience = readJson<Experience>(join(entryDir(directory, domain, id), 'experience.json'))
    if (!experience) continue
    const harness = join(entryDir(directory, domain, id), 'harness')
    const components = existsSync(harness)
      ? namesIn(harness)
      : []
    lines.push(`- \`${id}\`: ${oneLine(experience.cue)}`)
    lines.push(`  Lesson: ${oneLine(experience.lesson)}`)
    lines.push(`  Evidence: ${oneLine(experience.evidence)}`)
    if (components.length) lines.push(`  Components: ${components.join(', ')}`)
  }
  if (names.length === 0) lines.push('No entries.')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'INDEX.md'), `${lines.join('\n')}\n`)
  return names
}

function namesIn(directory: string): string[] {
  const found: string[] = []
  const walk = (current: string, prefix: string) => {
    for (const name of readdirSync(current)) {
      const path = join(current, name)
      const rel = prefix ? `${prefix}/${name}` : name
      if (statSync(path).isDirectory()) walk(path, rel)
      else found.push(rel.split('\\').join('/'))
    }
  }
  walk(directory, '')
  return found.sort()
}

export function libraryEntries(directory: string, domain: Domain): string[] {
  const root = join(libraryDir(directory, domain), 'harnesses')
  if (!existsSync(root)) return []
  return readdirSync(root)
    .filter((name) => statSync(join(root, name)).isDirectory() && existsSync(join(root, name, 'EXPERIENCE.md')))
    .sort()
}

export function readLibraryIndex(directory: string, domainInput: unknown): string {
  const domain = parseDomain(domainInput)
  const index = join(libraryDir(directory, domain), 'INDEX.md')
  if (!existsSync(index)) return `No harness library entries for ${domain}.`
  return readFileSync(index, 'utf8').slice(0, INDEX_MAX)
}

function loadProposal(directory: string, id: string): Proposal {
  const proposal = readJson<Proposal>(join(candidateDir(directory, id), 'proposal.json'))
  if (!proposal) throw new Error(`no proposal ${id}. Run factory_harness_propose first.`)
  return proposal
}

function loadProbes(directory: string, id: string): Probe[] {
  return readJson<Probe[]>(join(candidateDir(directory, id), 'probes.json')) ?? []
}

export function proposeHarness(directory: string, input: unknown): string {
  if (!isRecord(input)) throw new Error('proposal input must be an object.')
  const id = parseId(input.id)
  const domain = parseDomain(input.domain)
  const scope = parseScope(input.scope)
  const index = parseIndex(input.index)
  const diagnosis = text(input.diagnosis, 'diagnosis')
  const files = parseFiles(input.files, scope)
  const dir = candidateDir(directory, id)
  const existing = readJson<Proposal>(join(dir, 'proposal.json'))
  if (existing && existing.domain !== domain) throw new Error(`proposal ${id} is already in domain ${existing.domain}.`)
  if (existing && existing.diagnosis !== diagnosis) throw new Error(`proposal ${id} already has a diagnosis. Keep it.`)
  const slots = (existing?.slots ?? []).filter((slot) => !(slot.scope === scope && slot.index === index))
  slots.push({ scope, index, files })
  const proposal: Proposal = { id, domain, diagnosis: existing?.diagnosis ?? diagnosis, slots }
  mkdirSync(dir, { recursive: true })
  writeJsonAtomic(join(dir, 'proposal.json'), proposal)
  hideFactoryDir(directory)
  return `Recorded ${scope} proposal ${index} for ${id} (${files.map((file) => file.path).join(', ')}).`
}

export function recordProbe(directory: string, input: unknown): string {
  if (!isRecord(input)) throw new Error('probe input must be an object.')
  const id = parseId(input.id)
  const scope = parseScope(input.scope)
  const index = parseIndex(input.index)
  const proposal = loadProposal(directory, id)
  if (!proposal.slots.some((slot) => slot.scope === scope && slot.index === index)) {
    throw new Error(`no ${scope} proposal ${index} on ${id}.`)
  }
  const command = text(input.command, 'command')
  const expected = text(input.expected, 'expected')
  const observed = text(input.observed, 'observed')
  const changed = expected !== observed
  if (input.changed !== undefined && input.changed !== changed && input.changed !== String(changed)) {
    throw new Error('changed must match whether expected and observed differ.')
  }
  const probes = loadProbes(directory, id).filter((probe) => !(probe.scope === scope && probe.index === index))
  probes.push({ scope, index, command, expected, observed, changed })
  writeJsonAtomic(join(candidateDir(directory, id), 'probes.json'), probes)
  return changed
    ? `Probe ${scope}:${index} on ${id} changed the observed behavior.`
    : `Probe ${scope}:${index} on ${id} left the observed behavior unchanged.`
}

function parseKeep(value: unknown): 'base' | Keep[] {
  if (value === 'base') return 'base'
  if (typeof value === 'string') {
    if (value.trim() === 'base') return 'base'
    return value.split(',').filter(Boolean).map((part) => {
      const [scope, index] = part.split(':')
      return { scope: parseScope(scope), index: parseIndex(index) }
    })
  }
  if (!Array.isArray(value) || value.length === 0) throw new Error('keep must be "base" or a list of {scope, index}.')
  return value.map((item) => {
    if (!isRecord(item)) throw new Error('each keep entry needs scope and index.')
    return { scope: parseScope(item.scope), index: parseIndex(item.index) }
  })
}

/** Check probes and write a pending compose. Nothing is adopted until `applyStaged`. */
export function stageCompose(directory: string, input: unknown): StagedCompose {
  if (!isRecord(input)) throw new Error('compose input must be an object.')
  const id = parseId(input.id)
  const proposal = loadProposal(directory, id)
  const decision = parseKeep(input.keep ?? input.decision)
  if (decision === 'base') {
    const staged: StagedCompose = { id, domain: proposal.domain, decision: 'base', keep: [], files: [] }
    writeJsonAtomic(join(candidateDir(directory, id), 'pending.json'), staged)
    return staged
  }
  if (decision.length === 0) throw new Error('an adoption needs at least one probed slot, or keep "base".')
  const seen = new Set<string>()
  const files: ProposalFile[] = []
  const probes = loadProbes(directory, id)
  for (const keep of decision) {
    const key = `${keep.scope}:${keep.index}`
    if (seen.has(key)) throw new Error(`duplicate keep ${key}.`)
    seen.add(key)
    const slot = proposal.slots.find((item) => item.scope === keep.scope && item.index === keep.index)
    if (!slot) throw new Error(`no ${key} proposal to keep.`)
    const probe = probes.find((item) => item.scope === keep.scope && item.index === keep.index)
    if (!probe?.changed) throw new Error(`${key} has no probe whose observed behavior differs from expected.`)
    for (const file of slot.files) {
      if (files.some((existing) => existing.path === file.path)) throw new Error(`two kept slots both edit ${file.path}.`)
      files.push(file)
    }
  }
  const staged: StagedCompose = {
    id,
    domain: proposal.domain,
    decision: 'adopt',
    keep: decision,
    experience: parseExperience(input),
    files,
  }
  writeJsonAtomic(join(candidateDir(directory, id), 'pending.json'), staged)
  return staged
}

function applyFiles(directory: string, files: ProposalFile[]): string[] {
  const written: string[] = []
  for (const file of files) {
    const target = checkoutTarget(file.path)
    if (!target) continue
    const path = join(directory, target)
    if (!existsSync(path)) continue
    writeFileSync(path, file.body)
    written.push(target.split('\\').join('/'))
  }
  return written
}

/** Adopt a staged compose: library entry when the decision is adopt, and source files that already exist. */
export function applyStaged(directory: string, idInput: unknown): string {
  const id = parseId(idInput)
  const pendingPath = join(candidateDir(directory, id), 'pending.json')
  const staged = readJson<StagedCompose>(pendingPath)
  if (!staged || staged.id !== id) throw new Error(`no pending compose for ${id}.`)
  if (staged.decision === 'base') {
    writeJsonAtomic(join(candidateDir(directory, id), 'applied.json'), { decision: 'base' })
    unlinkSync(pendingPath)
    return `Kept the base instructions for ${id}. Nothing was added to the library.`
  }
  if (!staged.experience) throw new Error(`pending compose ${id} is missing cue, lesson, and evidence.`)
  writeExperience(directory, staged.domain, id, staged.experience, staged.files)
  const written = applyFiles(directory, staged.files)
  writeJsonAtomic(join(candidateDir(directory, id), 'applied.json'), { decision: 'adopt', written })
  unlinkSync(pendingPath)
  const applied = written.length ? ` Updated ${written.join(', ')}.` : ' Stored in the library only. This checkout has no matching factory source to overwrite.'
  return `Adopted ${id} into the ${staged.domain} library.${applied} The next task still starts from the base instructions.`
}

/** Store a lesson from a verified before/after contrast. Invariant files go through propose, probe, and compose. */
export function stageLesson(directory: string, input: unknown): StagedCompose {
  if (!isRecord(input)) throw new Error('lesson input must be an object.')
  const id = parseId(input.id)
  const domain = parseDomain(input.domain)
  const expected = text(input.expected, 'expected')
  const observed = text(input.observed, 'observed')
  if (expected === observed) throw new Error('no behavior contrast: expected and observed are the same, so nothing is stored.')
  const files = input.files === undefined ? [] : parseFiles(input.files, 'domain')
  const staged: StagedCompose = { id, domain, decision: 'adopt', keep: [], experience: parseExperience(input), files }
  mkdirSync(candidateDir(directory, id), { recursive: true })
  writeJsonAtomic(join(candidateDir(directory, id), 'pending.json'), staged)
  hideFactoryDir(directory)
  return staged
}

export function recordReuse(directory: string, input: unknown): string {
  if (!isRecord(input)) throw new Error('reuse input must be an object.')
  const domain = parseDomain(input.domain)
  const task = parseId(input.task)
  const entry = parseId(input.entry)
  if (!libraryEntries(directory, domain).includes(entry)) throw new Error(`no library entry ${entry} in ${domain}.`)
  const note = text(input.note, 'note')
  const record: ReuseRecord = { at: new Date().toISOString(), domain, task, entry, note }
  appendJsonLine(join(libraryDir(directory, domain), 'reuse.jsonl'), record)
  return `Recorded reuse of ${entry} on ${task} in ${domain}.`
}
