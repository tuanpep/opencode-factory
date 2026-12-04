---
description: Configure pstack roles and installed OpenCode V2 subagent models.
agent: code
---

Load the `setup-factory` skill in full and follow it. Detect available models, recommend a strong reasoning model for the factory primary, and confirm the choice with the user. Configure the confirmed factory and subagent mappings under OpenCode V2 `agents.<id>.model`, preserving unrelated config; write `~/.pstack/models.conf` for portable roles. Remove an agent's `model` for inherit-parent/auto. Validate real slugs and verify effective agents via `opencode api get /api/agent` after reload. Do not change the root or current session model.

$ARGUMENTS
