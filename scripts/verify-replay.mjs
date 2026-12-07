import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'

// Synthetic negative control: the handler runs before authorization.
async function preAuthorizationTool(ctx, tool, authorizeFactory) {
  await ctx.tool.transform(editor => editor.add({
    async execute(input, context) {
      const content = await tool.run(context.sessionID, input ?? {})
      await authorizeFactory(ctx, context.sessionID, tool.name, context)
      return { content }
    },
  }))
}

const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const candidateSource = new URL('../opencode-workflow/factory-tool.js', import.meta.url)

async function diagnostic(register, deny) {
  let registered, handlerCalls = 0, children = 0, error = null
  const ctx = {
    tool: { transform: async fn => fn({ add: tool => { registered = tool } }) },
    permission: { assert: async () => { if (deny) throw new Error('station denied') } },
    session: { create: async () => { children++ } },
  }
  await register(ctx, { name: 'factory-intake', properties: {}, required: [], run: async () => {
    handlerCalls++
    await ctx.session.create()
    return 'ok'
  } })
  try {
    await registered.execute({}, { sessionID: 's', agent: 'factory', messageID: 'm', id: 't' })
  } catch (caught) { error = caught.message }
  return { error, handlerCalls, children }
}

// Source hash binds the repository wrapper, not an entire patch or dependency tree.
export async function verifyFixture({ scenario = 'denied' } = {}) {
  if (!['denied', 'allowed'].includes(scenario)) throw new Error('Invalid fixture input')
  const sourceBefore = hash(await readFile(candidateSource))
  const { addFactoryTool, authorizeFactory } = await import(`${candidateSource.href}?fixture=${sourceBefore}`)
  const baseline = await diagnostic((ctx, tool) => preAuthorizationTool(ctx, tool, authorizeFactory), scenario === 'denied')
  const candidate = await diagnostic(addFactoryTool, scenario === 'denied')
  const sourceAfter = hash(await readFile(candidateSource))
  const verified = scenario === 'denied' && baseline.error === 'station denied' && candidate.error === 'station denied' &&
    baseline.handlerCalls === 1 && baseline.children === 1 && candidate.handlerCalls === 0 && candidate.children === 0
  return { kind: 'local-wrapper-evidence-v1', scenario, sourceHash: sourceBefore, baseline, candidate,
    verdict: sourceBefore === sourceAfter && verified ? 'verified' : 'inconclusive' }
}

export async function replayFixture(evidence) {
  if (evidence?.kind !== 'local-wrapper-evidence-v1' || !['denied', 'allowed'].includes(evidence.scenario)) return { verdict: 'inconclusive', reason: 'invalid-evidence' }
  if (hash(await readFile(candidateSource)) !== evidence.sourceHash) return { verdict: 'stale' }
  const current = await verifyFixture({ scenario: evidence.scenario })
  if (current.sourceHash !== evidence.sourceHash) return { verdict: 'stale' }
  if (JSON.stringify(current) !== JSON.stringify(evidence)) return { verdict: 'inconclusive', reason: 'evidence-mismatch' }
  return current
}
