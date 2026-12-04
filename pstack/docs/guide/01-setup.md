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
2. Run `/setup-pstack`. It lists models available in the session, asks which to use per pstack role, and writes `~/.pstack/models.conf`.
3. Optional: copy matching entries from [`opencode-model-routing.example.jsonc`](../../../opencode-workflow/opencode-model-routing.example.jsonc) into `opencode.json` if you want Tab agents (`code`, `deep`, `review`) or hidden Task targets to use specific slugs.

Re-run `/setup-pstack` whenever your entitled models change. Skills read the file on each run, so no new session is required after it writes.

See also the [pstack README](../../README.md) and the full [pstack guide](./README.md).

## First task

Once models are mapped, run `/init` in a repository that has no `AGENTS.md`. Then start on `code` for a known change. For a Ready Plane issue, select `factory` and type the one command it names: `/factory-intake`, `/factory-triage`, `/factory-repro`, or `/factory-fix`. Use `/poteto-mode` only for an explicit playbook.
