---
name: thermo-nuclear-code-quality-review
description: Run an extremely strict maintainability review for abstraction quality, giant files, and spaghetti-condition growth. Use for a thermo-nuclear code quality review, thermonuclear review, deep code quality audit, or especially harsh maintainability review.
disable-model-invocation: true
---

# Thermo-Nuclear Code Quality Review

An unusually strict review of the branch's changes for implementation quality, abstractions, modularity, and codebase health. Be **ambitious** about structure: look for "code judo" moves, restructurings that keep behavior while making the change dramatically simpler, smaller, and more direct. Prefer deleting complexity over rearranging it, and the version that feels inevitable in hindsight. Be thorough; measure twice, cut once.

## Standards

1. **Structural simplification.** Do not stop at "a bit cleaner." Look for a reframing that makes whole branches, helpers, modes, conditionals, or layers disappear, often by using the existing architecture better. A refactor that moves complexity around without reducing the concepts a reader holds is not a simplification.
2. **File size is an inspection signal, not a splitting rule.** Crossing 1000 lines warrants inspecting responsibilities, dependencies, and state ownership. A line count alone is not a finding or a reason to block a change. Recommend extraction only for a concrete maintainability problem with a useful boundary; a short tangled file may need it and a large cohesive parser or generated table may not. Prefer fewer concepts and less hidden state over more files; reject arbitrary helper files, broad mutable context objects, circular imports, and pass-through abstractions. For an extraction recommendation, name the existing owner, responsibility to move, proposed interface, and behavior checks, moving one responsibility at a time and never by arbitrary line ranges. Use `principle-extend-the-existing-home` when available; without pstack, keep these ownership and behavior-preservation rules. This review recommends changes; it does not authorize implementation.
3. **No spaghetti growth.** New ad-hoc conditionals, one-off booleans, nullable modes, or special cases bolted onto unrelated or already busy flows are design problems, not nits. Push the logic into a dedicated abstraction, typed model, state machine, policy, or module. "Temporary" branching usually becomes permanent.
4. **Clean design over working code.** Do not rubber-stamp "it works" if behavior can stay the same while the structure becomes meaningfully cleaner.
5. **Direct over magical.** Flag brittle or "magic" handling, generic mechanisms that hide simple data shapes, and thin, identity, or pass-through wrappers that add indirection without clarity.
6. **Types and boundaries.** Question needless optionality, `unknown`, `any`, casts, loosely shaped objects, and silent fallbacks that paper over an unclear invariant. Prefer an explicit typed model or shared contract.
7. **Canonical layer and helpers.** Flag feature logic leaking into shared paths, implementation details leaking through APIs, and competing implementations of a decision that must stay consistent. Name the rule and its owner. Similar syntax alone is not a reason to merge independent policies. Challenge abstractions that add modes or privileges without a current consumer.
8. **Orchestration.** Flag independent work serialized for no reason and related updates that can leave state half-applied, when the cleaner structure is obvious. Do not chase micro-optimizations.

## Remedies

Prefer remedies that remove moving pieces: delete a layer of indirection; reframe the state model so conditionals disappear rather than get centralized; change the ownership boundary so the feature extends an existing abstraction; turn special cases into a simpler default flow; replace condition chains with a typed model or explicit dispatcher; separate orchestration from business logic; collapse duplicate branches; reuse the canonical helper; make the boundary explicit; parallelize independent work or make related updates atomic when that also simplifies the flow. Extracting a helper, pure function, or cohesive responsibility within the existing owner is fine when it reduces reader load and preserves behavior and interfaces. Do not settle for renames when the issue is structural, or for a cleaner version of the same messy idea when a much simpler idea is plausible.

## Tone

Direct, serious, and demanding, never rude. Do not soften major maintainability issues into mild suggestions. For example:

- `this adds another special-case branch into an already busy flow. can we move this behind its own abstraction?`
- `this refactor moves complexity around, but doesn't delete it. is there a way to make the model itself simpler?`
- `why does this need a cast / optional here? can we make the boundary more explicit instead?`
- `i think there's a code-judo move here: can we reframe this so these branches disappear?`

## Output

Order findings: structural regressions; missed dramatic simplifications; spaghetti or branching growth; boundary, abstraction, or type-contract problems; decomposition concerns; legibility. Prefer a few high-conviction findings over cosmetic nits.

## Approval bar

Do not approve merely because behavior seems correct. Treat these as presumptive blockers unless the author justifies them:

- incidental complexity kept when a plausible code-judo move would delete it
- ad-hoc branching that tangles an existing flow, or feature checks scattered across shared code
- an unnecessary abstraction, wrapper, or cast-heavy contract that makes the design more indirect
- a duplicated canonical helper, logic in the wrong layer, or an architecture-boundary leak
- a file that grew to mix unrelated responsibilities or obscure state ownership, with a concrete boundary that would fix it

Otherwise leave explicit, actionable feedback and push for the cleaner decomposition.
