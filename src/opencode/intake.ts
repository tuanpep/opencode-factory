// OpenCode adapter for intake in core/intake.ts.
import { intakeIssue, parseFactoryIntake, type IntakeOverrides } from '../core/intake.ts'
import { hasAttachments, type HostContext } from './host.ts'
import { addFactoryTool, authorizeFactory } from './tool.ts'
import { assertFactoryTriageAgent, openFactoryTriage } from './triage.ts'

const usage = 'Usage: /factory-intake <beads-id>'

export interface IntakeCall {
  sessionID: string
  text: unknown
  attachments?: boolean
  overrides?: IntakeOverrides
}

export async function runFactoryIntake(ctx: HostContext, { sessionID, text, attachments = false, overrides = {} }: IntakeCall): Promise<string> {
  if (attachments) throw new Error(usage)
  let key: string
  try {
    ;({ key } = parseFactoryIntake(typeof text === 'string' ? text : ''))
  } catch {
    throw new Error(usage)
  }
  assertFactoryTriageAgent(ctx)
  const parent = await ctx.session.get({ sessionID })
  const directory = parent.location?.directory
  if (typeof directory !== 'string' || !directory) throw new Error('Factory intake needs a session checkout directory.')
  const { message } = await intakeIssue(directory, {
    key,
    session: sessionID,
    overrides,
    startTriage: (packet) => openFactoryTriage(ctx, { sessionID, packet }),
  })
  await ctx.session.synthetic({ sessionID, text: message })
  return message
}

export async function registerFactoryIntake(ctx: HostContext, overrides: IntakeOverrides = {}): Promise<void> {
  const run = (sessionID: string, text: unknown, attachments = false) => runFactoryIntake(ctx, { sessionID, text, attachments, overrides })
  const description = 'Read one local Beads issue, write an intake packet, and start triage.'
  await ctx.command.transform((editor) =>
    editor.add({
      name: 'factory-intake',
      description,
      async execute({ sessionID, prompt }) {
        await authorizeFactory(ctx, sessionID, 'factory-intake')
        await run(sessionID, prompt.text ?? '', hasAttachments(prompt))
      },
    }),
  )
  await addFactoryTool(ctx, {
    name: 'factory-intake',
    description,
    properties: { issue: { type: 'string', description: 'Beads issue ID, such as app-a1b2.' } },
    required: ['issue'],
    run(sessionID, input) {
      return run(sessionID, input.issue)
    },
  })
}
