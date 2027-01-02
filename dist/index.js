import { Plugin } from '@opencode/plugin';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { errorMessage } from './core/types.js';
import { globalConfigDir, installPlugins, packageRoot } from './install.js';
import { watchRunActivity } from './opencode/activity.js';
import { registerFactoryAuto } from './opencode/auto.js';
import { registerFactoryBoard } from './opencode/board.js';
import { clearOldToolResults, isProtectedInInteractive } from './opencode/context.js';
import { registerFactoryIntake } from './opencode/intake.js';
import { registerFactoryLimits } from './opencode/limits.js';
import { registerFactoryFix, registerFactoryProbe, registerFactoryRepro } from './opencode/stations.js';
import { registerFactoryTriage } from './opencode/triage.js';
// Daily loop and Place the change. Review gets the guardrails only.
const LOOP_AGENTS = new Set(['code', 'factory']);
const LOOP_SECTIONS = new Set(['Daily loop', 'Place the change']);
const WORKFLOW_AGENTS = new Set(['code', 'review', 'factory']);
// Long tool-heavy sessions. Their old tool results are cleared outside phase runs too.
const CLEARING_AGENTS = new Set(['factory', 'code', 'deep', 'worker']);
function parseWorkflow(markdown) {
    const intro = [];
    const sections = [];
    let current;
    for (const line of markdown.split(/\r?\n/)) {
        const heading = /^## (.+)$/.exec(line);
        if (heading?.[1]) {
            current = { title: heading[1], text: line };
            sections.push(current);
            continue;
        }
        if (current)
            current.text += `\n${line}`;
        else
            intro.push(line);
    }
    return { intro: intro.join('\n').trim(), sections };
}
function workflowFor(agent, workflow) {
    if (!WORKFLOW_AGENTS.has(agent))
        return undefined;
    const parts = [workflow.intro];
    for (const section of workflow.sections) {
        if (LOOP_SECTIONS.has(section.title) && !LOOP_AGENTS.has(agent))
            continue;
        parts.push(section.text.trim());
    }
    return parts.join('\n\n');
}
async function setupFactory(ctx) {
    const plugins = ctx.options?.plugins?.length ? ctx.options.plugins : undefined;
    try {
        installPlugins({ destination: globalConfigDir(), plugins, configure: false, reconcile: true });
    }
    catch (error) {
        // Assets are refreshed on every load; a failed refresh must not disable the hooks and tools below.
        console.warn(`opencode-factory: skipped asset install: ${errorMessage(error)}`);
    }
    if (plugins && !plugins.includes('opencode-workflow'))
        return;
    await registerFactoryTriage(ctx);
    await registerFactoryIntake(ctx);
    await registerFactoryRepro(ctx);
    await registerFactoryFix(ctx);
    await registerFactoryProbe(ctx);
    await registerFactoryBoard(ctx);
    await registerFactoryAuto(ctx);
    await registerFactoryLimits(ctx);
    const workflow = parseWorkflow(readFileSync(join(packageRoot(), 'opencode-workflow', 'WORKFLOW.md'), 'utf8'));
    await ctx.session.hook('context', (event) => {
        // Clear old tool payloads before they crowd the context: in every phase run, and for the agents above.
        if (process.env.FACTORY_RUN)
            clearOldToolResults(event);
        else if (CLEARING_AGENTS.has(event.agent))
            clearOldToolResults(event, { protectedTool: isProtectedInInteractive });
        const text = workflowFor(event.agent, workflow);
        if (!text)
            return;
        event.system.push({ type: 'text', text });
    });
    return watchRunActivity(ctx);
}
export default Plugin.define({
    id: 'opencode-factory',
    // OpenCode's Context is a structural superset of the HostContext subset adapters and tests use.
    setup: (ctx) => setupFactory(ctx),
});
