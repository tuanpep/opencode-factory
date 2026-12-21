// OpenCode adapter for epic automation in core/auto.ts.
import { CONFIG_APPROVER, autoLogPath, autoRunning, describeAuto, epicShippingPending, needsShippingApproval, previewEpic, readAutoState, readAutoStates, sameEpicPreview, spawnAutoDetached, startEpic, unapprovedEpicChildren, type AutoDeps, type EpicPreview } from '../core/auto.ts'
import { readFactoryConfig, withConfigNote } from '../core/config.ts'
import { sessionDirectory } from './board.ts'
import type { HostContext, ToolContext } from './host.ts'
import { addFactoryTool, assertAction } from './tool.ts'

export interface AutoToolOverrides {
  env?: NodeJS.ProcessEnv
  deps?: AutoDeps
  spawn?: typeof spawnAutoDetached
}

const displayedPlans = new WeakMap<HostContext, Map<string, EpicPreview>>()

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
  const key = JSON.stringify([sessionID, directory, epic])
  if (action === 'plan') {
    const preview = await previewEpic(directory, epic, overrides.deps)
    const plans = displayedPlans.get(ctx) ?? new Map<string, EpicPreview>()
    plans.delete(key)
    plans.set(key, preview)
    if (plans.size > 128) {
      const oldest = plans.keys().next().value
      if (oldest !== undefined) plans.delete(oldest)
    }
    displayedPlans.set(ctx, plans)
    return withConfigNote(directory, preview.text)
  }
  if (action !== 'start') throw new Error('factory_auto action must be plan, start, or status.')
  // A headless phase run has nobody to approve a plan and must not start other work.
  if (env.FACTORY_RUN) throw new Error('A Factory phase run cannot start epic automation.')
  const existing = readAutoState(directory, epic)
  const config = overrides.deps?.config ?? readFactoryConfig(directory, { requireTest: false })
  const reapprove = existing && epicShippingPending(existing, config) && needsShippingApproval(existing, config)
  if (existing && epicShippingPending(existing, config) && !reapprove) {
    const { pid, log } = (overrides.spawn ?? spawnAutoDetached)(directory, epic, env)
    return `Factory auto is shipping ${epic} in the background (process ${pid ?? 'unknown'}). Log: ${log}. Check progress with factory_auto action status.\n\n${describeAuto(existing, true)}`
  }
  const preview = await previewEpic(directory, epic, overrides.deps)
  const shown = displayedPlans.get(ctx)?.get(key)
  if (shown && (!shown.autoApprove || !preview.autoApprove) && !sameEpicPreview(preview, shown)) {
    throw new Error(`${epic}: the plan changed since it was displayed. Run action: plan and review it before starting.`)
  }
  if (preview.problems.length) throw new Error(preview.text)
  const unapproved = unapprovedEpicChildren(preview, existing)
  if (!existing || unapproved.length || reapprove) {
    if (preview.autoApprove) {
      // Full auto: the committed config approves the plan; nobody is asked.
      await startEpic(directory, epic, { ...overrides.deps, approvedBy: CONFIG_APPROVER })
    } else {
      if (!shown) throw new Error(`${epic}: run factory_auto action: plan and review it before starting.`)
      // Bind the host's answer to this preview, not a plan that changed during the dialog.
      await assertAction(ctx, { sessionID, context, action: 'factory_auto', resource: `approve:${epic}` })
      await startEpic(directory, epic, { ...overrides.deps, approvedBy: `person (opencode session ${sessionID})`, approvedPreview: shown })
    }
  }
  displayedPlans.get(ctx)?.delete(key)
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
      'Automate a Beads epic whose children and dependencies are the plan. plan: show the waves, Files: claims, and blockers. start: ask the person to approve the displayed plan, and ask again for new or changed scope, unless committed autoApprove delegates approvals to Factory. A background process builds ready children in parallel worktrees, reviews them, and merges them serially into factory/<epic> after integrate and any holdout pass. It ships only if configured. Even with autoApprove, hard guards, injection-suspect issues, and unresolved run or merge failures can wait for a person. Rerun start to resume. status: show progress and holds.',
    agents: ['factory'],
    properties: {
      action: { type: 'string', enum: ['plan', 'start', 'status'] },
      epic: { type: 'string', description: 'Beads epic ID. Optional for status.' },
    },
    required: ['action'],
    // Plan and status only read; start handles approval inside the tool.
    authorize: async () => {},
    run(sessionID, input, context) {
      return factoryAuto(ctx, { sessionID, input, context, overrides })
    },
  })
}
