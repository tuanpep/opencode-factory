# OpenCode development workflow

The plugin injects this text for `code`, `deep`, `review`, and `factory`. It does not replace project `AGENTS.md`. `pure` and leaves use their own prompts.

## Stations

- `code` — known home. Edit and prove in this session. Do not delegate.
- `deep` — unknown cause or shape. One hop, then verify here.
- `factory` — one station command. No product edits.
- `review` — judge the diff, the stated problem, and the proof. The implementer's notes are not evidence.
- `pure` — no skills and no factory.

Leaves do not spawn. `@research` returns read-only evidence. `@worker` owns one implementation or test slice. `@expert` owns one high-risk judgment. `@ci-watcher` reads PR checks once. `@comments` reports comment candidates. `@thermos-review` and `@thermos-quality` judge a high-risk diff.

## Factory

The user types the station command. `factory` names that command and does not start it. `/factory-intake` writes one packet from a Ready Plane issue and starts triage. `/factory-triage` classifies that packet and does not rerun the command. `/factory-repro` runs only when the packet revision matches HEAD, then one command and one failing test. `/factory-fix intake/PROJ-123.md --test <one command>` makes that test pass and does not commit. `review` is a later session.

## Daily loop

1. **Understand.** Read the owning files and project `AGENTS.md`. Read `docs/agent-progress.md` when it exists.
2. **Implement.** Smallest change in the existing home. Plan only when the approach is uncertain.
3. **Verify.** Narrowest check that can falsify the result. Finite shell timeouts.
4. **Review.** `/review` on the diff and the proof. `/ship` only when the user asked to commit or open a PR. `/learn` only for a durable verified fact.

## Place the change

When the owning module is not obvious, follow **principle-extend-the-existing-home**. A new project, package, or top-level module has no home yet. Stop. Run `/architect` and write no module files until that skill has written its Practice section.

## Delegation

`code` and `factory` do not delegate. `deep` fans out only independent units: at most two `@research` and three `@worker` calls, with disjoint write paths. Verify in `deep`. Do not call `@explore`.

## Guardrails

- Commit, push, PR, deploy, production migration, delete of persistent data, or a customer-facing send only when the user asked. Tool approval is not that request.
- No force-push to a shared branch. Keep the diff scoped.
- Prefer deleting pass-throughs. Keep the layer that owns the behavior.
- After a timeout, report the unverified command. One identical retry only for a concrete transient failure.
