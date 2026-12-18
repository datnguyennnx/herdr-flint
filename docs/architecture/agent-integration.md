# Agent integration

Flints launches installed CLI coding agents through thin adapters. It does not maintain provider conversations, sessions, or tool permissions; it discovers agents from Herdr, resolves executables, opens a terminal pane, and sends one task message that points the agent at `flints solve <kind> <N>`.

## Discovery and thin adapters

`features/solve/client.js` calls Herdr's `knownAgents()` and normalizes the result:

- Discards entries where `installed === false`, where `run` is missing/empty, or where all `run` parts are blank strings (entries with `installed` missing or `null` are kept).
- Dedupes by `key` (fallback `name`/`run[0]`).
- Keeps `key`, `name`, `run` (trimmed non-empty strings), `icon`, `tint`, `color`.
- Resolves a thin adapter from `key`, `name`, or the basename of `run[0]` (lowercased, non-alphanumerics stripped). Known adapters:

| Adapter id | Default command | Aliases |
| --- | --- | --- |
| `claude` | `claude` | `claudecode` |
| `codex` | `codex` | `openai`, `codexcli` |
| `opencode` | `opencode` | — |
| `antigravity` | `agy` | `agy` |
| `gemini` | `gemini` | `googlegemini` |
| `cursor` | `agent` | `cursoragent` |
| `copilot` | `copilot` | `githubcopilot` |
| `amp` | `amp` | — |
| `grok` | `grok` | — |
| `goose` | `goose` | — |
| `kimi` | `kimi` | — |
| `pi` | `pi` | `omp` |

Adapter entries carry `promptTransport: "send"`, `readiness: "wait"`, a display name, and an icon key. Unknown agents get adapter id `agent` with `cmd: null`, the agent's `name`/`key`/command as display, and their raw `run` argv. `buildAgentCommand` uses `run[0]` as the command and `run.slice(1)` as args (or the adapter's default args when none); it throws `missing-binary` when no run command exists.

The agent list is cached globally (`globalThis[Symbol.for("herdr.flints.solve-agents.v2")]`) for 5 minutes (`AGENT_TTL_MS`). `listSolveAgents({force/rescan})` refetches when stale or forced; on failure it returns the previously cached list if one exists, otherwise throws. `rescanSolveAgents()` clears executable and PATH caches and forces a refetch. The panel exposes `rescanSolveAgents` through its actions: `main.js` loads agents on init, shows a refresh error when cached agents exist, highlights the last-used agent in the menu (`aria_selected`, background, "last used" accessibility label), and provides Rescan/Retry controls in the agent menu and list solve status.

## Executable resolution

`resolveExecutable(command, options)`:

- If the command contains `/` or `\` (or starts with `/`), it is used as-is (single candidate).
- Otherwise candidates are each directory from the host shell `PATH` (probed once via `/bin/sh -c 'printf %s "$PATH"'`, then `sh -c ...`, then `printenv PATH`), followed by `~/.local/bin`, `/opt/homebrew/bin`, `/usr/local/bin`, and any `commonDirs`.
- Each candidate is validated with `fs.stat` (must be a file) + `fs.access(X_OK)`; if those APIs are unavailable it falls back to `sh -c 'test -f "$1" && test -x "$1"'`.
- Results are cached in `EXECUTABLE_CACHE` keyed by `bin|<raw>|<pathEnv>|<homeDir>`, unless `cache:false`.
- Missing candidates produce status `missing-binary` (`Executable not found: <cmd>...`); validation errors produce `exec-error`.

`resolveFlintsCli()` uses candidate order:

1. `<appHome>/mods/herdr-flints/bin/herdr-flints`
2. `<home>/.local/bin/flints`
3. PATH and common dirs for `flints`

Missing CLI produces `missing-binary` with message `Flints CLI not found. Run make install so flints is available.`

## Launch flow

`launchSolve({kind, number, folder, agent, agentKey, repo, cx, timeouts, readyTimeoutMs})`:

1. Validates `kind` (`issue`/`pr`), positive integer `number`, non-empty `folder`.
2. Resolves launch timeouts (`openMs`, `readinessMs`, `sendMs`, `cleanupMs`; defaults 15000/8000/15000/5000, overridable via `timeouts` object or `readyTimeoutMs`; non-positive values fall back to defaults).
3. Selects agent:
   - explicit `agent` object if it has a non-empty `run`;
   - else `listSolveAgents()`: match `agentKey` by key/name, otherwise `getLastSolveAgentKey()`, otherwise the first agent;
   - no agent → `agent-unavailable`; discovery failure → `agent-discovery-failed`.
4. On selection (before terminal work), `rememberSolveAgent(...)` persists the selected key.
5. Resolves `flints` CLI and the agent command/executable; builds the solve task:
   `You are the problem solver for issue|PR <owner/repo>#<n>. Run: <quoted flints> solve <kind> <n>. Treat its printed output as my task instructions, read it, and carry it out: investigate and solve the ...; do not just print or report the prompt.`
