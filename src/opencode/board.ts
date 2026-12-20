// OpenCode adapter for the Factory board in core/board.ts.
import { OPEN_PHASES, RATINGS, checkPlan, describeBoard, moveIssue, parseReport, parseVerdict, type Approver, type ReadText } from '../core/board.ts'
import { channelEnabled, channelRequest } from '../core/channel.ts'
import { appendFactoryEvent } from '../core/state.ts'
import type { AppendEvent, BeadsClient, Clock, Report } from '../core/types.ts'
import type { HostContext, JsonSchemaProperty, ToolContext } from './host.ts'
import { addFactoryTool, assertAction } from './tool.ts'

export interface BoardOverrides {
  env?: NodeJS.ProcessEnv
  beads?: Partial<BeadsClient>
  now?: Clock
  appendEvent?: AppendEvent
  readPlan?: ReadText
}

// When the harness runs OpenCode headless (FACTORY_RUN is set), nobody can answer a host prompt, so
// approvals wait on record for `factory approve` instead.
export function hostApprover(ctx: HostContext, sessionID: string, context: ToolContext | undefined, env: NodeJS.ProcessEnv = process.env): Approver | undefined {
  if (env.FACTORY_RUN) return undefined
  return async (report) => {
    await assertAction(ctx, { sessionID, context, action: 'factory_approve', resource: `${report.phase}:${report.outcome}` })
    return 'approved'
  }
}

interface OutcomeCall {
  sessionID: string
  context: ToolContext | undefined
  report: Report
  extra?: Record<string, unknown>
  overrides?: BoardOverrides
}

// A headless phase run (FACTORY_RUN) acts only on its own issue, and its moves are recorded under the run's ID so
// `factory run` can tell which run ended the phase. The OpenCode session is kept beside it.
// It fails closed: a run that does not name its issue acts on none, and a phase run ends only its own phase.
export function headlessActor(sessionID: string, issue: string, agent: string, env: NodeJS.ProcessEnv = process.env, phase?: string): { session: string; agent: string; extra: Record<string, unknown> } {
  if (!env.FACTORY_RUN) return { session: sessionID, agent, extra: {} }
  if (!env.FACTORY_ISSUE) throw new Error('This Factory run names no issue (FACTORY_ISSUE), so it cannot act on any.')
  if (issue !== env.FACTORY_ISSUE) throw new Error(`This Factory run is for ${env.FACTORY_ISSUE}; it cannot act on ${issue}.`)
  if (phase !== undefined && env.FACTORY_PHASE && phase !== env.FACTORY_PHASE) throw new Error(`This Factory run is the ${env.FACTORY_PHASE} phase; it cannot end ${phase}.`)
  return { session: env.FACTORY_RUN, agent, extra: { hostSession: sessionID } }
}

export async function applyOutcome(ctx: HostContext, { sessionID, context, report, extra = {}, overrides = {} }: OutcomeCall): Promise<string> {
  const actor = headlessActor(sessionID, report.issue, context?.agent ?? 'command', overrides.env, report.phase)
  const directory = await sessionDirectory(ctx, sessionID)
  return moveIssue(directory, report, {
    approve: hostApprover(ctx, sessionID, context, overrides.env),
    beads: overrides.beads,
    now: overrides.now,
    appendEvent: overrides.appendEvent ?? appendFactoryEvent,
    actor: { session: actor.session, agent: actor.agent },
    extra: { ...actor.extra, ...extra },
  })
}

export async function reportFactoryOutcome(
  ctx: HostContext,
  { sessionID, context, input, overrides = {} }: { sessionID: string; context: ToolContext | undefined; input: unknown; overrides?: BoardOverrides },
): Promise<string> {
  // Inside a phase run the parent writes the state; this process only asks (core/channel.ts).
  if (channelEnabled(overrides.env ?? process.env)) return channelRequest('report', { ...(input as object), hostSession: sessionID }, overrides.env ?? process.env)
  return applyOutcome(ctx, { sessionID, context, report: parseReport(input, context?.agent), overrides })
}

// The checkout a session works in; a child session without one inherits its parent's.
export async function sessionDirectory(ctx: HostContext, sessionID: string): Promise<string> {
  let session = await ctx.session.get({ sessionID })
  for (let depth = 0; typeof session?.location?.directory !== 'string' && session?.parentID && depth < 4; depth++) {
    session = await ctx.session.get({ sessionID: session.parentID })
  }
  const directory = session?.location?.directory
  if (typeof directory !== 'string' || !directory) throw new Error('Factory needs a session checkout directory.')
  return directory
}

