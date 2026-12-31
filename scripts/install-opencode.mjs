#!/usr/bin/env node
// Copies bundled skills, agents, commands, and WORKFLOW.md into the OpenCode config directory.
// Does not edit opencode.json. Run after `npm run compile` when using a local clone path in plugins.
import { DEFAULT_PLUGINS, globalConfigDir, installPlugins, packageRoot } from '../dist/install.js'

const destination = globalConfigDir()
installPlugins({ destination, plugins: DEFAULT_PLUGINS, root: packageRoot(), configure: false, reconcile: true })
console.log(`Installed Factory assets to ${destination}`)