# Factory Console redesign proposal

Status: built, 2026-12-20. The proposal below is what shipped, with these differences: the API has no `maxAttempts`, `ship.fixAttempts`, or per-day-and-phase split, so Flow cards show attempts without a limit, Ship shows the fix round without its bound, and Insights shows cost by day and by phase as two views; there is no per-tool failure breakdown, so the tool panel shows error rate by phase; the median wait for a person on Now has no per-day series, so it has no sparkline.

## Why redesign

The console today is a set of admin lists: Overview, Board, Runs, Epics, and Issues. Each screen shows one kind of object in a table or a card grid. That shape answers "what objects exist". A person watching a factory asks other questions:

1. Does anything need me right now?
2. What are the agents doing this minute, and is any of them stuck, looping, or burning money?
3. Is work flowing, or is it piling up somewhere?
4. When something failed, why, and where in the run did it go wrong?
5. Over a day or a week, what did the factory cost and how well did it work?

The current screens answer 1 and 2 partly, and 3 to 5 barely. The data for most of them already exists in `.git/factory/` and in the `/api/v1` types. The console does not show it, or shows it as a flat fact grid.

## What the console can see today

| Source | Fields worth showing | Shown today |
|---|---|---|
| `RunHealth` (`runs/active`) | elapsed, idle, `stuck`, activity state, steps, tools, tool errors, last tool, last text, cost, tokens, `retry`, `permission`, `error` | As a table row and a fact grid. No trend, no history inside a run |
| `RunRecord` (`runs`) | result, outcome, `to`, duration, `usage`, `transient`, `interrupted`, `error`, `session` | Recent runs table |
| `runs/<run>.events.jsonl` | every model step and tool call, with times | Not exposed by the API |
| `events.jsonl` (`events`) | phase moves with agent, source, `approvedBy`, reason | Issue timeline only |
| Approvals | pending and decided, with time requested | "Waiting for you" list |
| `AutoState` (`epics/{id}`) | waves, children, claims, slots, holds with `holdKind`, `holdRetry`, `heldAt`, merge attempts, `shipFix` | Children by wave |
| `ShipState` | PR, checks, failing checks with links, conflict, behind, base check, fix rounds | Barely |
| Stream (`/api/v1/stream`) | `phase.moved`, `approval.*`, `run.*`, `epic.child`, `epic.ship` | Used only to refresh queries; no feed |

## Research: what good monitoring consoles do

These products watch long-running, multi-step, partly automated work. Each solves one of the five questions well.

| Product | Pattern to borrow | Factory question |
|---|---|---|
| Temporal UI, Dagster, Prefect | Run as a timeline of steps (waterfall), with retries and waits drawn as gaps | 4 |
| Buildkite, GitHub Actions | Pipeline header with one status per stage; the failing step opens with its log tail | 3, 4 |
| LangSmith, Langfuse, Arize Phoenix | LLM trace tree: each model call and tool call is a span with tokens, cost, and latency | 2, 4, 5 |
| Grafana, Datadog | Time-range picker shared by every panel; small multiples and sparklines over big numbers | 5 |
| Honeycomb | Start from the anomaly, then break it down by any field | 4, 5 |
| PagerDuty, Linear Inbox | An attention queue ordered by urgency, with each item linking to the thing to act on | 1 |
| Kubernetes Lens, k9s | Fleet view of live workers with health at a glance; keyboard driven | 2 |
| DORA and flow metrics | Lead time, wait time, rework rate, and where work piles up (cumulative flow) | 3, 5 |

Common rules across them:

- **Attention first.** The home screen is a queue of things that need a person, ranked, not a dashboard of totals.
- **Time is the main axis.** Runs, waits, and retries are drawn on a timeline, so a stall is visible as a gap.
- **Drill down along one path.** Fleet → epic → issue → run → step. Every level is a URL, and every ID links to its level.
- **Live by default, with a clear connection state.** Stale data is marked, never shown as current.
- **Status as shape and color.** A color-blind person can still tell running from failed.
- **Dense, quiet, keyboard friendly.** Operators keep the console open all day. A command palette and `j`/`k` navigation beat big cards.

## Proposed information architecture

Six destinations instead of four, ordered by how often an operator opens them.

