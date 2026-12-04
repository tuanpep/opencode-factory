# Setup for agents

Follow this page in order. Every step is a command or a file check. Do not open menus, and do not invent model slugs.

OpenCode V2 is required. This package is `opencode-factory`, installed as `github:tuanpep/opencode-pstack`. Do not install `github:tuanpep/opencode-factory`; that repository is a separate OpenCode fork.

## 0. Check the host

```bash
opencode --version
```

Success is a version whose major number is 2 or newer, for example `opencode v2.4.4`. If the command is missing, stop and install OpenCode V2. Do not continue on 1.x.

Config directory:

- Windows: `%USERPROFILE%\.config\opencode`
- Linux and macOS: `~/.config/opencode`
- Override: `OPENCODE_CONFIG_DIR`

Read `opencode.json` in that directory before editing it. Keep every existing provider, model, MCP server, and permission. Change only the `plugins` entry for this package.

## 1. Install

Fresh install:

```bash
opencode plugin add github:tuanpep/opencode-pstack
```

Success is exit code 0. This line is also success, and it means the package is already present:

```text
Plugin "github:tuanpep/opencode-pstack" is already configured in <config-dir>\opencode.json
```

Run the add command again if you are unsure. A second run does not add a second entry.

`opencode plugin list` can print `No plugins found` while `opencode.json` still contains the package. Read the `plugins` array. Do not treat that list as the source of truth.

Do not pass `--standalone` to `plugin add` or `plugin update`. The flag is rejected, or the update looks at an empty config and reports `Plugin is not configured`.

## 2. Update

When the package is already in `plugins`:

```bash
opencode plugin update github:tuanpep/opencode-pstack
opencode service restart
opencode reload
```

Success from update:

```text
Updated Server plugin "opencode-pstack"
```

If update prints `Plugin is not configured: github:tuanpep/opencode-pstack`, run the add command in step 1, then run update again.

`reload` refreshes the running server from `opencode.json`. If a window was already open, quit it and start OpenCode again. Restart alone does not update that window.

## 3. Local clone

Use a clone only while changing this repository. Put its absolute path in `plugins` in place of the Git package, then restart:

```json
"plugins": ["C:/absolute/path/to/opencode-factory"]
```

A Git package and a local path for the same plugin must not both be present. After the change is released, switch the entry back to `github:tuanpep/opencode-pstack` and run step 2.

## 4. Leave these settings alone

- Do not add `WORKFLOW.md` to `instructions`. The plugin injects that file for `code`, `deep`, `review`, and `factory`.
- Keep an existing `instructions` entry such as `RULES.md`. `node scripts/check-host.mjs` may report `Legacy config keys detected: instructions`. That report is not a request to delete the file.
- Do not change `default_agent`, provider keys, or `agents.<id>.model` during install. Set `"default_agent": "code"` only when the user asked for that default.
- Do not write a model slug you have not seen in `opencode models` or the session catalog.

## 5. Verify the installed files

From a clone of this repository:

```bash
node scripts/check-host.mjs
```

Success prints the host version and the config directory. An `instructions` finding is the only expected finding when `RULES.md` is listed there. Any finding that names `WORKFLOW.md`, `deep.md`, or `pure.md` means the installed copy is stale: run step 2 again.

These files must exist under the config directory after a successful load:

- `agents/factory.md` contains `/factory-fix`
- `skills/factory-fix/SKILL.md`
- `skills/factory-triage/SKILL.md`
- `skills/factory-repro/SKILL.md`

Plugin source checks, from the clone:

```bash
node --test scripts/install.test.mjs
node scripts/verify-opencode.mjs
```

Both exit 0.

## 6. Init a repository

From this clone, in the repository you want agents to work in:

```bash
node scripts/init-repo.mjs <repository>
```

Omit the path to init the current directory. Success is one line:

```text
created: <absolute-path>\AGENTS.md
```

A second run prints `unchanged:` and the same path. An existing `AGENTS.md` is not edited.

Inside OpenCode, `/init` follows the same rule. Use it when the repository does not contain `scripts/init-repo.mjs`.

## 7. Models

Run this inside OpenCode only when the user asks to map models, or when a configured slug is missing from `opencode models`:

```text
/setup-pstack
```

The command writes `%USERPROFILE%\.pstack\models.conf` on Windows and `~/.pstack/models.conf` elsewhere. It may set `agents.<id>.model` for installed leaves. It does not change the root model or the primary agents `code`, `deep`, `review`, and `factory`.

## 8. First command

One job per session.

Known home:

```text
code
```

Then ask for the change and the check that would prove it.

Ready Plane issue. Select `factory` and type the one command it names:

```text
/factory-intake PROJ-123
/factory-triage intake/PROJ-123.md
/factory-repro intake/PROJ-123.md
/factory-fix intake/PROJ-123.md --test node --test test/cart.test.js
```

`/factory-intake` comments on Plane only when the user adds `--comment`. `/factory-fix` does not commit. Judgment is a later `/review`.
