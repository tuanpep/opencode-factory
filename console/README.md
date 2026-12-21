# Factory Console

The Factory board: a read-only web console for `factory serve`. It answers five questions: what needs me now, what the agents are doing, where work piles up, why a run failed, and what the factory cost.

It is a Next.js app in the `console/` npm workspace of opencode-factory. It reads the `/api/v1` API of `factory serve` through a server-side proxy, so the token never reaches the browser. `factory serve` serves only that API; the built-in board pages were removed so this Console is the default board. The plugin package does not include it.

## Run it

```bash
# 1. In the repository you want to watch
factory serve --token-file .git/factory/serve.token

# 2. In the opencode-factory repository (production; no next dev)
npm install
npm run opencode:sync    # compile plugin dist, refresh OpenCode assets, build console
npm run console          # next start on 4202 (builds first via turbo)
# npm run console:start  # same server if you already ran console:build
# npm run console:dev    # hot reload only while editing the console
```

Open http://localhost:4202. Point `FACTORY_URL` and `FACTORY_TOKEN_FILE` (or `FACTORY_TOKEN`) in `console/.env.local` at the running `factory serve` and its token; see Environment below. The console reads the token on every request, so a restarted `factory serve` needs no console restart.

`factory serve` defaults to port 4477. If that port is taken, it picks the next free one and prints it. Set `FACTORY_URL` to match.

## Environment

All variables are server-only. Put them in `console/.env.local`. See `.env.example`.

| Variable             | Default                       | Meaning                                 |
| -------------------- | ----------------------------- | --------------------------------------- |
| `FACTORY_URL`        | `http://127.0.0.1:4477`       | Where `factory serve` listens           |
| `FACTORY_TOKEN_FILE` | `../.git/factory/serve.token` | Token file, resolved from `console/`    |
| `FACTORY_TOKEN`      | none                          | The token itself. It wins over the file |

## Screens

| Path               | Shows                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/` (Now)          | One status bar (run slots, epics, daemon, finished today, pass rate, cost, median wait for a person, with 7-day sparklines); a ranked "Needs you" list where each row links to its target; a Running table merging every live run (phase step, run time against the phase's usual time, idle, cost, 10-minute activity sparkline, last tool); and Epics with children by state (landed, building, held, waiting) |
| `/flow`            | Open epics above the lanes, including ones waiting for `factory auto`, with state and open/total child counts. Pipeline lanes from intake to done with counts, the oldest card's age, and a pulse on cards an agent works on. `?q=` filters, `?group=epic` makes one swimlane per epic, `?canceled=true` shows canceled. A collapsible cumulative flow chart                                                     |
| `/runs`            | A timeline overview strip above a dense table of active and recent runs (`?range=1h\|24h\|7d`, `?group=slot\|epic`; `?view=table` shows the table alone, across all time). Filters in the URL: `phase`, `result`, `epic`, `issue`                                                                                                                                                                                |
| `/runs/[id]`       | Header with the OpenCode session command and a facts strip, then tabs: Trace (compact step waterfall with a side panel for the selected step with errors, retries, and permission waits), Log (live tail), and Usage                                                                                                                                                                                             |
| `/ship`            | One card per epic pull request: checks, failing checks with links, conflict, behind, base check output, fix round, and last read                                                                                                                                                                                                                                                                                 |
| `/insights`        | Cost and tokens by day, outcomes, duration p50 and p90, attempts and rework, lead time and wait for a person, and tool errors. `?range=24h\|7d\|30d`                                                                                                                                                                                                                                                             |
| `/activity`        | Newest-first feed of moves, approvals, runs, stuck, permission, retry, epic, and ship events. Filters in the URL: `kind`, `actor`, `epic`, `issue`                                                                                                                                                                                                                                                               |
| `/epics/[id]`      | Waves as columns, children as nodes with merge attempts, claims on hover, holds with their retry time, the merge order, and the `factory auto` log tail                                                                                                                                                                                                                                                          |
| `/issues/[id]`     | Timeline of events, runs, and approvals. Plan and diff as text. Problems                                                                                                                                                                                                                                                                                                                                         |
| `/board`, `/epics` | Redirect to `/flow`                                                                                                                                                                                                                                                                                                                                                                                              |

A live indicator in the header shows the state of the event stream: live, reconnecting, or factory serve not reachable. Panels and the Now status bar mark themselves stale after the stream has been down for 30 seconds. A running status spins its loader glyph in a badge, while live dots and active timeline bars pulse.

## Keyboard

`Ctrl+K` opens the command palette (jump to any issue, run, epic, or screen). `g` then `n`, `f`, `r`, `s`, `i`, or `a` goes to Now, Flow, Runs, Ship, Insights, or Activity. Shortcuts do nothing while you type in a field.

## Notifications

The count on the Now tab counts what needs a person, and the same count shows in the tab title and the favicon. Browser notifications are off until you turn them on from the header menu (the three-dot button). After you opt in and the browser grants permission, the console notifies on `approval.requested`, `run.stuck`, and `run.permission`. The choice is stored in the browser only.

## Approvals

The console reads by default. To decide approvals, start `factory serve --approvals` at an interactive terminal and click the lock chip in the header. Type the 8-character code `serve` printed there; it works once and expires in 5 minutes. After the unlock, Approve and Reject show on Now and on Flow cards waiting for approval. Each one asks you to type the issue ID and takes an optional note. Without `--approvals` the chip reads `Approvals off` and shows the command and the reason.

- The session secret is an HttpOnly, SameSite=Strict cookie on `/api/factory`. The CSRF token stays in page memory, so a reload locks this tab; use "End session" and unlock with the new code.
- If the console is not on `http://localhost:4202` or `http://127.0.0.1:4202`, `factory serve` refuses the unlock with `bad_origin` until it accepts that origin. The console sends the browser's own origin.
- A decision is refused while a run for the issue is active, and `factory serve` accepts approvals from this machine only (unless started with `--approve-from`).

