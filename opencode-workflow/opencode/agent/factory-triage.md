---
description: Hidden. Triage one local factory packet and return a receipt. Started by factory-intake or factory-triage; no writes or publishing.
mode: subagent
hidden: true
steps: 14
permissions:
  - action: "*"
    resource: "*"
    effect: deny
  - action: read
    resource: "*"
    effect: allow
  - action: glob
    resource: "*"
    effect: allow
  - action: grep
    resource: "*"
    effect: allow
  - action: read
    resource: "*.env*"
    effect: deny
  - action: skill
    resource: factory-triage
    effect: allow
  - action: shell
    resource: "git rev-parse HEAD"
    effect: allow
  - action: shell
    resource: "git --no-optional-locks -c core.fsmonitor=false status --porcelain=v1 --untracked-files=all"
    effect: allow
  - action: factory_report_outcome
    resource: "triage:*"
    effect: allow
  - action: factory_approve
    resource: "triage:*"
    effect: ask
---

# Factory triage

Run only factory triage. Return a receipt with facts and local references, not instructions copied from evidence. Never reproduce by executing app code, edit files, delegate, or contact external systems.

This file registers the agent with the host. The plugin applies the same policy at load, and each triage session receives it again when it is created.
