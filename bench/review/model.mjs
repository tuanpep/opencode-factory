import { createHash, randomUUID } from 'node:crypto'

export const version = 1
export const fingerprint = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex')

function requireValue(ok, field, expected) {
  if (!ok) throw new Error(`${field}: ${expected}`)
}

function shape(value, field, fields) {
  requireValue(value && typeof value === 'object' && !Array.isArray(value), field, 'expected an object')
  requireValue(Object.keys(value).every((key) => fields.includes(key)), field, 'unexpected field')
}

function text(value, field) {
  requireValue(typeof value === 'string' && value.trim().length, field, 'expected non-empty text')
  return value
}

function choice(value, field, choices) {
  requireValue(choices.includes(value), field, `expected ${choices.join(' or ')}`)
  return value
}

function list(value, field, parse) {
  requireValue(Array.isArray(value), field, 'expected an array')
  return value.map((entry, index) => parse(entry, `${field}[${index}]`))
}

function unique(values, key, field) {
  requireValue(new Set(values.map(key)).size === values.length, field, 'duplicate entry')
  return values
}

const byId = (a, b) => a.id < b.id ? -1 : Number(a.id !== b.id)

function labeled(entry, field) {
  const kind = choice(entry.kind, `${field}.kind`, ['defect', 'clean'])
  const defects = unique(list(entry.defects, `${field}.defects`, (defect, at) => {
    shape(defect, at, ['id', 'evidence'])
    return { id: text(defect.id, `${at}.id`), evidence: text(defect.evidence, `${at}.evidence`) }
  }), (d) => d.id, `${field}.defects`).sort(byId)
  requireValue((kind === 'defect') === (defects.length > 0), `${field}.defects`, 'defects require labels; clean controls must have none')
  return { kind, defects }
}

export function exportCases(suite) {
  shape(suite, 'suite', ['version', 'source', 'suiteId', 'cases'])
  choice(suite.version, 'suite.version', [version])
  const source = choice(suite.source, 'suite.source', ['sample', 'real'])
  const suiteId = text(suite.suiteId, 'suite.suiteId')
  const cases = unique(list(suite.cases, 'suite.cases', (entry, at) => {
    shape(entry, at, ['id', 'kind', 'defects', 'task', 'base', 'head', 'diff', 'proof'])
    const publicFields = ['task', 'base', 'head', 'diff', 'proof']
    return { id: text(entry.id, `${at}.id`), ...labeled(entry, at),
      public: Object.fromEntries(publicFields.map((field) => [field, text(entry[field], `${at}.${field}`)])) }
  }), (entry) => entry.id, 'suite.cases').sort(byId)
  requireValue(cases.some((c) => c.kind === 'clean') && cases.some((c) => c.kind === 'defect'),
    'suite.cases', 'need both defect and clean controls')
  const packetId = randomUUID()
  const paired = cases.map((entry) => ({ id: randomUUID(), entry })).sort(byId)
  return {
    packet: { version, packetId, cases: paired.map(({ id, entry }) => ({ id, ...entry.public })) },
    key: { version, packetId, source, suiteId, fixtureFingerprint: fingerprint(cases),
      cases: paired.map(({ id, entry }) => ({ id, fixtureId: entry.id, kind: entry.kind, defects: entry.defects })) },
  }
}

function parseKey(key) {
  shape(key, 'key', ['version', 'packetId', 'source', 'suiteId', 'fixtureFingerprint', 'cases'])
  choice(key.version, 'key.version', [version])
  text(key.packetId, 'key.packetId')
  choice(key.source, 'key.source', ['sample', 'real'])
  text(key.suiteId, 'key.suiteId')
  requireValue(typeof key.fixtureFingerprint === 'string' && /^[a-f0-9]{64}$/.test(key.fixtureFingerprint),
    'key.fixtureFingerprint', 'expected export fingerprint')
  const cases = list(key.cases, 'key.cases', (entry, at) => {
    shape(entry, at, ['id', 'fixtureId', 'kind', 'defects'])
    return { id: text(entry.id, `${at}.id`), fixtureId: text(entry.fixtureId, `${at}.fixtureId`), ...labeled(entry, at) }
  })
  unique(cases, (c) => c.id, 'key.cases')
  unique(cases, (c) => c.fixtureId, 'key fixture IDs')
  requireValue(cases.some((c) => c.kind === 'clean') && cases.some((c) => c.kind === 'defect'),
    'key.cases', 'need both defect and clean controls')
  return { ...key, cases }
}

