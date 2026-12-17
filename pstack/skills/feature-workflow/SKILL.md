---
name: feature-workflow
description: Explicit entry point for the Poteto Feature playbook when building new or changed behavior.
disable-model-invocation: true
---

# Feature workflow

From the base directory reported when this skill loads, read `../poteto-mode/playbooks/feature.md` in full. Use the canonical Poteto Feature playbook to guide the work. If a step refers to Poteto guidance, read the relevant section of `../poteto-mode/SKILL.md` from the same base directory.

Keep the current agent and its assigned scope. Factory's active routing, delegation, tracking, approval, and shipping rules take precedence over the playbook. Use only the steps compatible with those rules. Loading this skill does not authorize spawning agents, changing tracking or approval state, or committing, pushing, opening a PR, or shipping.
