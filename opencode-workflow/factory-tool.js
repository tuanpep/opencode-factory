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
        const content = await tool.run(sessionID, input ?? {})
        return { content }
      },
    })
  })
}
