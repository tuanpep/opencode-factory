# Research: improving Factory with current tools and practice

Written 2026-12-31 at commit `75ef833`. It looks for changes that suit Factory's direction: lightweight, unattended overnight runs, Linear as the only plan, and automatic merges. **Update:** steps A to C at the end are built. After the change, the same host test broke the cache once instead of 21 times. Sections 1 to 5 describe the state before it.

**How to read the evidence.** Each finding is marked:

- **Measured here:** run in this repository, against OpenCode 2.6.4 where a host is named.
- **Read:** the primary source was read in full or in the relevant part.
- **Extract:** only a search extract was seen, because this environment blocks the site (arXiv included). Check the original before relying on an exact number. Most of the papers are preprints.

## Answer in short

Factory's design matches current practice: fresh session per phase, `Files:` claims, a merge gate on the merged result, holdout tests, and proof before merge. No tool found is worth replacing it with. The gains are in five places, in this order:

1. **Stop breaking the prompt cache.** Factory's clearing of old tool results rewrites part of the cache on almost every call once a session passes 100k tokens.
2. **Check the issues before the night starts.** Vague issues are the best-supported cause of failed and stalled runs, and `over9 --dry-run` does not look at their content.
3. **Measure turns and cache use,** then tune model and effort per phase.
4. **Poll Linear less.**
5. **Limit the network** of unattended runs, and **read some of the merged code** each week.

## 1. The cache problem

### What happens now

Providers charge much less for prompt text they have already seen, as long as the start of the request is unchanged. `clearOldToolResults` keeps the last three results and clears the rest. OpenCode gives the hook the full transcript every time, so each call clears one more result, in the middle of the request. Everything after that point is new to the cache.

**Measured here,** on OpenCode 2.6.4 with a scripted session of 45 file reads: the cache prefix stayed intact up to the trigger, then broke on **all 21 later calls**, each resending about 11K of its 18-20K tokens.

A simulation of whole sessions, with cache reads priced at 0.1x and writes at 1.25x of input:

| Calls | Tokens per result | No clearing | Today | Clear in batches | Batches against today |
|---|---|---|---|---|---|
| 40 | 2,000 | 397 | 402 | 376 | -6% |
| 80 | 2,000 | 1,148 | 917 | 786 | -14% |
| 120 | 2,000 | 2,277 | 1,493 | 1,242 | -17% |
| 60 | 4,000 | 1,229 | 1,049 | 773 | -26% |
| 120 | 750 | 1,197 | 1,027 | 979 | -5% |
| 200 | 1,000 | 3,428 | 2,147 | 1,928 | -10% |

Units are thousands of input-token equivalents. Output is not included. Clearing is still right for long sessions; only its timing is wrong. Sessions that stay below 100k tokens are not affected, and providers price caching differently, so the real saving needs live runs.

### What the literature says