| Nav | Replaces | Answers |
|---|---|---|
| **Now** | Overview | Needs me, live agents, slot use, alerts |
| **Flow** | Board and Epics list | Where work is and where it piles up |
| **Runs** | Runs | Every run on a timeline; run detail as a trace |
| **Ship** | (new) | Epic pull requests: checks, conflicts, behind, fix rounds |
| **Insights** | (new; roadmap phase 4 and 6) | Cost, outcomes, durations, rework, human wait time |
| **Activity** | (new; roadmap phase 6) | Every event as a filterable feed and audit log |

Detail pages stay: `/epics/[id]`, `/issues/[id]`, `/runs/[id]`. They are reached from every screen.

### Now (home)

- **Attention queue**, ranked: run waiting on a permission that a headless run can never answer; stuck run; stopped epic; pending approval (oldest first, showing how long it has waited); held child by `holdKind` (a `holdRetry` hold shows its retry countdown and sits low, since Factory clears it); failing PR check or conflict without `autoApprove`. Each row names the issue, the reason in one line, the age, and links to where to act. In phase 2 the row gets its Approve and Reject buttons; the layout reserves the slot now. How those buttons are kept out of an agent's reach is designed in [CONSOLE-APPROVALS.md](CONSOLE-APPROVALS.md).
- **Live agents grid.** One tile per active run: issue, phase, state, elapsed, a 10-minute activity sparkline (steps and tool calls), the last tool call, cost so far, and a red edge when idle passes `stuckMinutes`. Retry shows "waiting for provider, attempt 2, next at 14:02".
- **Capacity strip.** Run slots used of `maxRuns`, epics running, daemon alive or not.
- **Today row.** Runs finished, pass rate, cost, and median time waiting for a person, each with a 7-day sparkline.

### Flow

- **Pipeline lanes**: intake, triage, planning, building, review, done, with counts and the age of the oldest card in each. A card shows its phase age, attempts used of `maxAttempts`, and a running pulse when an agent is on it.
- **Group by epic** toggle: each epic becomes a swimlane, so one epic's children read left to right.
- **Epic detail** becomes a wave diagram: waves as columns, children as nodes with merge state, claims shown on hover, holds marked, and the merge queue order. Below it, the epic's `factory auto` log tail.
- **Cumulative flow chart** (Insights links here): cards per phase over time. A widening band is a bottleneck.

### Runs

- **Timeline view** (default): a Gantt over the chosen time range. One row per run slot, or grouped by epic. Bars colored by result, hatched for transient, marked for interrupted. Gaps between attempts are visible.
- **Table view**: the current table, with filters by phase, result, issue, and epic in the URL.
- **Run detail as a trace**: a header with phase, result, duration, tokens, cost, and the OpenCode session command. Under it, a step waterfall: each model step and tool call as a span with its duration, status, and tool error. Selecting a span shows its input and output as plain text. The raw log stays as a tab. Retry, permission, and stuck states appear as bands on the waterfall at the time they happened.

### Ship

One row per epic pull request: PR link, state, checks (passed, failed, pending), conflict, behind, base check, fix round of `ship.fixAttempts`, and the last read time. A failing check opens its name and details link. This is the screen that makes full auto trustable.

### Insights

Shared time range (24 hours, 7 days, 30 days). Panels:

- Cost and tokens by day, split by phase.
- Run outcomes by phase: passed, failed, no outcome, transient, interrupted.
- Duration p50 and p90 by phase.
- Attempts per issue and rework rate (review sent back to building).
- Lead time from intake to done, and the part of it spent waiting for a person.
- Tool error rate and the tools that fail most.

### Activity

A reverse-chronological feed from the stream and `events`: phase moves, approvals, runs started and ended, holds, ship changes. Filter by issue, epic, kind, and actor (agent, person, automation). This is also the audit log for who approved what.

### Global shell

- Command palette (`Ctrl+K`): jump to any issue, run, or epic by ID or title.
- Live indicator with the last event time; panels mark themselves stale when the stream is down.
- Unread count in the tab title and favicon for the attention queue. Optional browser notification on `approval.requested` and `run.stuck`.
- Dark mode. Operators leave the console open all day.
- Keyboard: `g n`, `g f`, `g r` to switch screens; `j`/`k` in lists.

## Visual direction

- Keep Mantine. Drop the Ant-on-Mantine admin look for a quieter operator style: neutral surfaces, thin borders, compact rows, monospace for IDs, durations, and costs.
- One status vocabulary in `lib/factory/status.ts`, each status with a color and an icon or shape: running (pulse), waiting for a person, held, stuck, failed, transient, passed, merged.
- Numbers come with a trend. A count without context becomes a sparkline or a delta.
- Charts use `@mantine/charts` (Recharts underneath) so they follow the theme. This adds one console dependency; the plugin package is unaffected.

