# Console approvals (phase 2)

Status: designed, 2026-12-20 (of-jvw.6). Built: credential hygiene (of-r1t.1, child 2 in the build plan), the server side, `factory serve --approvals` with the session and decide routes (of-r1t.2, child 1, with the server tests of child 4), and the console UI (of-r1t.3, child 3, with the console tests of child 4). See the build status after the plan. The Playwright test is written but has not run in the build environment (Chromium would not launch). The build plan is at the end. This document is the design linked from [CONSOLE-REDESIGN.md](CONSOLE-REDESIGN.md) and roadmap phase 5 in [PROJECT-PROFILE.md](PROJECT-PROFILE.md).

## Problem

The console is read-only. A person decides approvals with `factory approve` or `factory reject` at an interactive terminal, and types the issue ID to confirm. Console phase 2 adds Approve and Reject buttons.

The API token (`.git/factory/serve.token` by default, mode 0600) is a file readable by the same OS user. A building agent has a shell, so it can read the token. Any approve endpoint guarded only by that token lets the agent approve its own work. That breaks the rule "No tool lets an agent approve its own work".

Assumptions, stated once:

- The read token is public to every agent. Nothing below relies on it staying secret.
- Same OS user, no sandbox. The sandbox (of-gci) will later hide files and block sockets, but the design must hold without it.
- Today the terminal gate has one soft spot too: `interactive()` checks `FACTORY_RUN`, `stdin.isTTY`, and `stdout.isTTY`. A determined agent can unset `FACTORY_RUN` and run `factory approve` under a pseudo-terminal it creates (`script`, Python `pty`). The console design is not weaker than this and must not add easier paths. Only the sandbox closes this one. See Residual risks.

## What can and cannot be hidden from a same-user agent

| Secret held in | Same-user agent can read it? |
|---|---|
| A file (token, approver key, cookie jar, browser profile) | Yes. Mode 0600 only stops other users |
| An environment variable of a process it did not start | Yes through `/proc/<pid>/environ` unless the kernel limits it; assume yes |
| Memory of a process it did not start | Not by default on Linux with `ptrace_scope` 1 (Ubuntu default), yes when that is 0; no guarantee on macOS or WSL. Assume a determined agent could |
| What a human reads on their own terminal and types into their own browser | No, unless the agent controls that terminal or browser |
| What a human physically does (touches a key) | No |

The design moves the proof from "you hold a secret" to "a person at this machine did something now". A secret on disk can only be a tripwire.

## 1. Approver credential

Recommendation: no long-lived approver secret on disk in the primary path. The approver credential is a **session** minted in the memory of `factory serve` after the terminal code (section 2). It exists only as a hash in that process and as an HttpOnly cookie in the person's browser. It is never in a file, never in the run environment, and dies with `factory serve`.