- Removing 38.4% of tool-output tokens **raised** the bill by 6.8% in one study, because cache traffic is most of the input cost ([Token Reduction Is Not Cost Reduction](https://arxiv.org/abs/2607.12161), extract).
- Masking old results is still a good method: about half the cost of an unmanaged agent, with an equal or better solve rate than summaries ([JetBrains](https://blog.jetbrains.com/research/2025/12/efficient-context-management/), extract). Masking first and summarizing only as a fallback was cheapest.
- Fixed harness rules such as cache layout cut a twelve-turn session by 28-51% in one production agent ([Where the Tokens Go](https://arxiv.org/pdf/2612.11850), extract). The same paper warns that several per-call savings raised the cost of whole sessions.

### Change

When the trigger is reached, clear everything except the last three results, then leave the transcript alone until it grows back to 100k. The cut can be computed from the transcript itself, so no state is needed. **Size S.**

### The compaction setting is dead for Claude models

OpenCode 2.6.0 caps Claude models at a 432,000-token window and compacts them near 367,000 ([changelog](https://github.com/anomalyco/opencode/blob/dev/CHANGELOG.md), read; cap confirmed in the 2.6.4 package). Factory sets `compaction.buffer` to 800,000, which OpenCode ignores when it is larger than the window. So the README's statement that 1M-token models compact near 200k is **wrong for Claude**. Remove the setting: clearing already keeps sessions near 100k, and OpenCode's own default is a sound fallback. **Size S.**

## 2. Check issues before the night

Epic children skip the planning phase: the issue text **is** the plan. Current evidence says that this text matters more than the harness:

- Removing the requirements from SWE-bench Pro tasks cut GPT-5 from 25.9% to 8.4% solved, and Claude Opus 4.1 from 22.7% to 8.2%. Naming the code, giving a runnable reproduction, and naming the files each raised the odds of success ([research note](https://github.com/shrujancheruku/claude-orchestrate/issues/611), extract of a secondary source).
- Changing the harness with the model fixed changed pass rates about as much as rerunning the same one ([What Does a Harness Buy?](https://arxiv.org/pdf/2610.04433), extract).
- Callstack's overnight agents stopped on a product decision missing from the spec; one unanswered question cost five hours ([article](https://www.callstack.com/blog/building-a-software-factory-the-night-my-agents-waited-for-me), extract).

**Change.** Let `factory over9 --dry-run` flag each issue that has no acceptance criteria, no `Files:` claim, no proving test, or an open question ("TBD", "?", "decide"). Plain text rules, no model call. Warn only; the user decides. An issue template in Linear with those four headings makes it cheap to pass. **Size S.**

Factory should not ask questions at night. Agents are poor at knowing when to ask, and nobody is there to answer. The present rule, park the issue and continue, is right.

## 3. Measure, then tune model and effort

- **Turns drive cost.** Over 600 agent runs, the number of turns explained about 84% of the cost variance and the size of tool results about 4% ([TurnCost](https://arxiv.org/abs/2610.15093), extract). It also found that handing turns to a cheaper model raised cost in half of the settings tested.
- **Agents stop late.** The median solved run spent 35% of its steps after the first correct patch, mostly rechecking ([Termination Lag](https://arxiv.org/pdf/2611.14960), extract). That is a ceiling on savings. Stopping runs early to restart them did worse than letting them finish ([Continue or Restart?](https://arxiv.org/pdf/2610.35971), extract), so do not add an early kill.
- **Effort is a strong lever.** Going from high to medium effort cut cost by 17-40% in one production agent ([Where the Tokens Go](https://arxiv.org/pdf/2612.11850), extract).
- **Averages mislead.** Ignoring cache pricing reversed the result for three of six models, and mean cost varied 1.75 to 3.82 times by run order alone ([Six Pitfalls](https://arxiv.org/pdf/2612.15434), extract).

**Changes.**

1. Print cached share of input and tool calls per run in `factory stats`. The run records already hold cached tokens; the text report does not show them. **Size S.**
2. Try a lower-effort variant for building before a cheaper model. `models` already accepts `provider/model#variant`, so this is configuration only. Change one thing at a time and compare "Range spend per issue reaching done" over at least 20 issues of similar size.
3. Say in the build skill: once the proving test and the plan's checks pass, stop; do not run them again unless the diff changed. **Size S.**

## 4. Poll Linear less

Linear says it "especially" discourages polling and points to webhooks. An API key gets 2,500 requests and 3,000,000 complexity points an hour, shared across all of the user's keys, and a limit reply carries `Retry-After` ([rate limits](https://linear.app/developers/rate-limiting), extract from Linear's own site).

`factory auto` checks every 15 seconds. **My estimate** from the published scoring rules is about 5,600 points per page of 25 issues. One page per check uses about 1.35M points an hour; an epic with more than 50 open issues needs three pages and would exceed the limit. This has not been measured against Linear.

**Change.** Check every 15 seconds only when a slot is free and work could start. Otherwise wait 60 seconds, and wake at once when a run ends, as now. Respect `Retry-After`. **Size S.** OpenAI's Symphony, the closest published design, also polls the tracker, every 30 seconds ([SPEC.md](https://github.com/openai/symphony/blob/main/SPEC.md), read). Webhooks need a public address, which a local tool does not have.

## 5. Unattended safety

**Network.** Under `bwrap`, a phase run still has the full network, so an agent misled by hostile text can send code out. The design for an allowlist exists in [SANDBOX.md](../SANDBOX.md) (`of-gci.3`) but is not built. Anthropic's [sandbox-runtime](https://github.com/anthropic-experimental/sandbox-runtime) (read) now does this on Linux and macOS: no network by default, a domain allowlist through a proxy, and `denyRead` paths. Try it as an optional external program before writing a proxy. That keeps Factory at two dependencies and might add macOS support. First prove that OpenCode's provider calls go through its proxy. **Size M.**

**Code quality over months.** This is the strongest argument against the whole approach. HumanLayer ran without human review from July 2025, had repeated outages in code nobody had read, and rewrote by hand: "the lights off factory does not work" ([Why Software Factories Fail](https://github.com/humanlayer/advanced-context-engineering-for-coding-agents/blob/main/wsff.md), read; the author sells a human-in-the-loop product). Benchmarks agree in direction: agents rarely avoid regressions across repeated maintenance rounds ([SWE-CI](https://arxiv.org/html/2603.03823v4), extract). Tests do not catch a design that is slowly getting worse.

**Change.** Add a short "Read these first" list to the over9 report: the three to five merged changes with the most new code, new modules, or no independent review. Reading them takes minutes, not a gate. Keep decisions about structure in the issue, before the build. **Size S.** Keep `"review": "risky"` off until there are a few weeks of numbers.

**A different reviewer model.** Many teams recommend it, and `models.review` already allows it. No controlled result was found that shows it catches more: the largest dataset, 248,641 pull requests, is descriptive only ([AI-to-AI Code Reviews](https://arxiv.org/abs/2608.21311), extract). Try it if convenient; do not expect a known gain.

## What not to add

| Idea | Why not |
|---|---|
| Linear's own coding sessions, or another hosted agent | Runs in Linear's cloud on credits. It would replace Factory's proof, holdout and merge gate |
| A webhook server for Linear | Needs a public address. Slower polling solves the same problem |
| A learned model router | Results conflict, and every one needs training data. A fixed model per phase is enough |
| More parallel agents | About 28% of agent pull requests conflicted in one dataset ([AgenticFlict](https://arxiv.org/pdf/2604.03551), extract). Parallel work paid off only with good partitioning, which `Files:` claims already give |
| More reviewers per change | Raises cost and rework rounds; no controlled evidence of benefit was found |
| Tool-output compression proxies | See section 1: fewer tokens, higher bill |
| Generated `AGENTS.md` files | About 20% more cost with no reliable gain ([ETH Zurich](https://arxiv.org/abs/2602.11988), extract). Keep the file short and hand-written |
| MicroVMs | Meant for untrusted or shared machines. bubblewrap plus a network allowlist suits one person's machine |

## Suggested order

| Step | Changes | Size | How to know it worked |
|---|---|---|---|
| A | Batch clearing; remove `compaction.buffer`; cached share and tool calls in `factory stats` | S | Host test shows one break per batch, not one per call |
| B | Issue checks in `over9 --dry-run`; Linear issue template | S | Fewer held or `no-outcome` children per night |
| C | Slower Linear polling with `Retry-After`; "stop when proven" in the build skill; "Read these first" in the report | S | No rate-limit lines in the log; fewer tool calls per run |
| D | One supervised over9 night on a small epic, with real models and Linear | - | The first real numbers. Every cost claim above depends on this |
| E | Lower effort, then a different model, one phase at a time | config | Spend per done issue, with rework rate not rising |
| F | Network allowlist, starting with a sandbox-runtime trial | M | A request to an unlisted host fails; the provider still works |

Also test OpenCode 2.7.0 (2026-12-29) before upgrading. It changes cache markers, makes subagents wait for their background work, and tightens permission checks on worktree tools. It also removes the `webfetch` tool (fetching moves into Code Mode, still under the `webfetch` permission) and adds an `opencode_api` permission for calls to OpenCode's own server. Before upgrading, confirm that every phase agent and reviewer denies `opencode_api`. CI still uses 2.6.4.

## Limits of this research

- Factory has not yet run a night with real models or live Linear. The savings in section 1 are simulated.
- Most figures come from search extracts, and several from vendors. They support a direction, not an exact number.
- No study was found that tests an unattended factory like this one end to end.