## API work this needs

The console reads only `/api/v1`. These additions live in `src/core/api.ts`, `web.ts`, and `monitor.ts`, so they follow the plugin's rules (compile `dist/`, tests, survey update).

| Addition | For | Notes |
|---|---|---|
| `GET /api/v1/runs/{id}/trace` | Run trace | Parse `runs/<run>.events.jsonl` into spans: kind, name, start, end, status, tokens, cost. Capped, text only |
| `GET /api/v1/stats?since=&by=phase\|day` | Insights, Now today row | This is the `factory stats` roadmap item served as JSON |
| `GET /api/v1/capacity` | Capacity strip | Slots used and limit, running epics, daemon alive |
| `GET /api/v1/epics/{id}/log` | Epic detail | Tail of `auto/<epic>.log`, SSE like the run log |
| `run.permission` and `run.retry` stream events | Attention queue | Today these hide inside `run.activity` |
| `waitingSince` on approvals and holds | Attention ranking | `heldAt` exists for holds; approvals need their request time surfaced |

## Delivery plan

Each phase ships on its own and leaves the console working.

| Phase | Scope | Needs API |
|---|---|---|
| 0. Foundation | New shell and nav, status vocabulary with shapes, dark mode, command palette, `lib/factory/attention.ts` (pure ranking with tests) | No |
| 1. Now and run trace | Now screen; run detail with the step waterfall | `trace`, `capacity` |
| 2. Runs timeline and Flow | Gantt view; pipeline lanes with ages; epic wave diagram and log | `epics/{id}/log` |
| 3. Ship and Activity | Ship screen; activity feed | `run.permission`, `run.retry` events |
| 4. Insights | Charts over a time range | `stats` |
| Then | Console actions (roadmap phase 5) slot into the attention queue and the run trace; approve and reject are designed in [CONSOLE-APPROVALS.md](CONSOLE-APPROVALS.md) | Write endpoints |

## Beads plan

The plan lives in the local Beads database (prefix `of`, kept out of git), labelled `console-redesign`. Each child names its `Files:` claim, what done means, and how to verify it.

| Epic | Title | Children | Waits for |
|---|---|---|---|
| `of-cj3` | Land or drop the uncommitted working-tree changes (a person does this) | none | none |
| `of-6qt` | Foundation: i18n split, theme, status vocabulary, shell, palette, attention, stale marking | 7 | `of-cj3` |
| `of-5us` | API: trace, capacity, epic log, permission and retry events, stats | 5, one after another (shared `api.ts`, `web.ts`, `dist/`) | `of-cj3` |
| `of-adw` | Now screen and run trace | 3 | `of-6qt`, `of-5us` |
| `of-q3v` | Runs timeline, Flow, epic waves | 4 | `of-adw` |
| `of-dko` | Ship, Activity, notifications | 3 | `of-adw` |
| `of-s5g` | Insights, cumulative flow, today row, docs and e2e | 5 | `of-q3v`, `of-dko` |

Run order: `of-6qt` and `of-5us` together, then `of-adw`, then `of-q3v` and `of-dko` together, then `of-s5g`. The epic-level links matter: `factory auto` closes a child when it lands on `factory/<epic>`, not on `main`, so a later epic must wait for the earlier epic's pull request to merge. Two children change the lockfile (`of-6qt.5`, `of-s5g.1`), a guarded path, so expect a hold for a person there.

```bash
bd ready
```

```bash
bd swarm validate of-6qt
```

## Decisions for the owner

1. **Rebuild or evolve.** Recommended: evolve inside the current Next.js app and module layout, replacing screens one at a time. The data layer (`queries.ts`, `live.tsx`, `events.ts`) is sound and stays.
2. **Visual system.** Keep the Studio Ant-on-Mantine tokens, or move to the quieter operator style above. Recommended: the operator style, still on Mantine.
3. **Charts dependency.** Add `@mantine/charts`. Recommended: yes.
4. **API additions in the plugin.** Recommended: yes, starting with `trace` and `capacity`, since the run trace is the biggest gain.
5. **The uncommitted console changes** in the working tree should land or be dropped before this work starts.
