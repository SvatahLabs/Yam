# Setup and capability assessment

Assessed 2026-10-04 on branch `computer-experiment` at `e5cd7c2`, in a Linux container, for the owner's request: set Yam up, find out what it can do, and identify what it needs to control a computer through MCP when access is granted and to show permissions and access control centrally. This page is the starting point the [requirements](requirements.md) answer. What was **run** is marked as such; what was **read** cites the file and line; the two are not mixed.

## Setup

| Step | Command | Result |
|---|---|---|
| Toolchain | `node --version`, `pnpm --version` | Node 22.22.0, pnpm 10.30.2, as `.nvmrc` and `packageManager` ask. |
| Install | `pnpm install --frozen-lockfile` | **Failed.** `ERR_PNPM_FETCH_403` for `@electron/node-gyp`, which the lockfile resolves to a tarball on `codeload.github.com` (pulled in by `@electron/rebuild` under Electron Forge). The container's egress policy refuses that host. |
| Install, without the app | `pnpm install --frozen-lockfile --filter '!@svatah/yam-desktop'` | 43 of 44 workspace projects installed. **The desktop app was not built, run or tested here.** |
| Build | `pnpm -r --filter '!@svatah/yam-desktop' --filter '!yam' build` | Passed. Excluding only the app is not enough: the root package's own `build` is `pnpm -r build`, which recurses into the app again. |
| Typecheck | `pnpm -r --filter '!@svatah/yam-desktop' --filter '!yam' typecheck` | Passed. |
| Lint | `pnpm lint` | Passed. |
| Test, first run | `pnpm -r --no-bail --filter … test` | 31 packages passed every test (2,888 passed, 30 skipped). Failures in `cli` (92), `mcp` (30), `sdk` (2), `surface-control` (1) and `repo-checks` (20), every one of them environmental — below. |
| Test, environment corrected | the same, with a browser directory and Xvfb | `surface-control` 201/201, `sdk` 6/6, `mcp` 77/77, `cli` 433 passed and 3 skipped, `repo-checks` 1,287 passed, 2 skipped, **10 failed**. |

**Totals with the environment corrected: 4,892 passed, 35 skipped, 10 failed.** The ten are `installers.test.ts` (nine: it loads `apps/desktop/forge.config.ts`, whose Forge plugins were not installed) and `licences.test.ts` (one: `pnpm licenses list` needs every package's index, the app's included). Both follow from the blocked install, not from the code.

The three environmental causes, and what corrected each:

1. **The browser revision.** Playwright 1.62.1 names Chromium build 1234 (Chrome 151); the image ships build 1194 (Chrome 141) under `/opt/pw-browsers`. A browser directory whose `chromium-1234` and `chromium_headless_shell-1234` entries are symbolic links to the image's binary let every browser test run; nothing failed for the version difference. Downloading the right revision was not attempted, because the image's own instructions say not to.
2. **No display.** Two `yam record --gateway human` tests open a headed browser. Under `xvfb-run` all five in that file pass.
3. **The app's dependencies.** As above; not correctable here.

A broker outlived the first runs and kept the environment of the client that started it — a later `PLAYWRIGHT_BROWSERS_PATH` had no effect until it was stopped. That is by design (one broker per machine, `packages/surface-control/src/broker.ts:104-259`), and it matters for computer control: the broker's environment and, on macOS, its *responsible process* are those of whichever client happened to start it first (design §13.3).

## What Yam does today, driven

A generic MCP SDK client started `node packages/mcp/dist/bin.js --allow-program bash` over stdio, with a private broker state directory, and called the tools. Results:

