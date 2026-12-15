# Set up pstack

Agents use [SETUP.md](../../../SETUP.md). Follow that command sequence. This page is the short human version.

## Install the plugin

```bash
opencode plugin add github:tuanpep/opencode-factory
```

That command is the same on Windows, macOS, and Linux. See the [repository install section](../../../README.md#install-opencode-plugins) to install only pstack or to install into a project `.opencode/` directory.

Restart OpenCode after installing.

## Configure models

The install command does not pick a provider or model. After restart:

1. Connect a provider in OpenCode if you have not already (`/connect`).
2. Run `/setup-factory`. It recommends a Factory model, asks for confirmation, writes `~/.pstack/models.conf`, and configures confirmed Factory and subagent models in OpenCode V2.
3. Optional: see [`opencode-model-routing.example.jsonc`](../../../opencode-workflow/opencode-model-routing.example.jsonc) for the V2 subagent configuration shape. An explicitly selected session model takes precedence over Factory's configured model.

Re-run `/setup-factory` whenever your entitled models change. Per-Task role selection depends on host support; on V2 calls through the same wrapper share its configured model.

See also the [pstack README](../../README.md) and the full [pstack guide](./README.md).

## First task

Once models are mapped, select `factory` and run `/init` in a repository that has no `AGENTS.md`. Talk to `factory` about the change or a local Beads issue. Beads must be installed and initialized before issue intake; ask before initializing an existing repository. Use `/poteto-mode` only for an explicit playbook.
