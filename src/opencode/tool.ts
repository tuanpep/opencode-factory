import type { HostContext, JsonSchemaProperty, ToolContext } from './host.ts'

export interface FactoryTool {
  name: string
  description: string
  /** Agents allowed to call the tool; `factory` when omitted. */
  agents?: string[]
  properties: Record<string, JsonSchemaProperty>
  required: string[]
  /** Runs before `run`; throws to refuse. Defaults to a station start check. */
  authorize?: (context: ToolContext, input: Record<string, unknown>) => Promise<void>
  run(sessionID: string, input: Record<string, unknown>, context: ToolContext): Promise<string>
}

export async function addFactoryTool(ctx: HostContext, tool: FactoryTool): Promise<void> {
  if (!ctx.tool?.transform) return
  await ctx.tool.transform((editor) => {
    editor.add({
      name: tool.name,
      description: tool.description,
      input: {
        type: 'object',
        properties: tool.properties,
        required: tool.required,
        additionalProperties: false,
      },
      async execute(input, context) {
        const sessionID = context?.sessionID
        if (!context || !sessionID) throw new Error(`${tool.name} needs the current factory session.`)
        const agents = tool.agents ?? ['factory']
        if (!context.agent || !agents.includes(context.agent) || !context.messageID || !context.id) {
          throw new Error(`${tool.name} requires an authenticated ${agents.join(' or ')} agent tool call.`)
        }
        await (tool.authorize ?? ((value) => authorizeFactory(ctx, sessionID, tool.name, value)))(context, input ?? {})
        const content = await tool.run(sessionID, input ?? {}, context)
        return { content }
      },
    })
  })
}

export interface ActionCheck {
  sessionID: string
  context?: ToolContext | undefined
  action: string
  resource: string
  save?: boolean
}

// One host permission check for a Factory action. `save` lets the person's answer stand for later calls.
export async function assertAction(ctx: HostContext, { sessionID, context, action, resource, save = false }: ActionCheck): Promise<void> {
  if (!ctx.permission?.assert) throw new Error('Factory requires host permission checks.')
  await ctx.permission.assert({ sessionID, ...toolSource(context), action, resources: [resource], ...(save ? { save: [resource] } : {}) })
}

// A station start: the action itself, then the child agent it runs as.
export async function authorizeFactory(ctx: HostContext, sessionID: string, action: string, context?: ToolContext): Promise<void> {
  await assertAction(ctx, { sessionID, context, action, resource: 'start', save: true })
  const agent = action === 'factory-intake' ? 'factory-triage' : action
  await assertAction(ctx, { sessionID, context, action: 'subagent', resource: agent, save: true })
}

export function toolSource(context: ToolContext | undefined) {
  return context ? { agent: context.agent, source: { type: 'tool' as const, messageID: context.messageID, id: context.id } } : {}
}
