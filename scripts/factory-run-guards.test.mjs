import assert from 'node:assert/strict'
import { execFile, execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { parseFactoryConfig } from '../dist/core/config.js'
import { lockIssue, readRuns, recoverOrphanRuns, runPhase } from '../dist/core/runner.js'
import { appendFactoryEvent, readFactoryEvents } from '../dist/core/state.js'

const config = parseFactoryConfig(JSON.stringify({ runner: { command: ['agent'], stdin: true } }), { requireTest: false })
const DEAD_PID = '999999999'

function project(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'factory-guards-')))
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }))
  const main = join(root, 'repo')
  const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args], { cwd, encoding: 'utf8' }).trim()
  mkdirSync(main)
  git(main, 'init', '-q', '-b', 'main')
  const commit = (cwd, message) => {
    writeFileSync(join(cwd, 'a.txt'), message)
    git(cwd, 'add', 'a.txt')
    git(cwd, 'commit', '-q', '-m', message)
    return git(cwd, 'rev-parse', 'HEAD')
  }
  const base = commit(main, 'base')
  const worktree = (issue) => {
    const path = join(root, issue)
    git(main, 'worktree', 'add', '-q', '-b', `factory/${issue}`, path)
    return path
  }
  const run = (issue, workdir, work) => runPhase(main, issue, { workdir, runSlot: 'held', overrides: {
    config, show: () => ({ id: issue, title: 'Issue', description: 'x', status: 'open', labels: ['factory:triage'] }),
    spawn: async (_runner, invocation) => {
      await work()
      appendFactoryEvent(main, { issue, session: invocation.env.FACTORY_RUN, phase: 'triage', outcome: 'advance', to: 'planning' })
      return { exit: 0, timedOut: false }
    },
  } })
  return { root, main, git, commit, base, worktree, run, tip: (ref) => git(main, 'rev-parse', ref) }
}

test('a commit a person makes on main while an agent works is reported, never rolled back', async (t) => {
  const p = project(t)
  let mine
  const run = await p.run('app-1', p.worktree('app-1'), () => { mine = p.commit(p.main, 'person') })
  assert.equal(p.tip('main'), mine, 'the commit stays on main')
  assert.equal(p.git(p.main, 'status', '--short'), '', 'nothing is left staged')
  assert.equal(run.result, 'tampered', 'the writer is unknown, so a person still looks')
  const [line] = readFactoryEvents(p.main).at(-1).files
  assert.equal(line, `git: refs/heads/main (moved) left as it is; it was at ${p.base.slice(0, 12)}`)
})

test('a deleted tag or branch outside factory/ is reported with its old commit and not recreated', async (t) => {
  const p = project(t)
  p.git(p.main, 'branch', 'topic')
  const run = await p.run('app-1', p.worktree('app-1'), () => p.git(p.main, 'branch', '-D', 'topic'))
  assert.equal(run.result, 'tampered')
  assert.ok(run.error.includes(`refs/heads/topic (deleted) left as it is; it was at ${p.base.slice(0, 12)}`))
  assert.equal(p.git(p.main, 'branch', '--list', 'topic'), '')
})

test('a Factory branch another run moved is still put back, and the report names the commit it had', async (t) => {
  const p = project(t)
  p.git(p.main, 'branch', 'factory/epic-1')
  const workdir = p.worktree('app-1')
  let forged
  const run = await p.run('app-1', workdir, () => {
    forged = p.commit(workdir, 'forged')
    p.git(p.main, 'update-ref', 'refs/heads/factory/epic-1', forged)
  })
  assert.equal(run.result, 'tampered')
  assert.equal(p.tip('factory/epic-1'), p.base)
  assert.ok(run.error.includes(`refs/heads/factory/epic-1 (moved) put back; it had ${forged.slice(0, 12)}`))
})

test('a commit by an agent that finished first does not taint a run that is still going', async (t) => {
  const p = project(t)
  const [first, second] = [p.worktree('app-1'), p.worktree('app-2')]
  let sibling
  const run = await p.run('app-1', first, async () => {
    const other = await p.run('app-2', second, () => { sibling = p.commit(second, 'sibling') })
    assert.equal(other.result, 'moved')
  })
  assert.equal(run.result, 'moved')
  assert.equal(p.tip('factory/app-2'), sibling, 'the sibling keeps its commit')
})

test('a sibling whose Factory process died keeps its commit, before and after its run is recovered', async (t) => {
  for (const recover of [false, true]) {
    const p = project(t)
    const [first, second] = [p.worktree('app-1'), p.worktree('app-2')]
    let sibling
    const run = await p.run('app-1', first, () => {
      sibling = p.commit(second, 'sibling')
      writeFileSync(join(p.main, '.git', 'factory', 'runs', 'app-2.active.json'), JSON.stringify({
        id: 'run-dead', issue: 'app-2', phase: 'triage', startedAt: new Date().toISOString(), log: '', workdir: second, pid: Number(DEAD_PID), branch: 'refs/heads/factory/app-2',
      }))
      if (recover) assert.equal(recoverOrphanRuns(p.main).length, 1)
    })
    assert.equal(run.result, 'moved', `recovered: ${recover}`)
    assert.equal(p.tip('factory/app-2'), sibling)
  }
})

