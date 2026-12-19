# project-binding.md

Factory Console (`console/` workspace). Profile: `next-app`. FE DevKit: `0.9.0`.

Scoped to `console/` inside the opencode-factory monorepo. Paths below are relative to `console/` unless noted.

## Layout (`fe-next`)

| Field                    | Value                                                                                                                  |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| Profile                  | `next-app`                                                                                                             |
| App routes               | `app/`                                                                                                                 |
| Feature modules          | `modules/<feature>/`                                                                                                   |
| Feature UI               | `modules/<feature>/components/`                                                                                        |
| Feature logic            | `modules/<feature>/lib/`                                                                                               |
| Backend                  | `external-api` — `factory serve` `/api/v1` via `app/api/factory/` proxy                                                |
| Feature writes           | Phase 1 read-only. When writes land, use `modules/<feature>/actions.ts` or the typed client in `lib/factory/client.ts` |
| Shared presentational UI | `modules/ui/components/` (plain props only)                                                                            |
| Feature-agnostic code    | `lib/` (factory client, i18n, query, env)                                                                              |
| Copy                     | `messages/<locale>/<Namespace>.json` (registered in `lib/i18n/messages.ts`)                                            |
| Unit tests               | colocated `*.test.ts(x)`; `test-utils/render.tsx` for screens                                                          |
| E2E                      | `e2e/*.spec.ts`                                                                                                        |
| Env module               | `app/env.ts`                                                                                                           |
| Import alias             | `@/`                                                                                                                   |
| Do not add               | `src/`, `pages/`, root `components/`, `middleware.ts` on Next.js 16+                                                   |
| Product                  | Factory Console — read-only monitoring for `factory serve`                                                             |
| Studio                   | `none` (no P8 agent workspace; list/detail admin screens only)                                                         |

## Commands

Package manager: `npm` (`packageManager` on repo root). Run from **repository root** when noted.

| Field       | Value                                                                                                               |
| ----------- | ------------------------------------------------------------------------------------------------------------------- |
| dev         | `npm run console:dev` (or `cd console && npm run dev`)                                                              |
| check       | `npm run console:check`                                                                                             |
| typecheck   | `cd console && npm run typecheck`                                                                                   |
| lint        | `cd console && npm run lint`                                                                                        |
| unit        | `cd console && npm run test:run`                                                                                    |
| e2e         | `cd console && npm run test:e2e`                                                                                    |
| i18n verify | keep `messages/en/*.json` and `messages/vi/*.json` in sync (the parity test in `lib/i18n/config.test.ts` checks it) |

## Git (repository root)

| Field                 | Value          |
| --------------------- | -------------- |
| Workflow model        | `github-flow`  |
| Default branch        | `main`         |
| Feature branch prefix | `feat/`        |
| Commit format         | `conventional` |
| PR merge method       | squash         |
| Protected branches    | `main`         |

## UI (`fe-ui` + `fe-components`)

| Field     | Value                                                                                                   |
| --------- | ------------------------------------------------------------------------------------------------------- |
| Library   | `@mantine/core` (Ant-on-Mantine theme in `theme/`, same tokens as agent-factory Studio)                 |
| Styles    | Mantine `styles.layer.css` plus `app/antd.css`; CSS modules only when Mantine cannot express the layout |
| Icons     | `@tabler/icons-react`                                                                                   |
| Screen UX | `@fe-ui` admin/console patterns — navigation, lists, detail, status — not P8 studio                     |

## Data and URL state

| Field             | Value                                                                                |
| ----------------- | ------------------------------------------------------------------------------------ |
| Server state      | `@tanstack/react-query`                                                              |
| Query client      | `lib/query/get-query-client.ts`                                                      |
| Providers         | `app/providers.tsx`                                                                  |
| Router            | `next-app`                                                                           |
| Search update API | `nuqs`                                                                               |
| Parsers           | `modules/<feature>/lib/search-params.ts` (and board `?q=`, `?canceled=` on `/board`) |
| History           | `replace` while editing filters                                                      |
| Live updates      | `lib/factory/live.tsx` + SSE; patch/invalidate via `lib/factory/events.ts`           |
| API types         | `import type` from `opencode-factory/api` only                                       |

## Forms (`fe-forms`)

| Field        | Value                                             |
| ------------ | ------------------------------------------------- |
| Form library | `@mantine/form`                                   |
| Schema       | `zod` (`import { z } from "zod/v4"`)              |
| Schema path  | `modules/<feature>/lib/schema.ts` when forms ship |

## i18n (`fe-i18n`)

| Field           | Value                                                          |
| --------------- | -------------------------------------------------------------- |
| Library         | `next-intl`                                                    |
| Routing         | cookie, no `[locale]` segment                                  |
| Cookie          | `DX_LOCALE`                                                    |
| Files           | `messages/en/<Namespace>.json`, `messages/vi/<Namespace>.json` |
| Default locale  | `vi`                                                           |
| Shipped locales | `vi`, `en`                                                     |
| Client hook     | `useTranslations`                                              |
| Server          | `getTranslations` from `next-intl/server`                      |

## Testing (`fe-testing`)

| Field         | Value                                               |
| ------------- | --------------------------------------------------- |
| Runner        | Vitest                                              |
| E2E           | Playwright                                          |
| Queries       | `getByRole`                                         |
| Mock boundary | `lib/factory/client` / fetch helper, not `useQuery` |

## Security (`fe-security`)

| Field             | Value                                                                                   |
| ----------------- | --------------------------------------------------------------------------------------- |
| Auth              | none on console UI; Bearer token server-only (`lib/factory/server.ts`, `FACTORY_*` env) |
| Untrusted content | issue text, logs, plans — plain text only, no `dangerouslySetInnerHTML`                 |
| Env               | `app/env.ts` via `@t3-oss/env-nextjs`; no `NEXT_PUBLIC_` factory secrets                |
| Status colors     | `lib/factory/status.ts` — do not ad-hoc badge colors in components                      |

## Public site (`fe-site`, `fe-seo`)

| Field         | Value                                                     |
| ------------- | --------------------------------------------------------- |
| Site location | `none` — console group only (`app/(console)/`), `noindex` |
