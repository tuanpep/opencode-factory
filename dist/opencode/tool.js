export async function addFactoryTool(ctx, tool) {
    if (!ctx.tool?.transform)
        return;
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
                const sessionID = context?.sessionID;
                if (!context || !sessionID)
                    throw new Error(`${tool.name} needs the current factory session.`);
                const agents = tool.agents ?? ['factory'];
                if (!context.agent || !agents.includes(context.agent) || !context.messageID || !context.id) {
                    throw new Error(`${tool.name} requires an authenticated ${agents.join(' or ')} agent tool call.`);
                }
                await (tool.authorize ?? ((value) => authorizeFactory(ctx, sessionID, tool.name, value)))(context, input ?? {});
                const content = await tool.run(sessionID, input ?? {}, context);
                return { content };
            },
        });
    });
}
// One host permission check for a Factory action. `save` lets the person's answer stand for later calls.
export async function assertAction(ctx, { sessionID, context, action, resource, save = false }) {
    if (!ctx.permission?.assert)
        throw new Error('Factory requires host permission checks.');
    await ctx.permission.assert({ sessionID, ...toolSource(context), action, resources: [resource], ...(save ? { save: [resource] } : {}) });
}
// A station start: the action itself, then the child agent it runs as.
export async function authorizeFactory(ctx, sessionID, action, context) {
    await assertAction(ctx, { sessionID, context, action, resource: 'start', save: true });
    const agent = action === 'factory-intake' ? 'factory-triage' : action;
    await assertAction(ctx, { sessionID, context, action: 'subagent', resource: agent, save: true });
}
export function toolSource(context) {
    return context ? { agent: context.agent, source: { type: 'tool', messageID: context.messageID, id: context.id } } : {};
}