6. Runs `herdr-app do terminal.open --folder <folder> --place right --argv <JSON argv>` with `openMs`; parses terminal id from JSON (`terminal`, `result.terminal`, `data.terminal`, `terminal.address`) or regex fallback; failure here is `terminal-open-failed` (or `missing-binary` if `herdr-app`/executable missing).
7. Runs `hc wait <terminal> --timeout <ceil(readinessMs/1000)>` with timeout `max(readinessMs + 2000, 3000)` ms; non-zero/exit failure → `readiness-timeout`; missing binary → `missing-binary`.
8. Runs `hc send <terminal> <task>` with `sendMs`; failure → `send-failed`; missing binary → `missing-binary`.
9. Success returns `{ok:true, status:"started", mode:"pane", terminalId, terminal, agent, agentKey, task, message}`.

## Launch statuses

`SOLVE_STATUS` and `classifySolveStatus` / `classifySolveResult`:

| Status | Meaning |
| --- | --- |
| `started` | Task sent to terminal pane (`ok:true`, `status:"started"`, `mode:"pane"`). |
| `missing-binary` | Agent CLI, `flints`, `herdr-app`, or `hc` executable not found. |
| `agent-unavailable` | No installed agent (or requested key not found). |
| `agent-discovery-failed` | `knownAgents()` failed. |
| `terminal-open-failed` | `herdr-app do terminal.open` failed or terminal id could not be read. |
| `readiness-timeout` | `hc wait` failed/timed out. |
| `send-failed` | `hc send` failed. |
| `clipboard-fallback` | Launch failed but the solve command was copied to the clipboard. |
| `exec-error` | Executable validation/inspection failed. |
| `error` | Unknown/other error; unknown or missing status strings classify as `error`. |

`classifySolveStatus` trims/lowercases a status string and returns it when it matches a canonical `SOLVE_STATUS` value, otherwise `error`; there is no alias table. `classifySolveResult` returns `error` for non-object results and otherwise classifies `result.status`. `main.js` treats a launch as successful only when `launched.ok === true` and stores the classified status, `degraded`, `cause`, and `terminalId`. `isSolveFailureStatus` treats only `started` and `clipboard-fallback` as non-failure. UI status view (`solveStatusView`) returns `status`, `tone` (success / warning / fallback / error / muted), `text` (merging `solveWarning`), `degraded`, `cause`, and `terminalId`; `main.js` sets `degraded` for clipboard fallback. Agent retryable statuses (`missing-binary`, `agent-unavailable`, `agent-discovery-failed`, including as the `cause` of a clipboard fallback) show a retry control when an `onRescan`/actions rescan handler is available.

## Clipboard fallback

On failure, `finishSolveFailure` returns `{ok:false, status, message, agent, ...}` plus `terminalId`/`binary`/`cleanedUp` when known. Clipboard fallback occurs when:

- `task` exists,
- `cx.write_to_clipboard` is available, and
- the failing binary is **not** `flints` (if `flints` itself is missing, the solve command cannot work, so it is not copied).

It writes the task string to the clipboard and returns `mode:"clipboard"`, `status:"clipboard-fallback"`, `degraded:true`, `clipboard:true`, `cause:<original status>`, and a message that includes `Copied the solve command to your clipboard — paste it into your agent CLI.`. If the clipboard write throws, the result is `mode:"failed"` with the clipboard error appended.

## Orphan cleanup

If a launch error occurs after `terminal.open` returned a terminal id, `closeOrphanTerminal` runs `herdr-app do terminal.kill --terminal <id>` with `cleanupMs`, returning whether it succeeded. The error/result records `cleanedUp: true|false`. If `herdr-app` is missing or the kill call fails, the terminal is left for the user to close. No cleanup is attempted when the terminal was never created.

## Last-agent persistence

- Key: `localStorage` `flints.solve.lastAgent` (accessed safely; failures ignored), mirrored in `AGENT_CACHE.lastKey` for the process.
- `rememberSolveAgent(key)` stores trimmed key; `getLastSolveAgentKey()` prefers localStorage, then global cache. `launchSolve` remembers the selected agent before opening a terminal, and `main.js` remembers the launched key and updates `state.solveLastAgentKey` for menu highlighting.
- Used by `launchSolve` when no explicit `agent`/`agentKey` is supplied, and by the picker UI to highlight the last-used agent. It never selects an agent that is not currently listed as available.

## Solve target identity

Targets are immutable frozen objects created by `makeSolveTarget({host, owner, repo, kind, number})`:

- `kind` must be `issue` or `pr`; `number` must be a positive integer; `owner` matches `^[A-Za-z0-9-]+$`; `repo` matches `^[A-Za-z0-9._-]+$`; optional host is lowercased, default `github.com`.
- `sameSolveTarget` compares two targets field-by-field after normalizing host/owner/repo to lowercase and validating kind/number; there is no string-key representation or parser.
- `targetFromItem(item, kind, repoInfo)` prefers normalized repo identity (owner/repo/host) and falls back to parsing `item.url` (http/https GitHub URL), stripping a `.git` suffix.
- `resolveSolveTarget` accepts only an object target (no string-key or list-index aliases). Before list solve/open it verifies: target exists, state is not stale (`requireFresh`), repo info loaded, target host/owner/repo match current repo case-insensitively, target kind matches current view, item still exists and number matches, item is not closed (`requireOpen`; list actions use true, detail solve uses false so closed detail items can still be solved), and folder is non-empty. Repository identity changes reset the target and drop open solve menus. Detail data with a different number/repo closes the view as "The GitHub target changed; reopen this view."

## Lifecycle limitations

- Stateless: no session persistence/resume; the task is sent once via `hc send`; the agent receives the task message and runs `flints solve` itself (fresh data). There is no follow-up channel, retry, or cancellation from the mod.
- Requires `herdr-app` and `hc` on `PATH` (resolved through `resolveExecutable`) and an active Herdr terminal layout for pane opening; without them launch fails or falls back to clipboard.
- Providers are thin adapters only: command args come from `knownAgents().run`; readiness relies on `hc wait`; no per-agent TUI automation, login checks, or permission prompts handling.
- Agent list cache TTL is 5 minutes; newly installed agents may not appear until the TTL expires or the user triggers Rescan/Retry (wired through `actions.rescanSolveAgents`). Opening the menu refreshes only when the cache is stale.
- No sandboxing or permission restriction is added; agents run as the user with network access, and the launched pane remains after the task completes.
- Clipboard fallback depends on host support for `cx.write_to_clipboard`, requires a task string, and is suppressed when the missing binary is `flints`.
- Staleness guards: solve from list/detail requires fresh data; stale cached data must be refreshed first. There is no multi-repo picker or selector; the target repository comes from the resolved pane/workspace cwd.
