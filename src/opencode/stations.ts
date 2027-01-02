// OpenCode adapter for the repro and fix stations in core/stations.ts.
import { channelEnabled, channelRequest } from '../core/channel.ts'
import { runFix, runRepro, type StationOverrides, type StationRun } from '../core/stations.ts'
import { headlessActor, sessionDirectory } from './board.ts'
import { hasAttachments, type HostContext, type JsonSchemaProperty } from './host.ts'
import { addFactoryTool, assertAction } from './tool.ts'

type StationID = 'factory-repro' | 'factory-fix'

interface Station {
  description: string
  usage: string
  args: string[]
  endpoint: 'repro' | 'fix'
  properties: Record<string, JsonSchemaProperty>
  run: (directory: string, options: StationRun) => Promise<string>
}

const issue = (description: string): JsonSchemaProperty => ({ type: 'string', description })

const STATIONS: Record<StationID, Station> = {
  'factory-repro': {
    description: 'Prove a bug: run one new test on the unchanged HEAD in a throwaway worktree with the test command committed in factory.json. It must fail there.',
    usage: 'Usage: /factory-repro <beads-id> <test-file> [--expect <failure text>] (no attachments)',
    args: ['issue', 'test'],
    endpoint: 'repro',
    properties: {
      issue: issue('Beads issue ID in the planning or building phase.'),
      test: { type: 'string', description: 'Repo-relative path of the new test file that should fail on HEAD.' },
      expect: { type: 'string', description: 'Optional text the failure output must contain, showing it fails for the reported reason.' },
    },
    run: runRepro,
  },
  'factory-fix': {
    description: 'Check a fix: rerun the failing repro test, unchanged, on the current checkout with the same committed command. It must pass.',
    usage: 'Usage: /factory-fix <beads-id> (no attachments)',
    args: ['issue'],
    endpoint: 'fix',
    properties: { issue: issue('Beads issue ID with a failing repro receipt.') },
    run: runFix,
  },
}

async function registerStation(ctx: HostContext, id: StationID, overrides: StationOverrides): Promise<void> {
  const station = STATIONS[id]
  const run = async (sessionID: string, input: unknown, signal?: AbortSignal) => {
    const issue = typeof (input as { issue?: unknown })?.issue === 'string' ? (input as { issue: string }).issue : ''
    const { session } = headlessActor(sessionID, issue, id, overrides.env)
    // Inside a phase run the parent runs the test and writes the receipt; this process only asks.
    const env = overrides.env ?? process.env
    if (channelEnabled(env)) return channelRequest(station.endpoint, input, env, signal)
    return station.run(await sessionDirectory(ctx, sessionID), { session, input, signal, overrides })
  }
  await ctx.command.transform((editor) =>
    editor.add({
      name: id,
      description: station.description,
      async execute({ sessionID, prompt }) {
        const raw = (prompt.text ?? '').trim()
        const match = id === 'factory-repro' ? /^(\S+\s+\S+)\s+--expect\s+(.+)$/s.exec(raw) : undefined
        const parts = (match?.[1] ?? raw).split(/\s+/).filter(Boolean)
        if (parts.length !== station.args.length || hasAttachments(prompt)) throw new Error(station.usage)
        await assertAction(ctx, { sessionID, action: id, resource: 'start' })
        const input = Object.fromEntries(station.args.map((name, index) => [name, parts[index]]))
        const message = await run(sessionID, match ? { ...input, expect: match[2] } : input)
        await ctx.session.synthetic({ sessionID, text: message })
      },
    }),
  )
  await addFactoryTool(ctx, {
    name: id,
    description: station.description,
    properties: station.properties,
    required: station.args,
    agents: ['factory', 'factory-run-building'],
    authorize: (context) => assertAction(ctx, { sessionID: context.sessionID, context, action: id, resource: 'start' }),
    run: (sessionID, input, context) => run(sessionID, input, context?.signal),
  })
}

export const registerFactoryRepro = (ctx: HostContext, overrides: StationOverrides = {}) => registerStation(ctx, 'factory-repro', overrides)
export const registerFactoryFix = (ctx: HostContext, overrides: StationOverrides = {}) => registerStation(ctx, 'factory-fix', overrides)

// Only the headless review phase gets it, and only through its run's channel: the parent runs the probe.
export async function registerFactoryProbe(ctx: HostContext, overrides: StationOverrides = {}): Promise<void> {
  await addFactoryTool(ctx, {
    name: 'factory_probe',
    description: 'Confirm a suspected defect: run the committed test command on the reviewed commit in a throwaway copy. At most 5 per review; needs "reviewChecks" in factory.json.',
    properties: {
      issue: issue('The issue under review.'),
      test: { type: 'string', description: 'Repo-relative path of an existing test, or a new path when content is given.' },
      content: { type: 'string', description: 'The text of a new test file. It exists only in the throwaway copy.' },
    },
    required: ['issue', 'test'],
    agents: ['factory-run-review'],
    authorize: (context) => assertAction(ctx, { sessionID: context.sessionID, context, action: 'factory_probe', resource: 'start' }),
    run: (_sessionID, input, context) => {
      const env = overrides.env ?? process.env
      if (!channelEnabled(env)) throw new Error('factory_probe works only inside a Factory review run.')
      return channelRequest('probe', input, env, context?.signal)
    },
  })
}
