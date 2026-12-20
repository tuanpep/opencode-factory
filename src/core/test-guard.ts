import { isTestFile } from './worktree.ts'

/** One way a diff weakens the tests. `snapshot` is informational; the other rules hold a merge like a deleted test. */
export interface TestFinding {
  file: string
  rule: 'assertions' | 'skip' | 'coverage' | 'snapshot'
  detail: string
}

const SNAPSHOT = /(?:^|\/)__snapshots__\/|\.snap$/
const COVERAGE_CONFIG = /(?:^|\/)(?:(?:vitest|vite|jest)\.config\.[^/]+|\.nycrc[^/]*|\.c8rc[^/]*|package\.json|pyproject\.toml|setup\.cfg|\.coveragerc)$/i

export const isSnapshotFile = (path: string) => SNAPSHOT.test(path)
export const isCoverageConfig = (path: string) => COVERAGE_CONFIG.test(path)
/** Files whose diff the test guard reads. */
export const isTestGuardFile = (path: string) => isTestFile(path) || isSnapshotFile(path) || isCoverageConfig(path)

// Assertion calls by language, matched per line (a line counts once per match).
const JS_ASSERTS = [/\bexpect\s*\(/g, /\bassert(?:\.\w+)*\s*\(/g, /\bt\.(?:is|not|true|false|truthy|falsy|equal|notEqual|deepEqual|throws|notThrows|like|regex)\s*\(/g, /\.should\b/g]
const PY_ASSERTS = [/^\s*assert\b/g, /\bself\.assert\w*\s*\(/g]
const GO_ASSERTS = [/\b(?:assert|require)\.\w+\s*\(/g, /\bt\.(?:Error|Errorf|Fatal|Fatalf)\s*\(/g]
const ASSERTS: Record<string, RegExp[]> = {
  py: PY_ASSERTS,
  go: GO_ASSERTS,
}

// Skips and focus markers, matched on added lines only.
const SKIPS = [
  /\.(?:skip|only|todo)\s*\(/, /\b(?:xit|xdescribe|xtest)\s*\(/,
  /@pytest\.mark\.skip/, /\bpytest\.skip\s*\(/, /@unittest\.skip/,
  /\bt\.Skip(?:f|Now)?\s*\(/,
]

const THRESHOLD = /\b(lines|statements|branches|functions|fail[_-]?under)\b[^\d\n]*?(\d+(?:\.\d+)?)/gi

interface FileDiff {
  file: string
  deleted: boolean
  added: string[]
  removed: string[]
}

/** Splits a unified diff into files with their added and removed lines. */
export function parseDiff(diff: string): FileDiff[] {
  const files: FileDiff[] = []
  let current: FileDiff | undefined
  let oldPath = ''
  let inHunk = false
  for (const line of diff.split('\n')) {
    if (line.startsWith('diff --git ')) {
      current = undefined
      inHunk = false
      oldPath = ''
    } else if (!inHunk && line.startsWith('--- ')) {
      oldPath = line.slice(4).replace(/\t.*$/, '').replace(/^a\//, '')
    } else if (!inHunk && line.startsWith('+++ ')) {
      const target = line.slice(4).replace(/\t.*$/, '')
      const deleted = target === '/dev/null'
      current = { file: deleted ? oldPath : target.replace(/^b\//, ''), deleted, added: [], removed: [] }
      files.push(current)
    } else if (line.startsWith('@@')) {
      inHunk = true
    } else if (current && inHunk) {
      if (line.startsWith('+')) current.added.push(line.slice(1))
      else if (line.startsWith('-')) current.removed.push(line.slice(1))
    }
  }
  return files
}

const countAsserts = (lines: string[], patterns: RegExp[]) =>
  lines.reduce((sum, line) => sum + patterns.reduce((n, pattern) => n + (line.match(pattern)?.length ?? 0), 0), 0)

function thresholds(lines: string[]): Map<string, number> {
  const found = new Map<string, number>()
  for (const line of lines) {
    for (const match of line.matchAll(THRESHOLD)) found.set((match[1] ?? '').toLowerCase().replace(/[_-]/g, ''), Number(match[2]))
  }
  return found
}

/**
 * Reads a unified diff of test files, snapshots, and coverage configs and reports changes that make the tests weaker.
 * `sourceChanged` says whether the same change also touches non-test source; a snapshot change alone is then flagged.
 */
export function testGuardFindings(diff: string, { sourceChanged = false }: { sourceChanged?: boolean } = {}): TestFinding[] {
  const findings: TestFinding[] = []
  for (const file of parseDiff(diff)) {
    if (isSnapshotFile(file.file)) {
      if (!file.deleted && !sourceChanged) findings.push({ file: file.file, rule: 'snapshot', detail: 'snapshot changed with no source change in the same diff' })
      continue
    }
    if (isCoverageConfig(file.file)) {
      const before = thresholds(file.removed)
      const after = thresholds(file.added)
      const lowered = [...after].filter(([key, value]) => (before.get(key) ?? -Infinity) > value).map(([key, value]) => `${key} ${before.get(key)} -> ${value}`)
      if (lowered.length) findings.push({ file: file.file, rule: 'coverage', detail: `coverage threshold lowered (${lowered.join(', ')})` })
    }
    if (!isTestFile(file.file) || file.deleted) continue
    const extension = file.file.slice(file.file.lastIndexOf('.') + 1).toLowerCase()
    const patterns = ASSERTS[extension] ?? JS_ASSERTS
    const removed = countAsserts(file.removed, patterns)
    const added = countAsserts(file.added, patterns)
    if (removed > added) findings.push({ file: file.file, rule: 'assertions', detail: `${removed} assertions removed, ${added} added` })
    const skips = file.added.filter((line) => SKIPS.some((pattern) => pattern.test(line)))
    if (skips.length) findings.push({ file: file.file, rule: 'skip', detail: `${skips.length} skip or focus marker${skips.length === 1 ? '' : 's'} added: ${skips[0]!.trim().slice(0, 80)}` })
  }
  return findings
}
