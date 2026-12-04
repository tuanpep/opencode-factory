# opencode-factory

OpenCode plugin for daily development: a known-home edit, a blind review, and one Plane issue at a time. The plugin id is `opencode-factory`. The GitHub repository remains `tuanpep/opencode-pstack` because `tuanpep/opencode-factory` is a different project.

## Plugins

| Name | Folder | What it adds |
|------|--------|--------------|
| `pstack` | [pstack/](pstack/) | Poteto Mode, engineering principles, shipping/CI/verification skills, and multi-agent workflows |
| `thermos` | [thermos/](thermos/) | Deep branch review for correctness, security, and maintainability |
| `opencode-workflow` | [opencode-workflow/](opencode-workflow/) | Primary agents, slash commands, `WORKFLOW.md`, `/compat`, and `/learn` |

## Prerequisites

- [OpenCode V2](https://opencode.ai/v2/docs/)
- Agents follow [SETUP.md](SETUP.md). That page is the command sequence. This README is the map.

## Install OpenCode plugins

On an OpenCode V2 host, install the package globally:

```bash
opencode plugin add github:tuanpep/opencode-pstack
```

That registers the plugin in OpenCode and copies skills, agents, commands, and `WORKFLOW.md` into OpenCode's user config directory. A later load refreshes `WORKFLOW.md` when the bundle changes. The plugin adds the bundled workflow to `code`, `deep`, `review`, and `factory` agent-loop model requests through a V2 context hook. It does not edit `AGENTS.md` or `opencode.json(c)`:

- Linux and macOS: `~/.config/opencode` (or `$XDG_CONFIG_HOME/opencode`)
- Windows: `%USERPROFILE%\.config\opencode` (or `%APPDATA%\opencode` if that directory already exists)
- Override: `OPENCODE_CONFIG_DIR`

To use an unpublished local clone, add its absolute directory to the `plugins` array in `~/.config/opencode/opencode.json`:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["/absolute/path/to/opencode-factory"],
  "default_agent": "code"
}
```

Keep any other settings already in that file. Set `default_agent` only if you want `code` as your default; the plugin leaves your current selection intact. OpenCode loads local plugins automatically; restart the service with `opencode service restart` if needed.

## After install

The plugin does not configure a provider, API key, model, default agent, or permissions. The context hook injects the workflow for `code`, `deep`, `review`, and `factory`. OpenCode also loads files listed in `instructions`; leave `WORKFLOW.md` out of that list so it is not injected twice. Project and global `AGENTS.md` continue to load separately.

1. Select the `code` agent (or set `"default_agent": "code"` as above).
2. Connect a provider if needed (`/connect`).
3. Run `/setup-pstack`. It confirms available model slugs, writes the portable `~/.pstack/models.conf` role map, and configures installed subagents under OpenCode V2 `agents.<id>.model` without replacing unrelated settings. Re-run it when your model list changes.
4. Optional: see `opencode-workflow/opencode-model-routing.example.jsonc` for the V2 subagent config shape. Leave an agent's `model` absent to inherit its parent session model. Selecting a Tab primary does not switch the session model.

Then select `code` / `pure` / `deep` / `review`, or `/poteto-mode` for playbook-driven work. `pure` does not use custom skills.

To limit which bundles are copied, set plugin options in `opencode.json`:

```json
{
  "plugins": [
    { "package": "github:tuanpep/opencode-pstack", "options": { "plugins": ["pstack"] } }
  ]
}
```

Valid `plugins` values are `pstack`, `thermos`, and `opencode-workflow`. The default is all three.

For a local clone, use its absolute path for `package` instead of the Git specifier.

## Use the installed agents

Use Tab to select `code`, `deep`, `review`, `factory`, or `pure`. Set `default_agent` to `code` for known-home work. `factory` runs one station and does not edit product code. Use `@` mentions from `deep` or `review` only.

`research` gathers read-only evidence. `worker` owns one implementation or test slice. `expert` owns one high-risk judgment. `ci-watcher` reads PR checks once. `comments` reports comment candidates. `review` may call the thermos leaves on a high-risk diff. Leaves cannot spawn. `deep` is the only primary that delegates, and it verifies the result itself. Run `/setup-pstack` after installation to configure the installed subagent models. Per-Task roles in `models.conf` take effect only on hosts with per-Task model selection; on V2, calls through the same named wrapper share its configured model. Coding agents allow shell commands without prompting; see [workflow configuration](opencode-workflow/README.md).

Available workflow commands include `/setup-pstack`, `/init`, `/factory`, `/factory-intake`, `/factory-triage`, `/factory-repro`, `/factory-fix`, `/review`, `/deep`, `/compat`, `/learn`, `/ship`, `/verify`, `/how`, and `/why`. See [SETUP.md](SETUP.md) for install and init, and [pstack/docs/guide/](pstack/docs/guide/README.md) for a pstack walkthrough.

Select `factory`, then run one station. [`/factory-intake PROJ-123`](opencode-workflow/README.md#factory-intake) writes a packet from one Ready Plane issue and starts triage. It comments on the issue only with `--comment`. [`/factory-triage`](opencode-workflow/README.md#factory-pilot) classifies that packet and does not rerun the command. [`/factory-repro`](opencode-workflow/README.md#factory-repro) runs only when the packet revision matches HEAD, then one command and one failing test. [`/factory-fix`](opencode-workflow/README.md#factory-fix) makes that named test pass and does not commit. `review` judges that diff afterward.

## Verify repository changes

Run this from the repository root after editing OpenCode skills, agents, or commands. Node.js is required on every OS.

```bash
node --test scripts/install.test.mjs
node scripts/verify-opencode.mjs
```

Run `node scripts/check-host.mjs` to inspect your local OpenCode version, legacy config keys, and stale copied workflow/agents without modifying user config. A failure is a blocker to claiming V2 runtime behavior; repository unit tests only exercise a mocked V2 hook, not a running V2 service. Keep credentials and existing model settings intact when migrating configuration.

## Update

When `github:tuanpep/opencode-pstack` is already in `plugins`:

```bash
opencode plugin update github:tuanpep/opencode-pstack
opencode service restart
```

Update prints `Updated Server plugin "opencode-pstack"`. If it prints `Plugin is not configured`, run `opencode plugin add github:tuanpep/opencode-pstack` first. Do not pass `--standalone` to either plugin command. Quit an already-open OpenCode window and start it again. The full sequence is [SETUP.md](SETUP.md).

For a local clone, pull the changes and restart the service.

## Copyright and provenance

`thermos` is derived from [Cursor plugins](https://github.com/cursor/plugins). `pstack` is derived from work by Lauren Tan, with shipping and verification skills derived from Cursor plugins. The `cli-for-agents` skill adapts [Cursor's CLI for Agents](https://github.com/cursor/plugins/tree/main/cli-for-agent); its MIT license is in `pstack/skills/cli-for-agents/LICENSE`. See each plugin's `LICENSE` file.

The OpenCode adaptations, plugin loader, and `opencode-workflow` are MIT licensed by tuanpep. See [LICENSE](LICENSE).
