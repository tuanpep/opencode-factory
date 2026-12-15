# Changelog

## 0.8.1

### Changed

- Factory makes follow-up edits to files it already knows itself instead of dispatching `@code`. In a traced 0.8.0 session a small animation change took 30 minutes through `@code` and `@review`; a similar change to the same file, made by Factory alone, took under 5.
- Review runs for large changes (more than about five files or 200 lines), security, shared-state concurrency, persisted data, or a broken API, CLI, or data format, and when you ask. Changing behavior the user sees is no longer enough on its own, so small features and visual changes get no reviewer.
- Only broken requested behavior, regressions, security holes, and data loss block a change. Cosmetic flaws and rare edge cases are listed for you to decide.
- Factory stops and reports when the request works, and asks before a small request grows into a second round of fixes.
- Repository-wide checks run once, on the final diff. Browser tests run alone, since running them beside other checks made a timing-sensitive test fail. Checks that already fail for an unrelated reason are not rerun.

## 0.8.0

### Changed

- Factory ends its response while a child runs instead of re-reading the child's files and repeating its checks. In traced sessions on 0.7.0, 61% of Factory's model calls happened while a child was already doing or reviewing the work.
- Review is one round: Factory finishes its checks, dispatches reviewers, waits for all of them, fixes blocking findings in one batch, and rechecks once. A third round needs your request.
- `@thermos-review` runs only on request or when a diff touches authentication, authorization, secrets, payments, or existing persisted data. `@thermos-quality` runs only on request. Both used to run on every diff Factory judged high risk.
- Reviewers take reported exit statuses as given instead of searching shell logs, and read each file once.
- `typescript-best-practices` no longer loads for read-only work, and no longer asks for a second skill first.
- The GitHub repository is now `tuanpep/opencode-factory`; the docs and package links use that name. Installs configured as `github:tuanpep/opencode-pstack` keep working through GitHub's redirect. Keep only one of the two names in `plugins`.

### Fixed

- `@review` could not run `git diff <base> -- <paths>` or read a file at the base with `git show <ref>:<path>`, so it could return without a verdict. Both now work, with chaining, redirection, and `--output` denied; `git log` stays denied. The thermos reviewers can also run `git status`, `git ls-files`, `git ls-tree`, and `git rev-parse` with arguments.
- `typescript-best-practices` pointed at skill names that do not exist (`type-system-discipline`, `boundary-discipline`).

## 0.7.0

### Changed

- Factory makes small changes with a known home itself instead of dispatching `@code`, and looks at the reported files before dispatching `@research`. On the new benchmark a small bug fix fell from about 150 s and 37 model calls to 45 s and 7.
- Factory no longer sends every change to `@review`. It dispatches a review when the change is large, changes or removes intended public behavior, touches security, concurrency, or persisted data, or when you ask. A small fix proven by a passing check gets no reviewer; ask for one when you want a second opinion.
- Each check runs once and reruns only after files change. Factory does not repeat a child's baseline replay when the report gives both exit statuses.
- `factory`, `code`, and `review` batch independent reads and commands, and skip documentation lookups for small changes that use only the standard library or existing patterns.
- `/factory` describes the same routing.

### Added

- `npm run bench` runs small real tasks through your own OpenCode and reports where the time goes; `npm run bench:startup` measures the plugin's load cost without a model. See `bench/README.md`. The benchmark is not part of the installed package.

## 0.6.1

### Fixed

- Factory could not edit files outside `.factory/`, so `/deep`, `/poteto-mode`, `/compat`, and `/learn`, which run on Factory, failed whenever they had to change a file. Factory may now edit. It edits only trivial changes (one file, a few lines), evidence notes, and plans itself, and dispatches the rest. Shell access already let it write files, so the old denial blocked only the reviewable edit tool.

### Changed

- Factory picks one route per task: edit here, `@code`, `@research` then route, `@worker` slices, or `@expert`.
- Factory writes every brief to stand alone: goal, home and owned paths, known facts, constraints, the check that proves done, and what to return.
- Factory treats a child's report as a claim: it reads the diff and reruns the deciding check, and after a failure it sharpens the brief once or takes another route instead of resending the same brief.

## 0.6.0

### Removed

- The `deep` agent. Factory never dispatched it and it could not spawn, so it duplicated Factory's own research-then-implement path. `/deep` still runs on Factory. An unchanged `deep.md` from an earlier install stays in the OpenCode config until you delete it.

### Changed

- Only Factory calls `@thermos-review` and `@thermos-quality`. `@review` can no longer spawn them, so no dispatch chain is more than one hop deep.
- `@code` reports an unknown cause back to Factory instead of suggesting `deep`.
- `@thermos-review` and `@thermos-quality` read the diff and changed files themselves with read-only `git`, `gh`, and `glab` commands. Factory passes only the problem, the base, and the proof command, so it no longer copies the diff into its own context and writes it out once per reviewer.
- `/thermos` runs on Factory. It ran on `@review`, which can no longer dispatch thermos.
- The `why` skill is a 5.5 KB core (was 20.5 KB). The evidence-category guide moved to `references/source-playbook.md` and the failure modes to `references/epistemics.md`; the output format lives in `references/synthesizer-prompt.md`. Removed the "query all seven categories" and "one investigator per category" rules, which contradicted the two-researcher limit.
- The `thermo-nuclear-code-quality-review` rubric is 5.9 KB (was 13.3 KB). Its five overlapping lists are now one set of standards, remedies, and an approval bar. Crossing 1000 lines is no longer a presumptive blocker, which contradicted its own "a line count alone is not a finding" rule.
- `@review`'s review-by-kind table is a short list.
- `WORKFLOW.md` keeps only the rules shared by `factory`, `code`, and `review` (about 2.1 KB, down from 5 KB). Routing, the agent roster, and scheduling live only in `factory.md`, so Factory no longer reads them twice and `code` and `review` no longer receive routing they cannot use.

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
