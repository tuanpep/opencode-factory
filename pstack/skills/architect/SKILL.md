---
name: architect
description: "Sketch types, signatures, and module structure before code, then stay in the loop while implementation fills in. Use for /architect, 'architect this', 'design this', a new project, a new package, a new top-level module, or non-trivial work where jumping to code would lock in the wrong shape."
disable-model-invocation: true
---

# Architect

Design before implementing. Sketch types, function signatures, class shapes, and module boundaries with `not implemented` bodies and pseudocode. Fill in code against the chosen sketch. If implementation proves the sketch wrong, throw it out and redesign.

Most changes should not reach Phase B fan-out. Sketch in this session when surrounding code already shows the shape, the change is mechanical, or only one viable approach survives grounding. Parallel candidates exist to exhaust a genuinely open design space, not to decorate a settled one.

Only interactive Factory may dispatch, within its existing limits. A leaf or headless phase sketches within its assigned scope and reports unresolved one-way-door decisions. Do not write a decision file if your phase does not permit it.

## Start

Open a todolist with one entry per phase before starting. Autonomous mode without checkpoints needs the list to show phase position and keep phases from silently disappearing.

1. Ground
2. Sketch
3. Agree
4. Implement
5. Scrap

## Phase A: Ground the problem

Build a real mental model of every system the new code touches. Do that in this session when the files are local. Load the **how** skill only if the subsystem is unfamiliar, spans multiple modules, and has not already been traced this session. If a playbook just ran `how`, skip that trace. Critique mode if existing structure is the constraint or the design must push back on it.

Naming a file isn't grounding. Produce the traced model `how` prescribes. If the design redefines ownership or layering, also run the **why** skill on the existing shape so the rationale becomes a constraint, not a guess. Do not nest `how` explorers under another subagent; the lead session grounds, or it fans out at most two leaf researchers.

Skip the local trace when the work is already grounded this session, or the surrounding pattern is obvious from a direct read.

A new project, a new package, or a new top-level module still runs Phase A. A change inside an existing module does not. Read **principle-extend-the-existing-home** before choosing a module map. Research established solutions before any sketch:

- Read the stack first. Use the manifest (`package.json`, `go.mod`, `pyproject.toml`, `Cargo.toml`, or the equivalent), `AGENTS.md`, and an existing decision directory (`docs/adr`, `docs/decisions`, or `adr`) when the repo has one.
- Fetch at most three primary sources for this problem in this stack. Official documentation for the stack counts. Stop after three. This session fetches, or `@research` runs `node <absolute-path-of-scripts/fetch-sources.mjs>` beside this skill. Pass that absolute path in the brief. A remembered pattern with no source does not count.
- Bring back two or three named approaches, the constraints each assumes, and which one fits. The sketch adopts that fit. Run arena only when two of those approaches are structurally distinct and both fit. The candidate set is the approaches research found.
- When the repo already has layers, the chosen practice lands in those layers (the **extend-the-existing-home** principle skill). A new project uses the researched practice as its module map.

Write the rationale, including Practice, into the existing decision directory. If the repo has none, write `docs/adr/<module>.md`. Implementation reads that file. Write no module files before it exists.

## Phase B: Sketch

If grounding left only one viable shape, write one design package in this session per `references/rationale-template.md` and continue. Name the rejected non-starter in one line. Do not run arena to produce a second flavor of the same shape.

Run the **arena** skill only when two or more structurally distinct designs remain plausible after grounding. This is the **exhaust-the-design-space** principle skill: it applies to novel or one-way-door choices, not mechanical work with an established pattern. Pass `references/runner-prompt.md` as each runner's prompt. Each candidate produces a design package shaped per `references/rationale-template.md`: the caller's usage written first, then the type sketch, function signatures, module map, and prose rationale derived from it.

Use the configured architect runners. Without a configured role map, use the parent model rather than inventing model slugs. On OpenCode, use `worker` for normal candidates and `expert` only for a high-risk design candidate. Default to two candidates. Do not add a third unless the user asked or a third whole-shape alternative is real. Whole-shape alternatives, not point fixes inside one shape. Runners are leaves; they do not spawn.

Screen every candidate against [`references/design-red-flags.md`](references/design-red-flags.md) before synthesis. Reject or revise shallow modules, information leakage, temporal decomposition, pass-through methods, a parallel home, and an unsourced shape.

Compare viable candidates on interface depth. Prefer the design that hides more complexity behind a smaller, simpler public surface. A rich interface can keep call chains short by concentrating capability instead of scattering it across layers.

Arena returns one synthesized design package. The synthesis decision populates the rationale's "Synthesis decision" section.

## Phase C: Agree (opt-in)

Default: proceed directly to implementation with the synthesized design. No human checkpoint.

Opt in to a checkpoint when the invoker explicitly asks: "/architect with checkpoint," "stop and show me before implementing," or similar. Then surface the synthesized design and pause for sign-off.

The synthesis can ship as its own commit either way. That's the "scaffold first" mode of the **foundational-thinking** principle skill; subsequent commits read as filling in bodies against a stable contract. Planned and scoped breakage during fill-in is fine, per the **outcome-oriented-execution** principle skill. For adversarial pressure on the design before implementing, run the **interrogate** skill on the synthesized sketch.

If the human pushes back on the shape (in a checkpoint or after the fact), treat that as Phase A evidence. Re-ground and re-run Phase B before writing more code.

## Phase D: Implement against the sketch

Replace `not implemented` bodies with code, pseudocode with logic. The synthesized sketch is the contract. A delegated brief includes the decision-file path, the home paths, and the practice name. The worker implements that practice.

Deviations from the sketch are signal worth surfacing, not friction to absorb silently. If a function needs a parameter the sketch didn't anticipate, ask whether the sketch was wrong, the requirement was missed, or the implementation is overreaching. Surface it; don't bolt it on.

## Phase E: Scrap when the architecture is wrong

If implementation keeps producing friction the sketch can't absorb, throw the sketch out. Don't bolt fixes onto a wrong design, per the **redesign-from-first-principles** and **fix-root-causes** principle skills.

The signal is a *pattern*, not single instances. Tells:

- The same shape of workaround appearing repeatedly across unrelated code.
- Multiple unrelated edge cases that all need special-case branches.
- Types that need escape hatches (`any`, casts, optional fields always set in practice) to compile.
- The "we need a lock" reflex when the sketch said the state wasn't shared.
- Callers having to know the abstraction's internal rules to use it.
- Two or more independent Phase D deviations of the same shape across the implementation. Surfacing deviations is Phase D's job; a repeated pattern of them is Phase E's trigger.

Use judgment. A few edge cases don't condemn an architecture. Some problems are legitimately complex; complexity in the data is not complexity in the design. The rewrite signal is repeated friction of the same shape, not single hard cases.

When you scrap:

1. Re-run the **how** skill over what's been built. The implementation lessons enter the new design as inputs, not vibes.
2. Redesign as if the new constraints had been day-one assumptions, per redesign-from-first-principles.
3. Subtract before adding, per the **subtract-before-you-add** principle skill. The new sketch should be smaller than the old one before it grows.
4. Return to Phase B. Re-run arena only if two structurally distinct designs are still open; otherwise sketch the new shape here.

## Outputs

The caller's usage is written first and the type sketch derived from it. One file with new types and signatures for small changes; module map plus type definitions for larger work. The rationale ships alongside, shaped per `references/rationale-template.md`, including the usage sketch, the Practice section, and the synthesis decision. It lives in the repo's decision directory, or in `docs/adr/<module>.md` when the repo has none.
