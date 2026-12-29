# OAT — OpenCode Aggregation Translator

> **Work in progress.** This is an early, actively-developed tool; interfaces and behaviour may change.
>
> This project would not be possible without the assistance of DeepSeek, Codex, Claude, opencode, and
> Sesori. It is developed and tested to a high degree with AI tools, and is administered, partially
> coded, and reviewed by fsteff.
>
> **Tested primarily on Windows 11.** Linux and macOS are supported and covered by CI (build/test/lint)
> and by discovery probes, but live end-to-end use has mostly been on Windows.

**Primary goal:** keep shells and opencode sessions running locally on your computer while accessing them
remotely through **[Sesori](https://github.com/sesori-ai/sesori_apps_monorepo)** — its desktop/mobile apps
and `sesori-bridge`.

To make that work, OAT is a local multiplexer that presents a single opencode-shaped HTTP+SSE endpoint, so
one **Sesori Bridge** connection drives **all your independent opencode instances** at once — without
merging them into a shared server (no MCP bleed, independent lifecycles). `sesori-bridge` attaches to one
fixed port; OAT routes each request to the right instance.

Inspired by NAT (Network Address Translation), OAT gives many independent backends one stable address.

- Install guide: [`INSTALL.md`](INSTALL.md)
- Troubleshooting FAQ: [`TROUBLESHOOTING.md`](TROUBLESHOOTING.md)
- Design: [`DESIGN.md`](DESIGN.md)
- Testing & troubleshooting: [`TESTING.md`](TESTING.md)
- Developer setup (incl. remote test machines over SSH): [`DEVELOPING.md`](DEVELOPING.md)

---

## Requirements

- **Node.js ≥ 20** and npm
- **opencode** on `PATH` — v1 (`opencode-ai`) or v2 (`@opencode/cli`). OAT **auto-detects** the installed
  generation (force it with `OAT_BACKEND_VERSION=v1|v2`, or point `OPENCODE_BIN` at another binary)
- **sesori-bridge** (from the [Sesori project](https://github.com/sesori-ai/sesori_apps_monorepo)) for remote access
- **git** to obtain the source

No compiler or native build tools are needed — the only dependencies are dev-time (TypeScript, ESLint).

## Install

For step-by-step, per-OS instructions that also cover **opencode** (v1 and v2) and **sesori-bridge**, see
[`INSTALL.md`](INSTALL.md). From source:

```bash
git clone https://github.com/f-steff/oat.git
cd oat
npm install
npm run build      # required: the `oat` shim runs the compiled dist/
npm link           # puts `oat` on your PATH (Windows: %APPDATA%\npm)
oat version        # expect: 0.2.0
```

Prefer not to install a global command? Run from the repo after `npm run build`:
`bin/oat <command>` (POSIX) or `bin\oat <command>` (Windows), or `node dist/cli.js <command>`.

### Installing opencode

Install whichever generation you use, as the `opencode` command:

```bash
npm install -g opencode-ai     # v1
# or
npm install -g @opencode/cli   # v2
```

> **Use one generation at a time.** opencode v2 migrates opencode's shared database
> (`~/.local/share/opencode/opencode.db`) in place, after which v1 can no longer read it. OAT detects
> whichever `opencode` is installed and adapts (routing, auth, and v1↔v2 translation for the bridge).

## Start

```bash
oat start          # starts a detached daemon; returns immediately to your prompt
oat status         # pid, port, backend count
oat list           # discovered opencode instances
```

Then point the bridge at OAT (the only Sesori-side change):

```bash
oat sesori-bridge  # == sesori-bridge --opencode-no-auto-start --opencode-port <port>
```

## How it behaves

| Situation | OAT's behavior |
|---|---|
| opencode instances running | Discovers them and routes the bridge to the right one |
| Phone **browses/history** for a project with no instance | Served by a persistent hidden **maintenance worker** (reads the shared DB) — no process per project |
| Phone **acts** (prompt / new session) on a project with no instance | Opens a **visible terminal** there running opencode (resumes the session you're viewing) and routes to it |
| Nothing running | The maintenance worker answers reads; no per-project processes until you act |
| `oat stop` | Stops the daemon and any **hidden** servers it started; terminal windows you launched are left alone |

Default port is `OPENCODE_PORT` or **4096**. OAT and the bridge must use the same port.

## Generations (v1 / v2)

OAT works with **whichever opencode generation is installed**. It detects each backend's generation (v1
answers `/global/health`; v2 answers `/api/info` behind HTTP Basic auth), tags it, and routes per project
directory.

**Bridge versions:** Sesori Bridge **1.9.1+** speaks opencode v2 natively — it probes `/api/info` and uses
`/api/*` — so it communicates **straight with the v2 backend** through OAT, with no translation. Bridge
**≤ 1.9.0** is v1-only and relies on OAT's v1↔v2 translation. Keep translation enabled
(`OAT_TRANSLATE_V2_TO_V1_BRIDGE=1`, the default) if you may run an older bridge; it has no effect on
v2-native clients.

```bash
oat start                     # one OAT daemon
cd <project> && oat opencode  # the installed generation's TUI (v1 injects a port; v2 runs a private server)
oat list                      # shows each backend's KIND (v1/v2) and VERSION
oat sesori-bridge             # the bridge reaches them through OAT
```

- **Detection** — `OAT_BACKEND_VERSION` defaults to `auto`: OAT asks the installed `opencode` for its
  version (`1.x` = v1, `opencode v2.x` = v2). Force it with `v1`/`v2`.
- **Lazily-started backends** (a phone action for a project with no instance) use the detected generation:
  v1 opens a visible terminal; v2 starts a hidden `opencode serve` with an OAT-chosen
  `OPENCODE_SERVER_PASSWORD`.
- **`oat status`** reports the generation; **`oat list`** shows each backend's `KIND`.
- **Translation** (`OAT_TRANSLATE_V2_TO_V1_BRIDGE`, on by default): **v1-path** requests are mapped onto v2 `/api/*` and
  their responses translated back to v1 shapes, while **`/api/*` requests always pass straight through**.
  This is what serves a **v1-only bridge (≤ 1.9.0)**; a **1.9.1+ bridge** uses `/api/*` and therefore
  bypasses translation entirely. Both shapes can use the same v2 backend.

The v2 path is newer and less battle-tested than v1; see Known limitations.

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `OPENCODE_PORT` / `OAT_PORT` | `4096` | Port OAT listens on (bridge must match) |
| `OAT_HOST` | `127.0.0.1` | Bind host |
| `OAT_LOG_LEVEL` | `info` | `debug` \| `info` \| `warn` \| `error` |
| `OAT_LOG_FILE` | `<state>/oat.log` | Log file (or `oat start --log-file <path>`) |
| `OAT_LAUNCH_TERMINAL` | `1` | `0` = start hidden servers instead of terminals |
| `OAT_LAUNCH_CMD` | per-OS default | Terminal template, supports `{dir}` and `{title}` |
| `OAT_ANCHOR` | `1` | Persistent hidden maintenance worker for reads (`0` disables) |
| `OPENCODE_BIN` | `opencode` | opencode executable |
| `OAT_BRIDGE_BIN` | `sesori-bridge` | Bridge executable used by `oat sesori-bridge` |
| `OAT_BRIDGE_ARGS` | `--opencode-no-auto-start --opencode-port {port}` | Args injected before your bridge args (`{port}`, `{host}`) |
| `OAT_OPENCODE_ARGS` | `--port {host_port} --hostname {host}` | Args injected by `oat opencode` when no network flag is given |
| `OAT_BACKEND_VERSION` | `auto` | Generation OAT uses (`auto` detects the installed `opencode`; `v1`/`v2` force it) |
| `OAT_V2_PASSWORD` | generated per daemon | Password OAT sets as `OPENCODE_SERVER_PASSWORD` for v2 servers |
| `OAT_V1_PASSWORD` | `OPENCODE_SERVER_PASSWORD` | Password for password-protected v1 servers (Basic auth) |
| `OAT_TRANSLATE_V2_TO_V1_BRIDGE` | `1` | Translate **v1-path** requests to v2 backends; `/api/*` always passes through (`0` disables) |
| `OAT_MAX_INSTANCES` | `32` | Safety cap on concurrently running OAT-started instances |
| `OAT_SPAWNS_PER_MINUTE` | `6` | Burst guard: max new instances started per rolling minute |
| `OAT_STATE_DIR` | per-OS | Where state/logs live |

Log/state locations: Windows `%LOCALAPPDATA%\oat`, macOS `~/Library/Application Support/oat`,
Linux `${XDG_STATE_HOME:-~/.local/state}/oat`.

## Commands

```
oat [-json]                  start (detached) if needed, then show status
oat start [-json]            start the daemon (idempotent)
oat status [-json]           show daemon status (pid, port, generation, backend count)
oat list [-json]             list discovered opencode backends (KIND, VERSION, DIRECTORY)
oat reload [-json]           re-scan for opencode backends now
oat stop [-json]             stop the daemon and its hidden servers (your terminals are left alone)
oat opencode [args...]       run the installed opencode here (v1 or v2, auto-detected)
oat install opencode [...]   install opencode v2 (auto-detected method)
oat update opencode [...]    wait for idle, update opencode, relaunch the closed TUIs
oat restart opencode [...]   restart the shared opencode service, relaunch the closed TUIs
oat sesori-bridge [args...]  run the bridge here, pointed at OAT (args pass through)
oat serve                    run the daemon in the foreground (internal)
oat version                  print version
oat help                     show help (commands, options, environment)
```

Options go before the command (`oat --port 5000 list`): `-json`/`--json`, `--port <n>`,
`--log-file <path>`, `-h`/`--help`, `-v`/`--version`. Run **`oat help`** for the full list and the
environment variables.

### `oat opencode`

Runs opencode **in the terminal you are in** (arguments pass through), ensuring the daemon is up so the
bridge connects to it. **v1** gets a free `--port`/`--hostname` injected (a plain v1 TUI exposes no port).
**v2** runs the normal TUI against opencode's shared background service; OAT discovers it from
`service.json`. The TUI is recorded so `oat update/restart opencode` can relaunch it.

```bash
cd <project>
oat opencode                 # the installed generation's TUI, here, in this folder
oat opencode -s ses_...      # any opencode args pass through
```

### `oat sesori-bridge`

Runs the bridge in the current terminal, pointed at OAT. The injected flags are a template
(`OAT_BRIDGE_ARGS`); `oat --port 5000 sesori-bridge` moves both off a busy 4096.

### `oat install | update | restart opencode`

OAT can manage the installed opencode v2. All three use the same safe sequence: wait for every session to
become idle, gracefully close the opencode TUIs, perform the operation, then relaunch the TUIs in their
original directories (same `-s <session>`), and reload OAT.

```bash
oat install opencode --check            # show the detected method and command
oat install opencode                    # fresh install (auto: npm; macOS --method brew)
oat update  opencode --list             # stable versions; installed/latest marked
oat update  opencode --check --version 2.2.6
oat update  opencode --version 2.2.6    # step to an exact version
oat update  opencode                    # latest: wait for idle, update, relaunch
oat restart opencode                    # restart the shared service + relaunch
```

- **`--list`** (alias `--list-available`) prints the stable `@opencode/cli` versions from npm and marks
  the installed and latest ones. `--list -json` prints JSON.
- **`--version <x.y.z>`** pins an exact target, so you can step through releases (for example 2.2.5 →
  2.2.6 → 2.2.7) and test between steps. `--version latest` is the default.

- **Method `auto`** matches the binary OAT uses: npm global, Homebrew core/tap, or the official
  installer. Ambiguous installs require `--method`.
- **Waiting** is indefinite by default; `--timeout <s>` bounds it, and `--force-interrupt` is the only way
  to abort an in-flight turn (that turn is lost; history is kept).
- **TUI close is graceful only.** If a TUI will not exit, the command aborts and lists it. On Windows the
  TUIs must exit because the binary is locked. `--force-close-tuis` is opt-in and can leave a terminal in
  mouse-reporting mode.
- **Relaunch is on by default**; `--no-relaunch` disables it. Sessionless TUIs are relaunched in their own
  directory (best-effort cwd discovery on Windows).
- `--backup-db` copies `opencode.db` before updating (the DB can be large).
- This manages **opencode only** — never the bridge or OAT itself.

## Migrating from opencode v1 to v2

opencode v2 **migrates opencode's shared database in place** the first time it runs (its migrations include
one that clears v1 session permissions). After that, v1 can no longer read the database, and older
sessions may not appear in v2's session list. This is opencode's behaviour, not OAT's — treat the switch as
one-way and prepare for it:

1. **Back up first:** copy `~/.local/share/opencode/opencode.db` (plus `opencode.db-wal` / `-shm`) and
   `~/.local/state/opencode` before installing or starting v2. Keep the copy until you are satisfied.
2. **One generation at a time:** do not run v1 and v2 against the same data directory. OAT targets
   whichever `opencode` is installed (`OAT_BACKEND_VERSION=auto`).
3. **If a session seems missing afterwards,** the data is still there — older v1 rows live in the
   `message` / `part` tables. Extract them read-only:

   ```sql
   SELECT datetime(m.time_created/1000,'unixepoch') AS t,
          json_extract(m.data,'$.role')  AS role,
          json_extract(p.data,'$.text')  AS text
   FROM part p JOIN message m ON p.message_id = m.id
   WHERE p.session_id = 'ses_...' AND json_extract(p.data,'$.type') = 'text'
   ORDER BY m.time_created ASC, p.time_created ASC;
   ```

   `research/recover-session.mjs` does this for one or more sessions (read-only):
   `node research/recover-session.mjs <outDir> <sessionId> [<sessionId> ...] [--tail N]`.
4. **MCP servers** are configured per project (`opencode.json` → `mcp.servers`) or globally
   (`~/.config/opencode/opencode.json`). Under OAT's per-project servers they stay isolated; put shared
   servers in the global config only deliberately.

## Known limitations

- A plain `opencode` TUI (started without `--port`/`--hostname`) exposes **no port** and is not
  routable. Use `oat opencode` (injects a port), `opencode serve`, or `opencode --port N`.
- **opencode v2 support is newer and less tested than v1.** v2 backends must be reachable with a known
  password (`OAT_V2_PASSWORD`); user-started v2 servers without it are not discoverable. The v1<->v2
  **translation** covers the endpoints the bridge uses and is intentionally partial (see
  `OAT_TRANSLATE_V2_TO_V1_BRIDGE`); v2 SSE events are passed through without per-type reshaping.
- Running **v1 and v2 against the same opencode data directory is not supported** (v2 migrates it in
  place); use one generation at a time.
- **PTY/WebSocket** proxying is implemented but only handshake-tested; no live PTY test yet.
- **`oat install/update/restart opencode` are v2-only.** They wait for idle, close TUIs gracefully, and
  relaunch them; opencode has no suspend/resume API, so an in-flight turn is only waited for or aborted
  (never paused and continued).
- Distribution today is **source + `npm link`**; the release workflow publishes `@f-steff/oat` to npm on a
  version bump merged to `main`.
- The daemon's port is **unauthenticated** and bound to loopback by default.
- OAT assumes a **single daemon**; multiple daemons are not coordinated.
- Real-opencode end-to-end tests are local/manual (they need opencode installed). Cross-OS checks run on
  Windows + Linux (Docker) locally and include a macOS CI job (no macOS Docker image exists).

## Known issues

Bugs we are aware of, with upstream links where the cause is outside OAT.

- **A prompt sent from the phone appears twice in the local opencode TUI** (the model/tool runs once).
  The Sesori Bridge reserves a user message and then re-dispatches it with the same `messageID` and
  `parts`, so opencode appends the text a second time. OAT only proxies the two calls. Tracked upstream:
  [sesori-ai/sesori_apps_monorepo#1596](https://github.com/sesori-ai/sesori_apps_monorepo/issues/1596).

## Run at login (optional)

- **Windows:** Task Scheduler → at logon → `oat start` (user context).
- **macOS:** a LaunchAgent running `oat start`.
- **Linux:** a systemd `--user` unit, or an autostart entry.

## Uninstall

```bash
oat stop
npm unlink -g oat
```

## License

MIT — see [`LICENSE`](LICENSE). © 2026 f-steff.
