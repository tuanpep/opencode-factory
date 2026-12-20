<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## FE DevKit (UI / UX)

Install the **fe-devkit** Cursor plugin from [github.com/tuanpep/fe-devkit](https://github.com/tuanpep/fe-devkit) (Team marketplace import or `./scripts/link-local-plugin.sh` in that repo, then Reload Window).

Before changing layout, navigation, screens, or visual design:

1. Read [.cursor/skills/project-binding.md](.cursor/skills/project-binding.md).
2. Route through **@fe-kit**: **@fe-next** (routes and modules), **@fe-ui** (admin/console UX), **@fe-components** / **@fe-mantine** (Mantine), **@fe-url-state** (filters), **@fe-i18n** (copy), **@fe-ui-review** (audits or redesign).
3. Keep repo rules below when they are stricter (read-only phase, token proxy, untrusted text, status colors).

Mantine MCP is wired at the repo root [`.cursor/mcp.json`](../.cursor/mcp.json). Local skills `app-modules` and `gitlab-pajamas` are legacy; prefer fe-devkit for new work. Theme tokens live in `theme/` and match agent-factory Studio (Ant values on Mantine).

## This console

- The Factory Console, the default board for `factory serve`'s `/api/v1` API, in the `console/` workspace of opencode-factory. Read [README.md](README.md) first.
- Data comes only from `/api/v1`, through the proxy in `app/api/factory/`. The token is server-only: never import `lib/factory/server.ts` or `app/env.ts` from a client component.
- Import API types with `import type … from "opencode-factory/api"`. Never import the plugin at runtime.
- Issue text, logs, and plans are untrusted. Render them as text. Never use `dangerouslySetInnerHTML`.
- Every string goes through next-intl. Put new strings in the module file `messages/<locale>/<Namespace>.json` (one file per top-level namespace), in `en` and `vi` together. Register a new file in `lib/i18n/messages.ts`; the parity test fails if a key or file is missing in one locale.
- Status colours live in `lib/factory/status.ts`. Do not pick badge colours in components.
- Approvals are the only write. Unlock and decide go through `lib/factory/approver*.ts` and `modules/approvals/`; the CSRF token stays in React state, never in storage, and the session cookie is HttpOnly. Do not add other writes.
- Run the console in production when using OpenCode: `npm run console` or `npm run console:start` after `npm run console:build`. Use `npm run console:dev` only while editing this app.
- Run `npm run console:check` from the repository root before you finish.
- Keep TypeScript at 5. The repository root uses 7.

## Clean UI principles

- Use the existing Mantine components and default styles. Add custom CSS only when a concrete interaction or layout requires it.
- Keep pages focused on the current task. Do not repeat navigation, project context or actions without a distinct purpose.
- Prefer clear labels over explanatory paragraphs. Remove hints, subtitles and help text that repeat a heading, button or familiar control.
- Show help only when a decision is ambiguous or a user needs it to proceed. Place it beside the relevant action, not in a permanent page-wide explanation.
- Keep necessary validation, recovery instructions, accessibility labels and material limitations. A clean UI must not hide data loss, uncertainty, demo-only behavior or lack of live delivery.
- State shared limitations once in concise language. Do not repeat disclaimers on every card or expose implementation details as user guidance.
- Use short empty states with a useful next action. Do not explain obvious alternatives already visible on the page.
- Review every added sentence: if removing it does not change the user's decision, understanding of an outcome or ability to recover, remove it.