## How it works

- `app/api/factory/[...path]/route.ts` forwards GET requests to an allowlist of `/api/v1` paths and adds the Bearer token. Anything else answers 404. See `lib/factory/proxy.ts`. POST and DELETE go through `lib/factory/approver-proxy.ts`: only `approver/session` and `approvals/{id}/decide`, same-origin browser requests only, with the session cookie, `X-CSRF-Token`, and `Idempotency-Key` forwarded.
- `lib/factory/live.tsx` opens one `EventSource` to the proxied stream. Each event patches or invalidates the matching TanStack Query queries (`lib/factory/events.ts`). A `resync` or a reconnect refetches everything.
- Charts use `@mantine/charts`. API types come from `opencode-factory/api` and are imported as types only.
- Issue text, logs, and plans are untrusted. They render as text, never as HTML.

## Checks

From the repository root:

```bash
npm run console:check   # format, lint, stylelint, types, unit tests
npm run console:build
```

From `console/`: `npm run test:run`, and `npm run test:e2e`. The Playwright smoke test builds the console, starts it on port 4203 against `e2e/mock-factory-server.mjs` (a stand-in for `factory serve` on port 4478), and opens every screen and a run trace. It needs no live factory. Install the browser once with `npx playwright install chromium`.

The root uses TypeScript 7. The console pins TypeScript 5, and `eslint.config.mjs` points typescript-eslint at it.

## Agent UI kit (fe-devkit)

Console layout and UX follow the [fe-devkit](https://github.com/tuanpep/fe-devkit) Cursor plugin: **@fe-kit** → **@fe-next** / **@fe-ui**. The visual theme is the same Ant-on-Mantine system as agent-factory Studio. Repo binding lives in `.cursor/skills/project-binding.md`. Enable the plugin in Cursor (import the GitHub repo as a team marketplace, or run `link-local-plugin.sh` in fe-devkit). Mantine docs MCP is listed in the repository root `.cursor/mcp.json`.
