// OpenCode adapter for epic automation in core/auto.ts.
import { CONFIG_APPROVER, autoLogPath, autoRunning, describeAuto, epicShippingPending, previewEpic, readAutoState, readAutoStates, spawnAutoDetached, startEpic, type AutoDeps } from '../core/auto.ts'
import { readFactoryConfig, withConfigNote } from '../core/config.ts'
import { sessionDirectory } from './board.ts'
import type { HostContext, ToolContext } from './host.ts'
import { addFactoryTool, assertAction } from './tool.ts'

export interface AutoToolOverrides {
  env?: NodeJS.ProcessEnv
  deps?: AutoDeps
  spawn?: typeof spawnAutoDetached
}

export async function factoryAuto(
  ctx: HostContext,
  { sessionID, input, context, overrides = {} }: { sessionID: string; input: Record<string, unknown>; context: ToolContext | undefined; overrides?: AutoToolOverrides },
): Promise<string> {
  const env = overrides.env ?? process.env
  const directory = await sessionDirectory(ctx, sessionID)
  const action = input.action
  const epic = typeof input.epic === 'string' ? input.epic : undefined
  if (action === 'status') {
    const states = epic ? [readAutoState(directory, epic)].filter((state) => state !== undefined) : readAutoStates(directory)
    if (!states.length) return epic ? `${epic} is not automated.` : 'No automated epics.'
    return withConfigNote(directory, states.map((state) => `${describeAuto(state)}${autoRunning(directory, state.epic) ? `\n(running now; log: ${autoLogPath(directory, state.epic)})` : ''}`).join('\n\n'))
  }
  if (!epic) throw new Error('factory_auto needs the epic ID.')
  if (action === 'plan') return withConfigNote(directory, (await previewEpic(directory, epic, overrides.deps)).text)
  if (action !== 'start') throw new Error('factory_auto action must be plan, start, or status.')
  // A headless phase run has nobody to approve a plan and must not start other work.
  if (env.FACTORY_RUN) throw new Error('A Factory phase run cannot start epic automation.')
  const existing = readAutoState(directory, epic)
  const config = overrides.deps?.config ?? readFactoryConfig(directory, { requireTest: false })
  if (existing && epicShippingPending(existing, config)) {
    const { pid, log } = (overrides.spawn ?? spawnAutoDetached)(directory, epic, env)
    return `Factory auto is shipping ${epic} in the background (process ${pid ?? 'unknown'}). Log: ${log}. Check progress with factory_auto action status.\n\n${describeAuto(existing, true)}`
  }
  const preview = await previewEpic(directory, epic, overrides.deps)
  if (preview.problems.length) throw new Error(preview.text)
  const unapproved = preview.children.filter((child) => !existing?.planned?.includes(child.id))
  if (!existing || unapproved.length) {
    if (preview.autoApprove) {
      // Full auto: the committed config approves the plan; nobody is asked.
      await startEpic(directory, epic, { ...overrides.deps, approvedBy: CONFIG_APPROVER })
    } else {
      // The host asks the person, once per epic: this is the plan approval.
      await assertAction(ctx, { sessionID, context, action: 'factory_auto', resource: `approve:${epic}` })
      await startEpic(directory, epic, { ...overrides.deps, approvedBy: `person (opencode session ${sessionID})` })
    }
  }
  const { pid, log } = (overrides.spawn ?? spawnAutoDetached)(directory, epic, env)
  const shipNote = config.ship
    ? 'When every child lands, the same process ships per the committed ship setting; your branch is untouched until then.'
    : 'Nothing is pushed and your branch is untouched.'
  return `Factory auto is building ${epic} in the background (process ${pid ?? 'unknown'}). Children merge into factory/${epic}; ${shipNote} Log: ${log}. Check progress with factory_auto action status.\n\n${withConfigNote(directory, preview.text)}`
}

export async function registerFactoryAuto(ctx: HostContext, overrides: AutoToolOverrides = {}): Promise<void> {
  await addFactoryTool(ctx, {
    name: 'factory_auto',
    description:
      'Automate a Beads epic whose children and dependencies are the plan. plan: show the waves, Files: claims, and blockers. start: the person approves the plan once, then a background process builds ready children in parallel git worktrees, reviews each, merges it into factory/<epic> through a serial merge queue that runs the committed integrate check, and ships when factory.json has a ship setting. Rerun start to resume building or shipping. status: progress and what waits for the person.',
    agents: ['factory'],
    properties: {
      action: { type: 'string', enum: ['plan', 'start', 'status'] },
      epic: { type: 'string', description: 'Beads epic ID. Optional for status.' },
    },
    required: ['action'],
    // Plan and status only read; start asks the person inside the run.
    authorize: async () => {},
    run(sessionID, input, context) {
      return factoryAuto(ctx, { sessionID, input, context, overrides })
    },
  })
}
