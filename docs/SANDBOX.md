# Sandbox design

How Factory puts an operating-system boundary around a phase run. This is the design for Beads issue `of-gci.1`. It changes no code. The build issues are `of-gci.2` (bwrap), `of-gci.3` (egress), and `of-gci.4` (limits), plus the new issues listed in [Rollout](#9-rollout). The direction comes from `H5` to `H7` in [PLATFORM-RESEARCH.md](PLATFORM-RESEARCH.md); the decision is in [PROJECT-PROFILE.md](PROJECT-PROFILE.md).

## What we measured

Facts from the maintainer's machine on 2026-12-20, so the design rests on what runs and not on what is typical.

| Check | Result |
|---|---|
| OS and kernel | Ubuntu 26.04 on WSL2, kernel 6.18.33.2-microsoft-standard-WSL2 |
| `bwrap --version` | bubblewrap 0.11.1, installed |
| Unprivileged user namespaces | Work. `unshare -Ur true` succeeds; `/proc/sys/user/max_user_namespaces` is 156367 |
| `bwrap --ro-bind / / --dev /dev true` | Works without root |
| `--unshare-net` | Works. The sandbox has only a `lo` interface, up. A DNS lookup fails ("Could not resolve host") |
| Read-only root, `--tmpfs $HOME` | A write to `/etc` fails with "Read-only file system"; `$HOME` is an empty writable tmpfs |
| Binds back into the empty home | `opencode v2.6.4` starts from `~/.opencode/bin` with `~/.config/opencode` read-only and `~/.local/share/opencode` and `~/.cache/opencode` read-write |
| `--overlay-src X --tmp-overlay X` | Works (bwrap 0.11): reads see the host files, writes are discarded at exit |
| `/mnt/c` under `--ro-bind / /` | The Windows drive is visible and readable. `--tmpfs /mnt` hides it. A plain root bind leaks the Windows profile on WSL |
| `systemd-run --user` | Available and ran a transient unit. Not yet tried with `-p` limits |
| Docker | `docker` resolves to Docker Desktop's Windows binary under `/mnt/c`. Not tested. Podman: absent |
| OpenCode state | `~/.local/share/opencode` holds `opencode.db` (SQLite, 446 MB here, with `-wal` and `-shm`), `snapshot/`, `tool-output/`, `shell/`, `repos/`, `log/`. `~/.config/opencode` holds `opencode.json`, `agents/`, `skills/`, `commands/` (1.6 MB). `~/.cache/opencode` is 13 MB. `~/.local/state/opencode` holds history, `model.json`, `locks/`, `service.json` |
| OpenCode auth | The binary names an `auth.json`, but there is none here. **Settled in of-gci.2:** OpenCode 2.6 keeps credentials in the `credential` table of `~/.local/share/opencode/opencode.db` (4 rows here); `opencode auth list` shows them as `stored`, and no key is in the environment or in `opencode.json`. `opencode auth export` prints them as JSON and `opencode auth import` reads that JSON from stdin; both honor `XDG_DATA_HOME` |
| Secrets in reach of the agent today | `~/.config/gh/hosts.yml` exists and is readable. `~/.ssh` and `~/.aws` do not exist here, but `~/.aws` is an empty directory |

What is not measured: OpenCode behind `HTTPS_PROXY`, `opencode run` under bwrap end to end, `systemd-run -p MemoryMax`, GitHub runner behavior, and macOS.

## How a run starts today

`runPhase` (`src/core/runner.ts`) builds the environment with `phaseEnvironment` (scrubbed by default), adds `FACTORY_RUN`, `FACTORY_ISSUE`, `FACTORY_PHASE`, `FACTORY_ROLE`, and `FACTORY_CLI`, and calls `spawnRunner`. `spawnRunner` fills the runner's command and calls `spawnGroup` (`src/core/process.ts`): no shell, its own process group, a hard timeout, and a kill of the whole group. The `opencode` preset is `opencode run --standalone --format json --agent factory-run-<phase> --title ... <prompt>`. `--standalone` gives the run a private server, but it still opens the shared store in `~/.local/share/opencode`.

Inside the run, the agent reaches Factory state in three ways, all by writing `.git/factory/` directly:

1. The plugin's tools (`factory_report_outcome` and the plan, verdict, repro, and fix tools) run in the OpenCode process.
2. `$FACTORY_CLI report|submit-plan|verdict|repro|fix` run in a shell child of the agent.
3. The plugin's activity watcher (`src/opencode/activity.ts`) writes `runs/<run>.host.json`.

`runPhase` takes a snapshot of approvals, receipts, and log prefixes before the run, and `findTampering` (`src/core/tamper.ts`) compares after it, using a write ledger (`writes.jsonl`) that is itself a plain file in the same directory. The hash chain (`src/core/chain.ts`) covers `events.jsonl` and `runs.jsonl`. Both detect an honest mistake or a crude edit. A process that can write the directory can forge both. The Known gaps in the survey say so.

## 1. Threat model

The agent is a model that reads untrusted issue text, repository files, and web or tool output. It has a shell. A prompt injection or a bad guess can make it run any command as the user. The sandbox limits what that command can reach.

| Must stop | How |
|---|---|
| Reading `~/.ssh`, `~/.aws`, `~/.config/gh`, `~/.npmrc`, `~/.netrc`, `~/.docker`, `~/.kube`, browser profiles, the Windows drive on WSL | `$HOME` is an empty tmpfs; only named paths are bound back |
| Reading provider keys stored in files | Only the one provider credential OpenCode needs is bound, and only reachable hosts can receive it (see 4). Other files are absent |
| Writing outside the run's worktree | Root is read-only; the worktree and a private `/tmp` are the only writable paths |
| Writing Factory state (`.git/factory`, `.git/config`, `.git/hooks`, `factory.json`, Beads) | Not writable inside. Reports go through a channel (see 5) |
| Planting a git hook or config key that runs later in Factory's own process | `.git/hooks` and `.git/config` are read-only inside |
| Sending data to an attacker host | The network is off, or limited to the model provider through an allowlist proxy (see 4) |
| Reading the holdout tests or the approver and API credentials | The paths are not mounted (see 6) |
| Seeing or signaling other processes | A private PID namespace |

The sandbox does **not** try to stop:

- **A malicious diff.** The agent can write code that does harm when someone later runs it. Review, the guarded paths, and `integrate` own that. `test`, `integrate`, and `holdout` run in a sandbox of their own (of-gci.7, see "Built (of-gci.7)"). `setup` still runs on the host, on a manifest the agent wrote, because it needs the network.
- **Leaks to the model provider.** The prompt and tool output go to the provider by design. An allowlist cannot tell a legitimate request from one that carries stolen data to the same host.
- **The provider key itself.** OpenCode needs it, so the agent can read it. The allowlist keeps it from leaving except to the provider.
- **A kernel or bwrap escape.** bwrap is a namespace jail, not a virtual machine. Use the container mode with gVisor or Kata if that matters.
- **A person with a shell.** The sandbox is for the agent, not for the user.
- **Denial of service on the host.** Resource limits are `of-gci.4`, and they are a cap, not an isolation guarantee.

## 2. Scope: the whole process or only its shell tool

| Option | For | Against |
|---|---|---|
| Wrap only the shell tool | The agent process keeps its network, store, and config with no change | OpenCode runs the shell tool inside its own process. There is no supported hook to run just that child in a jail. The plugin tools, the file tools, and any MCP server stay unconfined. A prompt-injected `read` of `~/.ssh/id_rsa` goes through the file tool, not the shell. We would have to rewrite OpenCode's tools |
| Wrap the whole `opencode run` process | One boundary covers every tool, the plugin, and any child. The command is a prefix on `spawnGroup`'s argv. No change inside OpenCode | The process needs the provider network and its own store, so those must be let in on purpose. The sandbox is only as tight as those holes |

**Recommendation: wrap the whole `opencode run` process.** The shell-only option leaves the file tools open, and OpenCode's permission profiles already govern which tools exist. The OS boundary must hold when a tool is not the one the model used. The holes (provider network, OpenCode store, state channel) are small and named below. OpenCode's own permission profiles stay as the inner layer (decision rule 4).

The wrapped command is `bwrap <flags> -- <runner argv>`. For the proxy in section 4 the argv is `bwrap <flags> -- node <entry> -- <runner argv>`, where the entry starts the in-sandbox forwarder and then starts the runner.

## 3. Modes

`sandbox` is a new `factory.json` setting (a committed file, so trusted like the rest). Values are `none` (the default for now), `bwrap`, and `container`. A later release may make `bwrap` the default where it works.

| | `none` | `bwrap` | `container` |
|---|---|---|---|
| Platform | Any | Linux (and WSL2) | Any host with Docker or Podman |
| Root | Host | Read-only bind, then `/mnt`, `/media`, `/root`, `/home` hidden by tmpfs | Image filesystem |
| Worktree | Host | Read-write bind at the same path | Read-write bind at the same path |
| `/tmp`, `/var/tmp` | Host | Private tmpfs | Private tmpfs |
| `$HOME` | Real | Empty tmpfs, with named paths bound back | Empty |
| OpenCode store | Shared | Per-run (see below) | Per-run volume |
| Network | Full | Off or proxy-only | `--network none`, or a proxy network |
| Cost | None | One fork, no daemon, about 10 ms | Image, daemon, slower start, file-ownership care |

### The `bwrap` bind list

The root is read-only. Then tmpfs hides `/home`, `/root`, `/mnt`, `/media`, and `/run/user`. Everything after that is bound back by name.

| Path | Mode | Why |
|---|---|---|
| `/` | read-only | System programs and libraries |
| `/dev`, `/proc` | `--dev`, `--proc` | A minimal device and process view |
| `/tmp`, `/var/tmp` | tmpfs | Nothing shared with other runs |
| `$HOME` | tmpfs | Hides everything in it |
| The run's worktree (`workdir`) | read-write | The agent's work |
| The repository's common git directory | read-only | A run must not move other branches' refs, rewrite `packed-refs`, or delete other worktrees' metadata (of-gci.9) |
| `<common>/objects` | read-write | Objects are content-addressed, so a write cannot change another branch |
| `<common>/worktrees/<name>` (the run's own, a linked worktree) | read-write | HEAD, index, reflog, and locks for that worktree |
| The directories of the run's branch ref and reflog (`refs/heads/factory/` and `logs/refs/heads/factory/` for `factory/<issue>`) | read-write, with every other entry already there bound read-only again | Git creates `<ref>.lock` next to the ref, so the parent directory must be writable. Bound-over neighbours cannot be replaced or deleted. Before the run Factory writes a loose file for each packed-only neighbour so it is covered too. A brand new loose ref in that directory cannot be stopped by a bind; the ref snapshot after the run catches it |
| `<common>/packed-refs` | read-only | Git writes a loose ref for the run's branch |
| Main checkout (no linked worktree): the common git directory | read-write, with `refs`, `logs`, `packed-refs`, `worktrees` read-only on top | HEAD, index, and locks sit at its top. The current branch's two directories and `logs/HEAD` are writable again. A run can still switch the main checkout's branch (HEAD) |
| `<common git dir>/factory` | hidden (empty tmpfs) | Factory state is not visible, not just read-only |
| `<common git dir>/hooks`, `<common git dir>/config`, `<common git dir>/info` | read-only | A hook or a config key (`core.hooksPath`, `core.fsmonitor`, an alias, `core.sshCommand`) runs later in Factory's own process, so the agent must not plant one |
| `~/.config/opencode` | read-only | Agents, skills, plugin list, `opencode.json` |
| `~/.cache/opencode` | overlay (read from host, writes dropped) | Plugin packages the process may extend; concurrent runs cannot clash |
| `~/.local/share/opencode` | a per-run directory, read-write | See below |
| `~/.local/state/opencode` | tmpfs | History and `model.json` are not needed |
| The directory of the OpenCode binary, the Node install, and the Factory `dist/` | read-only | The program, the plugin, and `$FACTORY_CLI`. Taken from `process.execPath`, `PATH`, and `CLI_PATH`, only those under `$HOME` |
| Entries of `PATH` under `$HOME` that the project needs (a Bun, Cargo, or nvm directory) | read-only | The agent runs the project's tools. Named by `sandbox.readOnly` in `factory.json`; Factory adds the `PATH` entries it finds |
| Extra paths | per `sandbox.readOnly` and `sandbox.readWrite` | Package caches such as `~/.npm` (overlay recommended) |

Namespaces and process flags: `--unshare-pid --unshare-ipc --unshare-uts --unshare-cgroup-try`, `--new-session` (a TIOCSTI guard), `--die-with-parent`, and `--cap-drop ALL`. The network flag is in section 4. Environment: the scrubbed environment from `phaseEnvironment` is passed through `--clearenv` plus explicit `--setenv`, so the sandbox sees only what Factory chose. `HOME` stays the tmpfs path.

### The OpenCode store and the SQLite lock

Five parallel `opencode run` phases sharing one store ended one run with `database is locked`. The store here is 446 MB, so a per-run copy is too slow. Options:

| Option | Result |
|---|---|
| Share `~/.local/share/opencode` read-write | Keeps the lock problem. Puts every other session's history, tool output, and snapshots in the agent's reach. A run can corrupt the main store |
| Copy `opencode.db` per run | Correct, but 446 MB and growing, per run |
| **A fresh empty store per run**, seeded with the provider credentials (built in of-gci.2: `opencode auth export` piped in memory to `opencode auth import` with `XDG_DATA_HOME` set to a scratch directory, which is then renamed to the store; not a file copy, since the credentials are in the database) | No lock contention between runs. The agent sees none of the user's other sessions. Costs: the run's session is not in the user's own `opencode` session list, and the console's planned launcher (backlog 8) cannot open it directly |

**Recommendation: a fresh store per run**, at `<common git dir>/factory/runs/<run>.data/`, bound over `~/.local/share/opencode`. Factory already keeps the run's events (`<run>.events.jsonl`), log, activity, and usage, so the console loses nothing. The run is `--standalone`, so no server or database is shared. This also fixes the lock gap for sandboxed runs. The launcher can use `opencode import` of an export later; **to verify** on 2.6.x. The directory is removed on a schedule (`factory prune`) and kept when the run failed. Binding the directory path rather than setting `XDG_DATA_HOME` needs no OpenCode support for the variable.

### Windows and macOS

| Platform | Behavior |
|---|---|
| Windows | `bwrap` and `container` need Linux. `sandbox: "bwrap"` falls back to `none` with one warning in the run log and in `factory doctor`; it never runs a sandbox it cannot build. `container` works through Docker Desktop if the user sets it |
| macOS | Same fallback. A later option is `sandbox-exec` with a generated profile (deprecated but working), with the same scope: deny reads of the home directories, allow the worktree. Not designed here |
| WSL2 | Treated as Linux. The `/mnt` tmpfs is required, or the Windows drive leaks |

A fallback must not be silent. An unsandboxed run says so in the run record (`sandbox: "none"`), so the console can show it.

A strict option, `sandbox.required: true`, refuses to run when the requested mode cannot start. It is meant for `autoApprove` and unattended use. The default is to warn and fall back, so a stock install keeps working.

## 4. Network

| Mode | Policy | Use |
|---|---|---|
| `full` | The host network, as today | First release of `bwrap` and anywhere the proxy cannot work |
| `provider` | A private network namespace plus an allowlist proxy | **Recommended target** |
| `off` | A private namespace with only `lo` | Only for a run with a local model |

The setting is `sandbox.network`: `"full"`, `"provider"` (default once `of-gci.3` lands), or `"off"`, with `sandbox.allowHosts` for extra hosts.

### The proxy

- A small `node:http` server in the Factory parent process, started before the run and closed after it. No new dependency.
- It accepts only `CONNECT host:443`. It does no TLS interception, so the provider's certificate is untouched and no CA is installed.
- It matches the host name against the allowlist (exact names and `*.suffix`), resolves the name itself, and rejects an address in a private, loopback, link-local (169.254.0.0/16, including cloud metadata), or unique-local range, which stops DNS rebinding to the local network. It connects to the address it checked.
- It logs each allowed and denied host (never a path or a body) to the run log, so a denied provider is a one-line fix.
- It listens on a Unix socket in the run's directory. A private network namespace has no route to the host's loopback, but a bind-mounted socket crosses it.
- Inside the sandbox, a small forwarder (a Factory-shipped Node entry, started before the runner) listens on `127.0.0.1:<port>` in the sandbox's own `lo` and relays to that socket. The runner gets `HTTPS_PROXY` and `HTTP_PROXY` for that address. No `socat` is needed.

**Does OpenCode honor `HTTPS_PROXY`?** OpenCode is a Bun program, and Bun's `fetch` reads the standard proxy variables. This is **not verified** for 2.6.x, for its provider SDKs, or for MCP clients. If a client ignores the variable, its calls fail at DNS, which is fail-closed and shows in the log. The real-host test (section 8) must prove one model call through the proxy before `provider` becomes the default.

### How the provider hosts are learned

1. The run's agent profile names a model, `provider/model`, in `opencode.json` (`agents.factory-run-*.model`, or the top-level `model`). Factory reads the same merged OpenCode config the run will use.
2. For a configured provider with `options.baseURL`, the host is that URL's host.
3. For a built-in provider, a small table in Factory maps the provider id to its API host (`anthropic`, `openai`, `google`, `openrouter`, `opencode`, and so on). The table is data, and a miss is not fatal.
4. `sandbox.allowHosts` in `factory.json` adds more. A provider not in the table needs a line there.
5. Anything else OpenCode fetches at start (a model catalog, a plugin package from npm) is **to verify** on a real run. If it is needed, the host joins the table, or the cache is pre-warmed on the host before the run, which is preferred because it removes a fetch from the agent's reach.

The allowlist is derived from committed or user-level configuration, never from issue text.

### Install

`setup` (for example `npm ci`) runs before the agent, outside the sandbox, with the host network, exactly as today. It writes `node_modules` in the worktree, which the sandbox then sees. The agent runs with no registry access by default. A project that needs a registry during the build (a build that fetches) adds the registry host to `sandbox.allowHosts`. Package managers also need a cache: bind the cache directory through `sandbox.readWrite` or as an overlay.

Network policy cannot hide a host that the model provider shares with an attacker. It narrows exfiltration to "through the model host," which is a large improvement and not a guarantee.

## 5. The Factory state channel

The sandbox cannot be useful if the agent can write `.git/factory`, and it cannot work if the agent cannot report. The fix is to stop reaching state by file write.

### Built (of-gci.5)

The channel is built and works without a sandbox. It is `src/core/channel.ts`, started by `runPhase`. Where it differs from the design below:

- **Socket path.** A private `mkdtemp` directory under `os.tmpdir()` (mode 0700), socket `<dir>/s` (mode 0600), not `<common git dir>/factory/runs/<run>.sock`. This keeps the path short, since Unix socket paths are limited to about 104 bytes, and puts nothing in `.git/factory`. The sandbox will bind-mount this one file. The directory is removed when the run ends. On Windows the server listens on a named pipe `\\.\pipe\factory-<random>`; it is not tested there. If the channel cannot start, the run log says so and the run writes state directly.
- **Paths.** `POST /v1/report`, `submit-plan`, `verdict`, `repro`, `fix`, `activity`. The body is JSON, at most 1 MiB, checked with zod. The token is compared in constant time.
- **Authorization.** The issue must be the run's issue (403 otherwise). Each endpoint has the phases whose run may use it: `report` any working phase (and its `phase` field must be the run's phase), `submit-plan` planning, `verdict` review, `repro` and `fix` planning and building. The role passed to `parseReport` is the run's `PHASE_ROLES` entry. A run never answers an approval prompt, so an outcome that needs one waits for a person, as before.
- **Where tests run.** `repro` and `fix` run the test command in the parent process, in the run's checkout (`workdir`), so the receipt and its hashes are Factory's own. The client only waits; closing the connection aborts the test.
- **Activity.** The plugin posts each host event to `/v1/activity` in order. The parent folds it into `runs/<run>.host.json` and flushes when the run ends, before it reads the file.
- **Not yet.** Nothing forbids a direct write until the sandbox hides `.git/factory`, so the tamper check stays the only guard against one.

### Design

- **Server.** `runPhase` starts a small HTTP server on a Unix socket for the run's lifetime and closes it in the `finally` block where it frees the slot and the issue lock. The socket lives at `<common git dir>/factory/runs/<run>.sock`, mode 0600, and only that file is bind-mounted into the sandbox (at a fixed path such as `/run/factory/channel.sock`). The run's directory is otherwise hidden.
- **Authentication.** A random per-run token, passed as `FACTORY_CHANNEL_TOKEN`, sent as a bearer header. The server rejects any request without it. The token is useful only for this run, and only while the server is up. The socket's file mode covers other host users, since a bind mount lives under the user's own directory.
- **Authorization.** The server binds each request to the run: `FACTORY_RUN`, `FACTORY_ISSUE`, `FACTORY_PHASE`, and the role from `PHASE_ROLES`. Each request is checked against that role the way the CLI checks it today, and a request that names a different issue is refused. A plan, a verdict, and a report are the only endpoints. There is no endpoint that approves, no endpoint that reads other issues, and none that writes a file by path.
- **Endpoints.** `POST /v1/report`, `/v1/submit-plan`, `/v1/verdict`, `/v1/repro`, `/v1/fix`, and `/v1/activity`, with the body the CLI parses today (outcome, reason, summary text, artifact text). Text and files travel in the body, not as a host path, because the sandbox's paths are not the host's.
- **Handlers.** Each handler calls the same core function the CLI calls now (the report, the plan submit, the verdict, and the repro and fix stations), in the parent process. Receipts, the write ledger, `events.jsonl`, and `approvals.json` are written by Factory itself, with Factory's own lock.
- **Clients.** `$FACTORY_CLI report ...` and the plugin's tools check `FACTORY_CHANNEL` (the socket path) first. When it is set, they send the request and print the answer. When it is not set, they write the state directly, as today. So `{ command }` runners and unsandboxed runs keep working with no change. The plugin's tools run inside the sandbox too, so they need the channel as well; that adapter change belongs to the same issue as the CLI.
- **Activity.** The plugin's `runs/<run>.host.json` watcher posts to `/v1/activity`. The parent already writes `<run>.activity.json` from the runner's event stream. Both files stay Factory-written.

### What this does to the two known weaknesses

| Weakness today | After |
|---|---|
| The write ledger is a plain file the agent could also write, so a forged ledger line hides an edit | The agent cannot write `.git/factory`, so there is no forged line. The ledger is written only by the parent. The snapshot compare in `tamper.ts` stays as a backstop: it should now find nothing, and a hit means the sandbox failed or was off |
| The hash chain does not stop a determined writer who recomputes every line | The chain is unchanged in format, but nothing in the sandbox can reach the log to rewrite it. A run that edits the tail is no longer possible. Truncation of the last line and genesis rewrites stay possible for anyone with host access, who is outside the threat model |
| The agent can write `approvals.json` and approve itself | `approvals.json` is not writable. No endpoint approves |
| `restoreApprovals` drops a pending entry the run legitimately added | Not needed in a sandboxed run, so a restore never runs |

With `sandbox: "none"` the weaknesses remain, and `factory doctor` says the audit trail is advisory in that mode.

### Why a socket and not a port

A Unix socket needs no free port, honors file mode, works through a private network namespace, and can be bind-mounted as one file. A loopback TCP port works only with a shared network and is open to every local user. A named pipe is the Windows option, and Windows has no sandbox mode, so it is not needed.

### Reviewer probes

With `reviewChecks` on, the channel also serves `probe` to a review run. The run sends a test path and optionally a new test's text; the parent checks the path, makes a detached temporary worktree at the reviewed commit (a private-index snapshot when work is uncommitted), runs `setup` and then `test` through `sandboxedRun`, records a `probe` event, and removes the worktree. The reviewer never gets a shell, and `setup` runs outside the sandbox as it does for every check.

## 6. Holdout and approvals

| Secret | Where it lives | Why the sandbox hides it |
|---|---|---|
| Holdout tests (`of-82v.3`) | A path outside the worktree, for example `~/.factory/holdout/<repo>` or a path in `factory.json` | Nothing under `$HOME` is mounted except the named paths, and the holdout path is never one of them. `integrate` runs the holdout on the host (or in a second sandbox with the holdout bound read-only and the worktree read-only) |
| Console API token and approver credentials (`of-jvw.6`) | A file under `~/.factory` or `~/.config` that the API and `factory approve` read | Same: not bound, so not visible. The approval path also needs no secret from the agent, because the channel has no approve endpoint |
| `gh` auth | `~/.config/gh`, or `GH_TOKEN` | Hidden by the empty home and already scrubbed from the environment. Shipping runs in Factory's own process, outside the sandbox |
| Beads data (`.beads/`) | In the worktree | It sits in the worktree, so it is not hidden. The agent does not need `br`, and the channel has no Beads endpoint. A tracked `.beads/` is in the checkout either way |

A rule in `doctor`: warn when a configured holdout path is inside the worktree or inside a path the sandbox binds, since the sandbox cannot hide that. Without a sandbox (`none`), a holdout is not secret, and `of-82v.3` says so.

## 7. Failure modes and diagnostics

*Built (of-gci.2, of-gci.6): the table below, the `check-host` probe, and the kernel settings report all exist.*

| Condition | What happens |
|---|---|
| `bwrap` missing | `sandbox: "bwrap"` with no binary: with `required: true` the run is refused with "bwrap is not installed; install `bubblewrap` or set sandbox to none"; otherwise it warns and falls back to `none`, recorded on the run |
| User namespaces disabled | `bwrap` exits with an error such as "No permissions to create new namespace" or "setting up uid map: Permission denied". Common on Debian-family hardened kernels (`kernel.unprivileged_userns_clone=0`), Ubuntu 24.04 and later with AppArmor restrictions (`kernel.apparmor_restrict_unprivileged_userns=1`), and inside many containers. Same handling as a missing binary, with the exact stderr |
| `bwrap` runs, the runner does not start | The run ends with `result: no-outcome`, with `error` naming a sandbox start failure (exit 1 before any OpenCode event) and the first line of stderr. A run that never produced an OpenCode event under a sandbox is classified as a sandbox error, not a transient one, so it is not retried against the retry budget |
| The proxy denies a host | The run log has `factory: sandbox denied <host>`. The run's error says which host. Add it to `allowHosts` |
| The channel is unreachable | The client prints "Factory channel unreachable" and exits non-zero; the run ends `no-outcome` |
| Provider ignores the proxy | DNS fails inside the sandbox. The error names the provider call, and the denial list is empty. `factory doctor` suggests `network: "full"` as the fallback |

**`check-host`** (`scripts/check-host.mjs`, `factory doctor`) gets a sandbox section, read-only like the rest:

- `bwrap` found, with its version.
- A real probe: `bwrap --ro-bind / / --dev /dev --unshare-all -- true`, with a 5-second timeout and the stderr on failure.
- The kernel's user-namespace settings when the probe fails (`unprivileged_userns_clone`, `max_user_namespaces`, `apparmor_restrict_unprivileged_userns`), with the line to change.
- Whether the configured `sandbox` setting would run, fall back, or refuse.
- On WSL, whether `/mnt` would be hidden.
- A warning when `sandbox` is `none` and `autoApprove` is on, since an unattended run then has no OS boundary.

`factory run` and `factory auto` print the effective mode once at start and put it on each run record (`sandbox: "bwrap" | "none" | "container"`), and the console shows it.

## 8. Test plan

*Built (of-gci.6): the unit tests, the opt-in real-bwrap tests for the bind list, the state channel (own token works, wrong token and another run's token refused, another run's socket invisible), and the per-run store, the bwrap smoke run, and the `sandbox` CI job. Not built: the `network` rows (of-gci.3), five parallel runs, and `container`.*

Three layers, as the repository already uses.

**Unit tests (no host).** Pure functions: the bwrap argv builder (a worktree and a git dir in, a flat argv out), the allowlist matcher, the private-address check, the proxy as a real `node:http` server against a local origin, the channel server with a fake `runPhase` state, and the check-host probe with an injected `spawn`. These run everywhere.

**Real bwrap tests, opt-in.** `FACTORY_TEST_SANDBOX=1`, skipped when the probe fails. Each runs a shell command inside the sandbox and asserts:

- `ls ~/.ssh` and `ls ~/.config/gh` show nothing; a canary file placed in the real `~` is invisible.
- A write to the worktree works; a write to `/etc`, to `$HOME` outside the tmpfs, and to the git `hooks` and `config` fails.
- `.git/factory` is empty from inside, and a `$FACTORY_CLI report` through the channel lands in `events.jsonl` while a direct write to `.git/factory/events.jsonl` fails.
- A request on the channel with a wrong token, or for another issue, is refused.
- With `network: "provider"`, a `curl` to an unlisted host fails and one to a local listener on the allowlist works.
- Parallel runs (five at once) each get their own store and none reports `database is locked`.
- A kill of the process group still ends the sandbox (`--die-with-parent`).

**Real OpenCode host tests, for 2.6.x (and 2.4.6 for the CLI preset).** Run `scripts/smoke/fake-model` (the offline model the smoke test uses) under each mode and assert the run reports an outcome:

| Mode | Assertions |
|---|---|
| `none` | The existing smoke test, unchanged |
| `bwrap`, `network: "full"` | The run starts with an empty home and the per-run store; the plugin loads from the read-only config; the report arrives through the channel; `host.json` arrives through the channel |
| `bwrap`, `network: "provider"` | The fake model's local address is the only allowed host; one model call passes through the proxy. This is the test that settles whether OpenCode honors `HTTPS_PROXY` |
| `bwrap`, `network: "off"` | The run works with the fake model on loopback only |
| `container` | Skipped unless Docker or Podman is present |

A manual real-model check (one `factory run` on a throwaway issue with the maintainer's real provider) is required before `provider` becomes the default, since the fake model does not exercise the provider SDK's proxy behavior or any start-time fetch.

**CI.** The `sandbox` job in `.github/workflows/check.yml` runs on `ubuntu-latest`: it installs `bubblewrap`, applies the sysctl below, installs OpenCode 2.6.4 and Beads, prints `check-host`, runs `factory-sandbox.test.mjs` with `FACTORY_TEST_SANDBOX=1`, then the smoke test with both opt-in variables. The tests report a skip with the probe's reason when bwrap is missing or blocked, so a green build never hides a missing sandbox test.

*Finding (2026-12-20, from documentation; the job's first run is the proof).* `ubuntu-latest` is Ubuntu 24.04. Ubuntu 23.10 introduced and 24.04 enabled by default `kernel.apparmor_restrict_unprivileged_userns=1`, which denies unprivileged user namespaces to programs without an AppArmor profile; bwrap then fails creating its namespace. Fixes are an AppArmor profile for bwrap (it broke Flatpak for some users) or `sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0`. Hosted runners have passwordless `sudo`, so the job sets the sysctl (guarded on the key existing). Sources: Ubuntu Discourse, "Understanding AppArmor User Namespace Restriction" (https://discourse.ubuntu.com/t/understanding-apparmor-user-namespace-restriction/58007); Launchpad bug 2046477 (https://bugs.launchpad.net/bugs/2046477); actions/runner-images issue 10443 (https://github.com/actions/runner-images/issues/10443), where unprivileged `unshare` failed on the 24.04 image.

## 9. Rollout

The existing children, in order:

| Order | Issue | Builds |
|---|---|---|
| 1 | new A (below) | The state channel, with the CLI and plugin clients. It has value alone: with no sandbox it still lets a run avoid direct writes, and it is a prerequisite for any sandbox that hides `.git/factory` |
| 2 | `of-gci.2` | `sandbox: "bwrap"` with `network: "full"`: the argv builder, the bind list, the per-run store, hidden home, the `/mnt` rule, the Windows and macOS fallback, `required`, and the run-record field |
| 3 | new B | check-host and `factory doctor` sandbox section and probe, and the opt-in real tests with the CI job |
| 4 | `of-gci.3` | `network: "provider"`: the CONNECT proxy, the in-sandbox forwarder, the host table, `allowHosts`, the denial log, and the `setup` split (already outside) |
| 5 (built) | `of-gci.4` | Limits: `prlimit` or `systemd-run --user --scope -p MemoryMax=... -p CPUQuota=...` where available, a wall-clock cap that already exists (`phaseTimeoutSeconds`), `--ulimit`-style caps on files, and `integrate` counted in run slots |
| built | `of-gci.7` (C) | `test`, `integrate`, and `holdout` under bwrap with a read-only checkout and no network; `setup` stays on the host |
| done | D | `container` mode (of-gci.8) |

`of-gci.2` needs `of-byn.1` (the `auto.ts` split) only if it touches `auto.ts`; the sandbox work sits in `runner.ts`, `process.ts`, and a new `src/core/sandbox/` directory, so it does not. `of-gci.4` does touch `auto.ts` (slots for `integrate`), so it keeps its order after `of-byn.1`.

### Proposed new issues (not created)

| Id | Title | Scope |
|---|---|---|
| A | State channel for phase runs | `runPhase` serves a Unix-socket HTTP endpoint for the run's lifetime, with a per-run bearer token, bound to the run's issue, phase, and role. Endpoints for report, submit-plan, verdict, repro, fix, and activity call the existing core functions in the parent. The `factory` CLI and the plugin tools use `FACTORY_CHANNEL` and `FACTORY_CHANNEL_TOKEN` when set and write state directly otherwise. Tests: wrong token, wrong issue, wrong role, a closed run, and an honest report. Tamper detection stays as a backstop |
| B | `factory doctor` sandbox check and real-host sandbox tests | A sandbox section in `check-host` with the bwrap version, a real probe, the kernel's user-namespace settings, and the effective mode. The opt-in `FACTORY_TEST_SANDBOX` tests for the bind list and the channel, the OpenCode 2.6.x runs under each mode with the fake model, and a CI job that installs `bubblewrap`, applies the AppArmor sysctl, and reports a skip, not a pass, when the probe fails |
| C | Run `setup`-derived checks on agent code inside a sandbox | `integrate` and `test` execute code the agent wrote. Run them with the same bwrap bind list, a read-only worktree, no `$HOME`, and `network: "off"`, with the holdout path bound read-only. Needs a decision on `setup` outputs and caches |
| D | Container sandbox mode | `sandbox: "container"` with Docker or Podman: the worktree bind, per-run store volume, `--network none` or a proxy network, `--cap-drop ALL`, `--read-only`, a pinned image setting, and file-ownership mapping. Starts after bwrap has shipped. Built (of-gci.8); the proxy network is still of-gci.3 |

## 10. Summary of recommendations

| Question | Recommendation |
|---|---|
| Scope | Wrap the whole `opencode run` process |
| Modes | `none`, `bwrap` (Linux and WSL2, first), `container` (later); fall back to `none` with a warning, or refuse with `sandbox.required` |
| Root and home | Read-only root, tmpfs over `/home`, `/mnt`, `/root`, `$HOME`; bind back by name |
| Git directory | Read-only, except `objects/`, the run's own worktree directory, and its branch's ref and reflog directories; `factory/` hidden, `hooks`, `config`, `info`, `packed-refs` read-only (of-gci.9) |
| OpenCode store | A fresh per-run store; the config read-only; the cache as an overlay |
| Network | Start with `full`; target `provider` through a Unix-socket CONNECT proxy and an in-sandbox forwarder; `setup` stays outside |
| State channel | A per-run Unix-socket HTTP server in `runPhase`, bearer token, bound to the run's issue and role, used by the CLI and the plugin tools |
| Holdout and approvals | Never bound into the sandbox; the channel has no approve endpoint |
| Diagnostics | A real probe in `check-host`, the effective mode on every run record, and a clear refusal or fallback |
| Order | A, `of-gci.2`, B, `of-gci.3`, `of-gci.4`, then C and D |

## Built (of-gci.2)

`sandbox: "bwrap"` with `network: "full"` is built: `src/core/sandbox.ts` (argv, probe, decision, store seed), `parseSandbox` in `src/core/config.ts`, the wrap and run-record fields in `runPhase`, the probe in `scripts/check-host.mjs`, and `scripts/factory-sandbox.test.mjs`. Differences from the design above:

- **Credential seed.** Not `auth.json`: the credentials are in `opencode.db`, so the per-run store is seeded with `opencode auth export | opencode auth import --standalone` in memory (open question 2 answered). The store is `<common git dir>/factory/runs/<run>.data/`, mode 0700, bound over `<XDG_DATA_HOME or ~/.local/share>/opencode`. It is removed after a run that reported an outcome and kept after one that did not, so a kept store holds the credentials until deleted. `factory prune` does not exist yet.
- **Bound paths.** Read-only: the config directory (`OPENCODE_CONFIG_DIR` or `<XDG_CONFIG_HOME>/opencode`), PATH entries and the Node and OpenCode binary directories that sit under a hidden path, the Factory package, the real target of `/etc/resolv.conf` when it points into `/mnt` (WSL2: `/mnt/wsl/resolv.conf`, so `/mnt/wsl` shows as an empty directory), and `sandbox.readOnly`. Overlay: the OpenCode cache. Read-write: the worktree, the run's own parts of the common Git directory (see the bind table), the channel socket directory (same path as on the host), and `sandbox.readWrite`. Then `.git/factory` is a tmpfs, `.git/hooks`, `.git/config`, and `.git/info` are read-only, and the holdout and approver paths are hidden with a tmpfs (they are under the read-only root otherwise, so "not mounting" is not enough outside `$HOME`).
- **Flags.** `--cap-drop ALL`, `--unshare-pid`, `--unshare-ipc`, `--unshare-uts`, `--unshare-cgroup-try`, `--new-session`, `--die-with-parent`, `--chdir <worktree>`. The environment is the already scrubbed run environment; `--clearenv` is not used.
- **Config is read-only, so the plugin cannot install its assets inside the run.** Load the plugin once unsandboxed first (the real-host test does this). Without that, the run fails with `Agent not found: "factory-run-<phase>"`.
- **Start failure.** The probe runs before the run: with `required` the run is refused before it locks anything; otherwise it falls back and logs why. If bwrap itself fails after the probe, its first `bwrap: ...` line becomes the run's error.
- **Real-host result (2026-12-20, OpenCode 2.6.4, bwrap 0.11.1, WSL2).** The opt-in bwrap test and a real `factory run` of a triage phase under bwrap with the fake model both pass: the plugin loads from the read-only config, the report arrives through the channel, and the store is removed. `opencode auth list` inside the sandbox, with the real credentials, shows all four. Not yet tried: a model call with the real provider, five parallel runs, and `network: "provider"` or `"off"` (of-gci.3).

## Built (of-gci.7)

`test`, `integrate`, and `holdout` execute code the agent wrote, so with `mode: "bwrap"` they run under bwrap (`checkBwrapArgs` in `src/core/sandbox.ts`, the wrapper `sandboxedRun` in `src/core/check-sandbox.ts`). The wrapper takes any `runCommand`, so the merge queue, the ship watch, single-issue landing, and the repro and fix checks share it.

The check argv, in bind order:

- `--die-with-parent --new-session --unshare-pid --unshare-ipc --unshare-uts --unshare-cgroup-try --unshare-net --cap-drop ALL`
- `--ro-bind / /`, `--dev /dev`, `--proc /proc`, a tmpfs `/tmp` and `/var/tmp`, tmpfs over `/home`, `/root`, `/mnt`, `/media`, `/run/user`, and `$HOME`.
- Read-only: PATH entries under a hidden path, Node, and `sandbox.readOnly`.
- For the holdout command only: `--ro-bind <holdout> <holdout>`.
- The checkout: `--overlay-src <worktree> --tmp-overlay <worktree>`. The tree is read-only in effect: a test may write build output and caches, it reads its own writes back, and every write is discarded when the run ends. The overlay lives in memory, so a very large build output counts against RAM.
- The common Git directory read-only (`--ro-bind`), with `.git/factory` a tmpfs. A check cannot write hooks, config, refs, or objects. Git commands that need the index lock fail inside a check.
- The approver directory hidden, and the holdout hidden for `test` and `integrate`.

No network: `--unshare-net`. Loopback works, so a test may start a local server. A test that needs a registry or a remote service fails inside the check. Set `sandbox.checks` to `false` for such a project.

Which command is which: the holdout command is the one run with `FACTORY_HOLDOUT` in its environment (as before, never set for a phase run). `setup` is the configured `setup` argv. Everything else the wrapper sees is a check.

**Decision on `setup`.** It stays on the host, with the network, as before. It has to reach the registry, write `node_modules` and package caches, and run lifecycle scripts, so a read-only no-network sandbox would break it, and a writable one with network would give a hostile `postinstall` the same reach as today with no gain. The agent controls `package.json` and so controls what `setup` runs; this stays a known gap. Mitigations that exist: `setup` runs before the agent code, and the checks that follow cannot read the host or reach the network. A later issue can run `setup` in a sandbox with the network and the checkout writable but home, `.git/factory`, and the holdout hidden.

With `required: true`, a check is refused (exit `null`, the reason in its output) when bwrap cannot start. Otherwise it falls back to the host once, with a warning in the auto log. `sandbox.checks: false` switches the whole thing off.

Observed with real bwrap: a worktree under `/tmp` works for `--overlay-src`, a write to a tracked file or to `node_modules` is visible to the process and gone from the host afterwards, a connection to a public address fails, the holdout is unreadable for a check and readable for the holdout command.

## Built (of-gci.8)

`sandbox: "container"` is built: `src/core/container.ts` (argv, probe, decision), `parseSandbox` in `src/core/config.ts`, a small dispatch in `runPhase`, the engine and image probe in `scripts/check-host.mjs`, and `scripts/factory-container.test.mjs`.

```json
{ "sandbox": { "mode": "container", "image": "registry.example/factory-run@sha256:...", "engine": "podman", "network": "full", "required": true } }
```

`image` is required. Pin it by digest. `engine` is `docker` or `podman`; when it is absent Podman is tried first, then Docker. `network` is `full` (the default, `--network bridge`, because the model provider needs it) or `none` (`--network none`). `none` breaks model calls until the allowlist proxy exists (of-gci.3); use it only with a local model on a mounted socket or for tests. `sandbox.readOnly` and `sandbox.readWrite` add mounts.

The argv is `<engine> run --rm --init -i --cap-drop ALL --security-opt no-new-privileges --read-only --tmpfs /tmp --pids-limit 512 --network <bridge|none> --user <uid>:<gid> [--userns keep-id] -v ... -e ... -w <worktree> <image> <command>`.

- **Mounts.** The worktree read-write at the same path. The common Git directory read-only, with `objects/`, the run's own `worktrees/<name>`, and the run's own branch ref and reflog directories read-write and every other entry in those directories read-only again (the of-gci.9 rules, built from the same inputs as `bwrap`). `.git/factory` is an empty tmpfs; `.git/hooks`, `.git/config`, and `.git/info` are read-only. The channel socket directory read-write at the same path. The per-run store at `/factory/data/opencode`, the OpenCode config read-only at `/factory/config/opencode`, and the Factory package read-only at its host path. Nothing at or above the holdout or the approver directory is ever mounted, and `$HOME` is never mounted.
- **Environment.** Names only (`-e NAME`), taken from the scrubbed run environment, so a value never appears in the process list. `PATH`, `HOME`, `USER`, `TMPDIR`, and the `XDG_*` variables name host paths and are replaced: `HOME=/tmp/home`, `XDG_DATA_HOME=/factory/data`, `XDG_CONFIG_HOME=/factory/config`, `XDG_CACHE_HOME=/tmp/cache`, and `FACTORY_CLI=node "<package>/dist/cli/factory.js"`.
- **Command.** An absolute program path becomes its bare name, so `opencode` and `node` come from the image's `PATH`.
- **File ownership.** `--user <uid>:<gid>` of the Factory process. Podman adds `--userns keep-id`, so rootless Podman writes files as you. Rootful Docker writes them as that uid directly. SELinux hosts may need `:z` labels, which are not added.
- **Probe.** `<engine> version`, then `<engine> image inspect <image>`. Nothing is pulled. With `required` a missing engine or image refuses the run before it locks anything; otherwise the run falls back to `none`, the log says `sandbox "container" was not used`, and the run record has `sandbox: "none"` and a `sandboxNote`. If the engine itself fails after the probe (exit 125), its first `<engine>: ...` log line becomes the run's error. `node scripts/check-host.mjs` prints the engine, its version, and whether the image is present.

### The image

The image must contain `node` (20 or later), `opencode`, `git`, and the tools the project's tests need. Factory does not build or publish one. The seed of the per-run store (`opencode auth export | import`) runs on the host, so the image needs no credentials. An example:

```dockerfile
FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates curl \
 && rm -rf /var/lib/apt/lists/*
# Install OpenCode where every user can run it. Pin the version you tested with.
RUN npm install -g opencode-ai@2.6.4
# The run is started with --user <uid>:<gid>, which has no passwd entry; HOME is set to /tmp/home.
```

Build it, note the digest, and put `repo@sha256:...` in `factory.json`. Load the plugin once outside the container first, as with `bwrap`, so the read-only config already holds its agents.

### Differences from `bwrap`

| | `bwrap` | `container` |
|---|---|---|
| Platform | Linux and WSL2 | Any host with Docker or Podman running |
| Root filesystem | The host, read-only, with `/home` and similar hidden | The image, read-only |
| Binaries | The host's `PATH` | The image's `PATH`; host tools are not visible |
| Home | Empty tmpfs at the real path | `/tmp/home`; the host home does not exist |
| Cache | Overlay of the host's OpenCode cache | Empty tmpfs |
| Network | Host only (`full`) | `full` (bridge) or `none` |
| Cost | One fork | An image, a daemon, and a slower start |

Not yet tried here: a real engine run. The test host is WSL2 where `docker` is Docker Desktop's Windows client with no running daemon. On Docker Desktop, a Unix socket in a WSL path may not cross into the VM, so the channel may not reach the container; test with Podman or Docker Engine on Linux.

## Built (of-gci.4)

`limits` in `factory.json` caps one run: `{ "memoryMB": 4096, "cpus": 2, "pids": 512, "required": false }`. Every number is positive and a missing key is no limit. The code is `src/core/limits.ts` (probe, decision, argv), `parseLimits` in `src/core/config.ts`, `containerArgs` (`memoryMB`, `cpus`, `pidsLimit`), `runPhase`, and `sandboxedRun`.

- **Container mode.** The engine does the work: `--memory <n>m`, `--cpus <n>`, `--pids-limit <n>`. A `pids` value replaces the fixed 512. The limiter below is not used.
- **Everything else.** Bare runs (`sandbox: "none"`), runs under `bwrap`, and the sandboxed checks start under `systemd-run --user --scope --quiet -p MemoryMax=<n>M -p MemorySwapMax=0 -p CPUQuota=<cpus*100>% -p TasksMax=<pids> --`. With bwrap the wrapper is outside: `systemd-run ... -- bwrap ... -- <runner>`. `MemorySwapMax=0` makes the cap a kill instead of swapping.
- **Probe.** Once per process, `systemd-run --user --scope --quiet true`. If it fails, `prlimit --nofile -- true`. `prlimit` can cap memory only, as `--as` (address space, so a Node runner may need a generous number), because `RLIMIT_NPROC` counts all of the user's processes and there is no CPU quota. With `prlimit`, `cpus` and `pids` are not limited and the log says so.
- **Best effort.** If no limiter works, the run starts unlimited and the run log (and the check warning) says `limits were not applied (...)`. With `limits.required: true`, a run that cannot be fully limited is refused before it locks anything, with `limits are required but ...`.
- **Checks.** `test`, `integrate`, and `holdout` get the same wrapper through `sandboxedRun`, with or without bwrap. `setup` does not (it needs the network and may be slow). One limit covers one command; a phase run's own `test` calls run inside its agent's scope.
- **Slots.** `integrate` and `holdout` run agent-written code, so they take a run slot like a phase run (owner `<epic>/<issue> integrate`, `<issue> integrate` for a single issue). The merge queue tries once per pass; with every slot busy the merge waits for the next interval and loses nothing. A single issue's landing throws `RunSlotsBusyError`, as `factory run` does, and the issue stays in review. The base sync is skipped and tried again on the next pass. The repro and fix checks run from inside a phase run's tool call, so they are already under that run's slot.
- **Real-host result (2026-12-20, WSL2, Linux 6.18).** `systemd-run --user --scope` works here with `cpu memory pids` delegated, and `MemoryMax=256M` killed a Node process that allocated 1.5 GiB (exit 137). `prlimit --as` also stopped it. The opt-in test (`FACTORY_TEST_LIMITS=1 node --test scripts/factory-slots.test.mjs`) runs a runaway runner with and without `memoryMB` and passes under `systemd-run`.

## Open questions

These need a real run before the matching issue can finish.

1. Does `opencode run` 2.6.x honor `HTTPS_PROXY` for its model client, plugin install, and MCP? (`of-gci.3`)
2. ~~Where does this machine's OpenCode keep the provider credential?~~ Answered in of-gci.2: in `opencode.db`; a fresh store is seeded through `opencode auth export \| import`.
3. Does OpenCode fetch anything at start (a catalog, a plugin package) that the sandbox would block? (`of-gci.2`, `of-gci.3`)
4. Can the per-run session be imported into the user's own store for the console launcher? (backlog 8)
5. ~~Does `systemd-run --user --scope -p MemoryMax` enforce a limit on WSL2 (cgroup v2 delegation)?~~ Answered in of-gci.4: yes on this host (see "Built (of-gci.4)").
6. Do GitHub's `ubuntu-latest` runners allow `bwrap` after the AppArmor sysctl? (new B)

### Ref backstop (of-gci.9)

`runPhase` snapshots refs/heads and refs/tags (name and object), the `packed-refs` hash, and the `worktrees/` names before a run (`src/core/refs.ts`). After the run it lists each ref that moved or vanished, except the run's own branch, the branches other unfinished runs started on, and refs Factory moved itself (`.git/factory/ref-moves.jsonl`, written by `moveBranch`, `commitAll`, and the in-place base merge). A run that ends adds its own branch to that ledger, so a longer run is not blamed for its commits. Any hit makes the run `tampered` and is named in the event with the commit the ref had. Only `factory/` branches are put back with `git update-ref`, because the merge queue trusts them. Any other ref, such as `main`, is left as it is: a person may have committed there while the agent worked, and Factory cannot tell who moved it. A deleted worktree directory is reported, not restored. New refs are not flagged. It works with `sandbox: none`.

Observed with real git 2.x in a linked worktree: `git add` and `git commit` write only objects, the worktree's `index`, `COMMIT_EDITMSG`, `ORIG_HEAD`, `HEAD`, and `logs/HEAD` under `worktrees/<name>/`, the branch's loose ref and its `.lock`, and its reflog. Git also tries `packed-refs.lock` for a pseudo-ref delete and prints `error: Unable to create '.../packed-refs.lock'`; the commit still succeeds (exit 0). The detached `git maintenance run --auto` fails the same way and harmlessly.
