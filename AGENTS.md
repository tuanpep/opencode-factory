# Agent map

Project instructions for coding agents. OpenCode injects the plugin workflow separately. Do not paste that workflow into this file.

## Start

- Read [docs/PROJECT-SURVEY.md](docs/PROJECT-SURVEY.md) first for the module map, interfaces, tests, and known gaps. Update it in the same commit when any of those change.
- Read [docs/PROJECT-PROFILE.md](docs/PROJECT-PROFILE.md) before choosing a design or picking what to build next. It holds the vision, decision rules, definition of done, roadmap, and backlog. Update it when a roadmap item lands or the direction changes.
- Talk to `factory` about the change, investigation, review, or local Beads issue. It routes the work and reports verification.
- Commit, push, or open a pull request only when the user asks.

## Checks

During implementation use `npm run check:fast -- scripts/factory-daemon.test.mjs` with the relevant test file(s) instead of the example. Without filenames this only compiles and validates assets. If already compiled, use `node --test` with the exact test path. Never start a second full suite while one is running. Reserve `npm run check` for final integration or release, not each Beads child.

## Factory Console UI

The `console/` workspace uses the [fe-devkit](https://github.com/tuanpep/fe-devkit) plugin for UI and UX (**@fe-kit**, **@fe-next**, **@fe-ui**). Agents working on the console read [console/AGENTS.md](console/AGENTS.md) and [console/.cursor/skills/project-binding.md](console/.cursor/skills/project-binding.md). Checks: `npm run console:check`.

## Learned User Preferences

## Learned Workspace Facts

- The plugin id is `opencode-factory`. Install it from `github:tuanpep/opencode-factory`. The repository was formerly `tuanpep/opencode-pstack`; GitHub redirects the old name. Keep detecting both names in user configs.
- OpenCode V2 server plugins default-export `Plugin.define({ id, setup })` from `@opencode/plugin` (Promise API). OpenCode redirects that import at load time; declare it as an optional peer. Host adapters live under `src/opencode/` behind a hand-rolled `HostContext` subset for tests.
