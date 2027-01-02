import { Plugin } from '@opencode/plugin'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { errorMessage } from './core/types.ts'
import { globalConfigDir, installPlugins, packageRoot } from './install.ts'
import { watchRunActivity } from './opencode/activity.ts'
import { registerFactoryAuto } from './opencode/auto.ts'
import { registerFactoryBoard } from './opencode/board.ts'
import { clearOldToolResults, isProtectedInInteractive } from './opencode/context.ts'
import type { HostContext } from './opencode/host.ts'
import { registerFactoryIntake } from './opencode/intake.ts'
import { registerFactoryLimits } from './opencode/limits.ts'
import { registerFactoryFix, registerFactoryProbe, registerFactoryRepro } from './opencode/stations.ts'
import { registerFactoryTriage } from './opencode/triage.ts'

export type { HostContext } from './opencode/host.ts'

// Daily loop and Place the change. Review gets the guardrails only.
const LOOP_AGENTS = new Set(['code', 'factory'])
const LOOP_SECTIONS = new Set(['Daily loop', 'Place the change'])
const WORKFLOW_AGENTS = new Set(['code', 'review', 'factory'])
// Long tool-heavy sessions. Their old tool results are cleared outside phase runs too.
const CLEARING_AGENTS = new Set(['factory', 'code', 'deep', 'worker'])

interface WorkflowSection {
  title: string
  text: string
}

interface WorkflowText {
  intro: string
  sections: WorkflowSection[]
}

function parseWorkflow(markdown: string): WorkflowText {
  const intro: string[] = []
  const sections: WorkflowSection[] = []
  let current: WorkflowSection | undefined
  for (const line of markdown.split(/\r?\n/)) {
    const heading = /^## (.+)$/.exec(line)
    if (heading?.[1]) {
      current = { title: heading[1], text: line }
      sections.push(current)
      continue
    }
    if (current) current.text += `\n${line}`
    else intro.push(line)
  }
  return { intro: intro.join('\n').trim(), sections }
}

function workflowFor(agent: string, workflow: WorkflowText): string | undefined {
  if (!WORKFLOW_AGENTS.has(agent)) return undefined
  const parts = [workflow.intro]
  for (const section of workflow.sections) {
    if (LOOP_SECTIONS.has(section.title) && !LOOP_AGENTS.has(agent)) continue
    parts.push(section.text.trim())
  }
  return parts.join('\n\n')
}

async function setupFactory(ctx: HostContext): Promise<(() => Promise<void>) | void> {
  const plugins = ctx.options?.plugins?.length ? ctx.options.plugins : undefined
  try {
    installPlugins({ destination: globalConfigDir(), plugins, configure: false, reconcile: true })
  } catch (error) {
    // Assets are refreshed on every load; a failed refresh must not disable the hooks and tools below.
    console.warn(`opencode-factory: skipped asset install: ${errorMessage(error)}`)
  }
  if (plugins && !plugins.includes('opencode-workflow')) return
  await registerFactoryTriage(ctx)
  await registerFactoryIntake(ctx)
  await registerFactoryRepro(ctx)
  await registerFactoryFix(ctx)
  await registerFactoryProbe(ctx)
  await registerFactoryBoard(ctx)
  await registerFactoryAuto(ctx)
  await registerFactoryLimits(ctx)
  const workflow = parseWorkflow(readFileSync(join(packageRoot(), 'opencode-workflow', 'WORKFLOW.md'), 'utf8'))
  await ctx.session.hook('context', (event) => {
    // Clear old tool payloads before they crowd the context: in every phase run, and for the agents above.
    if (process.env.FACTORY_RUN) clearOldToolResults(event)
    else if (CLEARING_AGENTS.has(event.agent)) clearOldToolResults(event, { protectedTool: isProtectedInInteractive })
    const text = workflowFor(event.agent, workflow)
    if (!text) return
    event.system.push({ type: 'text', text })
  })
  return watchRunActivity(ctx)
}

export default Plugin.define({
  id: 'opencode-factory',
  // OpenCode's Context is a structural superset of the HostContext subset adapters and tests use.
  setup: (ctx) => setupFactory(ctx as HostContext),
})
