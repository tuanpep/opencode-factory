# Agent map

Project instructions for coding agents. OpenCode injects the plugin workflow separately. Do not paste that workflow into this file.

## Start

- Talk to `factory` about the change, investigation, review, or local Beads issue. It routes the work and reports verification.
- Commit, push, or open a pull request only when the user asks.

## Checks

```bash
npm install
npm run check
```

## Learned User Preferences

## Learned Workspace Facts

- The plugin id is `opencode-factory`. Install it from `github:tuanpep/opencode-factory`. The repository was formerly `tuanpep/opencode-pstack`; GitHub redirects the old name. Keep detecting both names in user configs.
- OpenCode V2 server plugins default-export `Plugin.define({ id, setup })` from `@opencode/plugin` (Promise API). OpenCode redirects that import at load time; declare it as an optional peer. Host adapters live under `src/opencode/` behind a hand-rolled `HostContext` subset for tests.
