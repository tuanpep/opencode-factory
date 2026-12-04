import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { globalConfigDir, installPlugins, packageRoot } from './install.js'
import { registerFactoryIntake } from './opencode-workflow/factory-intake.js'
import { registerFactoryFix } from './opencode-workflow/factory-fix.js'
import { registerFactoryRepro } from './opencode-workflow/factory-repro.js'
import { registerFactoryTriage } from './opencode-workflow/factory-triage.js'

export default {
  id: 'opencode-factory',
  async setup(ctx) {
    const plugins = ctx.options?.plugins?.length ? ctx.options.plugins : undefined
    installPlugins({
      destination: globalConfigDir(),
      plugins,
      configure: false,
      cleanup: false,
    })
    if (!plugins || plugins.includes('opencode-workflow')) {
      await registerFactoryTriage(ctx)
      await registerFactoryIntake(ctx)
      await registerFactoryRepro(ctx)
      await registerFactoryFix(ctx)
      const workflow = readFileSync(join(packageRoot(), 'opencode-workflow', 'WORKFLOW.md'), 'utf8')
      await ctx.session.hook('context', (event) => {
        if (!['code', 'deep', 'review', 'factory'].includes(event.agent)) return
        event.system.push({ type: 'text', text: workflow })
      })
    }
  },
}
