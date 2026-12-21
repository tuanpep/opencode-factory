import assert from 'node:assert/strict'
import { spawn, spawnSync, execFileSync } from 'node:child_process'
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { appendChained, verifyChain } from '../dist/core/chain.js'
import { appendFactoryEvent, factoryStatePath } from '../dist/core/state.js'

const CLI = join(import.meta.dirname, '..', 'dist', 'cli', 'factory.js')

function repo() {
  const dir = mkdtempSync(join(tmpdir(), 'factory-audit-'))
  execFileSync('git', ['init', '-q', dir])
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }) }
}

const event = (n) => ({ at: new Date(1700000000000 + n).toISOString(), type: 'note', issue: `t-${n}` })
const audit = (dir) => spawnSync(process.execPath, [CLI, 'audit'], { cwd: dir, encoding: 'utf8' })

test('factory audit names an edited middle line and exits 1', () => {
  const { dir, cleanup } = repo()
  try {
    for (let n = 0; n < 5; n++) appendFactoryEvent(dir, event(n))
    const ok = audit(dir)
    assert.equal(ok.status, 0)
    assert.match(ok.stdout, /events\.jsonl: ok/)
    assert.match(ok.stdout, /runs\.jsonl: unchained/)
    const path = factoryStatePath(dir, 'events.jsonl')
    const lines = readFileSync(path, 'utf8').split('\n')
    lines[2] = lines[2].replace('t-2', 't-X')
    writeFileSync(path, lines.join('\n'))
    const bad = audit(dir)
    assert.equal(bad.status, 1)
    assert.match(bad.stdout, /events\.jsonl: broken \(first bad line 4\)/)
  } finally {
    cleanup()
  }
})

test('a log written before the chain audits as unchained, and new lines chain from genesis', () => {
  const { dir, cleanup } = repo()
  try {
    const path = factoryStatePath(dir, 'events.jsonl')
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, `${JSON.stringify(event(0))}\n${JSON.stringify(event(1))}\n`)
    assert.equal(verifyChain(readFileSync(path, 'utf8')).status, 'unchained')
    assert.equal(audit(dir).status, 0)
    appendFactoryEvent(dir, event(2))
    appendFactoryEvent(dir, event(3))
    const lines = readFileSync(path, 'utf8').trim().split('\n').map((line) => JSON.parse(line))
    assert.equal(lines[2].prev, 'genesis')
    assert.notEqual(lines[3].prev, 'genesis')
    assert.deepEqual(verifyChain(readFileSync(path, 'utf8')), { status: 'ok' })
  } finally {
    cleanup()
  }
})

test('verifyChain handles a long last line and a torn tail', () => {
  const { dir, cleanup } = repo()
  try {
    const path = join(dir, 'log.jsonl')
    appendChained(path, { big: 'x'.repeat(200000) })
    appendChained(path, { n: 1 })
    appendFileSync(path, '{"torn":')
    appendChained(path, { n: 2 })
    const result = verifyChain(readFileSync(path, 'utf8'))
    assert.equal(result.status, 'ok')
  } finally {
    cleanup()
  }
})

test('concurrent appends from several processes keep a valid chain', async () => {
  const { dir, cleanup } = repo()
  try {
    const path = join(dir, 'log.jsonl')
    const chain = new URL('../dist/core/chain.js', import.meta.url).href
    const code = `import('${chain}').then(({ appendChained }) => { for (let i = 0; i < 40; i++) appendChained(${JSON.stringify(path)}, { p: process.pid, i }) })`
    await Promise.all(Array.from({ length: 4 }, () => new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ['-e', code], { stdio: 'inherit' })
      child.on('exit', (status) => (status === 0 ? resolve() : reject(new Error(`child exited ${status}`))))
    })))
    const text = readFileSync(path, 'utf8')
    const records = text.trim().split('\n').map((line) => JSON.parse(line))
    assert.equal(records.length, 160)
    assert.equal(new Set(records.map(({ p, i }) => `${p}:${i}`)).size, 160)
    assert.deepEqual(verifyChain(text), { status: 'ok' })
  } finally {
    cleanup()
  }
})
