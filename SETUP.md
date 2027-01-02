# Setup for agents

Follow this page in order. Every step is a command or a file check. Do not open menus, and do not invent model slugs.

OpenCode V2 is required. This package is `opencode-factory`, installed as `github:tuanpep/opencode-factory`. An entry under the old name, `github:tuanpep/opencode-pstack`, keeps working through GitHub's redirect: update it by that name, or replace it with the new one. Do not add the new name beside it, which loads the plugin twice.

## 0. Check the host

```bash
opencode --version
```

Success is a version whose major number is 2 or newer, for example `opencode v2.5.1`. Prefer 2.0.27 or later (this package's `@opencode/plugin` peer). If the command is missing, stop and install OpenCode V2. Do not continue on 1.x.

Config directory:

- Windows: `%USERPROFILE%\.config\opencode`
- Linux and macOS: `~/.config/opencode`
- Override: `OPENCODE_CONFIG_DIR`

Read `opencode.json` in that directory before editing it. Keep every existing provider, model, MCP server, and permission. Change only the `plugins` entry for this package.

## 1. Install

Fresh install:

```bash
opencode plugin add github:tuanpep/opencode-factory
```

Success is exit code 0. This line is also success, and it means the package is already present:

```text
Plugin "github:tuanpep/opencode-factory" is already configured in <config-dir>\opencode.json
```

Run the add command again if you are unsure. A second run does not add a second entry.

`opencode plugin list` can print `No plugins found` while `opencode.json` still contains the package. Read the `plugins` array. Do not treat that list as the source of truth.

Do not pass `--standalone` to `plugin add` or `plugin update`. The flag is rejected, or the update looks at an empty config and reports `Plugin is not configured`.

If `policies` has a `plugin.use` deny, OpenCode 2.5 and later block this plugin unless a later statement allows its exact source. A wildcard such as `github:tuanpep/*` does not match a Git source; only a bare `*` does. Add this statement after the deny, keeping the others:

```jsonc
{ "action": "plugin.use", "resource": "github:tuanpep/opencode-factory", "effect": "allow" }
```

For a local clone, the resource is its absolute path. Managed, system, and Console config are evaluated after user config and can deny it again; ask the administrator in that case. `node scripts/check-host.mjs` checks the user config.

## 2. Update

When the package is already in `plugins`:

```bash
opencode plugin update github:tuanpep/opencode-factory
opencode service restart
opencode reload
```

Success from update:

```text
Updated Server plugin "opencode-factory"
```

If update prints `Plugin is not configured: github:tuanpep/opencode-factory`, run the add command in step 1, then run update again.

`reload` refreshes the running server from `opencode.json`. If a window was already open, quit it and start OpenCode again. Restart alone does not update that window.

## 3. Local clone

Use a clone only while changing this repository. The plugin is TypeScript in `src/`; the compiled `dist/` is committed. Install its dependencies once in the clone (Node.js 22.18 or later):

```bash
npm install
```

After each change to `src/`, run `npm run compile` so `dist/` matches; `npm run check` fails until it does. Then put the clone's absolute path in `plugins` in place of the Git package:

```json
"plugins": ["/absolute/path/to/opencode-factory"]
```

A Git package and a local path for the same plugin must not both be present. After the change is released, switch the entry back to `github:tuanpep/opencode-factory` and run step 2.

**Production stack with OpenCode (local clone):** use compiled `dist/`, refreshed config assets, and the production console, not `next dev`.

```bash
npm run opencode:sync
opencode service restart
opencode reload
```

The Factory Console is the board, and `factory serve` is only its API. In the repository you are watching: `factory serve --token-file .git/factory/serve.token`. In this clone: `npm run console` (or `npm run console:start` after a build). Open http://localhost:4202. Use `npm run console:dev` only while editing the console workspace.

## 4. Leave these settings alone

- Do not add `WORKFLOW.md` to `instructions`. The plugin injects that file for `code`, `review`, and `factory`.
- Keep existing `instructions` entries such as `RULES.md`; `instructions` is a supported V2 setting. Do not list the bundled `WORKFLOW.md` there when the context hook is enabled.
- Keep provider keys and `agents.<id>.model` during install. Set `"default_agent": "factory"` when the user wants Factory as the default; the plugin does not overwrite an existing selection.
- Do not write a model slug you have not seen in `opencode models` or the session catalog.

## 5. Verify the installed files

From a clone of this repository:

```bash
node scripts/check-host.mjs
```

Success prints the host version and the config directory with no findings; an `instructions` entry for `RULES.md` alone is not a finding. If the check flags a `WORKFLOW.md` entry, confirm it duplicates the active hook before removing it. If it reports a missing installed asset, reload after checking registration. If an installed asset differs, compare it with the bundle before replacing it: reload preserves local edits and files not recorded as installer-owned. Investigate other findings as reported.

These files must exist under the config directory after a successful load:

- `agents/factory.md` describes intake, triage, the board, and the supervised development path
- `agents/factory-triage.md`
- `skills/factory-fix/SKILL.md`
- `skills/factory-plan/SKILL.md`
- `skills/factory-triage/SKILL.md`
- `skills/factory-repro/SKILL.md`

Plugin source checks, from the clone:

```bash
npm install
npm run check
```

`npm run check` typechecks `src/`, runs the tests, and validates the bundled assets. It exits 0.

### Sandbox (Linux and WSL2 only)

`factory.json` can set `"sandbox": "bwrap"` to run each phase under bubblewrap, with an empty home, a read-only root, and no view of `.git/factory`. It needs the `bubblewrap` package and user namespaces. `node scripts/check-host.mjs` prints a `Sandbox:` line: ready, missing, or blocked, with the kernel settings that block it (on Ubuntu 24.04 and later, `kernel.apparmor_restrict_unprivileged_userns=1`). Load the plugin once outside the sandbox first, because it installs its agents into the config directory and the sandbox binds that directory read-only. On macOS and Windows the setting falls back to `none`. Set `{ "mode": "bwrap", "required": true }` to refuse a run instead of falling back. The network stays open in this release.

On any host with Docker or Podman running, `"sandbox": { "mode": "container", "image": "registry/name@sha256:..." }` runs each phase in a container instead. You supply the image. It must hold `node` (20 or later), `opencode`, and `git`, plus whatever the project's tests need; `docs/SANDBOX.md` has an example Dockerfile. Pin it by digest, and make sure it is present locally (`docker image inspect <image>`), because Factory never pulls it. `engine` picks `docker` or `podman` (Podman first when it is not set). `node scripts/check-host.mjs` prints the engine, its version, and whether the image is present. Load the plugin once outside the container first, because the config directory is mounted read-only.

### Experimental second review for epic children

This is off by default. For a pilot, use the native `"runner": "opencode"`, active `bwrap` on Linux or WSL2, stored credentials and an explicit `factory-run-review` model in trusted operator configuration outside the project. Set `"shadowReview": true` in committed `factory.json`. Changing the setting can require renewed epic approval. The extra session uses the existing slot, adds latency and can incur charges. It uses the operator model, not a project override. It receives issue text and full before/after contents of changed files, including non-ignored new files. Check that these are suitable for your provider. This is not a secret scanner.

Before primary review, Factory attempts a separate, tool-denied advisory session outside the checkout with a temporary store. It skips unsupported inputs rather than reviewing part of a change. Limits include 5,000 paths, 64 MiB scanned, 8 MiB per file and 20,000 characters of serialized UTF-8 changes. Symlinks, submodules, conflicts, changed environment files and binary changes are unsupported. Check the primary log for a skip reason or the path to `<run>.shadow.log`; raw events are in `<run>.shadow.events.jsonl`. Keep these logs private. A skip or timeout is not a clean review. The primary reviewer does not receive the advisory result. Only the normal review and approvals decide delivery. Omit the setting or set it to `false` to disable it.

## 6. Init a repository

From this clone, in the repository you want agents to work in:

```bash
node scripts/init-repo.mjs <repository>
```

Omit the path to init the current directory. Success is one line:

```text
created: <absolute-path>\AGENTS.md
```

A second run prints `unchanged:` and the same path. An existing `AGENTS.md` is not edited.

Inside OpenCode, `/init` follows the same rule. Use it when the repository does not contain `scripts/init-repo.mjs`.

## 7. Models

Run this inside OpenCode only when the user asks to map models, or when a configured slug is missing from `opencode models`:

```text
/setup-factory
```

The command writes `%USERPROFILE%\.pstack\models.conf` on Windows and `~/.pstack/models.conf` elsewhere. It recommends a strong available reasoning model for Factory and asks for confirmation before setting `agents.factory.model`; it can also set `agents.<id>.model` for installed subagents. It does not change the root or current session model. An explicitly selected session model takes precedence over Factory's configured model.

## 8. First command

Select `factory` and describe the change, investigation, review, or local Beads issue. Install [beads_rust](https://github.com/Dicklesworthstone/beads_rust) (`br`) and run `br init` in the repository if you want issue tracking. It creates `.beads/`; commit that directory, or ignore it, because intake needs a clean checkout. Factory routes the work and reports verification. Intake and triage require permission and return a linked child result. To let Factory prove bugs and fixes, commit a `factory.json` with the project's test command (see [Repro and fix](opencode-workflow/README.md#repro-and-fix)); without it, those stations report a blocker. Commits and pull requests require an explicit user request.
