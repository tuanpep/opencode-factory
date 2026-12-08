# Changelog

## 0.5.1

### Fixed

- OpenCode could not install or update to 0.5.0 from GitHub: `opencode plugin update` failed with `git dep preparation failed`. OpenCode's embedded npm builds a Git dependency that defines a `build`, `prepare`, `prepack`, or install script by re-running npm through its own binary, which does not accept npm's arguments. The compiled `dist/` is now committed, the `build` and `prepare` scripts are gone (`npm run compile` replaces `build`), and a test fails if any of those scripts returns.

### Changed

- `npm run check` also fails when the committed `dist/` differs from a fresh compile of `src/` (`npm run check-dist`).
- A local clone needs `npm install` only for its runtime dependencies; it no longer builds anything.

## 0.5.0

### Added

- Factory board, after Mastra Factory's Work board: issues move through intake, triage, planning, building, and review, then done or canceled. The phase is a `factory:<phase>` Beads label. Each phase ends with one checked outcome.
- Approvals: moves that need a person (a plan, closing, canceling, an approving review) wait as pending approvals. In OpenCode they ask through the host permission prompt. Elsewhere, decide them with `factory approve` or `factory reject` at an interactive terminal, or on the web board.
- Plugin tools `factory_report_outcome`, `submit_plan`, and `factory_record_review_verdict`. A plan leaves planning only through `submit_plan`, which checks the plan file under `.factory/plans/` for every required section. A review ends only through the verdict tool, which requires blocking findings to request changes and none to approve.
- Standalone `factory` command, usable without OpenCode: `init`, `intake`, `run`, `status`, `approvals`, `approve`, `reject`, `daemon`, `serve`, and the phase-ending commands `report`, `submit-plan`, `verdict`, `repro`, and `fix`. `run` and `daemon` drive any CLI agent named by `runner` in the committed `factory.json`. `serve` starts a local web board with a per-run token.
- Skills `factory-plan`, `factory-build`, `factory-self-review`, and `factory-review`, adapted from Mastra Factory under Apache-2.0 (`opencode-workflow/LICENSE-MASTRA`). New `factory-triage` agent definition.
- Runtime child-session limits: the plugin refuses a `subagent` call or station that would pass four active child sessions, two `@research`, or three `@worker`.
- Repro and fix stations, disabled in 0.4.0, now run. Repro runs a new test on the unchanged HEAD in a throwaway worktree and must see it fail; fix reruns the same unchanged test on the candidate and must see it pass. Both run only the test command committed in `factory.json` at HEAD (or `.opencode/factory.json`), never one from issue text, without a shell, with a minimal environment and a timeout that kills the whole process group. Each run writes a receipt.
- `factory.json`: `test`, `setup`, `timeoutSeconds`, and `env` for the stations; `runner`, `concurrency`, `maxAttempts`, and `phaseTimeoutSeconds` for `factory run` and `factory daemon`.
- Factory state in the Git directory under `.git/factory/`: events, approvals, runs, and receipts, so it never shows as a change in the checkout.

### Changed

- The plugin is written in TypeScript under `src/` and compiled to `dist/`. `package.json` `main`, `exports`, and `bin` point at `dist/`. Installing from GitHub was meant to build `dist/` through a `prepare` script; that failed under OpenCode (fixed in 0.5.1).
- `factory.json` and repro receipts are validated with `zod`. `opencode.jsonc` is read with `jsonc-parser`.
- Intake labels the issue `factory:triage`, excludes `/.factory/` as well as `/intake/`, and can resume its own interrupted triage claim.

### Removed

- The `compat` command, the `compat-docs`, `compat-scan`, `compat-startup`, and `compat-verify` agents, and the `check-agent-compatibility` skill.
- `opencode-workflow/RESEARCH-SOURCES.md`, `SKILLS-REVIEW.md`, and `SKILLS-REVIEW-PROMPT.md`.
- The JavaScript sources `index.js`, `install.js`, and `opencode-workflow/factory-*.js`, replaced by `src/`. The package root export is unchanged.

### Upgrade

```bash
opencode plugin update github:tuanpep/opencode-pstack
opencode service restart
```

Commit a `factory.json` with a `test` command to use repro and fix, and add `runner` to use `factory run` or `factory daemon`. `factory init` writes a template. If you customized `agents/factory.md`, `agents/review.md`, or the `factory-*` skills in your OpenCode config directory, merge the bundled versions by hand; reload keeps locally edited files.

Development now needs Node.js 22.18 or later, which runs the TypeScript sources directly in tests. The built plugin and `factory` command run on Node.js 20 or later.