| Call | Outcome |
|---|---|
| `tools/list` | 14 tools; `surface_connect`, `surface_act` and `surface_request` annotated destructive. No project, so no `yam_*` tools — correct. |
| `surface_targets` | Eight adapters with honest readiness: `http`, `process` and (with the browser fix) `playwright` ready; `atspi` "`org.a11y.Bus` did not answer on the session bus"; `ax` "the accessibility API is macOS's; this host is linux"; `appium` and `bidi` naming the server they need. |
| `surface_connect` `process` `bash`, `act type`, `read text`, `close` | A real pty: `echo hello-from-yam` echoed and printed; session closed. |
| `surface_connect` `process` `python3` | Refused `PERMISSION_REQUIRED`: not in `--allow-program`. |
| `surface_connect` `atspi` app `gedit` | Refused `PERMISSION_REQUIRED`: not in `--allow-app`. |
| `surface_connect` `data:` URL, `file:///etc/passwd` | Refused `PERMISSION_REQUIRED`: scheme not allowed. |
| `surface_connect` `http://127.0.0.1:4199/login` (the sample app) | Connected (`playwright`, `web`); `act navigate` to `["file:///etc/passwd"]` (the array spelling) refused; `snapshot` returned nodes with references, roles, names, states and boxes; `capabilities` listed eleven of twelve flags true. |

The surface works as documented, and the launch policy holds at the MCP edge. The rest of this page is about what is not there.

## What Yam cannot do yet: control the computer

Read from the adapters (`packages/adapter-{ax,uia,atspi,process,playwright}`), and confirmed by searching the whole repository:

- **No operation takes a screen coordinate.** `act` takes a reference; `ActArgs` has no point; the catalogue has no pointer or keyboard operation that is not tied to an element (`packages/contract/src/catalogue.ts`). The user guide says so: "There are still no pixel actions" (`docs/guides/use-the-app.md:111`).
- **Coordinates exist only inside two bridges, as a fallback.** macOS clicks the centre of an element's box through System Events `click at` when the element offers no `AXPress` (`packages/adapter-ax/src/bridge.ts:1188-1191`, reached from `surface.ts:1186`); Windows does the same with `SetCursorPos` and `mouse_event` (`packages/adapter-uia/src/bridge.ts:602-620`). Neither can be aimed by a caller. Linux synthesises no pointer input at all.
- **Keys go to whatever has focus.** `press` and `type` reach System Events `keystroke`/`keyCode` on macOS, `SendKeys` on Windows, `generateKeyboardEvent` on Linux and the pty's input on a terminal. None checks which application has focus; the macOS adapter activates its target first and then types into the frontmost application (`packages/adapter-ax/src/surface.ts:879-891`).
- **No clipboard, no wheel, no desktop drag, no hover on the desktop, no window move, minimise or maximise, no list of running applications or windows.** A search for `CGEvent`, `SendInput`, `XTest`, `uinput`, `xdotool`, `pbcopy`, `Set-Clipboard`, `xclip` and `wl-copy` finds nothing.
- **Screenshots are whole-screen and unmasked on the desktop.** `screencapture -x` with no region on macOS (`packages/adapter-ax/src/surface.ts:1349-1357`), `CopyFromScreen` of the primary screen on Windows, nothing on Linux; the `mask` argument that hides secret fields is honoured by the web adapters and ignored by both desktop adapters. A Windows capture failure is swallowed (`packages/adapter-uia/src/bridge.ts:946`).
- **The bridges are one process per call** — `osascript`, `powershell.exe`, `python3` — which is right for reading a tree and too slow and too stateless for a stream of input events that must release what they pressed.
- **The pieces to build on exist.** A point already resolves to an element inside the flow resolver through the `coords` candidate (`packages/adapter-ax/src/locate.ts:129-146`, `packages/adapter-uia/src/locate.ts:103-114`, `document.elementFromPoint` in the web adapters) — it is just not an operation. Window resize is read back and refused when it did not take (audit `D2`). macOS TCC checks, prompts and the *responsible program* are already worked out (`packages/adapter-ax/src/grant.ts`, `yam surface grant`, audit `D6`).

A spike in this container answered the first platform question: XTEST input from a long-lived Python `ctypes` helper landed on the exact pixel in a headed Chromium under Xvfb, typed exactly, and released a held modifier on request. [The spike](spikes/x11-xtest.md) has the code, the numbers and the one surprise.

## Access control today

Every mechanism, where it is enforced, and what is missing.

