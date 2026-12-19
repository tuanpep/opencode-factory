# Research: monitoring Factory through OpenCode V2

- Date: 2026-12-19
- Inspected: `@opencode/plugin` 2.5.1 and `@opencode/client` types in `node_modules`, OpenCode CLI 2.4.6, the OpenCode V2 API reference
- Status: option B (live run activity) is built, together with the per-run totals from option A. The others are open.

## What Factory monitors today

| Signal | Source | Where |
|---|---|---|
| Run is alive, stuck, or over time | mtime of `runs/<run>.log` against `stuckMinutes` and `phaseTimeoutSeconds` | `src/core/monitor.ts` `runHealth` |
| Run transcript | `opencode run --format json` parsed into `runs/<run>.log` and `runs/<run>.events.jsonl` | `src/core/session-log.ts` |
| OpenCode session ID | first event with `sessionID`, stored as `hostSession` | `session-log.ts`, `runner.ts` |
| Attempts | count of `no-outcome` events | `monitor.ts` `collectEpic` |
| Approvals, epics, phases | `.git/factory/` state and Beads | `monitor.ts`, `web.ts` (SSE on a file fingerprint) |

Gaps: no cost or token numbers, no way to tell "waiting on a provider retry" from "stuck", no signal for a blocked permission ask, no notification when a person is needed, and no aggregate stats (roadmap phase 4).

## What OpenCode V2 offers

### 1. Plugin context (`ctx` in `Plugin.define({ setup })`)

| API | Use for monitoring | Stability |
|---|---|---|
| `ctx.event.subscribe({ types, signal })` | Live event stream (async iterable), filtered by type | Stable. The stream is volatile: a slow reader fails it and events during a gap are lost |
| `ctx.tool.hook('execute.before' \| 'execute.after')` | Every tool call with `sessionID`, `agent`, `status` (`completed` or `error`) | Stable. Factory already types it in `HostContext` |
| `ctx.session.hook('retry')` | Provider error, attempt number, retry decision | Stable |
| `ctx.session.hook('experimental.idle')` | Session about to go idle, plus background work still running | Experimental |
| `ctx.session.get / list` | `SessionInfo`: `cost`, `tokens`, `outcome` (`succeeded`, `failed`, `interrupted`), `time.busy`, `time.idle`, `metadata`, `parentID` | Stable |
| `ctx.experimental.push.send / clear / hook('send')` | Phone notifications. `attention: true` reaches phones set to attention-only. Same `id` replaces the notification | Experimental |
| `ctx.experimental.automation.create / list / delete` | Scheduled or event-triggered prompts (`at`, `every`, `cron`, `event`) | Experimental |
| `ctx.storage.get / set / scan` | Small per-plugin key-value store | Stable |

### 2. Event catalog (subset that matters)

From `@opencode/client` `EventSubscribeOutput`. Durable events carry `durable.seq` and can be replayed per session.

- Lifecycle: `session.created`, `session.execution.started`, `.succeeded`, `.failed` (structured error), `.interrupted`, `session.status` (`idle`, `busy`, or `retry` with `attempt`, `message`, `next`), `session.idle`
- Work: `session.step.started`, `session.step.ended` (`finish`, `cost`, `tokens`, changed `files`), `session.tool.called`, `.success`, `.failed`, `session.shell.started`, `.ended`, `session.compaction.*`
- Money: `session.usage.updated` (`cost`, `tokens` for the session so far)
- Trouble: `session.retry.scheduled` (attempt, next time, error), `permission.asked`, `permission.replied`, `form.created`
- Tokens shape: `{ input, output, reasoning, cache: { read, write } }`. Cost is USD, priced by OpenCode.

### 3. Server and CLI

- `experimental.session.log({ sessionID, after, follow })`: replay a session's durable events from a sequence number, optionally following. This survives gaps that the live stream does not.
- `experimental.session.stats({ from, to, project, tools: 'detail' })` and `opencode stats --json --project .`: sessions, steps, tokens, cost, tool reliability, per-model usage. Scoped by project, not by Factory tag. Verified read-only here with `--standalone`.
- `opencode session export <id>`: full session JSON after the fact.
- `opencode api <operationId>`: call any server endpoint from a shell.

### 4. The `opencode run --format json` stream

Factory already reads it. Each `step_finish` part carries `cost` and `tokens` (confirmed on 2.4.6 with the fake model), so a run's cost is the sum of `part.cost`. The stream uses the older event shape (`text`, `tool_use`, `step_finish`, `error`). Whether it includes retry or permission events is unverified, which is why the plugin watches host events for those.

## Constraint that shapes the design

The `opencode` runner preset uses `opencode run --standalone`: every phase runs on its own private server. A background OpenCode service, or a plugin in the user's interactive OpenCode, does not see those sessions live. Two ways in:

1. **The run's own server.** Factory's plugin loads in the standalone server too. With `FACTORY_RUN` set, it can watch its own session from inside.
2. **After the run.** Sessions are stored in OpenCode's shared data, so `session export`, `session.get`, and `stats` see them afterward.

## Options

Ranked by value for cost. Each respects the decision rules: OpenCode-native first, core stays host-free, real-host smoke test for host-facing changes.

### A. Cost and tokens per run (S)

Sum `part.cost` and `part.tokens` from `step_finish` in `session-log.ts`. Store `cost` and `tokens` on the run record. Show them on the issue and epic pages.

- No new host API. Works offline and with the fake model (set a cost in the fake model's reply).
- Cross-check against `SessionInfo.cost` once in the smoke test, to catch a format change.

### B. In-run heartbeat from the plugin (M)

In a headless run, the plugin subscribes to its own session's events and writes `runs/<run>.heartbeat.json`: last event time, current step, last tool, `status` (`busy` or `retry` with next time), pending `permission.asked`, running cost.

- `runHealth` reads it: "retrying (provider error, attempt 3, next in 40s)" is not stuck; a pending permission ask in a headless run is "blocked", shown at once instead of after 20 minutes.
- Fall back to log mtime when no heartbeat exists (`{ command }` runner, older hosts).
- Use `tool.hook('execute.after')` for tool failure counts. It is already in `HostContext`.

### C. Idle without an outcome: nudge before failing (M)

`session.hook('experimental.idle')` fires when a phase session is about to stop. If no outcome tool ran, admit one `session.synthetic` message: "Report the outcome with `factory_report_outcome`." Allow it once per run.

- Turns many `no-outcome` attempts into finished runs, which saves a whole phase retry.
- Experimental hook: guard by feature detection, and keep the current `no-outcome` path.

### D. Push notifications for people (M, roadmap phase 3)

`ctx.experimental.push.send` with `attention: true` when an approval is recorded, a run is stuck or blocked, or an epic finishes. Use the approval ID as the notification `id`, and `push.clear` it when decided.

- Needs a live OpenCode server with a paired phone. It only works when the plugin is loaded where the event happens. The CLI daemon and web board cannot send it without a server connection.
- `push.hook('send')` can rewrite OpenCode's own turn and permission notices for Factory sessions, for example "Factory bd-12 review: needs approval".

### E. `factory stats` (M, roadmap phase 4)

Aggregate `runs.jsonl` after option A: runs, outcomes, attempts, duration, and cost per phase, per issue, and per epic. Optionally show `opencode stats --json --project .` for totals and tool reliability. Factory's own records are the source of truth for the per-phase split, because OpenCode stats cannot filter by Factory tag.

### F. Tag sessions (S, enabler)

`opencode run` has no `--metadata` flag. Today a session is found by `hostSession` and by its title `Factory {issue} {phase}`. If Factory later creates phase sessions through the API (`session.create({ metadata })`), tag them with `{ factory: { issue, phase, run } }` so `session.list` and exports can find them without the title.

## Suggested order

1. A (cost per run). Small, no host risk, and E depends on it.
2. B (heartbeat). Fixes the weakest part of current monitoring, stuck detection by mtime.
3. E (`factory stats`). Closes roadmap phase 4.
4. C and D. Both use experimental APIs. Build them behind feature detection and add smoke-test cases.

## Open questions to verify on a real host

- Answered on 2.4.6 with the fake model: `step_finish.part.cost` is present, and the plugin's `event.subscribe` in a `--standalone` server receives its own session's events, through `session.execution.succeeded`.
- Does `opencode run --format json` emit a real cost with a real provider, and any retry or permission events?
- What happens to a headless run when a phase agent hits an `ask` rule: does it hang until the phase timeout?
- Are `experimental.idle` and `experimental.push` present on 2.4.6, the oldest host the smoke test covers?

## Sources

- `node_modules/@opencode/plugin/dist/promise/{plugin,event,session,tool,push,storage}.d.ts`
- `node_modules/@opencode/client/dist/promise/generated/types.d.ts` and `client.d.ts`
- [OpenCode V2 API: subscribe to events](https://v2.opencode.ai/api-reference/event/subscribe-to-events.md)
- [OpenCode `run --format json` event cheatsheet](https://takopi.pages.dev/reference/runners/opencode/stream-json-cheatsheet) (third party)
- [byteiota on the V2 plugin API](https://byteiota.com/?p=23892) (third party, unverified)

## What was built (option B)

- `src/core/activity.ts`: folds stream events and host events into a `RunActivity`, writes it at most every 2 seconds unless the state changes, and merges the two files.
- `src/opencode/activity.ts`: in a headless run, subscribes to `HOST_EVENT_TYPES` and writes `runs/<run>.host.json`.
- `runHealth` uses the activity: blocked is stuck at once, retrying is not stuck, and the old log-time rule stays the fallback.
- The web board, issue and epic pages, `factory status`, and `factory run` show it. The run record keeps `usage`.