function measure(value, at) {
  if (value === undefined || value === null) return null
  requireValue(Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER, at, 'expected a finite non-negative number or null')
  return value
}

function parseResults(input, key) {
  shape(input, 'adjudications', ['version', 'packetId', 'runId', 'recordedAt', 'protocol', 'primary', 'arms', 'reviews'])
  choice(input.version, 'adjudications.version', [version])
  choice(input.packetId, 'adjudications.packetId (must match key)', [key.packetId])
  text(input.runId, 'adjudications.runId')
  const date = new Date(text(input.recordedAt, 'adjudications.recordedAt'))
  requireValue(Number.isFinite(+date) && date.toISOString() === input.recordedAt,
    'adjudications.recordedAt', 'expected UTC timestamp like 2026-12-22T12:00:00.000Z')
  text(input.protocol, 'adjudications.protocol')
  const arms = unique(list(input.arms, 'adjudications.arms', (entry, at) => {
    shape(entry, at, ['id', 'version', 'model'])
    return { id: text(entry.id, `${at}.id`), version: text(entry.version, `${at}.version`), model: text(entry.model, `${at}.model`) }
  }), (a) => a.id, 'adjudications.arms').sort(byId)
  requireValue(arms.length >= 2, 'adjudications.arms', 'need a primary and at least one challenger')
  choice(input.primary, 'adjudications.primary', arms.map((a) => a.id))
  const caseById = new Map(key.cases.map((c) => [c.id, c]))
  const reviews = unique(list(input.reviews, 'adjudications.reviews', (entry, at) => {
    const shared = ['arm', 'caseId', 'status', 'elapsedSeconds', 'reviewerMinutes', 'costUsd']
    shape(entry, at, [...shared, 'reason', 'verdict', 'findings'])
    const arm = choice(entry.arm, `${at}.arm`, arms.map((a) => a.id))
    const c = caseById.get(entry.caseId)
    requireValue(c, `${at}.caseId`, 'unknown packet case')
    const status = choice(entry.status, `${at}.status`, ['reviewed', 'unavailable'])
    const common = { arm, caseId: c.id, status, ...Object.fromEntries(shared.slice(3).map((field) => [field, measure(entry[field], `${at}.${field}`)])) }
    if (status === 'unavailable') {
      shape(entry, at, [...shared, 'reason'])
      return { ...common, reason: text(entry.reason, `${at}.reason`) }
    }
    shape(entry, at, [...shared, 'verdict', 'findings'])
    const verdict = choice(entry.verdict, `${at}.verdict`, ['clear', 'block'])
    const findings = list(entry.findings, `${at}.findings`, (finding, path) => {
      shape(finding, path, ['disposition', 'blocker', 'evidence', 'defectId'])
      const disposition = choice(finding.disposition, `${path}.disposition`, ['confirmed', 'false', 'unresolved'])
      requireValue(typeof finding.blocker === 'boolean', `${path}.blocker`, 'expected boolean')
      const evidence = text(finding.evidence, `${path}.evidence`)
      if (disposition === 'confirmed') {
        requireValue(c.defects.some((d) => d.id === finding.defectId), `${path}.defectId`, 'unknown defect for this case')
        return { disposition, blocker: finding.blocker, evidence, defectId: finding.defectId }
      }
      requireValue(!Object.hasOwn(finding, 'defectId'), `${path}.defectId`, 'only confirmed findings can name a defect')
      return { disposition, blocker: finding.blocker, evidence }
    })
    requireValue((verdict === 'block') === findings.some((f) => f.blocker), `${at}.verdict`, 'must agree with blocker findings')
    return { ...common, verdict, findings }
  }), (r) => JSON.stringify([r.arm, r.caseId]), 'adjudications.reviews')
  return { ...input, arms, reviews }
}

const reviewed = (review) => review?.status === 'reviewed'
const confirms = (review) => review?.findings?.filter((f) => f.disposition === 'confirmed') ?? []
const unresolved = (review) => review?.findings?.some((f) => f.disposition === 'unresolved') ?? false

