# Factory Console

A read-only web console for `factory serve`. It shows the board, running agents, runs with a live log tail, epics, and issues.

It is a Next.js app in the `console/` npm workspace of opencode-factory. It reads the `/api/v1` API of `factory serve` through a server-side proxy, so the token never reaches the browser. The plugin package does not include it.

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

Open http://localhost:4202. The console reads the token from `.git/factory/serve.token`. It reads the file on every request, so a restarted `factory serve` needs no console restart.

`factory serve` defaults to port 4477. If that port is taken, it picks the next free one and prints it. Set `FACTORY_URL` to match.

## Environment

All variables are server-only. Put them in `console/.env.local`. See `.env.example`.

| Variable             | Default                       | Meaning                                 |
| -------------------- | ----------------------------- | --------------------------------------- |
| `FACTORY_URL`        | `http://127.0.0.1:4477`       | Where `factory serve` listens           |
| `FACTORY_TOKEN_FILE` | `../.git/factory/serve.token` | Token file, resolved from `console/`    |
| `FACTORY_TOKEN`      | none                          | The token itself. It wins over the file |

## Screens

| Path                    | Shows                                                                                                          |
| ----------------------- | -------------------------------------------------------------------------------------------------------------- |
| `/`                     | Waiting for you, live agents, epic progress, and pipeline counts. Alerts for stuck runs and stopped epics.     |
| `/board`                | Kanban from intake to done. Filter by label, title, or ID (`?q=`). Canceled behind a toggle (`?canceled=true`) |
| `/runs`                 | Active runs and recent runs with result, duration, steps, tokens, and cost                                     |
| `/runs/[id]`            | Activity, usage, the OpenCode session command, and the live log tail                                           |
| `/epics`, `/epics/[id]` | Epic summaries. Children by wave with status, holds, and problems                                              |
| `/issues/[id]`          | Timeline of events, runs, and approvals. Plan and diff as text. Problems                                       |

A live indicator in the header shows the state of the event stream: live, reconnecting, or factory serve not reachable.

## Read-only

Phase 1 only reads. Approvals show up, but there are no approve or reject buttons. Decide with `factory approve` or the built-in board. Actions come in phase 2.

## How it works

- `app/api/factory/[...path]/route.ts` forwards GET requests to an allowlist of `/api/v1` paths and adds the Bearer token. Anything else answers 404. See `lib/factory/proxy.ts`.
- `lib/factory/live.tsx` opens one `EventSource` to the proxied stream. Each event patches or invalidates the matching TanStack Query queries (`lib/factory/events.ts`). A `resync` or a reconnect refetches everything.
- API types come from `opencode-factory/api` and are imported as types only.
- Issue text, logs, and plans are untrusted. They render as text, never as HTML.

## Checks

From the repository root:

```bash
npm run console:check   # format, lint, stylelint, types, unit tests
npm run console:build
```

From `console/`: `npm run test:run`, `npm run test:e2e` (Playwright smoke test, production build and `next start`).

The root uses TypeScript 7. The console pins TypeScript 5, and `eslint.config.mjs` points typescript-eslint at it.

## Agent UI kit (fe-devkit)

Console layout and UX follow the [fe-devkit](https://github.com/tuanpep/fe-devkit) Cursor plugin: **@fe-kit** → **@fe-next** / **@fe-ui**. The visual theme is the same Ant-on-Mantine system as agent-factory Studio. Repo binding lives in `.cursor/skills/project-binding.md`. Enable the plugin in Cursor (import the GitHub repo as a team marketplace, or run `link-local-plugin.sh` in fe-devkit). Mantine docs MCP is listed in the repository root `.cursor/mcp.json`.
