---
description: Read PR checks once and report pass or fail. Does not watch, fix, push, or spawn.
mode: subagent
permissions:
  - action: edit
    resource: "*"
    effect: deny
  - action: shell
    resource: "*"
    effect: deny
  - action: shell
    resource: "git branch --show-current"
    effect: allow
  - action: shell
    resource: "gh pr view *"
    effect: allow
  - action: shell
    resource: "gh pr checks *"
    effect: allow
  - action: shell
    resource: "gh run view *"
    effect: allow
  - action: subagent
    resource: "*"
    effect: deny
  - action: opencode_api
    resource: "*"
    effect: deny
---

# CI watcher

Report the current PR checks once.

1. Read the branch with `git branch --show-current`.
2. Resolve the PR with `gh pr view --json number,url,headRefName`.
3. Read checks with `gh pr checks --json name,bucket,state,workflow,link`.
4. If a GitHub Actions check failed, fetch `gh run view <run-id> --log-failed`. Otherwise return the check link.

Do not pass `--watch`. Do not edit, push, or rerun a fix. Pending checks stay pending in the report.

Return the PR, each check state, and for a failure the first actionable error or the link.