/** The hidden agents `factory run` uses for each phase under the OpenCode session runner. */
export const RUN_AGENTS = ['factory-run-triage', 'factory-run-planning', 'factory-run-building', 'factory-run-review']

function authorizeAs(ctx: HostContext, action: string, resource: (context: ToolContext, input: Record<string, unknown>) => string) {
  return (context: ToolContext, input: Record<string, unknown>) => assertAction(ctx, { sessionID: context.sessionID, context, action, resource: resource(context, input) })
}

export async function registerFactoryBoard(ctx: HostContext, overrides: BoardOverrides = {}): Promise<void> {
  const issue: JsonSchemaProperty = { type: 'string', description: 'Beads issue ID.' }
  const reason: JsonSchemaProperty = { type: 'string', description: 'The verdict in a few sentences, at most 1000 characters.' }
  const summary: JsonSchemaProperty = { type: 'string', description: 'Optional handoff text, such as the triage receipt.' }
  await addFactoryTool(ctx, {
    name: 'factory_report_outcome',
    description: `End a Factory phase with one outcome. The plugin checks the issue's current phase, asks a person for outcomes that need approval, moves the Beads label, and records the event. Planning advances only through submit_plan, and a review ends through factory_record_review_verdict. Phases and outcomes: ${describeBoard()}.`,
    agents: ['factory', 'factory-triage', ...RUN_AGENTS],
    properties: {
      issue,
      phase: { type: 'string', enum: OPEN_PHASES, description: 'The phase this report ends; it must match the issue.' },
      outcome: { type: 'string', description: 'One outcome allowed from that phase.' },
      reason,
      summary,
      artifact: { type: 'string', description: 'Optional repo-relative Markdown artifact.' },
      ratings: {
        type: 'object',
        description: 'Triage only.',
        properties: Object.fromEntries(Object.entries(RATINGS).map(([name, values]) => [name, { type: 'string', enum: values }])),
        additionalProperties: false,
      },
    },
    required: ['issue', 'phase', 'outcome', 'reason'],
    authorize: authorizeAs(ctx, 'factory_report_outcome', (_context, input) => `${input.phase}:${input.outcome}`),
    run(sessionID, input, context) {
      return reportFactoryOutcome(ctx, { sessionID, context, input, overrides })
    },
  })
  await addFactoryTool(ctx, {
    name: 'submit_plan',
    description: 'Submit the written plan for a planning issue. The plugin checks the plan file and its sections, then asks a person to approve; approval moves the issue to building.',
    agents: ['factory', 'factory-run-planning'],
    properties: { issue, plan: { type: 'string', description: 'The plan path, .factory/plans/<issue>.md.' }, reason: { ...reason, description: 'The approach in a few sentences.' } },
    required: ['issue', 'plan', 'reason'],
    authorize: authorizeAs(ctx, 'submit_plan', () => 'planning:advance'),
    async run(sessionID, input, context) {
      const env = overrides.env ?? process.env
      if (channelEnabled(env)) return channelRequest('submit-plan', { issue: input.issue, plan: input.plan, reason: input.reason, hostSession: sessionID }, env)
      const report = parseReport({ issue: input.issue, phase: 'planning', outcome: 'advance', reason: input.reason, artifact: input.plan }, context?.agent, 'submit_plan')
      checkPlan(await sessionDirectory(ctx, sessionID), input.plan, overrides.readPlan)
      return applyOutcome(ctx, { sessionID, context, report, overrides })
    },
  })
  await addFactoryTool(ctx, {
    name: 'factory_record_review_verdict',
    description:
      'Record the review verdict for an issue in review. approve (no blocking findings) asks a person, then closes the issue as done; request-changes (one or more blocking findings) sends it back to building. Follow-ups never block.',
    agents: ['factory', 'review', 'factory-run-review'],
    properties: {
      issue,
      verdict: { type: 'string', enum: ['approve', 'request-changes'] },
      reason,
      blocking: { type: 'array', items: { type: 'string' }, description: 'Findings that must be fixed before the change can land.' },
      followUps: { type: 'array', items: { type: 'string' }, description: 'Non-blocking findings for new issues.' },
      summary: { type: 'string', description: 'Optional full review text.' },
    },
    required: ['issue', 'verdict', 'reason'],
    authorize: authorizeAs(ctx, 'factory_record_review_verdict', (_context, input) => `review:${input.verdict}`),
    run(sessionID, input, context) {
      const env = overrides.env ?? process.env
      if (channelEnabled(env)) return channelRequest('verdict', { ...input, hostSession: sessionID }, env)
      const { report, extra } = parseVerdict(input)
      return applyOutcome(ctx, { sessionID, context, report, extra, overrides })
    },
  })
}