| Mechanism | Where | What it covers | What it does not |
|---|---|---|---|
| Launch policy: `--allow-program`, `--allow-app`, `--allow-file-urls`, `--allow-upload` | `packages/mcp/src/server.ts:100-272`, parsed at `:1473-1487` | `surface_connect` (programs, apps, URL schemes, loopback attach) and `surface_act` (`navigate` URLs, `upload`) **over MCP only** | The broker (`dispatcher.ts:209-350`), the CLI, the service, the SDK, and any process that reads `broker.json`. Arguments and environment of an allowed program. `evaluate`, which runs script in a page ungated, contrary to `SF-15`. |
| Holder names | MCP `agentHolder` (`server.ts:88-98`); CLI `--holder`; desktop `"Yam desktop"`; broker default `"this client"` | Who a hold is attributed to; an MCP tool cannot name another holder or `force` | Any other client can send any holder string, including `--holder "Yam desktop" --force` from a shell an agent was given. |
| Broker authentication | One bearer token in `broker.json`, owner-only (`broker.ts:64-73`); compared with `!==` (`server.ts:168`) | That the caller is this user's process | Which client it is. The same `!==` comparison is in the MCP transport (`http.ts:214`) and the service (`server.ts:106`). |
| Holds and leases | `coordination.ts` | One mutation per session; explicit take, release and force | Two sessions on one target (they are keyed per session, defect 16). Reads, `close` and other principals' sessions: any client may act on, read or capture a session nobody holds. Holds never expire; the 30-minute session TTL has no caller (`sessions.ts:113`). |
| Connected agents | `clients.ts`: heartbeat files | That an MCP process is alive | The client's own name over HTTP, its protocol, and what it `holds` — never written — so the "driving" label cannot appear. |
| Profiles | `--profile` | A label in the client record | Any filtering of tools, although the surface-first design and `T11` describe profiles. |
| Redaction | `redaction.ts`; password fields (`packages/schema/src/surface.ts:290-299`) | Results, events, trajectories; web password fields | Windows and Linux password fields are not recognised; desktop screenshots are unmasked. |
| Audit | Broker events in memory; trajectories with an intent and a project; run `audit.jsonl` | Runs, and agent explorations that declared an intent | Anything that survives the broker, reads, agents without an intent. MCP `yam_run` and the desktop's runs are recorded as a local CLI user. |
| Consent | The project-trust dialog in the app (`apps/desktop/src/main/index.ts:389-434`) | Running a project's code | Anything an agent does. There is no ask, no approval, no emergency stop, no expiry of anything an agent was allowed. Trust itself can be bypassed through an agent configuration's environment (defect 12). |
| In the app | Settings is a read-only table of project configuration (`packages/screens/src/screens/secondary.ts:471-536`); the Session screen shows who holds a target | — | Permissions, grants, agents (the model's `clients` list is drawn only by the cockpit), OS permission state (only `yam surface doctor` and `yam surface grant` know it), a stop. The design promised Settings would hold "connections, permissions, adapters, agent setup, evidence retention" (`docs/spec/surface-first/design.md:107`). |

**The pattern.** Yam's access control is real where it was built — at the MCP edge, for launching — and absent everywhere else: not in the broker every client shares, not tied to identity, not persistent, not visible, not revocable. Computer control would multiply what an agent can do by every application on the screen; it cannot be added on that foundation. That is why the [tasks](tasks.md) build the decision point, the identity and the views before the first pointer moves.

## Defects found on the way

Found while assessing (1–10) and by the [review](review.md) (11–16, each checked against the code before it was listed). The ones that are access holes close in wave 1a or 1b; the others are outside this specification and are proposed as separate changes.

| # | Defect | Evidence | Where it goes |
|---|---|---|---|
| 1 | A failed connect leaves a session listed `ready` and its browser running, and the failure names no session id, so the caller cannot close it. | **Run:** two connects failed (`ERR_TUNNEL_CONNECTION_FAILED`, a 404); `surface_sessions` then listed both as `ready` and two headless Chromium profiles stayed alive. **Read:** `ctx.sessions.create` runs before `surface.open` and the first navigation (`dispatcher.ts:294`, `:307`, `:328`) and the `catch` returns without closing it (`:348`). | Separate change. |
| 2 | The broker's screenshot route writes wherever the caller says. | `dispatchScreenshot` passes `input.path` to the adapter (`dispatcher.ts:1018`); the MCP tool stopped doing this, the route did not. | CA-F10. |
| 3 | Bearer tokens are compared with `!==`. | Broker `server.ts:168`, MCP `http.ts:214`, service `server.ts:106`. | CA-F10. |
| 4 | `evaluate` runs page script ungated. | No capability or form gates it (`packages/schema/src/action-forms.ts`); `SF-15` requires script execution to be capability-gated. | CA-F04 (`web.script`). |
| 5 | Session TTL and hold limits are never enforced. | `expireSessions` is defined (`sessions.ts:113`) and never called. | CA-F05. |
| 6 | `--profile` filters nothing. | Recorded in the client file only (`server.ts:1452`). | CC-14 (CA-K06). |
| 7 | On Linux, `press` types a key's name. | `generateKeyboardEvent(0, text, KEY_STRING)` with the key name as text (`packages/adapter-atspi/src/bridge.ts:530-534`), so `Enter` would type the word. Read, not run: no accessibility bus here. | Separate change. |
| 8 | Launching a desktop application on Windows or Linux blocks the event loop and may kill the application after 30 s. | The lifecycle runner uses `spawnSync` with a 30 s timeout (`packages/surface/src/lifecycle.ts:88-101`); the desktop conformance script launches asynchronously instead, so nothing exercises this path. Read, not run. | Separate change. |
| 9 | On macOS, the right-click fallback is a left click, and on macOS and Windows a double click is two separate presses. | `packages/adapter-ax/src/surface.ts:773-792`; `packages/adapter-uia/src/surface.ts:513-519`. | Separate change; CC-03 requires OS-native multi-clicks for the new path. |
| 10 | Comments disagree with the code or with each other: the UIA adapter's comment says `drag` is true and the value is false; the AX adapter's says switching windows is `AXRaise` and it only activates; the AT-SPI source header and the generated support matrix still say *unvalidated*, although commit `6e91b56` deliberately marked the AT-SPI README validated after its CI leg ran. | `packages/adapter-uia/src/surface.ts:92-94`, `packages/adapter-ax/src/surface.ts:110-111`, `packages/adapter-atspi/src/surface.ts:12`, `docs/reference/generated/support-matrix.md:25`. | Separate change. |
| 11 | HTTP MCP clients disappear from the connected list after 30 s. | The HTTP transport writes a client record once when a session initialises (`packages/mcp/src/http.ts:285`) and never refreshes it; readers drop records older than 30 s (`packages/surface-control/src/clients.ts`). Stdio refreshes every 10 s. | CA-F10. |
| 12 | An agent configuration can make the MCP server run a cloned repository's code. | The server loads projects with `honourCi: false`, but `projectTrust` honours `YAM_TRUST_PROJECT=1` regardless (`packages/cli/src/trust.ts:136-139`), and an MCP configuration's `env` can set it. | CA-F10. |
| 13 | The service's token reaches shells. | `yam ui --tmux` sets `YAM_SERVICE_TOKEN` in the tmux session's environment and every pane's (`packages/cli/src/commands/workspace.ts:128-130`); the app writes its lock file with no mode (`apps/desktop/src/main/service.ts:87-90`). | CA-F10. |
| 14 | The service checks neither `Origin` nor `Host`. | The token check is the only gate (`packages/service/src/server.ts:100-114`); the MCP transport checks both. A plain origin rule would also refuse the app, whose `file://` renderer sends `Origin: null`. | CA-F03. |
| 15 | Four more rules exist only in the MCP server: a second session on a held target, the shell-only environment for programs an agent starts, `act screenshot` writing to `args.path`, and closing a session someone else holds. | `packages/mcp/src/server.ts:938-952`, `:959`, `:1027`, `:1144-1153`; the broker's `dispatchAct` and `dispatchClose` check none of them (`dispatcher.ts:407`, `:748-771`), and every adapter writes `act screenshot` where `args.path` says (`packages/adapter-playwright/src/surface.ts:1380-1383`). | CA-F04, CA-F10. |
| 16 | Holds and leases are per session, not per target. | They are keyed `${session}:target` (`dispatcher.ts:107`, `:158`, `:837`); `targetId` is stored and read only by MCP's connect check. Two sessions on one application can mutate it at once. | CA-F05. |