Where the optional fallback keeps its state (section 2, passkey): `$XDG_CONFIG_HOME/opencode-factory/approver/` (default `~/.config/opencode-factory/approver/`; `%APPDATA%\opencode-factory\approver\` on Windows). Directory mode 0700, files 0600. It holds the enrolled passkey public keys and the cookie signing key. It is outside every checkout and worktree.

| Rule | Mechanism | Where |
|---|---|---|
| Never in a run | `run-env.ts` adds `FACTORY_APPROVER*` and `FACTORY_CONSOLE_*` to `DENIED_PATTERNS`. They apply under `scrub` and under `allowlist`, where `XDG_*` and `HOME` pass today, so the agent still knows the directory | `src/core/run-env.ts` |
| Denied to the agent's tools | The phase profiles add the approver directory to the deny list of read, edit, and external-directory permissions, resolved from `XDG_CONFIG_HOME` and `HOME` at run start | profile generation in `runner.ts` |
| Changes are caught | `snapshotFactoryState` also hashes the approver directory (names and file hashes). `findTampering` reports any change as `approver/...` and the run is `tampered`: its outcome is ignored and the issue holds for a person | `src/core/tamper.ts` |
| Refuses a bad location | `factory serve` refuses approvals when the directory is inside a Git work tree, or is readable by group or others (POSIX) | `src/core/web.ts` |
| Pinned while serving | `factory serve` hashes the directory at start. A change while serving disables approvals until restart and prints why | `src/core/web.ts` |

Why a file alone is not enough: the deny rule is a request to the host's permission layer, not a barrier. A shell command (`cat`, `python`) bypasses tool-level denies, and `runEnv` only shapes the environment. Without the sandbox, any file the user can read, the agent can read. So the file is a tripwire (tamper check, pinned hash) and the real barrier is the terminal code.

## 2. The confirmation step the agent cannot complete

### Options

| Option | What the person does | Why it stops an agent | Why it may not | Cost |
|---|---|---|---|---|
| (a) Terminal one-time code and browser session | Reads a code printed by `factory serve` on its terminal, types it into the console once per serve session, then types the issue ID for each decision | The code is only on the person's terminal and in the memory of `serve`. No file, API response, log, or environment variable carries it | An agent that starts its own `factory serve` under a pty it controls reads its own code (see Residual risks). An agent that reads the terminal device or the person's browser profile wins | Low. No dependencies. Reuses the typed issue ID habit |
| (b) WebAuthn passkey | Touches an authenticator (key, Touch ID, Windows Hello) for each decision | The assertion needs user presence on a real authenticator. No secret to read | Enrolment must be trusted, and the stored public key is a same-user file an agent could swap. Needs `localhost` (a secure context; an IP address or a LAN host name is not a valid relying party for plain HTTP). Server-side verification needs CBOR and COSE parsing, so the console app (not the plugin) adds `@simplewebauthn/server`. The plugin must stay free of runtime dependencies. A headless browser with a virtual authenticator can also pass it if enrolment is open | Medium. Enrolment UX, a new dependency in `console/`, WSL and remote cases fail |
| (c) OS prompt (zenity, osascript, Windows Hello dialog) | Clicks a native dialog | A dialog needs a display session the headless run lacks | Per-OS code; absent on servers and WSL without a display; an agent on the same desktop session can often click or script it | High for little gain |

### Recommendation

- **Primary: (a).** It adds no dependency, works over loopback on every platform `factory serve` runs on, and rests on a fact the agent cannot change from a shell: the code goes to a terminal the person watches, not to a file.
- **Fallback: (b), passkey, as a per-decision step-up.** Use it when the person cannot read the `serve` terminal (serve under a service manager, tmux on another host) or wants user presence on every decision. Enrolment itself requires the terminal code, so an agent cannot enrol its own authenticator. The console app owns the library. This is built later and is not on the first slice's path.
- **Always available: the terminal.** The console never removes `factory approve`. When approvals are disabled, the buttons show the exact command to copy.

### The recommended flow

1. `factory serve` starts with `--approvals` (or `serve.approvals: true` in the committed `factory.json`; default off). It checks: `FACTORY_RUN` is unset, and stdin and stdout are TTYs. If not, it serves read-only and logs one line: approvals are off because there is no terminal. This keeps the code out of redirected log files.
2. It generates a code: 8 characters from a 32-symbol alphabet (40 bits), from `crypto.randomBytes`. It prints the code to its terminal only (a TTY write, never to a log file or the SSE stream). It keeps `sha256(code)` and an expiry in memory. The code lives 5 minutes and works once. After 5 wrong attempts it is burned and a new one is printed. A new code is printed when the person presses Enter in the `serve` terminal, so the person can ask for one on demand.
3. The console shows "Approvals are locked. Enter the code from the factory serve terminal." The person types it. The console server posts it to `POST /api/v1/approver/session` (read token plus the code).
4. On a match, `serve` mints a session: a 256-bit random secret, stored hashed in memory with `createdAt`, `lastUsedAt`, and a binding to the console's origin. It returns the secret and a CSRF token. The console server sets two cookies: the session (`HttpOnly`, `SameSite=Strict`, `Path=/api/approvals`, and `Secure` when the console is served over HTTPS) and nothing else sensitive. The CSRF token goes to the page in the JSON response only.
5. Each decision then needs: the session cookie, the CSRF header, a same-origin `Origin`, the read token (server-to-server), and the typed issue ID in the body.

The session lasts 15 minutes idle and 8 hours absolute, one active session at a time (a new login revokes the old one), and ends when `factory serve` exits or the person clicks Lock.

### Why a headless agent with a shell and the read token cannot pass it

The agent can call every read endpoint and can call `POST /approver/session` and `POST /approvals/{id}/decide`. It has no valid input for either:

1. **The code is not on any surface the agent can read.** It is printed to a TTY owned by the person's terminal session. `serve` is not the agent's child, and the agent's stdio is piped by the runner, so it holds no handle to that terminal. The code is not in `serve.log`, the API, the stream, a file, or the run environment. It is not derived from anything the agent knows (the token, the issue ID, the time).
2. **Guessing fails.** 40 bits, 5 attempts per code, 30 seconds of backoff after a burn, and each burn writes an audit row `console.approver.locked` the person sees on Activity. Burning codes is a denial of service, not a bypass. The fail state is read-only plus the terminal command.
3. **A forged cookie fails.** The session secret is 256 random bits compared in constant time (reusing `sameToken`'s approach). It is never written to disk, so the agent has nothing to read.
4. **Direct writes fail.** An agent that edits `approvals.json` is caught by the tamper check and the file is restored. An agent that calls `decideApproval` through a Node script needs no session, and writes a ledger line with its `FACTORY_RUN`, so the tamper check cannot tell it from the honest writer. This is the existing gap in `tamper.ts` ("a determined agent can hide an edit"). It is not widened by the console, and only the sandbox closes it. The decision rule below (refuse while a run is active) narrows it for the issue the agent works on.

What the agent can still do: read the person's terminal if it controls that terminal, run its own `factory serve` under its own pty, steal the cookie from the browser profile or the console process memory. Those are the residual risks in section 5.

## 3. API shape

All routes sit behind the existing host check and read token. New routes:

| Route | Purpose |
|---|---|
| `GET /api/v1/approver` | `{ enabled, locked, reason?, session?: { expiresAt }, channels: ['code'] }`. Never reveals the code |
| `POST /api/v1/approver/session` | Body `{ code }`. 200 sets up the session; 401 `bad_code` (with `remaining` attempts); 429 `locked_out`; 503 `approvals_disabled` |
| `DELETE /api/v1/approver/session` | Lock now. Always 204 |
| `POST /api/v1/approvals/{id}/decide` | Decide one approval |

`decide` request, sent by the console server on the person's behalf:

```
POST /api/v1/approvals/of-abc.1.approve.9f3a1c/decide
Authorization: Bearer <read token>
X-Factory-Approver: <session secret from the cookie>
X-Factory-CSRF: <csrf token>
Origin: http://localhost:4202
Idempotency-Key: <uuid>
Content-Type: application/json

{ "decision": "approve" | "reject", "confirm": "of-abc.1", "note": "optional, 1000 chars" }
```

| Check, in order | Failure |
|---|---|
| Host in `allowedHosts`, remote address is loopback (section 4) | 403 `not_local` |
| Approvals enabled | 503 `approvals_disabled` |
| Read token | 403 (as today) |
| `Content-Type` is `application/json`, body parses, `decision` valid, `note` bounded | 400 `bad_request` |
| `Origin` equals the console origin the session was bound to | 403 `bad_origin` |
| Session valid and unexpired | 401 `no_session` or `session_expired` |
| CSRF header matches the session | 403 `bad_csrf` |
| `confirm` equals the issue ID of the approval | 400 `confirm_mismatch` |
| Rate limits | 429 `rate_limited` with `Retry-After` |
| Approval exists and is pending | 404 `no_approval`, 409 `already_decided` (body names the existing decision) |
| No active run for the issue (section 4) | 409 `run_active` |
| Apply | below |

Apply and record:

- The handler calls `decideApproval(directory, id, decision, { by: 'person (console)', note, beads })`, the same function the CLI and `factory auto` use. It lives in `board.ts`, writes through `settleApproval` and `writeApprovals`, and `recordStateWrite` appends the ledger line. The tamper check stays valid because the console path uses no other writer. `serve` has no `FACTORY_RUN`, so the ledger line carries no run id.
- A per-approval in-process lock serialises two clicks. The loser gets 409 `already_decided`.
- An approve that fails to apply (a phase moved, Beads error) leaves the approval `failed` (existing behaviour) and returns 502 `apply_failed` with the message.
- **Idempotency:** `Idempotency-Key` plus approval id are kept in memory for 10 minutes with the response. A retry with the same key replays the answer. A different key on a settled approval gets 409. Network retry never double-applies.
- 200 body: `{ approval: {id, status, decidedAt, decidedBy}, message }`. The message is the `decideApproval` string.

Audit row. `decideApproval` already appends an event with `agent: by`, `approvedBy: by`, and `source: 'approval'`. Two optional fields are added to `FactoryEvent` and passed through `DecideOptions`:

| Field | Value |
|---|---|
| `agent` and `approvedBy` | `person (console)`. The terminal keeps `person (terminal)`, `factory auto` keeps its own strings |
| `channel` | `terminal` or `console` (`auto` for the automation) |
| `credential` | `session:<first 8 hex of sha256(session secret)>`; `tty` for the terminal; `none` for auto. Never the secret |
| `remote` | the client address, for a console decision |

The stream's `approval.decided` event gains `channel`. Stats' human wait is unchanged. A decision the console refused (bad CSRF, mismatch, run active, lockout) also appends a `console.approver.*` event with the reason, never the submitted code.

## 4. Refusals

| Rule | Decision | Reason |
|---|---|---|
| Decide while a run for that issue is active | **Refuse**, 409 `run_active`, using `runIsActive` for the issue | The phase that asked is normally finished (a headless run records the approval and exits). An active run on the same issue means a retry, or an agent acting during its own approval. Waiting costs minutes. Other issues' runs do not block |
| Non-loopback | **Refuse** `decide` and `session` unless the remote address is loopback. `--approve-from <address-or-cidr>` opts an address in, and then the page must be on a secure context or the console prints a warning that the cookie travels in clear | WSL with `--host 0.0.0.0` shows the Windows host as a virtual-switch address. The opt-in names it exactly. A wildcard is not accepted |
| Reject vs approve | Same checks for both | A forced reject also changes a person's work |
| Approve for `injection-suspect` issues | Same flow, and the console shows the flags the approval text already carries | The confirm step is the guard |
| Approvals under `autoApprove` | Unchanged. `factory auto` still decides the children it owns | Its audit string already names the epic approver |
| Rate limits | 5 wrong codes per code; 30 s backoff after a burn. `decide`: 10 per minute per session. `session`: 6 per minute per remote address. One session at a time | Bounds guessing and a runaway script |

## 5. Before and after the sandbox

| Attack | Without the sandbox | With the sandbox (of-gci) |
|---|---|---|
| Read the read token | Succeeds. Harmless: it cannot decide | Fails |
| Read the approver directory | Succeeds if it uses a shell. Harmless in the primary path (no secret there); a swap of enrolled passkeys is caught by the tamper check and the pinned hash | Fails |
| Guess the terminal code | Fails (rate limits, burn) | Fails |
| Call `serve` from the run | Reaches loopback, but has no code or session | Network denied by default, or limited to the model API |
| Read the person's terminal | Fails unless it controls that terminal. On Linux a same-user process can open another pty, but it sees only new bytes, not a code printed earlier | Fails (no access to the TTY) |
| Start its own `factory serve` or `factory approve` under a pty it creates | **Succeeds.** It reads its own code, then decides. The same trick works on today's `factory approve`. Detected afterwards only if it keeps `FACTORY_RUN` | Fails: no way to start `factory` with approvals, or the CLI is denied inside the sandbox |
| Call `decideApproval` directly from a Node script | **Succeeds** and the ledger accepts it (existing tamper limit) | Fails: the state directory is read-only to the run |
| Steal the cookie from the browser profile or console memory | Possible for a same-user process | Fails |

Residual risks, plainly:

1. Until the sandbox lands, a deliberate same-user agent can approve itself by running Factory's own writer under its own pseudo-terminal or Node. The console design does not add this path and does not close it. The tamper check catches direct edits, not use of Factory's writer.
2. A person who types the code into a page an agent can influence (a hostile page in the same browser, a malicious extension) loses the session. The Origin, CSRF, and `SameSite=Strict` rules stop other sites, not a compromised browser.
3. A session cookie on a non-loopback, non-HTTPS opt-in can be read from the network.
4. The code printed on a shared terminal (tmux or screen shared with another user) is visible to that user.
5. A person who approves without reading is the weakest link. The confirm step requires the issue ID and the page shows the move and the reason, but a rubber stamp is still a stamp.
6. WebAuthn (the fallback) inherits the swapped-public-key risk in the config directory until the sandbox hides it. The pinned hash and tamper check detect the swap but do not prevent it.

## 6. Console UX

Consistent with the attention queue in [CONSOLE-REDESIGN.md](CONSOLE-REDESIGN.md): the Now row already reserves a slot for the buttons.

- **Header chip:** a lock state (`Approvals locked`, `Unlocked 14 min`, `Approvals off`). Clicking it opens the unlock dialog: "Enter the code printed by factory serve." Off shows why in one line and the terminal command.
- **Now, pending approval row:** Approve and Reject buttons in the reserved slot, disabled while locked (hover text: unlock first). A row for an issue with an active run shows "Run active, waits" instead.
- **Confirm dialog (both buttons):** title names the move (`of-abc.1: plan → building`), shows the reason, injection flags, and the diff summary the approval holds. The person types the issue ID. The primary button stays disabled until it matches. Reject offers a note field. The dialog shows the channel it will record (`console`, session ending in `...a91c`).
- **Flow:** the same buttons inside a lane card's popover for a card with a pending approval. No new place to decide; every path opens the same dialog.
- **After the decision:** the row leaves the queue through the `approval.decided` event; a toast names who and how ("approved from the console"). A refusal (409, 429, expired session) keeps the dialog open with the exact reason and, for lockout or expiry, the unlock step.
- **Activity and issue timeline** show the channel on each decision (terminal, console, auto).
- Keyboard: the dialog traps focus, Enter submits only after the ID matches, and no shortcut approves from the list.

## 7. Build plan

Proposed children, to be created under `of-jvw` by the owner. Do not start before the sandbox decision is read; none of them depends on it.

| Title | Scope |
|---|---|
| API: approver session and decide endpoint | Add `GET/POST/DELETE /api/v1/approver...` and `POST /api/v1/approvals/{id}/decide` in `web.ts`. In-memory code and session store with hashing, expiry, one session, rate limits, loopback and `--approve-from` checks, the CSRF and Origin checks, per-approval lock, and the Idempotency-Key cache. Route the decision through `decideApproval` with `channel`, `credential`, and `remote` on the event. Add `serve --approvals` and `serve.approvals` config. `approvals_disabled` when no TTY or `FACTORY_RUN` is set. Update API types in `api.ts` and the SSE `approval.decided` payload. Files: `src/core/web.ts`, `src/core/api.ts`, `src/core/board.ts`, `src/core/types.ts`, `src/cli/factory.ts` |
| Credential hygiene: keep it out of runs | Add the approver and console env names to `run-env.ts` denial, deny the approver directory in the phase profiles, hash the directory in `snapshotFactoryState` and report changes in `findTampering`, and make `serve` refuse an unsafe directory (inside a work tree, group or world readable) and pin its hash. Document the limit next to the existing tamper note. Files: `src/core/run-env.ts`, `src/core/tamper.ts`, `src/core/runner.ts` |
| Console: unlock, session, and decision UI | Server route handlers that proxy `session` and `decide` to `factory serve`, set the HttpOnly `SameSite=Strict` cookie, hold the CSRF token in client state, and never expose the read token to the browser. Header lock chip, unlock dialog, confirm dialog with typed issue ID, buttons on Now and Flow, refusal messages, the channel on Activity and issue timeline, and the copyable terminal command when off. i18n strings in both locales. Files under `console/` |
| Tests | Unit tests: code burn and backoff, session expiry, CSRF and Origin refusals, non-loopback refusal, run-active refusal, idempotent replay, a decision lands through `decideApproval` and the tamper check passes after it, `approvals.json` direct edit still restored, the audit row has channel and a hashed credential and never the secret, no TTY disables approvals, env denial tests for the new names, directory tamper detection. Console Playwright test against the mock factory for unlock, approve, reject, and a refusal. Files: `test/*.test.mjs`, `console/e2e` |
| Passkey step-up (later, optional) | WebAuthn enrolment gated by the terminal code, per-decision assertion in the console with `@simplewebauthn/server` in `console/` only, public keys in the approver directory with the pinned hash. Works on `localhost` only. Files under `console/` and the approver directory format in `src/core/web.ts` |

Build status. Child 2, credential hygiene, is built (of-r1t.1) with these deviations from the text above:

- The env rule is not a `DENIED_PATTERNS` entry. `run-env.ts` removes `FACTORY_APPROVER*` the way it removes `FACTORY_HOLDOUT`: always, under both policies, even when `runner.env` lists it. `FACTORY_CONSOLE_*` is not yet denied (nothing uses it).
- The profiles are static files, so they are not generated in `runner.ts`. Each `factory-run-*` profile denies read, glob, grep, and edit on `*opencode-factory/approver*`. That covers the default location, not a custom `FACTORY_APPROVER_DIR`. External-directory permission is not set.
- `src/core/approver.ts` holds `approverDir`, `ensureApproverDir`, `checkApproverDir`, `approverFiles`, and `approverFingerprint`. `checkApproverDir` also refuses a symlink and any directory inside a Git work tree.
- `factory serve` only warns about an unsafe directory and pins the fingerprint in memory. It refuses nothing yet, because no approval route exists. of-r1t.2 must make approvals refuse an unsafe directory and a changed fingerprint.

Child 1, the server side, is built (of-r1t.2; code in `src/core/approver-session.ts`, `src/core/web.ts`, and `src/cli/factory.ts`; tests in `scripts/factory-approvals-api.test.mjs`). It follows the design above, with these deviations:

- Header and body names follow the issue: `X-CSRF-Token` (not `X-Factory-CSRF`), the typed ID is `issue` (not `confirm`), and the code error for a refused `confirm` is `issue_mismatch`. The session cookie is `factory_approver`, set by `serve` itself with `Path=/api/v1`, and no `X-Factory-Approver` header exists. The session secret is never in a response body; the console server must pass the `Set-Cookie` through. No `Secure` flag is set (the API is plain HTTP).
- Check order for decide, as built: 403 `not_local`; 503 `approvals_disabled`; 403 token; 400 `bad_request` (JSON, decision, typed ID, note up to 1000, `Idempotency-Key` of 8 to 128 characters); 403 `bad_origin`; 401 `no_session` or `session_expired`; 403 `bad_csrf`; 404 `no_approval`; 400 `issue_mismatch`; replay of the same `Idempotency-Key`; 429 `rate_limited`; 409 `already_decided`; 409 `run_active`; the decision (502 `apply_failed`). The issue check moved after the lookup because it needs the approval. A replay sits before the rate limit and the pending check so a retry gets its first answer. The same key with another decision is 409 `idempotency_mismatch`.
- The `Origin` must be the API's own origin (`http://<Host>`) or a Console origin (default `http://localhost:4202` and `http://127.0.0.1:4202`). It is checked on the session POST too, and the session is bound to the origin that opened it.
- `DELETE /approver/session` ends the session only when the request carries that session's cookie. Otherwise it answers 204 and does nothing, because the read token is public and must not be able to lock the person out. It prints a fresh code when a session ends.
- The code is printed on a timer: `serve` calls `tick()` every 5 seconds, which prints a fresh code when no code is live and no session is active (at start, on expiry, on burn, and after a session ends). There is no key press. A burn also prints at once. After a burn the backoff is 30 s, doubling for each further burn up to 10 minutes, and resets on a successful unlock. Wrong attempts, a locked-out attempt, and the next try all count against the 6 unlock requests a minute per address.
- Audit rows for refusals and the session are events with `source: console.approver.<locked|session|refused>` and `issue: "-"` when no issue applies. Only a bad CSRF, a typed-ID mismatch, and `run_active` after a valid session are recorded as `refused`. The 403 and 401 refusals before a session are not recorded.
- `serve.approvals` in `factory.json` is not built: only the `--approvals` flag turns approvals on. `--approve-from` takes exact IP addresses only; a range, a name, or a wildcard is an error. It needs `--approvals`.
- The approver directory is checked on every approver request (it need not exist: no file is read from it in this path). An unsafe directory or a changed fingerprint disables approvals and ends the session until restart.
- `decideApproval` takes `channel`, `credential`, and `remote`. The decided approval record carries `channel` (`terminal`, `console`, `auto`), which is how the `approval.decided` stream event gets it. The ledger event for an approve also carries `channel`, `credential`, and `remote`. `factory approve` records `terminal` with credential `tty`, and `factory auto` records `auto` with credential `none`.
- `GET /approver` needs only the read token (and the Host check). It does not check the remote address.
- A phase run cannot reach any of this: `serve` throws under `FACTORY_RUN`, the run environment gets no approver variables, and the state channel has no approval route (a test pins that).

Child 3, the console UI, is built (of-r1t.3; code in `console/lib/factory/approver*.ts`, `console/app/api/factory/[...path]/route.ts`, and `console/modules/approvals/`; tests beside them, and `console/e2e/console.spec.ts`). It follows section 6, with these deviations:

- Proxy: `POST`/`DELETE` on `/api/factory/approver/session` and `POST` on `/api/factory/approvals/{id}/decide` only. The browser request must be same-origin (its `Origin` host equals its `Host`); that `Origin` goes to the API, which accepts its own origin and `http://localhost:4202` and `http://127.0.0.1:4202`. A console on another address needs the API to accept it (`consoleOrigins`); until then unlock answers `bad_origin`. The proxy forwards the read token (server only), the `factory_approver` cookie alone, `X-CSRF-Token`, and a valid `Idempotency-Key`, and passes back the status, body, `Retry-After`, and `Idempotent-Replay`. The API's `Set-Cookie` comes back with `Path=/api/factory` (the browser would not send `Path=/api/v1` to the proxy) and keeps HttpOnly and SameSite=Strict. A 403 `forbidden` from the API (a bad read token) becomes the console's own 401 `unauthorized`. `GET /api/v1/approver` joins the read allowlist.
- The CSRF token is returned in the unlock body and held in React state only (`ApproverProvider`). A reload loses it. `GET /approver` reports a session for any holder, so a reloaded tab sees "session open" with no key; the chip then offers "End session" (`DELETE`, which ends the session only when the cookie matches) and then a fresh code. There is no way to recover a lost CSRF token, by design.
- The unlock dialog lives behind the header chip; the confirm dialog behind the buttons. Locked buttons are disabled with the hover text; with approvals off or the answer missing (an older `factory serve`) they are hidden. The issue timeline has no buttons.
- The confirm dialog shows the move, the reason, a note field for both decisions, and the channel line, not the diff summary or injection flags (the approval record the board carries does not hold them). The success shows in the dialog and the row leaves through the stream's refetch. There is no toast: `@mantine/notifications` is not a dependency.
- One `Idempotency-Key` per confirmed decision, kept for retries after a network failure, a 429, or a 5xx, and replaced after any other refusal.
- The channel shows on Activity and on the issue timeline from the `channel` on `approval.decided` and on the ledger event; an older event without one shows nothing.
- Tests: 313 console unit tests in 49 files, including the chip states, bad code, lockout, confirm validation, idempotency reuse, error mapping for every code in both locales, placement on Now and Flow, and the route handler logic (Set-Cookie passthrough, CSRF and Idempotency-Key forwarding, the read token never in a response). The Playwright test unlocks and approves against the mock factory (`console/e2e/mock-factory-server.mjs` now answers the approver routes); it could not run here because Chromium failed to start (missing `libnspr4`). The same flow was run with curl against the built console and the mock.