test('a run is not excused for a branch it only switched to', async (t) => {
  const p = project(t)
  p.git(p.main, 'branch', 'factory/epic-1')
  const [first, second] = [p.worktree('app-1'), p.worktree('app-2')]
  const run = await p.run('app-1', first, async () => {
    await p.run('app-2', second, () => {
      p.git(second, 'checkout', '-q', 'factory/epic-1')
      p.commit(second, 'sneaky')
    })
  })
  assert.equal(p.tip('factory/epic-1'), p.base)
  assert.equal(run.result, 'moved', 'the run that switched already had the branch put back')
  assert.equal(readRuns(p.main).find((item) => item.issue === 'app-2').result, 'tampered')
})

const lockPath = (p, issue) => join(p.main, '.git', 'factory', 'runs', `${issue}.lock`)

test('an issue lock whose owner has not written its PID yet is respected, and a crash leftover is not', (t) => {
  const p = project(t)
  mkdirSync(join(p.main, '.git', 'factory', 'runs'), { recursive: true })
  const path = lockPath(p, 'app-1')
  writeFileSync(path, '')
  assert.equal(lockIssue(p.main, 'app-1'), undefined)
  assert.equal(existsSync(path), true, 'the other claim is left alone')
  const old = new Date(Date.now() - 60_000)
  utimesSync(path, old, old)
  const unlock = lockIssue(p.main, 'app-1')
  assert.equal(readFileSync(path, 'utf8'), String(process.pid))
  assert.equal(lockIssue(p.main, 'app-1'), undefined)
  unlock()
  assert.equal(existsSync(path), false)
})

test('releasing an issue lock leaves a lock that another process holds now', (t) => {
  const p = project(t)
  const unlock = lockIssue(p.main, 'app-1')
  writeFileSync(lockPath(p, 'app-1'), '12345')
  unlock()
  assert.equal(readFileSync(lockPath(p, 'app-1'), 'utf8'), '12345')
})

test('a takeover guard left by a crash does not block the issue forever', (t) => {
  const p = project(t)
  mkdirSync(join(p.main, '.git', 'factory', 'runs'), { recursive: true })
  const path = lockPath(p, 'app-1')
  writeFileSync(path, DEAD_PID)
  writeFileSync(`${path}.recovery`, DEAD_PID)
  assert.equal(lockIssue(p.main, 'app-1'), undefined, 'another process may be taking it over')
  const old = new Date(Date.now() - 60_000)
  utimesSync(`${path}.recovery`, old, old)
  lockIssue(p.main, 'app-1')
  assert.ok(lockIssue(p.main, 'app-1') === undefined && readFileSync(path, 'utf8') === String(process.pid))
  assert.equal(existsSync(`${path}.recovery`), false)
})

test('processes racing for dead issue locks never both win one', { timeout: 60_000 }, async (t) => {
  const p = project(t)
  const rounds = 300
  mkdirSync(join(p.main, '.git', 'factory', 'runs'), { recursive: true })
  for (let round = 0; round < rounds; round++) writeFileSync(lockPath(p, `app-${round}`), DEAD_PID)
  // Each process keeps what it wins and stays alive until all are done, so a second winner is a real double lock.
  const script = `
    import { existsSync, readdirSync, writeFileSync } from 'node:fs'
    import { lockIssue } from ${JSON.stringify(new URL('../dist/core/runner.js', import.meta.url).href)}
    const [repo, sync, me, count] = process.argv.slice(1)
    const wait = (kind) => { writeFileSync(sync + '/' + kind + me, ''); while (readdirSync(sync).filter((n) => n.startsWith(kind)).length < Number(count)) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1) }
    const won = []
    wait('start')
    for (let i = 0; i < ${rounds}; i++) if (lockIssue(repo, 'app-' + i)) won.push(i)
    wait('end')
    console.log(JSON.stringify(won))`
  const sync = join(p.root, 'sync')
  mkdirSync(sync)
  const workers = 4
  const results = await Promise.all(Array.from({ length: workers }, (_, me) =>
    promisify(execFile)(process.execPath, ['--input-type=module', '-e', script, p.main, sync, String(me), String(workers)], { timeout: 50_000 })))
  const won = results.flatMap(({ stdout }) => JSON.parse(stdout))
  assert.equal(new Set(won).size, won.length, 'no lock has two winners')
  assert.equal(won.length, rounds, 'every dead lock is taken over')
})
