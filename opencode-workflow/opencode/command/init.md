---
description: Create a project AGENTS.md map when one is missing. Does not overwrite.
---

Init this repository for OpenCode.

1. If `AGENTS.md` exists, stop. Report `unchanged` and its absolute path. Do not edit it.
2. If `scripts/init-repo.mjs` exists in this repository, run `node scripts/init-repo.mjs` and report its stdout. Stop.
3. Otherwise write `AGENTS.md` with exactly the body below. Report `created` and its absolute path.

```markdown
# Agent map

Project instructions for coding agents. OpenCode injects the plugin workflow separately. Do not paste that workflow into this file.

## Start

- Talk to `factory` about the change, investigation, review, or local Beads issue. It routes the work and reports verification.
- Commit, push, or open a pull request only when the user asks.

## Checks

Use the repository's documented test command. Record the command and the result.

## Learned User Preferences

## Learned Workspace Facts
```

Do not change `opencode.json`. Do not commit unless the user asks.
