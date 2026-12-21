// Deterministic scheduler model. Run: node bench/schedule.mjs
// One simulated second per pass; no models, subprocesses, network, real locks or publishing.
import assert from 'node:assert/strict'
import { claimsOverlap } from '../dist/core/worktree.js'

function workload(shape) {
  return ['a', 'b'].flatMap((epic) => Array.from({ length: 12 }, (_, index) => ({
    id: `${epic}.${index}`, epic, index,
    claims: index === 0 ? ['src/shared/**'] : index === 1 ? ['src/shared/retry.ts'] : [`src/task-${index}.ts`],
    exclusive: index === 4,
    // An already tracked retry becomes eligible while the first build may still be running.
    retry: index === 1, ready: index === 1 ? 1 : 0,
    after: shape === 'dependent' && index >= 6 ? `${epic}.${index - 6}` : undefined,
    build: 4 + (index * 3 % 7), review: 2 + index % 4, integrate: 2 + index % 3,
  })))
}

const incompatible = (a, b) => a.epic === b.epic && (a.exclusive || b.exclusive || claimsOverlap(a.claims, b.claims))
const p95 = (values) => [...values].sort((a, b) => a - b)[Math.ceil(values.length * 0.95) - 1]

function simulate(shape, slots, policy) {
  const tasks = workload(shape).map((task) => ({ ...task, phase: 'build' }))
  const active = []
  const buildWait = []
  const mergeWait = []
  const firstDependent = {}
  const epicDone = {}
  const done = new Map()
  const queues = new Map(['a', 'b'].map((epic) => [epic, []]))
  let idleSlotSeconds = 0
  let misses = 0
  let retryConflictPasses = 0
  let exclusiveConflictPasses = 0
  let invalidOverlaps = 0
  let phaseFirst = false
  for (let time = 0; time <= 1000; time++) {
    for (const run of active.filter((run) => run.end === time)) {
      active.splice(active.indexOf(run), 1)
      const task = run.task
      if (run.phase === 'integrate') {
        task.phase = 'done'
        done.set(task.id, time)
        epicDone[task.epic] = time
      } else {
        task.phase = run.phase === 'build' ? 'review' : 'integrate'
        if (task.phase === 'integrate') {
          task.mergeReady = time
          queues.get(task.epic).push(task)
        }
      }
    }
    if (done.size === tasks.length) return {
      reviewReadyToCheckStartP95: p95(mergeWait), buildWaitP95: p95(buildWait), maxBuildWait: Math.max(...buildWait),
      firstDependent: Object.keys(firstDependent).length ? firstDependent : null,
      idleSlotSeconds, totalEpicTime: time, epicDone, misses, retryConflictPasses, exclusiveConflictPasses, invalidOverlaps,
    }

    // Rotate which epic sees the shared pool first to avoid a fixed process-order bias.
    const epics = time % 2 ? ['b', 'a'] : ['a', 'b']
    const mergeCandidates = () => epics.flatMap((epic) => {
      const head = queues.get(epic)[0]
      return head && !active.some((run) => run.phase === 'integrate' && run.task.epic === epic) ? [head] : []
    })
    const launch = (task) => {
      assert.ok(active.length < slots)
      const phase = task.phase
      active.push({ task, phase, end: time + task[phase] })
      task.phase = 'running'
    }
    const integrate = (task) => {
      queues.get(task.epic).shift()
      mergeWait.push(time - task.mergeReady)
      launch(task)
    }
    if (policy === 'aging' && active.length < slots) {
      if (phaseFirst) phaseFirst = false
      else {
        const aged = mergeCandidates().filter((task) => task.missed)
          .sort((a, b) => a.mergeReady - b.mergeReady || a.id.localeCompare(b.id))[0]
        if (aged) {
          integrate(aged)
          phaseFirst = true
        }
      }
    }

    for (const epic of epics) {
      const candidates = tasks.filter((task) => task.epic === epic && (task.phase === 'review' || task.phase === 'build')
        && task.ready <= time && (!task.after || done.has(task.after)))
        .sort((a, b) => Number(b.retry || b.phase === 'review') - Number(a.retry || a.phase === 'review') || a.index - b.index)
      for (const task of candidates) {
        const conflict = active.some((run) => run.phase !== 'integrate' && incompatible(task, run.task))
        if (conflict) {
          if (task.retry) retryConflictPasses++
          if (task.exclusive) exclusiveConflictPasses++
          continue
        }
        if (active.length === slots) continue
        if (task.phase === 'build') {
          buildWait.push(time - Math.max(task.ready, done.get(task.after) ?? 0))
          if (task.after) firstDependent[epic] ??= time
        }
        launch(task)
      }
    }
    for (const task of mergeCandidates()) {
      if (active.length < slots) integrate(task)
      else {
        task.missed = true
        misses++
      }
    }
    const phases = active.filter((run) => run.phase !== 'integrate')
    for (const [i, run] of phases.entries()) {
      invalidOverlaps += phases.slice(i + 1).filter((other) => incompatible(run.task, other.task)).length
    }
    idleSlotSeconds += slots - active.length
  }
  throw new Error(`${shape}/${slots}/${policy}: unfinished at simulation limit (possible starvation)`)
}

const rows = []
for (const shape of ['wide', 'dependent']) {
  for (const slots of [1, 2, 4]) {
    for (const policy of ['current', 'aging']) {
      const result = simulate(shape, slots, policy)
      assert.equal(result.invalidOverlaps, 0)
      assert.ok(result.retryConflictPasses > 0 && result.exclusiveConflictPasses > 0)
      rows.push({ shape, slots, policy, ...result })
    }
  }
}
console.log(JSON.stringify(rows, null, 2))