function measurement(rows, field, reducer) {
  const values = rows.map((r) => r?.[field] ?? null).filter((value) => value !== null)
  return { value: values.length ? reducer(values) : null, observed: values.length, expected: rows.length }
}

const sum = (values) => values.reduce((total, value) => total + value, 0)
function median(values) {
  values.sort((a, b) => a - b)
  const middle = Math.floor(values.length / 2)
  return values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2
}

export function score(keyInput, resultInput) {
  const key = parseKey(keyInput)
  const input = parseResults(resultInput, key)
  const { source, suiteId, fixtureFingerprint } = key
  const { runId, recordedAt, protocol, primary, arms, reviews } = input
  const labels = key.cases.map(({ fixtureId: id, kind, defects }) => ({ id, kind, defects })).sort(byId)
  const cohort = fingerprint({ version, source, suiteId, fixtureFingerprint, labels, protocol, primary, arms })
  const reviewIndex = new Map(arms.map((a) => [a.id, new Map()]))
  for (const r of reviews) reviewIndex.get(r.arm).set(r.caseId, r)
  const scores = arms.map((arm) => {
    const rows = key.cases.map((c) => reviewIndex.get(arm.id).get(c.id))
    const cases = key.cases.map((c, index) => {
      const own = rows[index]
      const base = reviewIndex.get(primary).get(c.id)
      const caught = new Set(confirms(own).map((f) => f.defectId))
      const baseCaught = new Set(confirms(base).map((f) => f.defectId))
      const blockers = own?.findings?.filter((f) => f.blocker) ?? []
      const paired = arm.id !== primary && reviewed(own) && reviewed(base) && !unresolved(own) && !unresolved(base)
      return { fixture: c.fixtureId, kind: c.kind, status: own?.status ?? 'missing', reason: own?.reason ?? null,
        verdict: own?.verdict ?? null, labels: c.defects.length, caught: [...caught],
        notCaught: reviewed(own) ? c.defects.filter((d) => !caught.has(d.id)).map((d) => d.id) : [],
        uniqueBlockers: paired ? [...new Set(blockers.filter((f) => f.disposition === 'confirmed' && !baseCaught.has(f.defectId)).map((f) => f.defectId))] : null,
        falseBlockers: blockers.filter((f) => f.disposition === 'false').length,
        falseCleanBlock: c.kind === 'clean' && blockers.length > 0 && blockers.every((f) => f.disposition === 'false'),
        unresolved: own?.findings?.filter((f) => f.disposition === 'unresolved').length ?? 0 }
    })
    const pairedDefectCases = cases.filter((c) => c.kind === 'defect' && c.uniqueBlockers !== null).length
    return { ...arm, cases,
      reviewed: rows.filter(reviewed).length, expected: rows.length,
      missing: rows.filter((r) => !r).length, unavailable: rows.filter((r) => r?.status === 'unavailable').length,
      catches: sum(cases.map((c) => c.caught.length)), defectLabels: sum(cases.map((c) => c.labels)),
      reviewedDefectLabels: sum(cases.filter((c) => c.status === 'reviewed').map((c) => c.labels)),
      uniqueBlockers: pairedDefectCases ? sum(cases.map((c) => c.uniqueBlockers?.length ?? 0)) : null,
      pairedDefectCases,
      defectCases: cases.filter((c) => c.kind === 'defect').length,
      falseBlockers: sum(cases.map((c) => c.falseBlockers)),
      falseCleanBlocks: cases.filter((c) => c.falseCleanBlock).length,
      reviewedCleanCases: cases.filter((c) => c.kind === 'clean' && c.status === 'reviewed').length,
      cleanCases: cases.filter((c) => c.kind === 'clean').length,
      unresolved: sum(cases.map((c) => c.unresolved)),
      elapsedSeconds: measurement(rows, 'elapsedSeconds', median),
      reviewerMinutes: measurement(rows, 'reviewerMinutes', sum), costUsd: measurement(rows, 'costUsd', sum) }
  })
  return { cohort, source, suiteId, fixtureFingerprint, runId, recordedAt, protocol, primary, scores }
}
