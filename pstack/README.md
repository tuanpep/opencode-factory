# pstack

A small set of skills and leaf agents for design, investigation, verification, and shipping. It comes from [poteto](https://x.com/poteto)'s pstack.

## Install

```bash
opencode plugin add github:tuanpep/opencode-factory
```

Restart OpenCode, then run `/setup-factory` to map roles to models you can use. See the [repository install section](../README.md#install-opencode-plugins) to install only pstack. Talk to `factory` about your task.

## Skills

| Skill | Use it when |
|---|---|
| [`how`](./skills/how/SKILL.md) | you want a walkthrough of how a subsystem works. |
| [`why`](./skills/why/SKILL.md) | you want to know why something was built this way. |
| [`architect`](./skills/architect/SKILL.md) | you start a new project, package, or module, or need types and module shape settled first. |
| [`principle-extend-the-existing-home`](./skills/principle-extend-the-existing-home/SKILL.md) | you need to find the module that already owns a behavior. |
| [`frontend-ui`](./skills/frontend-ui/SKILL.md) | you change web UI behavior, components, or layout. |
| [`typescript-best-practices`](./skills/typescript-best-practices/SKILL.md) | you read or edit TypeScript. |
| [`cli-for-agents`](./skills/cli-for-agents/SKILL.md) | you build a CLI that agents run without prompts. |
| [`verify-this`](./skills/verify-this/SKILL.md) | you need a claim proved with baseline and treatment evidence. |
| [`blast-radius`](./skills/blast-radius/SKILL.md) | you want to know what a change could break elsewhere, with proof. |
| [`deslop`](./skills/deslop/SKILL.md) | you clean needless code from a diff. |
| [`unslop`](./skills/unslop/SKILL.md) | you clean up prose. |
| [`review-and-ship`](./skills/review-and-ship/SKILL.md) | you asked to review and ship the current branch. |
| [`fix-ci`](./skills/fix-ci/SKILL.md) | a PR check is failing. |
| [`setup-factory`](./skills/setup-factory/SKILL.md) | you want to pick models. |

## Agents

The `factory` primary and the `code`, `deep`, `review`, and `pure` subagents ship in [`opencode-workflow`](../opencode-workflow/). Pstack adds these leaves. None of them spawns.

| Agent | Use for |
|---|---|
| `research` | Read-only evidence. |
| `worker` | One implementation or test slice. |
| `expert` | One high-risk judgment. |
| `ci-watcher` | One PR check snapshot. |
