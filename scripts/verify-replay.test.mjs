import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp, mkdir, copyFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { replayFixture, verifyFixture } from './verify-replay.mjs'

test('same real wrapper diagnostic distinguishes synthetic negative control and replays', async () => {
  const evidence = await verifyFixture()
  assert.equal(evidence.verdict, 'verified')
  assert.deepEqual(evidence.baseline, { error: 'station denied', handlerCalls: 1, children: 1 })
  assert.deepEqual(evidence.candidate, { error: 'station denied', handlerCalls: 0, children: 0 })
  assert.deepEqual(await replayFixture(evidence), evidence)
  assert.equal((await replayFixture({ ...evidence, verdict: 'inconclusive' })).reason, 'evidence-mismatch')
  const vacuous = await verifyFixture({ scenario: 'allowed' })
  assert.equal(vacuous.verdict, 'inconclusive')
  assert.deepEqual(vacuous.baseline, vacuous.candidate)
})

test('editing copied wrapper bytes makes evidence stale', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'verify-replay-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  await mkdir(join(dir, 'scripts'))
  await mkdir(join(dir, 'opencode-workflow'))
  await writeFile(join(dir, 'package.json'), '{"type":"module"}')
  await copyFile(new URL('./verify-replay.mjs', import.meta.url), join(dir, 'scripts', 'verify-replay.mjs'))
  const wrapper = join(dir, 'opencode-workflow', 'factory-tool.js')
  await copyFile(new URL('../opencode-workflow/factory-tool.js', import.meta.url), wrapper)
  const fixture = await import(pathToFileURL(join(dir, 'scripts', 'verify-replay.mjs')).href)
  const evidence = await fixture.verifyFixture()
  assert.equal(evidence.verdict, 'verified')
  await writeFile(wrapper, 'this will not parse!')
  const freshFixture = await import(`${pathToFileURL(join(dir, 'scripts', 'verify-replay.mjs')).href}?fresh`)
  assert.equal((await freshFixture.replayFixture(evidence)).verdict, 'stale')
})
