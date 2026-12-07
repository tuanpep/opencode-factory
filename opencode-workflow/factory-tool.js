export async function addFactoryTool(ctx, tool) {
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
        if (!sessionID) throw new Error(`${tool.name} needs the current factory session.`)
        if (context.agent !== 'factory' || !context.messageID || !context.id) throw new Error(`${tool.name} requires an authenticated factory agent tool call.`)
        await authorizeFactory(ctx, sessionID, tool.name, context)
        const content = await tool.run(sessionID, input ?? {})
        return { content }
      },
    })
  })
}

export async function authorizeFactory(ctx, sessionID, action, context) {
  if (!ctx.permission?.assert) throw new Error('Factory requires host permission checks.')
  await ctx.permission.assert({
    sessionID,
    ...(context ? { agent: context.agent, source: { type: 'tool', messageID: context.messageID, id: context.id } } : {}),
    action,
    resources: ['start'],
    save: ['start'],
  })
  const agent = action === 'factory-intake' ? 'factory-triage' : action
  await ctx.permission.assert({
    sessionID,
    ...(context ? { agent: context.agent, source: { type: 'tool', messageID: context.messageID, id: context.id } } : {}),
    action: 'subagent', resources: [agent], save: [agent],
  })
}
