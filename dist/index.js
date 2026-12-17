import { Plugin } from '@opencode/plugin';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { errorMessage } from './core/types.js';
import { globalConfigDir, installPlugins, packageRoot } from './install.js';
import { registerFactoryBoard } from './opencode/board.js';
import { registerFactoryHarness } from './opencode/harness.js';
import { registerFactoryIntake } from './opencode/intake.js';
import { registerFactoryLimits } from './opencode/limits.js';
import { registerFactoryFix, registerFactoryRepro } from './opencode/stations.js';
import { registerFactoryTriage } from './opencode/triage.js';
// Agents that receive the bundled workflow as system context.
const WORKFLOW_AGENTS = ['code', 'review', 'factory'];
async function setupFactory(ctx) {
    const plugins = ctx.options?.plugins?.length ? ctx.options.plugins : undefined;
    try {
        installPlugins({ destination: globalConfigDir(), plugins, configure: false });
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
    await registerFactoryBoard(ctx);
    await registerFactoryHarness(ctx);
    await registerFactoryLimits(ctx);
    const workflow = readFileSync(join(packageRoot(), 'opencode-workflow', 'WORKFLOW.md'), 'utf8');
    await ctx.session.hook('context', (event) => {
        if (!WORKFLOW_AGENTS.includes(event.agent))
            return;
        event.system.push({ type: 'text', text: workflow });
    });
}
export default Plugin.define({
    id: 'opencode-factory',
    // OpenCode's Context is a structural superset of the HostContext subset adapters and tests use.
    setup: (ctx) => setupFactory(ctx),
});
