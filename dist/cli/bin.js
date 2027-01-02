#!/usr/bin/env node
// The installed `factory` command. It turns on Node's compile cache before the CLI's modules load, which
// a static import cannot do. Node releases without the cache skip it.
import * as nodeModule from 'node:module';
nodeModule.enableCompileCache?.();
const { runCli } = await import('./factory.js');
runCli();
