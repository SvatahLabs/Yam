# Yam computer control and access — design

Status: proposed, revised after review. Implements [requirements](requirements.md); starts from the [assessment](assessment.md); the [review](review.md) records what changed and why. Interfaces below are targets unless labelled *existing*. File references are to `e5cd7c2`. The words *permission*, *OS permission*, *capability*, *principal*, *person channel* and *person view* are used as [the requirements](requirements.md) define them.

## 1. Four rules, before any mechanism

1. **The broker decides.** Every surface and access operation reaches one decision point inside `@svatah/yam-surface-control` before it reaches an adapter or a driver, and project operations that run elsewhere ask it. A transport may ask the same question earlier to answer faster; it is never the only place it is asked.
2. **The person is proven, never assumed.** A connection is the person only on a person channel. Everything Yam cannot attribute is *unattributed*, and unattributed is never the person.
3. **The person's view is the authority.** What an agent may do is what the Access screen says it may do. Anything that raises it — a grant, an approval, a resume, a confirmation, a share — comes from a person channel and is shown and logged.
4. **Nothing runs unseen.** The screen, the pointer, the keyboard and the clipboard are used only while a person view is live, unless a person said in advance that this display runs unattended, and for how long.

Today none of the four holds. The only policy is four command-line flags checked inside `packages/mcp/src/server.ts` (`launchRefusal`, lines 216–272); the broker's `dispatchConnect` (`packages/surface-control/src/dispatcher.ts:209`) launches whatever it is asked, and the command line, the service, the SDK and any process that reads `broker.json` reach it without the flags. The assessment's [access inventory](assessment.md#access-control-today) has the full list.

## 2. Architecture

```mermaid
flowchart TB
  subgraph Clients
    MCP["MCP server (stdio, HTTP)<br/>agents"]
    CLI["yam CLI<br/>proven person, agent, or unattributed"]
    SVC["Local service<br/>app (person channel) · cockpit · SDK"]
  end
  subgraph Broker["Broker (one per user, @svatah/yam-surface-control)"]
    HELLO["Handshake<br/>verification · attribution"]
    PDP["Decision point<br/>catalogue · grants · exclusions · attendance · stop"]
    ASK["Request queue"]
    STOP["Stop state<br/>written by every trigger"]
    DISP["Dispatcher<br/>refs · forms · capability · lease by target"]
    AUD["Audit log<br/>hash-chained, head kept apart"]
    BUS["Event stream<br/>person channels only"]
  end
  subgraph Targets
    ADP["Adapters<br/>playwright · bidi · appium · ax · uia · atspi · http · process"]
    DSP["display adapter"]
    DRV["Driver helper<br/>x11 · macos · windows · portal"]
  end
  REG[("Per-user broker registry<br/>and helper registry")]
  MCP --> HELLO
  CLI --> HELLO
  SVC --> HELLO
  HELLO --> PDP
  PDP -->|allow| DISP
  PDP -->|ask| ASK
  ASK -->|approved| DISP
  STOP --> PDP
  DISP --> ADP
  DISP --> DSP --> DRV
  PDP --> AUD
  DISP --> AUD
  ASK --> BUS
  STOP --> BUS
  BUS --> SVC
  CLI -. "yam stop: writes stop, signals helpers" .-> REG
  REG -.-> DRV
```

New code lives where the boundaries already allow it, and two boundaries move first:

| Piece | Package | Notes |
|---|---|---|
| Permission catalogue; principal, grant and request schemas; `ACCESS_OPERATIONS`; the `computer` tool map; exclusion and sensitive tables | `@svatah/yam-contract` | A list **beside** `OPERATIONS`, not in it: `OPERATIONS` is held to fourteen `surface_*` tools by `catalogue.test.ts`, `transport-parity.test.ts:22`, the `yam surface` lookup (`packages/cli/src/commands/surface-control.ts:117`, `:472`) and `surfaceRoutes`, and `catalogueFingerprint` reads `op.mcp.toolName` unconditionally (`catalogue.ts:861-876`). The fingerprint covers both lists. `PATCH` joins `service.method`. |
| Handshake, decision point, policy store, request queue, stop, audit, broker event stream, broker registry | `@svatah/yam-surface-control` | The broker is the one process every client reaches. |
| `display` adapter: frames, scaling, masking, PNG codec, batch runner, guard data, platform helpers and their bridges | new `@svatah/yam-adapter-display` | Registered by name in `registerAllAdapters` and probed by `probes.ts`; added to HLD §12's layout and `layout.test.ts`'s count. Helpers live in `src/drivers/*` behind one injectable interface, so everything above a helper is testable with recorded answers — the arrangement `adapter-ax` and `adapter-uia` already use. |
| Optional `input`, frame-carrying `screenshot` and launched-process reporting on `AgentSurface`; an `AbortSignal` on `act`, `snapshot`, `read` and `check` | `@svatah/yam-surface` | Today only `pick` and `observe` take a signal (`packages/surface/src/surface.ts:78`, `:85`); stop and cancellation need it everywhere an agent can wait. |
| Access screen state and actions | `@svatah/yam-screens` | Both renderers draw one model (`TV-01`). |
| `yam access`, `yam stop` | `@svatah/yam` (CLI) | Generated from `ACCESS_OPERATIONS` like `yam surface` from `OPERATIONS`. |
| Agent and broker data the service shows | the CLI-injected `ServiceApi` (`packages/service/src/api.ts`) | The service may not import `surface-control` once that package is on the boundary list — `SERVICE_MAY_NOT_IMPORT` is every listed package except `schema` and `service` (`eslint.config.js:156`) — so `GET /agents/clients` (today a direct `readClients` import, `packages/service/src/server.ts:34`) and the broker event subscription move behind the injected API first, as the surface routes already are (`packages/cli/src/surface-routes.ts:4`). |
| Tray, global stop chord, residency, overlay window, notifications, the app's person secret | `apps/desktop` main process | No change to the frozen preload bridge's shape (`apps/desktop/test/security.test.ts:116-149`). |

Boundary changes, in this order: move the service's two direct uses behind `ServiceApi`; then add `contract`, `surface-control` and `mcp` to `ALL_PACKAGES`; then add `adapter-display` with the adapters' constraints. Two rules are added because nothing enforces them today: adapters may not import the service, and `surface-control` and `adapter-display` join `MODEL_FREE_CONSUMERS` (`eslint.config.js:104`), which is what makes CC-19 a check rather than a sentence.

## 3. Principals

### 3.1 Three kinds

```ts
interface Principal {
  id: string;                 // "p_…", one per connection, unguessable
  kind: "person" | "agent" | "unattributed";
  channel?: "app" | "terminal";            // for a person: which person channel proved it
  label: string;              // "Claude Code (MCP) · ~/proj", "You (Yam)", "An unnamed program · command line · pid 4121" (W4-108)
  transport: "stdio" | "http" | "cli" | "service";
  client?: { name: string; version?: string };   // declared; a label, never trusted
  process?: {
    pid: number;
    executable: string;       // read from the OS
    parent: number;           // read from the OS
    session?: number;         // POSIX session id
    verified: boolean;        // the broker confirmed this pid owns the connecting socket
  };
  host?: { pid: number; executable: string; signer?: string };  // for an agent: the program that started its server
  agent?: string;             // a paired agent record (PA-16)
  attributedFrom?: string;    // why an unattributed-looking client is this agent
}
```

### 3.2 The handshake and verification

Today every client sends the one bearer token from `broker.json` and a free `holder` string per call (`dispatcher.ts:87`, `:108`). That token stays: it is what proves a caller is this user's process at all. On top of it:

1. A client calls `POST /hello` with `{kind, transport, client, pid}` and gets a connection token bound to that pid. Every `/op` carries both.
2. The broker verifies, **on every new TCP connection** rather than once, that the declared pid owns the connecting socket — on Linux by matching the peer's port to a socket inode in `/proc/net/tcp` and the inode to `/proc/<pid>/fd`; on macOS with `/usr/sbin/lsof -nP -iTCP@127.0.0.1:<port> -Fp`; on Windows with `netstat -ano`, proven only by a row naming the pid and refused only by a row naming another (CA-F12). A connection token used from another process fails this. The parent, executable, session, process group, controlling terminal and where standard input and output point are read from the OS, never taken from the declaration: on Linux from `/proc/<pid>/stat`, `exe` and `fd`; on macOS from the kernel through one long-lived helper (`libproc`'s `proc_pidinfo`, `proc_pidpath` and `proc_pidfdinfo`, `getsid(2)`, `KERN_PROCARGS2`), because `ps` reports `argv[0]` as the command and 0 as every session. The helper runs on the developer tools' `python3`; on a Mac without them (W4-10, the owner, 2026-10-25) the same facts come from `ps` and `lsof`: the controlling terminal's device, name and foreground group from `ps -o tdev,tty,tpgid`, the session as its leader on that terminal (the one process there whose state has `s`, since a terminal is one session's), the executable as the first program text `lsof` lists, and standard input and output as `lsof` names them, the terminal when they are the controlling terminal's own path. A process with no terminal, or a terminal no leader is found on, has session 0 and no terminal, and `lsof` not answering is said; on Windows from `Win32_Process` (parent, executable path, creation time). macOS does not let one process read another's environment, even of the same user, so `YAM_PRINCIPAL` is never read there. A fact the table cannot read is said, and the person check refuses on it.
3. A connection that cannot be verified is `verified: false`. It may be an agent or unattributed; it is never a person. A process verified and then gone before it could be read is refused at `POST /hello`, and a connection with no process behind it is accepted on no TCP connection.

**Leaving** (W3B-42). An MCP server says goodbye (`POST /goodbye`) as its agent goes: over stdio when its standard input ends — how a host ends it, and what a host that dies leaves it — or a signal ends it, waiting a few seconds at most; over HTTP when the MCP session closes. A server that cannot — killed, or held by a broker that did not answer — is found gone by its pid and start time (§3.4's liveness), when a connection it used closes, at the broker's thirty-second sweep, or at the first introduction that reads it. Either way, once, the agent has disconnected: `agent.left` is logged and broadcast, what it held until it disconnected ends, its running batches are cancelled and its display sessions closed, so their helpers let go (§8).

### 3.3 Person channels

**The app.** At launch the app's main process creates a random per-launch secret and hands it to the service it spawns over an inherited pipe — not an argument, not the environment, not a file. The main process adds it as a header to the renderer's requests to the service (`session.webRequest.onBeforeSendHeaders`), so the renderer's code never holds it and the bridge's shape does not change. The service forwards the app's operations to the broker as the person, channel `app`. The service's ordinary token — the one in its lock file and the SDK's environment — is not a person credential.

**A terminal that proves itself.** The CLI, the cockpit and `yam access watch` are the person, channel `terminal`, only when all of these hold:

- the process is verified;
- standard input and output are a terminal, the process has a controlling terminal and is in its foreground process group;
- no attribution matches (§3.4);
- the broker is not among its ancestors;
- no agent holds `input.keyboard` on the application that hosts the terminal.

Standard input and output are judged by where descriptors 0 and 1 point — on macOS, that each is the controlling terminal's own device, so `/dev/null` (a character device too) and a pipe are not — never by "has a controlling terminal". The app is judged by its executable's real path and the build beside it (an app bundle's `app.asar`, or a checkout whose `apps/desktop` is Yam's), never by a name the process gives itself.

**On Windows** a terminal proves itself by what Windows says of its console (CA-D03), in place of the second condition above:

- it runs in Yam's own Windows session, never the services' (session 0);
- it has a console with a window a person sees, or a pseudo console (Windows Terminal's), and its standard input and output are both that console;
- the console is shared with nothing but the processes it descends from and the ones it started, read from the same snapshot of the process table (W5-46): Windows' "in the foreground of its terminal", so an agent's background process on that console is refused;
- the console's shell was started by the desktop, Explorer or Windows Terminal, so a console an agent opened from its shell tool has the agent above it and is refused.

A reader compiled by Windows PowerShell 5.1's `Add-Type` reads these once per check: it attaches to the console (`AttachConsole`), lists the processes on it, and reads the process's standard handles from its parameters block. A process Yam may not open (another user's, or one run as administrator) cannot prove itself, and neither can a console the reader could not read (W1A-01). The app proves itself there too: the broker verifies the app's service with `netstat` and reads its parent from `Win32_Process` (owner's decision, 2026-10-05, on the wave 1a assessment's W1A-04). Until p4 runs both in the Windows guest, they are tested against each command's documented output and the reader's against fakes. A terminal that fails any check runs as unattributed, and `yam access` says which check failed.

### 3.4 Attribution

A connection belongs to an agent when any of these match, checked in order:

1. it carries `YAM_PRINCIPAL`, which every program Yam starts for an agent receives, set **after** any environment the agent supplied so the agent cannot overwrite it. The variable **can only agree or lower**: it names the agent when a rule below places the process with that agent, and otherwise makes it *an agent Yam cannot confirm* — never a person, with none of the named agent's grants, sessions or holds. On Linux any process of the user can read another's `/proc/<pid>/environ`, so the variable alone proves nothing (owner's decision, 2026-10-05, on the wave 1a assessment's W1A-06). macOS does not expose another process's environment at all, so there this rule never fires;
2. one of its verified ancestors is a program the broker launched for that agent — recorded under the agent's id even when the connect came from a command line attributed to it, and recorded as the adapter starts it, before the broker reads another request;
3. one of its verified ancestors is the **host** of a connected agent — the program that started that agent's MCP server, read from the OS when the server handshakes. That covers the host's own shell tool (Claude Code's or Cursor's Bash), which runs beside the MCP server rather than under it. When the host leads the process group the person's shell made for it — a job of its own, not its parent's — a process in that group is the host's too, even after it has left the host's tree: a double fork leaves its parent, not its job. A host that runs several live agents — an IDE that started two Yam MCP servers — lends its subtree and its job to none of them (W4-101), since the processes cannot say which one its shell tool acts for: a process there is *an agent Yam cannot confirm*, one identity for that host, so one program's consecutive calls are one agent's and the sessions it opens are its own. It holds none of those agents' own grants, sessions or holds — a grant to every agent is its too — and a refusal of its call names the agents and says why. One server's second identity (an HTTP server's next session) is no second agent. This was the first agent the broker met and found live, so one program's calls went to different agents;
4. its POSIX session's leader is the agent's by rules 2–3, or was seen inside the agent's tree, **while that leader lives** — a remembered session ends with its leader, so a pid reused as another session's leader is nobody's. This survives a parent exiting. The person's own terminal session never qualifies: its leader is the person's shell.

**Liveness** (W3B-42, W4-77). An agent is live while its MCP server runs: the same pid with the same start time, read from the OS, so a reused pid is not mistaken for it, and not a zombie — a server that has exited and that its host has not yet reaped keeps its pid and start time, and counts as gone (`Z` or `X` in `/proc/<pid>/stat`; `Z` in `ps`'s state, or no answer from `libproc`, on macOS). An agent that is not live lends nothing under rules 2–4 and has left (§3.2, *Leaving*). The broker reads it at its thirty-second sweep, at any introduction whose chain it reads, and — the owner's answer to W4-77, (a), 2026-10-30 — when a TCP connection that carried the agent's token closes: a server killed with SIGKILL says no goodbye, but the kernel closes its sockets as it dies. A server still running at the close is read once more a quarter of a second later, since the sockets close a moment before the process is a zombie; a connection that closed because it was idle finds it running, and nothing changes. So that the holder has a connection open whenever it holds a button (§12.1), the broker keeps an idle connection open for 15 s — past the 10 s bound, the broker's 1 s margin, and the 2 s a fetch client takes off the hint its `Keep-Alive` header gives — where Node's own 5 s let the client's pool close it after 3 and a server killed later closed nothing. A client that closes its connections sooner than the hint is found at the sweep, and the held button's 10 s bound still holds. Windows has no zombie the table reads: a process that has exited is not in `Win32_Process`.

What escapes: a process that leaves the host's tree, its job and its session, and then has a pseudo-terminal of its own to pass §3.3. It takes no program written for the purpose. The wave 1b verification found (W1B-15) that on macOS one line of the system's own tools in an agent's shell is enough: `( script -q /dev/null yam access approve <id> & )` approved the agent's own request. The background subshell leaves the host's tree and job, and `script` runs the command in a session of its own on a terminal of its own. The owner accepted this as the residual it is (2026-10-10), to be looked at again in CA-V01. The requirements and the Access screen say so: a grant of a shell is a grant of everything.

### 3.5 What each kind gets

| Kind | Existing fourteen operations | Computer control | Raising access | Lowering access (deny, revoke, stop) |
|---|---|---|---|---|
| person | as today, recorded | as today, recorded; refused during a stop except on the app channel | yes | yes |
| agent | as granted | as granted, attended unless `unattended` | never | its own grants only |
| unattributed | as today (scripts keep working) | only where a grant names `unattributed` | never | its own only |

For agent and unattributed connections the `holder` argument is ignored, and holds and leases are keyed on the principal's id and the target — today `held.holder === me` compares strings (`dispatcher.ts:163`) and keys `${session}:target` (`dispatcher.ts:107`, `:158`, `:837`), so two connections that call themselves "Claude Code", or two sessions on one window, pass each other. `force` is refused, as MCP already refuses it (`packages/mcp/test/server.test.ts:719-732`). A person's terminal takes a target as **You (terminal)** when it names no holder of its own: the command line's default, `yam cli`, was also every script's, so a script acted on a target the person's terminal held (W2-38, the owner's answer of 2026-10-11). An unattributed connection keeps its own holder names, so a script's take and its next command are one holder (D4); it is refused `force`, and refused a holder that is the app's (`Yam desktop`), an agent's, or one that reads as the person's (`You (terminal)`, `You (Yam)`, any name whose first word is You), however it is spelled — in Cyrillic or Greek letters that look like Latin ones, or with a mark, a joiner or a blank nobody sees (W2U-08) — the escape `env -u YAM_PRINCIPAL setsid -f yam surface control --take --force --holder "Yam desktop"` (W1A-11) was accepted until the cockpit became a person channel, and closed then (CA-U05); the person's names were refused after the wave 2 verification (W2-32).

**Over HTTP** the process that connects to the broker is the HTTP MCP server, which a person started; the agents are its MCP sessions. Each MCP session handshakes separately through the server, carrying the client's declared name, and is unverified unless it presents a paired agent's credential (PA-16).

**Nested servers.** An MCP server started from inside an agent's process tree is attributed to that agent, and the launch grants it forwards are capped at what that agent holds. It is that agent's configuration (§5.3), not one of its own: the agent's quotas, timed approvals, deny-always and stops are its own too, so a stop of the agent reaches it and a new server is no way to a fresh quota (W1B-28, owner's decision 2026-10-10).

## 4. The permission catalogue

Every operation names the permissions it needs, and every permission is a row in one table published by the contract package. The views render the `sentence` column; nothing restates it.

| Permission | Scope | Default for agents | Risk | What it allows (the sentence the views show) |
|---|---|---|---|---|
| `web.open` | URL pattern | `allow` http, https, about; `deny` the rest | low | Open and navigate pages at these addresses. |
| `web.attach` | loopback endpoint not owned by Yam | `allow` loopback; `deny` the rest | medium | Join a browser that is already running, with its signed-in sessions. |
| `web.script` | origin | `ask` | high | Run its own script inside these pages, as you. |
| `program.start` | program, with an argument pattern | `ask` | high | Start these programs as you. A program that runs other programs runs anything. |
| `app.drive` | application | `ask` | medium | Use these applications through their accessibility interface. |
| `file.upload` | path prefix | `ask` | high | Put files from these folders into a page. |
| `http.request` | host pattern | `allow`, except link-local (existing rule) | medium | Send HTTP requests to these hosts. |
| `session.observe` | principal | `deny` | medium | See sessions another agent or you opened. |
| `project.run` | project | a server started with the project holds it; otherwise `ask` | high | Run, record and heal this project's flows, which runs its code. |
| `project.edit` | project | as `project.run` | medium | Change this project's flows and data. |
| `screen.view` | display or applications | `ask` | high | See these windows on your screen. |
| `input.pointer` | applications | `ask` | high | Move and click your pointer in these applications. |
| `input.keyboard` | applications | `ask` | high | Type and press keys in these applications. |
| `input.system` | — | `ask` | high | Press shortcuts your operating system keeps for itself, such as opening a launcher. |
| `clipboard.read` | — | `ask` | high | Read or paste what you last copied. |
| `clipboard.write` | — | `ask` | medium | Copy into or replace what is on your clipboard. |
| `window.manage` | applications | `ask` | medium | Move, resize, minimise and close these windows. |

**The default rule.** With no person view live, `ask` resolves to `deny`, and every existing permission produces today's code and **today's message, byte for byte**; how to approve travels in `error.next` (§7.3), never in `message`. With a person view live, what today refuses is asked instead. The launch-refusal fixture therefore runs with an isolated state directory and no person view; the new ask path is listed in §18.

**Application scopes** name an application the way a person sees it, or by platform identity: `TextEdit`, `bundle:com.apple.TextEdit`, `exe:C:\Windows\notepad.exe`. An `exe:` path is compared as the file system compares names (W5-120): on Windows in any case, behind `\\?\` or with `/` (the contract's `executableKey`; the Windows helper's `StringComparison.OrdinalIgnoreCase`), since `QueryFullProcessImageName` spells a path as the process was started by it — compared exactly, an exclusion, a denial or the sensitive set written in other case missed the window and failed open; a path that begins with `/` is compared exactly, as Linux's file systems tell case apart. A denial by `exe:`, or a person's *ask*, holds by its real path too, as the system spells it (W5-121): the helper names a window's owner by its real path — on macOS by `proc_pidpath`, the volume's own spelling, and macOS's volumes are case-insensitive by default — while a person spells a path as they typed it, in other case, through a link, or by Windows' short names (`PROGRA~1`). Refusing is never wider than the person meant; an allowance holds as given, so a link an agent can change never widens one. An `exe:` that is no full path (`exe:notepad.exe`) is refused when it is given, as it could never match. The application of a window is always the process the operating system says owns it — the X server's client resource (X Resource extension), the window server's owner pid on macOS, `GetWindowThreadProcessId` on Windows — never a class or pid a client writes onto its own window. `*` means every application except the sensitive set and the hard exclusions (§10.2); its sentence says so, lists the sensitive categories by name, and adds: *any application that can save files or open addresses can still be used to change what runs on your computer.* An application is named one at a time (W4-27): a pattern of names (`Term*`, `bundle:com.apple.*`) for `app.drive`, `screen.view`, `input.pointer`, `input.keyboard` or `window.manage` is refused when a person grants it or an agent asks for it, and the refusal says why — allowed, a pattern lets nothing through; denied, it refuses every application of that permission and the screen with them, since Yam can keep out of reach only what it can name. One already in a person's policy is held that way: a denial by a pattern refuses all of that permission, `app.drive` included, and the refusal says it was a pattern.

**The computer's own.** `input.system`, `clipboard.read` and `clipboard.write` belong to the computer, not to one application (CA-D06): their checks name the display, so a grant of one is for `*` or for a display (`display:<id>`). A grant or a request that names an application for one is refused when it is given, and the refusal says why (W4-100): one for `TextEdit` was taken, shown as given, and never matched. A launch flag is refused the same way, where it is given (W5-30). `--grant clipboard.read=TextEdit`, or `--allow-app 'Term*'` (a pattern, W4-27), was taken as given and never matched, and the agent was refused with it in force. Now the MCP server says which flag and why, and does not start (exit 64), over stdio and over HTTP. The broker refuses an introduction that carries such a flag.

**`program.start` is the program and its arguments.** A scope names the program and an argument pattern (`bash` with any arguments; `git` with `status`). The program is resolved with the broker's own `PATH`, not the agent's. The environment an agent may supply is an allowlist of names; `PATH`, `LD_*`, `DYLD_*`, `BASH_ENV`, `ENV`, `GIT_*`, `PAGER`, `EDITOR`, `PYTHON*`, `NODE_OPTIONS`, `DISPLAY`, `XAUTHORITY` and `YAM_*` are refused, because each turns an allowed program into another one (`packages/adapter-process/src/surface.ts:223-231` spreads the caller's environment over the base today).

**The approval bundle.** People think in applications, not permissions. **Use *application*** is `screen.view` + `input.pointer` + `input.keyboard` scoped to that application and the system panels it opens (§12.4); it is what a request offers first and what `access_request` asks for by default. Finer grants are under *More*. A request for a batch asks for, and grants, only what of the bundle is missing: a member a standing grant already allows — the whole display's `screen.view` covers the application's — or a switch turned *Off* refuses (D12) is neither asked for nor granted again (D7; W3B-102).

**Which operations need which.** The existing fourteen operations map onto `web.*`, `program.start`, `app.drive`, `file.upload`, `http.request` and `session.observe` exactly where `launchRefusal` and the upload check apply today, plus `web.script` for `act evaluate` and `session.observe` for reads of another principal's session. Project operations — the service's `/run`, `/record`, `/capture`, `/heal`, `PUT /flows/*` and `/surface/:session/snapshot`, and MCP's `yam_*` tools (`packages/service/src/server.ts:163`, `:211`, `:601`, `:733`, `:753`; `packages/mcp/src/server.ts:621`) — need `project.run` or `project.edit` and ask the broker through `POST /decide`, which records the decision; the caller enforces it. The new surface operations: `screenshot` of a display session → `screen.view`; `input` → `input.pointer` and/or `input.keyboard` by event kind, `input.system` for reserved chords, `clipboard.*` for clipboard chords; `clipboard` → `clipboard.read`/`write`; `window` → `window.manage`; `point` → `screen.view`. A **display connect** — `connect {display}`, or the display adapter with no target — needs `screen.view` on that display, as the target `display:<id>` — `display:primary` for the broker's own display, the person's screen, however the call named it, so a person reads *your screen* and not its X name (CA-K05; W3B-47). The broker asks the display adapter what a name names before it decides: the main screen goes by `primary` and its own id (a Mac's CGDirectDisplayID, Windows' device name, the first RandR monitor's name, `$DISPLAY` in any spelling), a grant on any of them is on it, and a second screen goes by its own id alone (W5-174): any `screen.view` grant of the principal's on that display covers it — `*`, `display:<id>`, or one application — so an agent that may see one application there may open a session on it, and its screenshot shows that application alone; with none it asks to *see everything on your screen* (or *on the screen named* another display), and is refused in the same words (W3B-55), and the answer covers what `*` covers on that display. A connect by a second monitor's own id opens a session for that monitor alone (W5-300; the owner, 2026-11-03: "Connect opens one monitor"): every later check of the session, its screenshots, points and batches, is decided on that monitor, `display:<id>`, as its connect was, and its grants and requests name it; a connect with no display, or by the whole display's name, is the whole display as before. A scope of `display:<id>` is the whole of one display, a wildcard: it never covers the sensitive set; `display:primary` is the broker's own display and no other. A snapshot of a display session needs only what any session's does, and lists what the principal's `screen.view` grants cover, every other window as *not shared* (§10.1).

## 5. Grants and evaluation

### 5.1 Shape

```ts
interface Grant {
  id: string;                      // "g_…", unguessable
  principal: string;               // a paired agent, a connection, "unattributed", or "agent:*"
  permission: Permission;
  scope: string[];                 // matchers; ["*"] for any
  effect: "allow" | "ask" | "deny";
  lifetime: { kind: "once"; batch: string } | { kind: "disconnect" } | { kind: "until"; until: string } | { kind: "always" };
  attendance: "attended" | { unattended: { display: string; until: string } };
  origin: "policy" | "approval" | "launch" | "default";
  createdBy: string;               // a person principal, or "configuration"
  createdAt: string;
  reason?: string;
}
```

*Always* exists only for paired agents. *Once* carries the hash of the batch it approves — `{principal, session, frame, events}` — and approves nothing else. As built (CA-U07): a paired agent is a record in `policy.json` (`agents`: id `a_…`, the name a person gave, the SHA-256 of its credential, the profile, who paired it and when), made by `POST /access/agents` (`yam access agents --pair`, *Pair an agent* on Session), which answers the credential once with a configuration carrying it as `YAM_AGENT_KEY`. An MCP server presents it at `hello` — from its environment over stdio, from each MCP session's `x-yam-agent-key` header over HTTP — and the broker compares it in constant time. The principal then carries `agent`, its label is the paired name, and its configuration hash is keyed by the record instead of the declared client name, so timed approvals, deny-always (which names the record), quotas and a stop that names the record follow the credential (W1B-16). *Always* is accepted only for a principal that is a paired record, on approval and on `yam access grant`; it is refused for connections, configurations, `unattributed` and `agent:*`. Forgetting a record removes it, its credential and every grant naming it.

### 5.2 Evaluation

```
decide(principal, permission, target):
  if stopped(globally or for principal)
     and permission is computer-control, app.drive, web.attach, program.start or project.run
     and not (principal.kind == "person" and principal.channel == "app"):
                                            return refuse ACCESS_STOPPED
  if principal.kind == "person":            return allow            # recorded all the same
  if hardExcluded(target):                  return refuse PERMISSION_REQUIRED (kind "excluded")
  candidates = live, unsuspended grants matching
               (principal | its paired agent | "unattributed" if unattributed | "agent:*" if agent)
               × permission × target
  if target in sensitiveSet:                drop candidates whose scope contains any wildcard
  if any candidate.effect == deny:          return refuse
  grant = most specific candidate          # narrower scope first; ties: ask before allow,
                                           # then approval/policy before launch before default
  effect = grant?.effect ?? catalogue.default(permission, target, principal.kind)
  if effect == allow and permission is computer-control
     and grant.attendance == "attended" and no live person view:
                                            return refuse PERMISSION_REQUIRED (kind "unattended")
  if effect == ask and no live person view: effect = deny            # today's message; next = tell-person
  return effect
```

Ordering by specificity rather than by effect is deliberate: a broad, unconfirmed `ask` from a configuration must not override a person's narrower `allow`, or every call re-asks and teaches the person to click *Allow* without reading. `decide` runs before the dispatcher's idempotency replay (`dispatcher.ts:536-556`), so a replayed key never skips it. What a person keeps ahead of time on Access — a switch per capability, and the known programs — is decided here too, after the stop and before the grants (§5.4).

### 5.3 Layers and confirmations

| Layer | Source | Persists | Who can change it |
|---|---|---|---|
| Defaults | the catalogue | — | a Yam release |
| Policy | `<state>/access/policy.json` | yes | a person |
| Launch grants | MCP flags of one server process | for that process | the person who wrote the configuration |
| Approvals | answers to requests | per lifetime chosen | a person |
| Stop | `<state>/access/stop.json` | yes, until resumed | anyone may stop, because a stop only lowers access; only a person resumes |

Launch grants for computer-control permissions are held as `ask` until confirmed (PA-06), and so, since D10 (the owner's answer of 2026-10-12, built in wave 3b), are what `--allow-program` and `--allow-app` allow: an allowed program, and an application driven through its accessibility interface, reach the screen only with the person's confirmation. Unconfirmed, with a person view live, the call is asked about like any other; with none, it is refused `PERMISSION_REQUIRED` with "This agent's configuration allows this, and a person has not confirmed that configuration yet. Nothing was done." and a `tell-person` sentence naming `yam access confirm <configuration>`. `--allow-file-urls`, `--allow-upload` and the project a server is started on are as they were. A confirmation is recorded against the **configuration fingerprint**: the hash of the server's flags (`--grant` among them), its project, its working directory, its client's name — a paired agent's record instead, which a name cannot claim — its transport, and the chain of executables that started it with interpreters (`node`, `npx`, `npm`, `python`) skipped — because for an `npx` server the parent is `node`, which identifies nothing. The script an interpreter runs is not in it either (W3B-37, the owner's answer of 2026-10-18): a confirmation covers whatever the confirmed interpreter runs with the same flags, project, directory, client and transport, so another host program run by the same `node` or `python` from the same place keeps it. A changed flag, directory or host is a different configuration. **Not the environment it was started with** (amended in wave 3b): macOS lets no process read another's, and on Linux it holds values that change at every start, so a fingerprint of it would never match twice. Of the variables Yam reads there, `YAM_BROKER_STATE_DIR` moves the broker — whose confirmations are its own — and `YAM_AGENT_KEY` pairs the agent, which is in the fingerprint as the record. A server started inside an agent's tree can `--grant` only what that agent's own flags grant (§3.5).

A person sees what every connected agent's configuration allows, in their status (`GET /access`) and on the Access screen, as *its configuration allows it* (PA-06). A person's status listed only the launch grants of the person's own connection, which no flags started, so no view drew one and only `yam access grants` knew them (W2U-74). Such a row has no *Take back*: the broker keeps no grant there to take back — it ends when the agent disconnects — and it says instead that it is changed where the agent is configured.

CI makes `unattended` grants as part of runner setup, bound to a display and a time: `yam access grant input.pointer '*' --agent '*' --unattended --display :99 --until 2h`. That is the runner owner's decision rather than the agent's, and a self-hosted runner does not end up with a standing grant.

### 5.4 Switches and known programs (D12)

What a person keeps ahead of time on Access (D12, the owner's decision of 2026-10-14 at CA-X07; built in wave 3b as W2U-90): what Yam may control, and with whom. Both are the person's policy, read where the grants are read, on every decision, so a change is the next call's answer.

**Where each is stored.** In `<state>/access/policy.json`, beside the grants and the paired agents (§6): `switches`, a capability's state where the person set one (one not written is *Ask*, so an empty policy changes nothing), and `known`, one entry per identity — `{id: "k_…", identity, label, effect, setBy, setAt}`. Only a person writes either, through the broker's person-only routes (`GET /access/controls`, `POST /access/controls/switches`, `POST /access/controls/known`, `DELETE /access/controls/known/:id`): `yam access controls`, `yam access switch`, `yam access known`, and Access in the app and the cockpit. No MCP tool lists them. A policy that cannot be read reads as every switch at *Ask* and no program at *Allow*, and Access says so — never "allow everything", and never a switch nobody read drawn as *Ask*. Forgetting a paired agent removes its entry.

**The switches.** Each capability is permissions of the catalogue (§4), so a switch is decided where every permission is, and nothing reaches the computer around it:

| Switch | Permissions | Why |
|---|---|---|
| The screen | `screen.view` | seeing what is on the screen: a display session, its screenshot, the windows its snapshot names, and a screenshot of an application's session, an agent's or a script's (W4-146, W4-147); whoever takes that one, it shows the application alone (§11.4) |
| The pointer | `input.pointer` | |
| The keyboard | `input.keyboard`, `input.system` | a reserved chord is pressed on the keyboard; a person who turned the keyboard off meant those too |
| The clipboard | `clipboard.read`, `clipboard.write` | a clipboard chord and a middle click, which pastes on X11 and in some Mac applications (§12.1) |
| Windows | `window.manage` | no operation moves a window in this version; the switch is decided when one does |
| Programs | `program.start` | |
| Apps | `app.drive`, `web.attach` | both reach an application already open on the person's screen, with what it is signed in to — what a stop refuses besides computer control (§8) |

A page in a browser Yam starts (`web.open`, `web.script`), a file put into a page, a request to a host and a project's flows are under no switch: none reaches the screen, the pointer, the keyboard, the clipboard or a program.

- ***Off*** is a deny no grant overrides: not a grant that names the application, not *always*, not an unattended grant, not *Allow once*, not a confirmed configuration's flags. It holds every agent and every script — MCP, a command line attributed to an agent, a script's raw `/op`, the service — refused `PERMISSION_REQUIRED` with `details.kind: "off"` and "*The screen* is turned off on Access, so no agent may use it, whatever it was allowed. Nothing was done." (`next: do-not-retry`). It is decided before the grants are looked at, so nothing is asked; the guard set the driver checks each event against covers nothing for it (§12.4); and acting in a session already open on an application or a browser is refused once Apps is off, as a stop refuses it (§8). It never holds a person.
- ***Ask*** is the grants and the defaults as they are (§5.2): what this section adds is nothing.
- ***Allowed*** lets the known programs set to *Allow* use it without a request. Every other agent asks, as it would at *Ask*.

**Known programs.** An entry is an identity Yam verifies, never a name an agent declares:

- a **paired agent**, by its record (§5.1): its credential is what makes a connection that agent, whatever its client calls itself;
- an **executable**, by its real path — the agent's *host*, the program that started its MCP server, read from the operating system (§3.1) — and, on macOS, its code signature: `codesign --verify --strict` must pass, and the team and identifier it was signed with (or, for a program signed only ad hoc, the hash of its code) must be the ones recorded when the person listed it, so another program put at the same path is not that program. On macOS an executable whose signature cannot be checked can be *Ask* or *Deny*, not *Allow*. Nor can a program that runs whatever code it is handed — an interpreter or a shell (`node`, `python3`, `bash`, `sh`, the contract's `runsAnyCode`, matched by file name as the sensitive set is) — whatever signed it: as a host it names every agent and script started with it, not one (W3B-41: `node` set to *Allow* let any node-hosted agent click unasked). The routes, the command line and Access refuse it with "A shell or an interpreter runs whatever code it is handed, so allowing it would allow every agent and script it runs, not one. It can be Ask or Deny but never Allow. Pair the agent to allow it." An *Allow* a policy holds for one — hand-edited, or written before this rule — is read as *Ask*, and Access and `yam access controls` draw it as *Ask* and say the settings say *Allow*. An agent over HTTP has no host (§3.5), so only its pairing names it;
- a **name**, which is only what an agent says it is: *Ask* or *Deny*, never *Allow*. The routes, the command line and Access refuse *Allow* for a name, and for a connected agent that is not paired — all Yam knows of it is the name it gives — with "A name is only what an agent calls itself, and any program can call itself that, so a name can be Ask or Deny but never Allow. Pair the agent, or name its program, to allow it." A name a hand-edited policy sets to *Allow* is read as *Ask*, and Access says so. A name that is an interpreter's (`node`) is a name like any other: never *Allow*. A name entry matches only a connection that is not paired (W3B-32, the owner's answer of 2026-10-18): a paired agent is matched by its pairing, so denying an impostor that gives a paired agent's exact name does not deny the paired agent. Names are compared as the views read them (`foldName`, W3A-83), so a lookalike of a denied name is denied too.

A connection matches every entry its identity does; *Deny* wins, then *Allow*, then *Ask*. Anything unlisted is *Ask*, and the person's to change. Scripts are not known programs: they have no identity to name. *Deny* refuses the agent every permission a switch covers (`details.kind: "grant"`, "A person set this agent to Deny on Access…"), whatever a grant says, and acting in an application session it already has.

**How they combine, in `decide` (§5.2):**

```
decide(principal, permission, target):
  if stopped …                               return refuse ACCESS_STOPPED     # first, unchanged
  if principal.kind == "person":            return allow                      # the switches never hold a person
  if switch(capability(permission)) == off:  return refuse PERMISSION_REQUIRED (kind "off")
  if principal.kind == "agent" and known(principal) == deny and capability(permission):
                                             return refuse PERMISSION_REQUIRED
  candidates = … as before, with, for a known program set to Allow,
               for each permission of a switch that is Allowed (web.attach aside):
                 { principal, permission, scope ["*"], allow, attended, origin policy }
  … as before
```

- **Grants.** *Allow* on an *Allowed* switch is a grant of `*`, made at each decision from the policy and kept nowhere, so everything that holds a grant back holds it: a deny wins; a narrower *ask* a person made wins, by specificity; Yam and the hard exclusions need a grant that names them, and `*` never does (§10.2), so the decision point refuses them `excluded` and the guard set carries Yam by identity; the sensitive set needs a grant naming the application, and `*` is not one — on the display by the application's category, and through an application's accessibility interface (`app.drive`) by the name it is asked by. `web.attach` is not given: joining a browser on this computer is allowed by default and refused elsewhere, so there is no ask to lift, and `*` would lift the refusal. *Programs* *Allowed* for an agent set to *Allow* lets it start any program without asking — a program that runs other programs runs anything (§4) — and the switch's sentence on Access is the person's to read before they choose it.
- **Attendance (D6).** These grants are attended: with no person view live they allow nothing, and the call is refused `unattended` — not asked, and not run. Only a person makes a grant unattended (§5.2); *Off* holds an unattended grant too.
- **Confirmations (D10).** A known program set to *Allow* is the person allowing that identity, which says more than its configuration's flags: for the permissions it is *Allowed*, the configuration's flags held as *ask* until confirmed are not asked about again. Its other held flags wait for the confirmation as before. *Off* refuses what a confirmed configuration allows; *Deny* refuses the agent whatever its configuration says.
- **A stop** is decided first: *Allowed* never reaches anything during a stop of everyone or of that agent, and nothing of it is revoked or suspended because nothing of it is stored — on resume it is what the person left.
- **The chip and the audit stay.** Every decision is in the audit with its source — `g_known_<entry>_<permission>` and the entry's id for what *Allow* allowed, `switch` for an *Off* refusal — and every batch of input is one `input` entry as before (§9). The chip says *controlling* as it does for any agent (§16.2).
- **Raising and lowering.** Turning a switch *Off* and setting a program to *Deny* only lower access: the person's on any person channel, even while an agent may drive Yam. *Ask*, *Allowed*, *Allow*, and taking a program off the list (which may lift a *Deny*) may raise it: inert in the app while an agent may drive Yam, and refused there by the broker and the service (§10.2; W2U-69).

The policy file is the user's own, as the grants in it are: an agent's shell can already edit it (§17 T1). What this adds is not a wall against the user's own processes but one place a person says what Yam may control and with whom.

## 6. Storage

`<state>` is `brokerStateDir()` (existing, `packages/surface-control/src/broker.ts:26-54`). New files, all `0600` in `0700` directories owned by the user, written by temporary file and rename, each with a `schemaVersion`:

```
<state>/access/policy.json        persistent grants, paired agents, settings, switches and known programs (§5.4)
<state>/access/confirmations.json launch-configuration confirmations
<state>/access/stop.json          { global: boolean, agents: string[], by, at }
<state>/access/requests/          pending requests, so a broker restart does not lose one
<state>/access/views/             heartbeats of live person views
<state>/helpers/<pid>.json        live driver helpers, each with its start, so a stop can reach them directly
<state>/audit/YYYY-MM-DD.jsonl    the audit log (§9)
<state>/audit/head                the latest hash, kept apart from the chain
<state>/screenshots/<frame>.png   screenshots, kept only if the person opts in (§11.5)
```

Every file and directory is checked for owner and mode on read. A policy or confirmation file wider than the owner's is refused and the defaults apply, with "policy unreadable" on the Access screen — never "allow everything". A stop file that exists and cannot be read means **stopped**. What a stop reads — the stop file, the helpers' records, the registry's records — is opened only when it is a plain file: a named pipe, which any program of the user's can put there, would hold the stop until something wrote to it (W2U-38).

**A test's own registry** (W3A-05; the owner's answers of 2026-10-12 and 2026-10-14). `YAM_TEST_REGISTRY` is honoured only while `YAM_BROKER_STATE_DIR` moves the state, and only inside it — `1` names the state's own `registry` folder — so a suite's brokers join that registry instead of the account's, and the person's own Yam, views and stops never see them. That is also what an agent configuration that sets both variables gets: a broker the person does not see. The owner accepted that as the same same-user residual as §17 T1 — an agent's shell can already edit the policy — and T13 says so.

**One registry, whatever the state directory.** `YAM_BROKER_STATE_DIR` and `XDG_STATE_HOME` move the state directory (`broker.ts:48`), which the test suites need and an agent configuration's `env` can also set. So every broker, wherever its state lives, registers itself in `~/.local/state/yam/brokers/` (macOS `~/Library/Application Support/yam/brokers/`, Windows `%APPDATA%\yam\brokers\`), with the home directory taken from the operating system's account record rather than the environment. The Access screen lists every registered broker when there is more than one, says why that matters, and `yam stop` stops them all. The app and the cockpit follow every registered broker's requests, as `yam access watch` does, and answer each through the broker that asked (W2-15, the owner's answer of 2026-10-11): a request raised on another copy of Yam reached neither before. A request is known there by its copy and its id, never its id alone: listed once, by the first copy that has it — the view's own first — its row names its copy, and an answer goes where its row says it waits, in the app, the cockpit and `yam access watch` alike; another copy that gave the id of a request already shown took the person's answer to it (W2U-10). A copy they could not read — gone, busy past two seconds, or refusing the view — is named in the person's status with why, and the Access screen, the cockpit and `^o` say that a request waiting there does not show here, never that nothing is waiting (W2U-09). `yam access watch` says it too, in the same words: it gives another copy five seconds to open its stream, counts only the copies it watches, and names each it could not, with why — one it could not watch was counted and passed over, and one that never answered kept the watch from starting (W2U-72). The broker is started with an allowlisted environment: `HOME`, `USER`, `LANG` and the locale, `TMPDIR`, `DISPLAY`, `WAYLAND_DISPLAY`, `XAUTHORITY`, `XDG_RUNTIME_DIR`, Yam's own variables, and a `PATH` built from fixed system directories.

## 7. Asking

### 7.1 Requests

```mermaid
stateDiagram-v2
  [*] --> pending: decide = ask
  pending --> approved: person approves
  pending --> denied: person denies
  pending --> expired: no answer within 10 minutes
  pending --> cancelled: agent disconnects
  approved --> [*]
  denied --> [*]
  expired --> [*]
  cancelled --> [*]
```

A request is `{id: "ar_…" (random), principal, asks: [{permission, scope}], batch?: hash, preview: [...], risk, reason: {text, by: "agent"}, createdAt, expiresAt}`. For `input`, the whole batch is resolved against its frame before any event runs (§12.1), and the request lists every application the batch would touch and the text it would type, so the person approves what will happen rather than a one-line summary. Those lines are kept exactly as they would be typed, never cleaned — a newline is an Enter, and "ls⏎rm -rf ~" cleaned read as one harmless command — and every view draws them under *It would*, each hidden character as its mark, read before *Allow* like an ask; a notification, which cannot draw a mark, leaves them out and says so (CA-K05).

Every string an agent or a page controls — its reason, its declared name, page titles, element names — is cleaned of control and bidirectional-override characters, capped at 200 characters, and shown as quoted text under a label saying where it came from ("in its words", "on the screen"). The agent's verified or paired state is shown beside its name. An ask's scope is the exception, because it is what an approval grants: it is shown exactly, never cleaned, so every character in it a person could not see — a direction control, a zero-width or other default-ignorable code point, a control character, a space that is not a plain one — is drawn as a mark where it is (`⟨U+202E⟩`), the scope is isolated from the text around it, and the request says in words that it has them (W2U-35).

A value the call declares secret is withheld from the preview, so a call whose secrets would hide any of what the person allows is refused `INVALID_ARGUMENT` and not asked about: the program it starts, the file it uploads, an address's scheme, host or path (W2-21), and the words the preview says around them — "start", ", with any arguments" — which say as much about what an answer allows (W2U-30: "start sh[secret]" was approved as `sh` with any arguments). Only the arguments of the call that waits, and an address's user part, query and fragment, may be withheld.

**Person views.** The app, the cockpit and `yam access watch` register as live views — on a person channel only (§3.3) — the way MCP clients register today (`packages/surface-control/src/clients.ts`: a heartbeat the reader drops after 30 s), under `<state>/access/views/`. A request appears in every live view within a second, as an OS notification when no Yam window has focus, and in `yam access requests`. `yam access watch` is the smallest view there is — a terminal that lists requests as they arrive, answers them with a keypress, shows who is controlling what, and stops everything on `^x` — so a person who never opens the app still has one.

### 7.2 The person's answer

The panel offers three buttons and a menu:

- **Allow until *Claude Code* disconnects** — the default bundle (*Use TextEdit*) for this connection.
- **Allow once** — only the batch that is waiting, bound to it by hash.
- **Deny.**
- *More* — durations, *always* (paired agents only), *deny always*, and the per-permission split.

*Always* writes a policy grant; everything else lives in memory and the audit.

### 7.3 What the agent is told

While a person view is live, the broker holds the call up to 25 s, and the MCP server sends `notifications/progress` every 5 s when the client gave a progress token — and one at once, as the hold begins, naming the request the call waits on (W4-99). Approved in time, the operation runs and its result carries `access: {request, decision}`. Otherwise the call returns a refusal with a structured next step — the `nextAction` the surface-first design promised (`docs/spec/surface-first/design.md:86`) and the contract never carried:

```json
{ "status": "refused",
  "error": { "code": "PERMISSION_REQUIRED", "retryable": true,
             "message": "Yam asked the person to let Claude Code use Terminal (request ar_7f3c9e2a). Nothing was done.",
             "next": { "kind": "wait-for-person", "request": "ar_7f3c9e2a", "checkWith": "access_status" },
             "details": { "kind": "grant", "permissions": ["input.pointer"],
                          "accessRequest": { "id": "ar_7f3c9e2a", "status": "pending", "expiresAt": "…" } } } }
```

With no person view the refusal is immediate, the message is today's where one exists, and `next` carries a sentence the agent can pass on as it is:

```json
"next": { "kind": "tell-person",
          "sentence": "Nobody is at Yam to approve this. Open Yam, or run yam access watch in a terminal, then I can ask again." }
```

| `next.kind` | Meaning | `retryable` |
|---|---|---|
| `screenshot` | The screen changed under your point, or you have not looked yet; take a screenshot and aim again. | true |
| `wait-for-person` | A person was asked; call `access_status` or call again later. | true |
| `tell-person` | Nobody can be asked; pass `sentence` to your person. | true |
| `wait-for-release` | Someone holds the target; it is theirs to hand over. | true |
| `do-not-retry` | Denied, excluded or stopped; the same call will not succeed. | false |

`retryable` is true exactly when nothing was dispatched and an answer could change the outcome. Nothing is ever retried *for* the agent (`SF-14`). A refusal names an application only when it is not in the sensitive set or the exclusions; otherwise it says "a window you may not use", so refusals cannot be used to learn what else is open. The request the person sees names it. What the agent reads of its own requests — `access_status`, `yam access status`, `GET /access`, and the answer when it withdraws one — names no application it may not see: the applications a batch would touch are the broker's to find, under its points and with its keyboard, and one outside its `screen.view`, in the sensitive set and not named, excluded, or the terminal a person's view runs in is "a window not shared with you" there, as its screenshot masks it, with no line about what such an application allows. Its id, status and expiry are the person's, so it can still tell that it waits and on what. What it named in its own words — `access_request`, a display it asked to see, a program, a page — is said as it asked (W3B-34).

The MCP server's `instructions` gain three sentences: what is refused by default, that `access_request` asks once for a task with a reason, and that a `tell-person` sentence is meant to be repeated to the person.

### 7.4 Spam

At most three pending requests per agent configuration (§5.3), so reconnecting resets nothing, and a call past them is told to wait for the person with a `next` that names none of them, each being another call's (W3B-111); ten new requests a minute across all agents, and no more than four of them from one configuration, so one agent cannot crowd out another (W2-16, the owner's answer of 2026-10-11); for an agent that is not paired, whose configuration is the name it declares, the three and the four hold for its MCP server's process as well, so a client that gives each request a new name gets no new budget — the agents one server serves unpaired share them, and pairing parts them (W2U-07, as W2-17 charges their audit writes); identical ones merge; a request denied *always* is refused without a prompt; an agent whose requests are denied three times in five minutes is refused without a prompt for the next five, and the Access screen shows that it was. That cool-down is kept by configuration alone, so an unpaired client that renames itself is not held to it; holding it to the server would silence every agent that server serves after one of them is refused, which is the owner's to decide (W2U-07).

### 7.5 MCP's own mechanisms (PA-18)

The pinned protocol is 2025-11-25 (`packages/mcp/src/http.ts:68`); the SDK in the workspace (1.30.0) offers `elicitInput` with URL parameters. URL-mode elicitation can show the person a link that opens Yam's approval in the app — Yam decides, the client only carries the link, and the link carries no authority. On Linux the desktop opens a link by starting the app again with it, so the packaged app keeps one copy per profile: a later copy hands its arguments to the first and quits before it opens anything, and the first opens the link and comes forward (W4-84). The lock is the packaged app's only (the owner, 2026-10-30): a run from source shares the person's profile, since it is named "Yam" too, and takes no lock. It is offered as the request is raised, once per request (W4-99): a call the broker holds for the person names its request to a caller that asks for it (`accept: application/x-ndjson` on `/op`) in a first line, `{"held":{"request":"ar_…"}}`, as the hold begins, and answers with its envelope in the last line; the MCP server offers the link then, while it can still help the person approve this call, where it offered it only from the answer, after the hold. A call refused at once — nobody watching — and a request made with `access_request` are offered from their answer, which comes as the request is raised. A caller that does not ask gets one JSON envelope, as before. Form-mode elicitation is never used for consent, because the client could answer it. The 2026-07-28 revision replaces server-initiated requests with multi-round-trip requests (`resultType: "input_required"` with `inputRequests` and `requestState`); when the pin moves, the waiting call becomes that, and the `requestState` Yam issues is signed, bound to the principal and the operation, and expires.

## 8. Stop, and being seen

```mermaid
stateDiagram-v2
  running --> stopping: stop (all, or one agent)
  stopping --> stopped: dispatch halted, inputs released, holds released
  stopped --> running: a person resumes
```

**Triggers.** The app's top-bar Stop and tray item; a global chord the app's main process registers with Electron's `globalShortcut`; the same chord registered by the driver helper itself where the OS allows it without another OS permission (`XGrabKey` on X11, `RegisterHotKey` on Windows), so a stop works with the app closed; the cockpit's `^x`; `yam access watch`'s `^x`; `yam stop`; the Access screen; and `SIGUSR2` to the broker on POSIX. The default chord is `Ctrl+Alt+Shift+Esc`; registration is checked and a failure is shown on the Access screen, because `Ctrl+Shift+Esc` (Windows Task Manager) and `Ctrl+Alt+Esc` (KDE's kill-window) show how crowded that corner of the keyboard is. A chord cannot fire while another X client holds a keyboard grab, or reliably while the agent holds extra modifiers; the other triggers remain, and CC-16 adds physical input as one.

**Every trigger acts without the broker first.** It writes `stop.json` itself — into its own state before it reads anything else, the registry included, then into every state the registry names — then signals every helper in `<state>/helpers/` directly — a pid only while the process there is the one that registered, by its start, so a helper that is gone leaves nothing a stop could end another program by (W2U-64) — then tells the broker. The X11 helper's own chord does the same itself: it is given the registry `yam stop` reads as it starts, and reads it when the chord is pressed, asking no broker (W3B-69). The Windows helper's does too (W5-42): it writes the stop into its own state, then into every state the registry names whose broker still runs; Windows has no signal to send the other states' helpers, which read the stop between events and every 10 ms in a wait. `SIGUSR2` to the broker does the same without the broker's loop (W4-18; the owner's answer to Q17): Node runs a signal's handler only on the main thread's loop, so on POSIX `yam surface broker` runs the broker on a worker thread, and the main thread, which runs nothing else, takes the signal — it writes `stop.json` into the broker's state, signals that state's helpers, and then tells the broker, which does the rest of the stop when its loop is free. The pid in the descriptor and the registry is the broker's process, as before; `SIGINT` and `SIGTERM` are passed on to the broker, and the process ends when it does. A helper checks for a stop between events and at least every 10 ms during a wait or a hold. This is what keeps the 200 ms budget when the broker is busy: today the broker's event loop can block for up to 30 s in `spawnSync` (`packages/surface-control/src/probes.ts:62`, `packages/surface/src/lifecycle.ts:90`), and those calls become asynchronous in wave 1b.

**What stopping does, in order:**

1. The stop state — a global flag and a set of stopped agents, so a narrower stop never replaces a wider one — is on disk. From here `decide` refuses every agent operation that would touch the display or start a program, `ACCESS_STOPPED`. A stop of everyone refuses the same to anyone but the app: computer control, an application driven through its accessibility interface (`app.drive`) or a browser that was already running (`web.attach`) — opening one, or acting in one already open — and a program start or a project's run (W1B-06, W2U-68) — and a screenshot of an application's session (`ax`, `uia`), as the operation or as `act screenshot`, which is looking at the display as a display screenshot is (W4-147). An agent's is decided and shows that application alone (W4-146); a person's and a script's show that application alone too, and ask nothing (§11.4; D4 narrowed, 2026-10-30), and the Screen switch *Off* refuses a script's as it refuses its display screenshot (§5.4). A page in a browser Yam starts for the session, which reaches nothing else on the display, stays a script's (D4). A screen helper reads the stop on disk too, and refuses a batch for it unless the broker says with the batch that it is the person's (W3B-84).
2. Each helper abandons its batch, releases every key and button in its pressed set, and answers with what it released.
3. Running agent operations are cancelled at their next cancellation point (`AbortSignal`, which `act`, `snapshot`, `read` and `check` gain in this work). An adapter call that cannot be interrupted finishes, and its outcome is recorded `unknown` if it lands after the stop.
4. Temporary grants of the stopped principals are revoked — every grant that allows for a while, an answer to a request or one a person made for a time, from the policy too — and persistent ones (a paired agent's *always*) are suspended until resume. A stop of everyone stops every principal a grant names: each agent, every agent (`*`) and scripts (`unattributed`); a stop of one agent, that agent's own. A refusal for a while stays, because a stop only lowers access (W2U-06). The stopped agents' pending requests are withdrawn with them (W5-75): the owner, asked on 2026-11-01 whether a stop should leave them waiting, answered "Withdraw them (Recommended)". Each is settled `cancelled` by "the stop", so it leaves *Waiting for you* and the history lists it as withdrawn by the stop; an approval given after the stop does nothing; and an agent that is restarted asks again. The stop file is what the request queue reads, so a stop written by `yam stop` withdraws them as the broker's own does.
5. Agents' holds are released, so the person can take any target.
6. `access.stopped` is logged and broadcast.

A person's resume lifts a stop the broker has done. A trigger writes the stop and only then tells the broker, and a broker hears of a stop it was not told of within 250 ms (its watch of the file) or at the next call; a resume that comes in between finds a stop on disk the broker has not done, does it — steps 3 to 6 — and then lifts it, so the agents' running calls are cancelled, their temporary grants revoked, and the log shows the stop before the resume (W2U-29). The trigger's late notice says when it wrote the stop, and leaves one a person has since lifted lifted (W2-48).

**Never stuck.** The broker records each event in its mirror of the helper's pressed set *before* the helper injects it. A helper releases its set and exits when its standard input closes. A helper that stops answering is killed by the broker's watchdog after 2 s. No platform is trusted to let go of a killed helper's presses: macOS and Windows keep a synthetic press down until a release arrives, and so does an X server while any other client is connected — Xvfb lets go of a dead client's XTEST presses only when it resets, as its last client disconnects. The review saw Xvfb 21.1.12 with no window manager let go; wave 3a measured Xvfb 21.1.7 keeping them with a window manager running (W3A-01; the owner's correction of 2026-10-12), and its verification with no window manager but one ordinary client connected, letting go only once that client had left too (W3A-29). On a desktop another client is always connected, so a dead helper's presses always stay down. So on every platform the broker, having killed a hung or dead helper, starts a replacement whose only job is to release the mirror, and the batch answers only once that release has run; a real X11 desktop confirms the X11 half in wave 5 (the owner moved it there from CA-K08 on 2026-10-13: there is no Linux desktop here, and wave 3b's evidence is Xvfb in Docker). What is held when the helper and the broker die together — an out-of-memory kill, a crash of the process group — would stay down until a person pressed and released it, or the X server reset: the helper is not there to let go when its standard input closes, and the broker is not there to start a replacement (W3A-30). So the helper also notes what is down on disk before each press — `<state>/x11-pressed/<pid>.json`, beside the keymap note, with its pid and start and the display, and where each button a `down` or a drag pressed went down (§12.1) — and removes it when nothing is; whoever comes next lets go of a note whose helper is gone, through a helper of its own, and removes it: the next helper as it starts, the broker as it starts, and `yam stop`. **What ends a hung helper while the broker's own loop is blocked** (W3A-31): the watchdog runs on the broker's loop, so it judges once the loop runs again, after the pipe is read, and a broker stalling every second does not keep renewing its grace; and every stop trigger that runs `yam stop`'s code — the command, the service's stop route behind the app's chord, tray and chip — signals the helpers itself and then ends any that still holds something half a second later, or at once one stopped with `SIGSTOP`, which no other signal reaches, by its pid and start, and lets go of what it noted. A release-only replacement that is itself stopped is killed after 5 s without letting go; the person is then told, in words, on the Access screen and in `yam access watch`, what may still be held (`display.held`), until the session closes. When an agent's connection ends, its batches are cancelled, its presses released and its display session closed. Fault injection hangs the helper (`SIGSTOP`) as well as killing it, and reads what is down from the server's own state, because on a server that releases on disconnect a kill passes even with no release logic at all.

**Being seen (PA-09).** An attended computer-control grant is usable only while a person view is live (§5.2). The app stays resident while any such grant exists: in the tray or menu bar, and as a small window where the desktop has no tray (stock GNOME). Today the app quits when its last window closes on Linux and Windows (`apps/desktop/src/main/index.ts:597-600`); that behaviour holds only while no attended grant exists.

**A person's hand (CC-16).** Each driver reports physical input where the platform can distinguish it: on macOS by a listen-only event tap that checks the `kCGEventSourceUserData` field Yam stamps on its own events (needs Input Monitoring); on Windows by low-level hooks reading the `LLMHF_INJECTED`/`LLKHF_INJECTED` flags; on X11 by XInput2 raw events whose source is not the XTEST device, which arrive even under another client's grab. Physical input pauses agent input for a grace period (default 3 s after the last physical event), releases any modifier the agent holds, and refuses agent events with `CONTROL_BUSY`, `next: wait-for-release`, naming the person.

**An act the person has just allowed (CC-16; W5-419; the owner, 2026-11-03: "Wait, then run").** The key or click that answers a request (the watch's o or t, the app's Allow) is the person's hand, inside the grace. The act they allowed waits until their hands have been off the keyboard and mouse for the grace, then runs; a press during the wait starts the grace again, and it waits again. The rule itself is unchanged: nothing is sent inside the grace, on any platform. The surface and the helper refuse there as before, and the broker sends the batch again only after a refusal that sent nothing of it. The wait is bounded by what bounds the call: its deadline (its lease's, 30 s by default); a stop, which ends it at once with `ACCESS_STOPPED`, `next: do-not-retry`, and nothing sent (W5-184's rule); and the session's end (`SESSION_CLOSED`). A hand that would outlast the deadline is refused `CONTROL_BUSY`, `next: wait-for-release`, saying that the person allowed it (with the request in `details.request`) and that nothing was sent. While it waits, the views get the session's `display.person` row with `pausedUntil` and `allowed` (the request, and whose act), to say "Allowed. It runs once your hands have been off the keyboard and mouse for 3 seconds." A batch nobody was asked about is still refused at once.

**Another program's input (CC-16; W4-51, the owner, 2026-10-25).** On X11, XTEST is how Yam injects and how any other client can, so XInput 2's raw events cannot tell another program's injected input from Yam's: both come from the XTEST device. X RECORD can: the helper records every client's XTEST `FakeInput` requests on a connection of its own, and each record names the client that sent it by its resource base. A request from a client that is neither the helper itself (the base of a resource it makes, by `XRecordIdBaseMask`) nor another Yam helper on the same display (its record in `<state>/helpers/`, in this state or any the stop registry names, names its display and client, and counts only while its pid is the process that registered) pauses agent input exactly as a person's hand does — the grace period, a running batch stopped before its next event with everything it pressed let go, a button held across calls let go — and is named "another program", never a person: the helper's refusal says "Another program is sending keys or clicks to this computer…", the surface's `details.kind` is `another-program`, the presence row carries `by: "another-program"`, and the chip, Access, the cockpit and `yam access watch` say "Paused: another program is sending keys or clicks" (a person's pause beside it is still the person's). It is read on the helper's own loop, so it holds with the broker's loop blocked. Where RECORD cannot be read (no `libXtst`'s RECORD, a server without the extension, a refusal) the watch's answer says so once, in words, as `programsReason`; where the helper cannot tell its own client, it records nothing, so Yam's own input never pauses Yam. What it does not see: input a program sends other than through XTEST (a `uinput` device is a person's to the server, and is heard as one), and a program that can write to the person's own state directory can name its client as Yam's.

## 9. Audit

One JSON line per entry, in `<state>/audit/YYYY-MM-DD.jsonl`:

```json
{"seq":1042,"at":"2026-10-04T22:41:07.512Z","prev":"sha256:9f1…","hash":"sha256:4c0…",
 "kind":"input","principal":{"id":"p_7c1e","label":"Claude Code (MCP) · ~/proj","verified":true,"paired":"a_claude"},
 "decisions":[{"permission":"input.pointer","target":"TextEdit","effect":"allow","source":"g_31d0","scope":["TextEdit"],"origin":"policy"},
              {"permission":"input.keyboard","target":"TextEdit","effect":"allow","source":"g_7a2e","scope":["TextEdit"],"origin":"approval",
               "request":"ar_45d9","answer":"approved"}],
 "operation":{"name":"input","session":"s_19","requestId":"req_88","frame":"f_203",
   "events":[{"type":"click","at":[412,288],"app":"TextEdit","outcome":"succeeded"},
             {"type":"type","length":14,"secret":false,"app":"TextEdit","outcome":"succeeded"}]},
 "outcome":"succeeded"}
```

A batch is one entry, and holds its decisions (W3B-38): every permission it needed and what for, the effect, and the source — the grant, with the scope it names and where it came from (`policy`, `approval`, `launch` with whether the configuration is `confirmed`, a known program's `known`), `switch` for a capability turned *Off*, `stop`, or `default` — and, for what was asked, the request and the person's answer. They are not written as `decision` entries of their own, which only their place in the log tied to the batch. `frame` is the frame the batch was judged against: the one it named, or the latest when it named none. Every other decision is a `decision` entry with the same fields. `yam access log` reads each batch in words.

`requestId` is the operation's own id (`req_…`, as every envelope carries today); access requests are `ar_…`. `hash = sha256(prev ‖ canonical(entry without hash))`, the first entry of a day's file chains to the last of the previous one, and a file removed by retention leaves a `retention-cut` entry naming the hash it cut from. The latest hash is also written to `<state>/audit/head`, so a truncated tail is detected as well as an edited, removed or reordered entry. `yam access log --verify` walks the chain. The chain detects corruption and careless edits; it does not stop the user's own processes from rewriting the chain and the head together, and says so.

Retention: 30 days and 100 MB by default, the first limit reached — except that size never removes a day inside the floor, the last 7 days by default (`auditFloorDays`), so whoever writes the most cannot erase what came just before it. What one writer may add is limited, so the floor cannot grow without bound: an agent's configuration — and, for an agent that is not paired, its server's process as well, so a client that gives itself a new name each time gets no new budget — may write 8 MB an hour and 32 MB a day, and so may scripts in a terminal session a person proved, together, and every other unattributed caller, together, so an agent that drops its attribution and leaves the terminal cannot spend the person's scripts' budget (W2-17, the owner's answer of 2026-10-11; where the process table cannot read sessions, scripts share the one budget); past it, its calls are refused before anything is done and the audit says so once; a person is never limited and a stop never refused (W1B-26, owner's decision 2026-10-10). Every removal says whether age or size took it, and `yam access log` and the Access screen name each day removed. Typed text and printable keys are recorded as their length — a secret typed key by key would otherwise be recorded one key at a time — unless the person turns on `audit.typedText`, and then never for a value in `secrets` or a field the platform marks secure. Named non-printable keys and chords (`Return`, `ctrl+s`) are recorded by name. Window titles are recorded only if the person turns on `audit.titles`. Reads by the person are not recorded; every agent read is.

The broker's in-memory event store (`packages/surface-control/src/events.ts`) stays as the per-session view; the audit is what outlives it.

## 10. The `display` surface

### 10.1 Session and snapshot

`SurfaceKind` gains `display` (not *screen*, which already names the screen model's screens). `connect {display: "primary" | "<display id>"}` opens a session on the `display` adapter; `targetIdFor` keys it `display:<id>`, and holds and leases are keyed by that target (§3.5), so one hold covers the display however many sessions name it. The id is the one the display adapter answers for the name (§4, W5-174), not the call's spelling: a Mac's `primary` and `1` are one target, and so are its second monitor and the primary, which share the one pointer; two X displays (`:0`, `:99`) are two (W5-178). Keying by target also tightens `app:` and `attach:` sessions, which today hold per session; that is listed in §18.

**One monitor (W5-300; the owner, 2026-11-03: "Connect opens one monitor").** A connect by a monitor's own id that is not the primary's (a Mac's second CGDirectDisplayID, Windows' `\\.\DISPLAY2`, a RandR monitor after the first) opens a session for that monitor alone: `nameDisplay` answers it as the `monitor` of the display a session opens, and the session holds it. Its names are the monitor's, so every later check is decided on it (§4). Its screenshots are that monitor's: by default, and when a call names it; one of another monitor is refused, saying which the session holds. Its points never leave it: a point is in a frame of that monitor (the default; the frame's own pixels, its origin the monitor's top-left in display space), or in display space (§11.1, the display's units, its origin the primary's top-left) naming that monitor, and a point anywhere else is refused `INVALID_ARGUMENT`, `next: screenshot`, "This session holds the display 2 alone, and (x, y) is not on it", before anyone is asked and before anything is sent. Its hold is still the whole display's (`display:primary` on macOS and Windows, the X display on X11), whose one pointer it shares. A connect with no display, or by the whole display's name, is the whole display, as before. A pointer event with no point acts where the display's one pointer is: when that is off the monitor it is refused `INVALID_ARGUMENT` in the same words, saying where the pointer is ("…, and the pointer is at (x, y), which is not on it"), before anyone is asked and before anything is sent, and again at the send; a point earlier in the batch puts the pointer on the monitor, so the act after it runs there (W5-510). Its snapshot lists that monitor alone and the windows that show on it, a window across two monitors on both, their boxes in display space as its points are; a window only on another monitor is not listed, not even as *not shared* (W5-511).

```
display "Primary display" [ref=s0]
  monitor "Built-in Retina Display" 1512x982 @2x origin 0,0 display=primary [ref=s1]
    window "Untitled — TextEdit" app=TextEdit box=412,120,640,480 focused [ref=s2]
    window (not shared) [ref=s3]
    window (not shared) [ref=s4]
```

A window node in scope carries `native: { app, pid, windowId, bundle?, exe? }`. A window outside `screen.view` scope, excluded, sensitive and unnamed, belonging to another principal's session, or unattributable is listed only as *not shared* — no application, no title, no box — so the snapshot cannot be used to learn what else is open.

### 10.2 Exclusions and the sensitive set

Hard exclusions, resolved by process identity in **every** adapter, not only the display — the AX and UIA adapters' keyboard and `click at` fallbacks (`packages/adapter-ax/src/surface.ts:886-890`, `bridge.ts:1180-1191`) are guarded by the same focus check — and no grant covers them:

| Platform | Never driven |
|---|---|
| all | Yam's own windows and processes; a `web.attach` endpoint owned by a Yam process (its renderer's debugging port); the terminal that hosts a live cockpit or `yam access watch`, where ancestry identifies it; inside tmux, the terminals of the clients tmux says are attached to the view's session, and where a multiplexer cannot be asked (GNU screen, an untrusted socket, no answer), every terminal while the view runs (W3B-101) |
| macOS | `SecurityAgent`, `coreautha`, `UserNotificationCenter` permission prompts, `loginwindow`, any window while Secure Event Input is on |
| Windows | `consent.exe` and the secure desktop (unreachable anyway), `CredentialUIBroker.exe`, `LogonUI.exe`, the lock screen (`LockApp.exe`) |
| Linux | polkit authentication agents, `gcr-prompter`, screen lockers |

The sensitive set, covered only by a grant that names the application:

| Category | Examples |
|---|---|
| Terminals | Terminal, iTerm2, Warp, Ghostty, kitty, Alacritty, WezTerm, Windows Terminal, `cmd.exe`, PowerShell, GNOME Terminal, Konsole, xterm |
| Runs code | IDEs and editors with terminals (Visual Studio Code, Cursor, JetBrains IDEs, Xcode, Zed); Script Editor, Automator, Shortcuts, PowerShell ISE; file managers that open programs (Finder, File Explorer, Files, Dolphin) |
| Browsers | Safari, Chrome ("Google Chrome" on macOS), Edge ("Microsoft Edge"), Brave ("Brave Browser"), Firefox, Arc, and the others a Mac runs by their own names (Opera, Vivaldi, Zen, Orion, DuckDuckGo, Dia, Comet, ChatGPT Atlas, the browsers' beta, developer and nightly builds) — an address bar opens local files and `javascript:` addresses, and a drop puts a file into a page, outside `web.*` and `file.upload` |
| Credentials | 1Password, Bitwarden, KeePassXC, Dashlane, LastPass, Keychain Access, Passwords |
| System settings | System Settings, Settings, Control Panel |
| OS shell | Spotlight, Alfred, Raycast, Dock, Start menu, taskbar, Windows Search and Run, GNOME Shell's overview and `alt+F2` dialog, KRunner |

OS-reserved shortcuts — `super+r`, `super` alone, `ctrl+alt+t`, `cmd+space`, `alt+F2` — need `input.system`, because the operating system or window manager consumes them and the focused application the guard checks never sees them. The lists are data in the contract package, and an addition is a reviewed change.

**A denial or an ask by `exe:` names a program that is there** (W5-78): one whose path is no file or is a folder could never match a window's program, so it is refused when it is given, as a known program by such a path is — an agent's request too, since deny-always makes a denial of what it asked for — naming the one program of that name in the usual places when there is one (on macOS 26 a denial of `exe:/applications/textedit.app/contents/macos/textedit`, where Finder shows TextEdit, named no file, since TextEdit is in /System/Applications, and a click on TextEdit went through), and one already in a person's policy is kept, never dropped, and said by `yam access grants`, the broker's list of grants and `yam surface doctor` as a denial that names no program and so stops nothing.

**On Linux X11** (CA-K05) an application is the process the X server says owns its window, known by its executable's file name and the name the system keeps for the process (`/proc/<pid>/exe`, `/proc/<pid>/comm`) — never a class or title a client writes — and `exe:<real path>` names one executable. A person's name for one ("Chrome", "GNOME Terminal") is a row of the contract's `LINUX_APPLICATIONS`, which also puts each category of the sensitive set into executable names (terminals, programs that run code, browsers, credentials, settings, the shell) and lists Linux's hard exclusions by name (polkit authentication agents, `gcr-prompter` and the password prompts, the screen lockers). A window whose owner matches no row is an ordinary application, named by its executable's file name, which `*` covers; a window the server cannot attribute is refused and masked. The table is the floor, not the whole set (W3B-112, the owner's answer of 2026-10-18): each round of re-checks found terminals, browsers and interpreters no row listed, and a name list cannot be complete. So an application is also in the sensitive set by its identity, as files the system keeps say it — never what a window says of itself: on Linux, a desktop entry (`applications/*.desktop` in the XDG data directories, Flatpak's and Snap's exports) whose `TryExec` or `Exec` resolves to its executable — by absolute path or a fixed search path, not the broker's — and whose `Categories` say `TerminalEmulator`, `WebBrowser`, `IDE`, `Development` with `TextEditor`, `FileManager`, or `Settings`; on macOS (with CA-D02's guard set), the `Info.plist` of each bundle its executable lies in — a known bundle identifier, a handler for `http` or `https` (a browser), a bundle that opens shell scripts and executables (a terminal), or the developer tools category (runs code); anywhere, an executable that is a shell, an interpreter or a package runner, the dynamic loader run as a program, a script whose `#!` line names one, and a copy of one the floor or a desktop entry puts in the set, by its contents. Identity only adds to the set. The decision point judges each window a batch touches this way, and the guard set carries the running executables it adds by real path as the system spells it (W5-121: macOS's `ps -o comm=` gives the path a process was started by, in whatever case, and the driver's owner is `proc_pidpath`'s), as of its last look at what runs. What it still misses: a terminal under a name no row lists, with no desktop entry or bundle that says what it is, built rather than copied (T4).

**On Windows** (CA-D03, W5-41) an application is the process Windows says owns its window (`GetWindowThreadProcessId`), known by its executable's file name as `QueryFullProcessImageName` gives it (`WindowsTerminal.exe`), in long names: that gives the path a process was started by, which may be by short names (`POWERS~1.EXE` for `powershell.exe`), and the helper asks `GetLongPathName` for a path with a `~` in it, never a share's (W5-122); a scope may leave out the `.exe`, and `exe:<full path>` names one executable. A person's name for one ("Windows Terminal", "Chrome") is a row of the contract's `WINDOWS_APPLICATIONS`, which puts each category of the sensitive set into executable names (the console host, Windows Terminal, `cmd.exe`, PowerShell, WSL and the other terminals; editors, IDEs, the script hosts and File Explorer, which is the taskbar and the Run dialog too; the browsers; the password managers; Settings, Control Panel, the management console, Registry Editor and Task Manager; the Start menu and Windows Search) and lists the hard exclusions above by name, with the password prompts of `pinentry`. Before W5-41 every platform but macOS took Linux's table, so on Windows `*` covered the terminals and nothing excluded `consent.exe` by name. The table is the floor there too, and an application is also in the sensitive set by its identity, as its own file says it (W5-45): its executable's version resource (`VS_VERSIONINFO`), Windows' `Info.plist`, which the broker reads from the file itself — an `OriginalFilename` (the name the file was built under, which Microsoft documents as how a program tells that a file was renamed) or an `InternalName` the table lists, with Windows' `.MUI` taken off and `.exe` put on where it is left out (`Cmd.Exe.MUI` and `cmd` are `cmd.exe`), is in that row's category, and one that names a shell or an interpreter runs code — and a copy, by its contents, of one of the table's executables where Windows keeps them (`%SystemRoot%`, `System32` and `SysWOW64`, and their `WindowsPowerShell\v1.0`). Anyone can write a version resource, and identity only adds to the set: a forged one makes its own program need a grant that names it, and takes nothing from any other. The decision point judges each window a batch touches this way, and the guard set carries the running executables it adds by full path, from `Win32_Process` asked of Windows PowerShell as macOS asks `ps`, never waited for. An executable on a share (`\\server\…`) is not read, so a share that does not answer cannot hold the broker. Before W5-45 none of this was read on Windows, and a renamed copy of `cmd.exe` was an ordinary application, which `*` covered. What it still misses is T4's: a terminal under a name no row lists, built rather than copied, whose version resource does not say what it is. The table, and what Windows' own executables say of themselves, are from Microsoft's and each program's documentation until p4 reads a process table, and a renamed copy of `cmd.exe` and of `powershell.exe`, in the guest.

**Yam itself.** Yam is excluded from every agent permission — `app.drive` and `web.attach` included — unless a person names it, and no wildcard covers it. A grant that names Yam lasts an hour at most, unless it is to a paired agent (W2-35, the owner's answer of 2026-10-11): the time-boxed grant that names Yam for scripts (W1B-17) refused only *always*, and `--until 3650d` was taken. Allowing a request makes a grant, and is held to the same hour unless the agent that asked is paired (W2U-71): allowing `app.drive ["Yam"]` with `--until 3650d` made a grant until 2036. An approval until the agent disconnects is left as it was; whether it too must end within the hour is a question for the owner. A grant names Yam when an entry of its scope, never a wildcard, is one of Yam's names or, for `web.attach`, an endpoint Yam's own process serves — its renderer's debugging port, which an agent is refused as it is refused Yam by name. The hour, and the inert answers below, ask that one rule (W2U-26): each had spelled out Yam's names alone, and a `web.attach` grant of that port let an agent join Yam's renderer for ten years with the app's answers live. A packaged Yam refuses `--remote-debugging-port` and the inspector switches unless a person turned on a developer setting; The setting is per profile, so `yam eval self` and every other harness that drives the packaged app start it on a throwaway profile (`--user-data-dir`) with the setting on, never the person's own — which is also how `yam eval self` runs off a person channel, in CI (W1B-31, owner's decision 2026-10-10). A refusal names the setting's path and which of its checks the setting failed — no file, another user's, writable by others, not JSON, or not `{"allowDebugging": true}` — so a setting that looks right and is refused says why (W4-144). That any program of the user's could do the same is the same-user residual of §17 T1. The self-test suite (`evals/self/yam-on-yam/drivers.mjs:173`, which passes `--allow-app '*'` today) names Yam. On the display Yam is known **by identity, not by a list of paths** (W3A-10, the owner's answer of 2026-10-13; W2-39): a process is Yam's when its executable is one of Yam's by its contents — a fingerprint of its size and its first and last mebibyte, learnt from the app's own connection (judged by the executable's real path and the build beside it, §3.3), from an executable whose path is Yam's shape, and kept in `<state>/access/yam-executables.json` — so a copy of Yam's executable at another path is Yam; and when it descends from a process Yam runs as itself — the app, the broker — unless the broker started it for a session, as a browser an agent opens is. The decision point refuses such a target before anything is asked (`excluded`, "That would reach a window no agent may use."), and the guard set the driver checks every event against carries the fingerprints and the processes, so a copy that appears after the batch was decided is refused where it is injected. While any agent may drive Yam, the app's decision controls — approve, grant, resume, confirm, share — are inert and say an agent can use Yam right now, and to answer from a terminal: `yam access watch` shows the request and takes the answer (CA-X04: no id for a person to copy by hand). They are refused, not only drawn inert: the broker refuses the app's channel every call that raises access — approve, grant, share, confirm, resume, pair, rename, adopting the broker, asking the OS for a permission — while an agent may drive Yam through it, and the app's service, which answers through every broker it follows, refuses it while an agent may drive Yam through any of them, each with a sentence that sends the person to a terminal of their own; lowering access, and the person's own terminal, are as they were (W2U-69). An agent may drive Yam while a grant names Yam for it, while a session on Yam is shared with it (W2-12), and while a session on Yam that it — or a script — opened is open: `app.drive` is decided as a session opens, not at each act on it (§4), so taking back the grant it was opened under, or its hour running out, leaves the session and what is done in it as they were, and the session counts until it closes (W2U-27). Each broker knows only its own grants and sessions, and the app answers the requests of every broker it follows (W2-15), so the status it reads carries who may drive Yam on each of them: one broker's driver turns the app's answers off for all (W2U-28). The cockpit's decision keys are disabled while any agent may type into a terminal whose ancestry does not prove it is not the cockpit's; a grant naming a terminal application says that it covers any cockpit running in it. An agent may type into a terminal while a grant of `input.keyboard` or `app.drive` names a terminal application for it — or an application that may host one: a program that runs code (an editor's integrated terminal is its window) or an interpreter or a shell, which a terminal written as a script runs as (Terminator is `python3`) — (`*` and a whole display never do, §4), and while an application session on a terminal that it — or a script — opened, or that a person shared with it, is open (W2U-27). A paste with the pointer types too (W4-43, the owner, 2026-10-25): a grant of `input.pointer` naming a terminal counts while any agent may copy into the clipboard (`clipboard.write`: a menu's Paste puts in what was copied) or read it (`clipboard.read`, which an X11 middle click needs, and the middle click pastes what is selected); whose clipboard grant it is does not matter, since one agent may paste what another copied. The pointer alone on a terminal is not counted: a menu's Paste then puts in only what the person copied. A drop onto a terminal types too (W5-10, the owner, 2026-10-30: "Count a drag onto a terminal (Recommended)"): a press on one window released over a terminal — a drag's end, or an `up` after a `down` on another window, in the batch or held from the last call — drops what was dragged there, text another window holds or a file's path, and the terminal types it. So it needs what typing there needs, `input.keyboard` on a grant that names the terminal (the plan marks the release a drop, and the decision point asks for it), and whoever may drop there counts by that grant. A batch that drops needs it on every terminal its pointer lands on, and while it runs its pointer reaches no terminal its keyboard does not: an earlier event of the batch may raise a terminal under a drop the plan saw over another window, and a point on the display, unlike one in a screenshot, carries no window the helper checks the drop against. A drag inside one terminal window is a drop there too (W5-111, the owner, 2026-11-01: "Count it as typing (Recommended)"): a terminal takes a drop of its own selection onto its prompt and types it (macOS Terminal did, in the wave 5 guest, with the pointer alone), so a release over the window its button went down on drops when the pointer moved between them — a `move` or a `drag` in between, or the press and the release at different points, in the batch or with the button held from the last call — and needs `input.keyboard` on that terminal; the request says so in plain words ("drag in Terminal, which can type what is dragged there, so it needs the keyboard"). A drag that selects text in a terminal counts too. A click — a press and a release at one point, nothing moved between — a move and a scroll inside a terminal stay pointer-only, as the owner's rule of 2026-10-25 keeps them. Ancestry never proves a terminal is not the cockpit's — a multiplexer's server is no terminal's child — so any such terminal counts, on any broker the view follows: the broker's status says who (`terminalTypists`), and the cockpit's and `yam access watch`'s keys that raise access — approve, grant, confirm, resume, a switch or a known program raised — do nothing then, say why, and send the person to `yam access approve` in a terminal no agent may type into. The broker refuses a live cockpit's or watch's own process every call that raises access while one of its agents may type into a terminal; no, stop and taking back are as they were, and so is the person's command line in another terminal (W3B-56).

## 11. Frames and coordinates

### 11.1 Spaces

| Space | Unit | Origin | Used by |
|---|---|---|---|
| Display | the OS's logical points (macOS points, Windows physical pixels after per-monitor DPI awareness, X11 pixels) | the primary monitor's top-left; others may be negative | drivers |
| Frame | pixels of the image the agent was given | the frame's top-left | agents, by default |
| Viewport | CSS pixels | the page's top-left | web sessions (CC-12) |

A frame records `origin` (display space) and `scale` (display units per frame pixel). `toDisplay(p) = origin + p × scale`, rounded to the nearest display unit; `toFrame` is its inverse. Frames are immutable; they are invalidated by a change of display configuration and otherwise kept for ten minutes, because staleness is decided by what is under the point (§11.3), not by a clock. A point given before any frame exists is refused with `next: screenshot`.

### 11.2 Scaling to what agents can read

`screenshot` takes `maxLongEdge` and `maxPixels`. The `computer` profile defaults them to 1568 and 1,150,000 — the limits Anthropic's computer-use documentation gives for most models, which also recommends scaling a screenshot and scaling coordinates back rather than sending a full-resolution display; newer models accept 2576 and about 3.75 megapixels, and a profile option raises them. Scaling is area-averaging over raw pixels, in TypeScript, so all three drivers share it.

### 11.3 Staleness (CC-08)

Before dispatching a pointer event addressed to a frame, the driver resolves the window under the display point and compares it with the frame's window table: the same application passes by default, the same window id in strict mode. A changed display configuration (resolution, scale, arrangement) invalidates every frame of that display. A refusal names what changed and carries `next: screenshot`.

The table answers a point as the window system's own hit-test does. A window that takes no pointer input there — another program's click-through window, an on-screen display or a key-cast whose X SHAPE input region is empty — is looked through to what is below it, by the frame's table as by the server (the owner, 2026-10-25, W4-35). Before, the table put that window at the point while the click went to the application below, so every fresh frame there was stale, for good, and an agent told to take a new screenshot looped. Its pixels are still masked (§11.4). Where the input shape cannot be read the window is taken to take input wherever it is drawn, and the table never looks through it. On macOS, which has no input shape to read, a point there resolves to the window below only where the platform's own hit test names that window, when the batch is planned and again when it is sent (the owner, 2026-11-01: "Look through such windows"; §12.4, W5-20).

### 11.4 Masking (CC-09)

Masking starts from nothing rather than from everything. The image begins opaque; from the window table, in stacking order, the visible region of each window that is in the `screen.view` scope, attributable, not excluded, not sensitive-and-unnamed and not another principal's session is revealed from the display grab. A window above it that is out of scope, unattributable or translucent keeps its region opaque. Notifications, override-redirect menus of other applications and compositor-drawn surfaces are unattributable or out of scope, so they stay opaque by default rather than by a rule someone has to remember. A window that takes no input — a click-through display that a point passes through (§11.3) — is masked by what it draws, as any other: where a point goes changes nothing of what is revealed (W4-35). On macOS too, where the window server's list has no input shape and a click looks through another program's window that ignores the mouse only by the hit test (§12.4; W5-20, the owner, 2026-11-01: "Look through such windows"), that window stays in the table and is masked in every screenshot, the agent's included (D4, "mask for everyone"). The window table is read before and after the grab; if it changed, the screenshot is taken again, up to three times, and then refused. Secure text fields inside revealed windows are painted where the platform says where they are. The overlay (PA-19) is skipped by its window id.

**A screenshot of an application's session** (`ax` on macOS, `uia` on Windows) is masked the same way, whoever takes it, and shows that application alone: the guard set's `view` is the application's own processes — the processes its session drives, or the application's names where the adapter cannot say — whatever wider view the principal holds, and the broker takes it through a display opened only to look (no stop chord, no watch of a person's hand). An agent's is decided first (`screen.view` on that application, W4-146). A person's, on the app or in a terminal, and an unattributed client's ask nothing — `screen.view` is an agent's grant — and show the same image (W4-147). The owner chose this on 2026-10-30: "Mask it for everyone (Recommended)", narrowing D4. `act screenshot` on such a session, which is the adapter's own capture of the whole screen and has no masked form, is refused to anyone and sends them to the screenshot operation. A session that names no application is refused, never the whole screen. Where the display cannot be opened to look, or the operating system holds another program to its permissions (§13.3), it is refused, naming the application, and nothing falls back to the adapter's capture. On Windows it is the Windows driver's masked capture (CA-D03), the one a display screenshot there uses: its window table names a Store application's frame by the application (W5-43), and the application is judged by Windows' catalogue (W5-41). Until p4 measures that table in the Windows guest, it rests on Microsoft's documentation (spikes/windows-helper.md).

The frame and the MCP result say which regions were masked and why — "not shared", "secure field", "changed during capture" — without naming what was there, nor how many windows it was or where each lies: a region is the masked area cut into rectangles, not a window, as the snapshot withholds a masked window's box (§10.1; W3A-13). Masking happens on raw pixels before anything is kept. Where the platform's capture tool can only write a file (`screencapture` on macOS), the file is written into an owner-only directory, masked, and deleted at once; the signed macOS helper (§13.3) would capture into memory.

### 11.5 Where images go

The broker writes every screenshot into its own store and returns the path; it never writes to a caller's path. `yam surface screenshot --path` copies the stored file to the path the person named; the service's preview route (`packages/service/src/server.ts:968-1012`) reads the stored file instead of passing a temporary path; `AgentSurface.screenshot(path)` keeps its signature, and the broker is the only caller that chooses the path. The same rule closes `act screenshot`, whose `args.path` every adapter honours today (`packages/adapter-playwright/src/surface.ts:1380-1383`). Stored screenshots are deleted as soon as they have been returned, unless the person turns on retention (0 to 30 days), because a screenshot holds whatever was typed on it. The MCP tool returns the image inline when it is under 5 MB, as `surface_screenshot` does now, and `surface_screenshot`'s own directory under the system temporary folder (`packages/mcp/src/server.ts:1286-1288`), never cleaned today, moves into the store.

## 12. Input

### 12.1 The operation

```ts
interface InputRequest {
  session: string;
  frame?: string;                 // default space for every point in the batch
  events: InputEvent[];           // 1..50
  screenshot?: boolean;           // return a fresh frame after the batch settles
  secrets?: string[];             // as for act
  idempotencyKey?: string;
  intent?: string;
}
type Point = { x: number; y: number } | { x: number; y: number; space: "display"; display: string };
type Mod = "shift" | "ctrl" | "alt" | "super";
type InputEvent =
  | { type: "move"; at: Point }
  | { type: "click"; at?: Point; button?: "left" | "right" | "middle"; count?: 1 | 2 | 3; modifiers?: Mod[] }
  | { type: "down" | "up"; button?: "left" | "right" | "middle"; at?: Point }
  | { type: "drag"; from: Point; to: Point; button?: "left"; modifiers?: Mod[] }
  | { type: "scroll"; at?: Point; direction: "up" | "down" | "left" | "right"; amount: number; modifiers?: Mod[] }
  | { type: "type"; text: string }
  | { type: "key"; keys: string; repeat?: number }            // "ctrl+s", "Return", "ctrl+a Delete"
  | { type: "keyDown" | "keyUp"; key: string }
  | { type: "hold"; keys: string; durationMs: number }
  | { type: "wait"; durationMs: number };
```

**Resolved first, then run.** Before any event is injected, the broker resolves the whole batch against its frame: the application under every point, the focused application for key events that come before any click, the permissions each event needs (pointer, keyboard, `input.system` for reserved chords, `clipboard.*` for copy, cut and paste chords and the X11 middle click), and the text it would type. If anything would need a person, one request covers the batch (§7.1), and *Allow once* approves that batch by hash; nothing is asked halfway through. Then the events run in order, each checked again at the moment of injection (§12.4), because the screen can change between resolution and injection.

The result lists one outcome per event — `succeeded`, `failed`, `refused`, `not-run` — with the application that received it, the element where hit-testing found one, progress for a `type` that stopped part-way, and the cursor position after the batch in the batch's frame space. The envelope's status is the first non-success, as in the computer-use batch convention: run in order, stop at the first failure, answer every event. `verified` is false: dispatch is not proof of an outcome (`SF-11`).

**Limits**, each configurable per grant: 50 events per call, 50 events per second, `hold` and `wait` at most 10 s (the computer-use vocabulary allows 300 s; a longer hold is a request for a person, not a default), typing paced at 8 ms per character.

**Drags are checked at both ends.** The application under the end point is resolved with the batch. If a drag is refused or stopped after the button went down — a `drag` event, or a batch's own `down` followed by a move, abandoned before its `up` or with its `up` refused — the helper moves the pointer back to where the button went down, presses Escape (where the keys would reach an application in scope; not for the stop chord, whose own Escape the person is holding) and releases the button there, so neither a refusal nor a stop becomes a drop onto the window under the pointer (W3B-68). A press that never moved is released where it is. A helper that hung is ended, and its release-only replacement (§8) moves back to where each button went down, as the mirror and the pressed note record it, and lets go there; a note whose helper is gone is let go of the same way (W3B-68).

**A button held across calls** (CA-K11; the owner's answer to W3B-07, 2026-10-17). A batch that ends with a button its own `down` pressed, and nothing refused, keeps that button down for the next call; every key, and every other button, is let go as before. The result says so, `held: { button, letGoAfterMs }`, and `DisplayDriver.held()` names it with where it went down. While it is down, a call on that session may only move the pointer, wait, take a screenshot or let go of it: any other event is refused `BUTTON_HELD`, and lets go of it. It is let go where it went down — moved back there, Escape first where the keys reach an application in scope, as a refused drag is — after 10 s with no call on the session, on a stop, on any refusal of the owner's call (the decision point, the gate, a stale frame, an event in the batch), before a person is asked about a call, and when the agent's connection ends — its goodbye, or its server found gone by §3.4's liveness check, which a connection's close prompts: a server killed with SIGKILL, its button held, is found gone as its connections close, and the button let go then, not after the 10 s bound (W4-77; the owner's answer (a), 2026-10-30). The broker keeps an idle connection open past the bound (§3.4) so that the holder's is open while the button is down; a server killed after its client closed its connections on its own is let go of at the bound, or at the sweep if that comes first. Each bound is kept twice: by the helper, which counts its own requests and reads the stop file, so it holds while the broker's loop is blocked, and by the broker, a second later, so it holds while the helper has stopped answering (the watchdog ends it, and the replacement lets go at the origin). An `up` with its button not down is refused `NOT_HELD` and sends nothing: a release nobody here pressed could be a person's. Another session's mutation on that display is refused `CONTROL_BUSY`, naming the holder, while the button is down. Keys are never held across calls; `hold` is the bounded way to keep a chord down.

**One agent, one queue.** Today a second mutation on a target with a lease in flight is refused `CONTROL_BUSY` naming the holder, even when the holder is the caller itself (`packages/surface-control/src/coordination.ts:142-147`). MCP hosts issue tool calls in parallel, so an agent would be refused by its own previous call. Calls from one principal to one target therefore wait for each other, in arrival order, within the first call's deadline; calls from *different* principals keep today's refusal.

### 12.2 Key names

Key names follow X keysyms (`Return`, `Tab`, `Escape`, `BackSpace`, `Page_Up`, `F1`…), which is what agents trained on computer use emit, mapped per platform by one table in the display adapter. The table also accepts the aliases agents send — `Enter`, `Esc`, `Del`, `ArrowUp`/`Up`, `PgDn`, `cmd`/`command`/`meta`/`win` as `super`, `option` as `alt`, `control` as `ctrl` — and space-separated sequences (`ctrl+a Delete`). `super` is the Windows key, Command on macOS, and Super on Linux. An unknown name is refused before anything is dispatched, with `details.suggestions` naming the closest known keys.

### 12.3 Typing

Text is typed as Unicode where the platform can (macOS `CGEventKeyboardSetUnicodeString`, Windows `KEYEVENTF_UNICODE`); on X11 by keysym, temporarily remapping a spare keycode for a character the layout lacks and restoring it afterwards. A character that cannot be produced refuses its event before the first character of it is sent. Focus is checked before every character and again after it (§12.4), so a string cannot follow focus into another application; a refusal says how many characters were typed.

### 12.4 The guard, next to the injection (CC-06)

The broker resolves the grant into a guard set before dispatch — the applications the principal may point at, the ones it may type into, the hard exclusions, the reserved chords and clipboard chords it may or may not press, and the frame's window table — and sends it with the batch. The helper checks each event against it immediately before injecting: hit-test for pointer events, the focused element's owning process for each key event and each typed character — taken from the system-wide accessibility focus on macOS, because a non-activating panel such as a launcher takes keys while the frontmost application stays the same. It compares an executable's full path as the decision point does (§4; W5-120): on Windows without case.

How close the check sits to the injection depends on the platform, and the design says which rather than claiming it is closed:

| Platform | Check and inject | What remains |
|---|---|---|
| X11 | Inside `XGrabServer`/`XUngrabServer`, so no other client changes the window tree between them. What the guard sees: the windows under the point as the server's own hit-test finds them (`XTranslateCoordinates`) — past another program's click-through window, as the frame's table now passes it too (§11.3; W4-35) — the focus chain for keys, another client's active pointer or keyboard grab (by trying its own), and another client's passive grab of the press's exact combination — core and XInput 2, on every window from the root to the target or the focus — by trying the same grab, which the server refuses when another client holds it (W3A-37) | Nothing between check and inject; the grab is held for one event. Not seen: a passive grab of a button pressed with no modifier held, which is not tried because window managers grab the plain buttons on every window for click-to-focus and pass the click on — a program that takes plain clicks that way gets them; nor a grab of the button with any modifier, of one kind (core or XInput 2), on a window below the root, which is how mutter does click-to-focus on every window it frames, giving each press back (W5-410): it is told from a binding by trying every modifier but the locks at once, the other kind is still tried there, and the window manager's own binding of that kind on that window is not seen; which client holds a grab, so the guard cannot tell the application's own passive grab from another's, and refuses both; and any program with access to the display, which can use XTEST itself (§13.2) |
| macOS | Keys are posted to the granted process with `CGEventPostToPid`, so a change of focus cannot redirect them; pointer events go through the HID tap after a hit-test. The window server lists no input shape, so another program's window that ignores the mouse (`ignoresMouseEvents`: a key-cast, a glass overlay) is the frame's window at every point it covers. The owner, 2026-11-01: "Look through such windows" (W5-20, W4-35's macOS half). A point whose topmost window in the frame belongs to another program resolves to the window under it only when macOS's own hit test (Accessibility's `AXUIElementCopyElementAtPosition` on the system-wide element, then its process and that process's topmost window there) names that window, of the same process, at that point — asked when the click is planned, and again when it is sent, where this hit-test then checks each event as before. A hit test that is unavailable, fails or names anything else leaves the point on the overlay, refused as before; the overlay stays masked (§11.4) | A window that moves under the pointer between hit-test and routing. It is said, not prevented (W4-102): the helper's monitor reads where the window server routed Yam's own stamped press (`kCGMouseEventWindowUnderMousePointerThatCanHandleThisEvent`), and a click that went to another window than the one checked fails `ROUTED_ELSEWHERE` (the envelope's `OUTCOME_UNKNOWN`, with `details.kind: "routed"`, the window checked and the one reached) instead of succeeding. Without Input Monitoring there is no monitor, and the residual is unsaid |
| Windows | Hit-test or foreground check, `SendInput`, then the foreground and the window under the point are read again; a change stops the batch and is reported | One event can land before the change is seen |

**Grabs** (W3A-02): an in-scope application's own menu that grabs the pointer or keyboard — a context menu, a `<select>` popup — is refused like any other client's grab, because the server does not say who holds one; the agent is told so in words ("Something has taken the pointer for itself, often an open menu, and the system does not say which program holds it…"), and to choose another way through the application or ask the person. An application also holds the pointer for a moment after a press or release (Chromium, after a drag or a click): before a pointer event within two seconds of its own press or release, the helper waits, outside its server grab, for that grab to end (Chromium lets go in 10–19 ms; the bound is generous, as the wait costs time only while a grab is held and a stop lands within it), and a grab still held then is refused with a sentence that names both what most likely holds it — the application finishing with the pointer (wait a moment) or a menu that press opened (another way, or the person) — since the server does not say which (W3B-65). Attributing grabs through the RECORD extension is left: it would mean recording every client's requests. **What the guard's own probes do** (W3A-40): trying a grab sends the windows it is tried on `NotifyGrab` focus and crossing events, out-of-scope ones among them; and the guard's account of what Yam contains keeps W3A-37's limits — a plain button's passive grab is not probed, which client holds a grab is not known, and a program that uses XTEST itself is not stopped.

A menu, a tooltip, a drop-down or a system panel is a window of its own — on X11 often an override-redirect one that no window list publishes, on macOS sometimes another process entirely (the open and save panel of a sandboxed application is a remote view service). The guard attributes such a window to the application that owns it — the X Resource extension's client id, then `WM_TRANSIENT_FOR`; the owning window on Windows; the requesting process on macOS — and refuses a window it cannot attribute. [The spike](spikes/x11-xtest.md) found a context menu silently swallowing a click and eighteen keystrokes that were aimed elsewhere; without attribution a granted application's menu would be refused and another application's menu could be driven.

### 12.5 Settling and looking again

`computer_*` input tools, and `input` with `screenshot: true`, wait for the screen to settle — no change between two cheap captures 100 ms apart, bounded by 1 s — and return a fresh frame with the result. That is how an agent stays in the frame it is pointing into without a separate call, and why most staleness refusals never happen.

### 12.6 Inside a page (CC-12, CA-K09)

A web session's `screenshot` answers a frame of its viewport (§11.1): `display: "viewport"`, `origin` the top-left of the region captured in CSS pixels from the page's top-left (0,0 for the whole viewport), `scale` CSS pixels per image pixel, so `toViewport(p) = origin + p × scale`, rounded, as on the display. Within the limits of §11.2 the image is CSS-pixel sized (`scale` 1); past them Chromium scales the capture and the frame says by how much, and another browser refuses rather than break the limits. A frame is kept ten minutes and refused sooner when the page in front is another one or the viewport has changed size, with `next: screenshot`; a point before any screenshot, or in display space, is refused before anything is sent.

`input` on that session runs through the page's own mouse and keyboard (Playwright's `page.mouse` and `page.keyboard`, which the browser delivers to the page as trusted events), and nowhere else. It is governed by `web.open`, under which the session was opened, and by the rules any act on the session has — whose session it is (PA-15), a stop, a hold — and needs no operating-system permission, no guard set and no helper, because nothing it sends leaves the page. The broker's dispatcher sends a web session's batch to its adapter's `input`; a session that is neither the display nor a page — a native application's — takes no input by point and is refused there (`UNSUPPORTED_OPERATION`), with or without an input grant, before its adapter is called. CC-12's native half, a native application's own windows, is CA-D06's. The key names are §12.2's, mapped to a page's keys; what a page cannot do is refused in words before anything is sent: a chord the operating system keeps for itself (it would reach only the page), the stop chord, a clipboard chord (the clipboard is the computer's, not the page's), a middle click on Linux (it pastes the primary selection), and F13 to F24, which a page's keyboard does not have. A wheel click scrolls 100 CSS pixels. The audit has one `input` entry per batch, as for the display (§9). The Playwright adapter offers it; the BiDi adapter does not yet (its `input.performActions` and `captureScreenshot` could carry it), nor does any other.

## 13. Drivers

### 13.1 The interface

```ts
interface DisplayDriver {
  readiness(): Promise<DriverReadiness>;               // OS permissions, holder, session type, tools
  monitors(): Promise<Monitor[]>;
  windows(): Promise<WindowInfo[]>;                    // stacking order, owning process, owner window, bounds, opacity
  capture(monitor: string, region?: Box): Promise<RawImage>;
  run(batch: DriverBatch, signal: AbortSignal): Promise<DriverOutcome[]>;   // guard inside
  release(): Promise<Released>;                        // everything in the pressed set
  focused(): Promise<WindowInfo | undefined>;
  hitTest(point: DisplayPoint): Promise<HitTest>;      // window, owning process, element where possible
  grabStop?(chord: string, onStop: () => void): Promise<boolean>;   // where the OS allows it
  clipboard?(op: ClipboardOp): Promise<ClipboardResult>;
  watchPhysical?(handler: (e: PhysicalInput) => void, signal: AbortSignal): Promise<void>;
}
```

Every driver is a long-lived helper speaking JSON lines on standard input and output, so a batch costs one write, not one process; it registers in `<state>/helpers/` so a stop can reach it without the broker (§8). Helpers are started by absolute path from a fixed list of system locations, with the interpreter's isolated mode (`python3 -I`, which ignores `PYTHONPATH` and the user's site directory), so neither the broker's starter nor an agent's environment chooses the program the guard runs in. The bridge rule already in the repository holds — no native module, nothing compiled on install, a program the platform ships (`packages/adapter-uia/src/bridge.ts:12-23`) — with one decision left to a spike on macOS (§13.3).

### 13.2 Linux X11

Python 3 with `ctypes` over `libX11`, `libXtst` and `libXRes`: `XTestFakeMotionEvent`, `XTestFakeButtonEvent` (buttons 4–7 scroll), `XTestFakeKeyEvent`; `XQueryPointer`; the window table from `XQueryTree` on the root, so override-redirect windows are in it, with owners from `XResQueryClientIds` — a pid the X server knows, not one a client wrote — and `WM_TRANSIENT_FOR` for transients; `XGrabServer` around each check and injection; `XGetImage` for capture, raw pixels handed to TypeScript; `XGrabKey` for the stop chord. The X Resource extension is a readiness row: the spike's own container lacks `libXRes`, and without it every window the X server cannot attribute is refused and masked rather than trusted. Python 3 is already required by the AT-SPI bridge and the terminal's pty fallback. [The spike](spikes/x11-xtest.md) drove a headed Chromium under Xvfb with this approach: clicks landed on the exact pixel, double click, right click, wheel, an 18-character string, a chord and release-all all arrived as trusted events, at 5–31 ms per pointer action.

On X11 any program with access to the display can use XTEST itself, without Yam; the design states that rather than implying the guard contains it.

### 13.3 macOS

Two candidates, decided by the first macOS task's spike:

- **A long-lived `osascript -l JavaScript` helper**, the machinery `packages/adapter-ax/src/bridge.ts` already uses, calling CoreGraphics through the Objective-C bridge: `CGEventCreateMouseEvent`, `CGEventCreateKeyboardEvent`, `CGEventKeyboardSetUnicodeString`, `CGEventPost`, `CGEventPostToPid`, `CGWindowListCopyWindowInfo`, and `AXUIElementCopyElementAtPosition` and the system-wide focused element for hit-testing; capture with `screencapture -x` per region into an owner-only directory. Nothing to ship.
- **A small Swift helper inside Yam.app**, signed with the app, using ScreenCaptureKit and the same CoreGraphics calls. Captures into memory, filters windows in the OS rather than after the fact, and has a stable OS-permission identity; a binary to build, sign and ship, and nothing for an npm-only install.

The spike answers: can the JXA bridge pass a `UniChar` buffer to `CGEventKeyboardSetUnicodeString`; does `CGEventPostToPid` deliver keys to common applications; what one event costs; which TCC service each call checks (`kTCCServicePostEvent` and Accessibility appear under the same setting); what `screencapture` triggers on current macOS; whether hit-testing through AX is fast enough per event; and whether the helper can register the stop chord without asking for Input Monitoring.

The [spike](spikes/macos-helper.md) answered them in a macOS 26 virtual machine, and D9 chose JXA. What the driver absorbs from it: `CGEventKeyboardSetUnicodeString` is rebound with `ObjC.bindFunction` (the default bridge drops the text without an error), as are the preflight calls the bridge lacks; every unsigned value from the bridge is wrapped in `Number()`; focus comes from AX, never from `NSWorkspace`, which a helper without a run loop sees stale; text is posted one grapheme cluster per event; the first capture raises macOS 26's *private window picker* prompt for the responsible process, which takes the input under it, so it is a readiness row of its own; and Input Monitoring is read from the preflight, never from a tap's creation. A window on a full-screen Space that is not showing is read across every Space (W4-98's residual): Accessibility lists only the Space showing, so the helper asks the window server which Spaces the window is on and whether one is a full-screen Space (`CGSCopySpacesForWindows`, `CGSCopyManagedDisplaySpaces`), and such a window at its display's whole box is maximised whoever made it so; a closed window its application keeps is on no such Space and stays closed (W4-138). Where those private calls are missing, only a window the driver made full screen is read so. A capture is `screencapture`, which the helper waits on while it keeps beating (W4-90): it is told to end at 10 s, killed a second later if it has not, and the answer says which ("its screenshot tool did not end when told to, so Yam ended it"), and that it is still running if even that did not end it.

Whichever wins, the TCC rule is the one the assessment found (`D6`): the OS permission belongs to the *responsible process* of the broker. With the broker started by Yam.app, that is Yam; started from a terminal by an MCP host, it is the terminal — and a terminal or an agent host holding Accessibility and Screen Recording lends them to every shell beneath it, the agent's own included, which can then inject and capture without Yam. So on macOS computer control runs only when the responsible process is Yam; otherwise every input and display screenshot is refused with `kind: "os"`, and the Access screen offers to move the broker under the app when no session is open (`yam access adopt-broker`). *Request* is offered only when the holder would be Yam. The rows are the doctor's own checks, run in the broker's process (`yam surface broker` hands them to it, CA-U06), so `yam access os` and `yam surface doctor --json` agree row for row; the holder is what macOS answers for the screen helper (`responsibility_get_pid_responsible_for_pid`), the process that posts the events and takes the screenshots, so the one macOS checks; every row and each fix names that one holder, on the doctor, `yam access os` and Access alike (W4-11, W4-104: over SSH the accessibility adapter's rows, asked of the broker's own pid, named node while the screen's named osascript), whichever adapters the doctor is asked for: asked for `--adapter ax` alone, it starts the helper for its holder too (W5-110: its Accessibility and Screen Recording rows named node while `yam access os` named osascript). macOS hands responsibility down only from an application launchd started: opened from the Dock or the Finder (LaunchServices), the app, its service and its broker are all held by Yam; a harness that spawns the app's executable directly does not make it Yam's holder: the executable stays under the harness's own — Terminal from Terminal; over SSH the login's process, and the executable's own once that login has ended — and Yam names that holder and refuses (W4-12). This design once said such an executable was its own holder; the guest named its parent, and the naming stays with macOS rather than with that sentence, because the holder is the answer to "which program must a person switch on", and a name macOS does not check would send the person to the wrong row of System Settings. That is why the e2e checks the screen against what macOS says of the broker, and `scripts/os-holder.mjs` launches through LaunchServices. The setting is opened by the service for the app and by the command for a terminal, never by the renderer, and only a system-settings address.

### 13.4 Windows

A long-lived Windows PowerShell 5.1 helper (not `pwsh`, as the UIA adapter requires) with `Add-Type` P/Invoke: `SetProcessDpiAwarenessContext(PER_MONITOR_AWARE_V2)` first; `SendInput` with `MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK` and `KEYEVENTF_UNICODE`; `WindowFromPoint`, `GetAncestor`, `GetWindowThreadProcessId` and `QueryFullProcessImageName` for the guard; `EnumWindows` with the DWM cloaked check for the window table; `BitBlt` of the virtual screen for capture; `RegisterHotKey` for the stop chord. User Interface Privilege Isolation silently drops input to a window of higher integrity, so the helper compares integrity levels and refuses with that reason instead of reporting success — the failure mode the native audit found three times. The same task brings Windows process verification to the handshake (§3.2). A Store (UWP) application's top-level window is a frame `ApplicationFrameHost.exe` draws around the application's own `CoreWindow`; the window table names such a frame by the process of the one `CoreWindow` inside it, never by the host, which would name every UWP application alike (W5-43; spikes/windows-helper.md). The element at a point (CA-D06) is UI Automation's: `AutomationElement.FromPoint`, named only when its process is the window's owner, with the nearest control at or above it that a click acts on (W5-44). Its client is loaded by full name when first asked, never at the build, so a machine without it loses the element and keeps the helper.

### 13.5 Wayland (CC-20)

`org.freedesktop.portal.RemoteDesktop` with `ScreenCast` for pointer, keyboard and capture, through `gdbus` as the AT-SPI availability check already uses. The portal's own dialog is the OS permission; its restore token is kept in `policy.json`. A spike decides whether `gdbus` can follow the portal's request and response signals reliably enough, or whether the helper is Python with `dbus` bindings where present.

### 13.6 Readiness rows

| Platform | Rows |
|---|---|
| macOS | Accessibility (event posting), Screen Recording, Input Monitoring (optional, for CC-16), "Computer control" (the program that holds them and whether it is Yam), "Typing" (Secure Event Input state: no password field holds the keyboard). The two names are the owner's (2026-10-30, W4-66): each row says what is allowed, with who holds it |
| Windows | integrity level and what is above it, the session (console or remote), DPI awareness |
| Linux X11 | display reachable, XTEST present, X Resource extension present, `python3` with `ctypes` at a fixed path |
| Linux Wayland | portal service present, RemoteDesktop version, restore token present |

The rows extend `yam surface doctor` (`packages/cli/src/commands/surface-doctor.ts`) and `probeAdapter` (`packages/surface-control/src/probes.ts`) rather than adding a third reporter, which `D7` warned against.

## 14. Catalogue, transports and the `computer` profile

### 14.1 Operations

Surface operations join `OPERATIONS`; access operations live in `ACCESS_OPERATIONS` (§2).

| Operation | CLI | MCP | Service | Permission |
|---|---|---|---|---|
| Screenshot (gains frames) | `yam surface screenshot` | `surface_screenshot` | `POST /sessions/:session/screenshot` | `screen.view` on a display session |
| Input | `yam surface input` | `surface_input` | `POST /sessions/:session/input` | `input.*`, `clipboard.*` for clipboard chords |
| Clipboard (P1) | `yam surface clipboard` | `surface_clipboard` | `POST /sessions/:session/clipboard` | `clipboard.*` |
| Window (P1) | `yam surface window` | `surface_window` | `POST /sessions/:session/window` | `window.manage` |
| Point (P1) | `yam surface point` | `surface_point` | `POST /sessions/:session/point` | `screen.view` |
| Access status | `yam access status` | `access_status` | `GET /access` | — |
| Access request | — | `access_request` | `POST /access/requests` | — |
| Decide | — | — | `POST /decide` (project operations) | — |
| Watch | `yam access watch` | — | event stream | person |
| Requests | `yam access requests` | — | `GET /access/requests` | person |
| Approve, deny | `yam access approve`, `deny` | — | `POST /access/requests/:id` | person (deny: also the agent, for its own) |
| Grants | `yam access grants`, `grant`, `revoke` | — | `GET`, `POST /access/grants`, `DELETE /access/grants/:id` | person (revoke: also the agent, for its own) |
| Share a session | `yam access share` | — | `POST /access/shares` | person |
| Confirm a configuration | `yam access confirm` | — | `POST /access/confirmations` | person |
| Stop, resume | `yam stop`, `yam access resume` | — | `POST /access/stop`, `POST /access/resume` | stop: anyone; resume: person |
| Log | `yam access log` (`--verify`, `--export`) | — | `GET /access/log` | person |
| OS permissions | `yam access os` (`--request`, `--open`) | — | `GET /access/os`, `POST /access/os/:permission` | person |
| Agents | `yam access agents` (`--rename`, `--forget`) | — | `GET /access/agents`, `PATCH`, `DELETE` | person |
| Adopt the broker | `yam access adopt-broker` | — | `POST /access/broker/adopt` | person |

Flags are consistent across the family: `--until <duration|disconnect|always>` for lifetimes, `--agent <id or *>` for principals, `--unattended --display <id>` for attendance.

`screenshot` keeps its name and its existing result fields and gains `frame`, `maxLongEdge`, `maxPixels`, `region` and `display`; the word *capture* is not reused, because in Yam it already means recording a flow from what a person does (`POST /capture`, the `capture.*` actions and events). Its `--path` flag stays, with the copy semantics of §11.5.

`OperationDescriptor.mcp` becomes optional for access operations: a person-only operation has no tool, so an agent cannot even list one. `access_status` answers an agent about itself only — its grants, its pending requests, whether it is stopped, whether anyone is watching — so an agent can ask for what it needs before it fails. `access_request` takes `{asks: [{permission, scope}], until?, reason}` and defaults to the *Use application* bundle when given only an application.

Errors gain `ACCESS_STOPPED` (CLI exit 24, after confirming no flow exit code uses it: they end at 12, then 20–23, 64, 75) and the `error.next` object of §7.3. `PERMISSION_REQUIRED` gains `details.kind` — `grant`, `os`, `excluded` or `unattended` — so a view offers the right fix. Frame staleness uses `STALE_REFERENCE` with `details.kind: "frame"` and `next: screenshot`, because the recovery is the same as for a stale reference: look again. Errors also gain three of a display session's own refusals (W4-50, the owner, 2026-10-25): `NOT_HELD` (an `up` with its button not down; nothing is sent), `BUTTON_HELD` (an event other than a move, a wait, a screenshot or the release while the agent's own button is held; Yam lets go of it) and `OUT_OF_SCOPE` (an event or a window change that would reach an application, or a place, outside what the agent may use; nothing reaches it). Each is the envelope's code through `/op`, MCP and the command line, not `PERMISSION_REQUIRED`, which sent an agent to ask for a permission that cannot help; the driver's code stays in `details.outcome`. The command line exits 1 for `NOT_HELD` and `BUTTON_HELD`, an event refused, and 22 for `OUT_OF_SCOPE`, as for a permission not granted. `EXCLUDED` and `UNATTRIBUTABLE` are `PERMISSION_REQUIRED` as before, with `details.kind`. A window change or a clipboard write that did not take — read back otherwise, or a change the platform would not make (a window with no close button) — fails `CHECK_FAILED` (CLI exit 20), with `details.outcome: "NOT_TAKEN"` and what was read back (W4-76, the owner, 2026-10-25): the operation was there and its check did not hold, as a `check` that does not hold. A change nothing on the screen can make (`NO_WINDOW_MANAGER`) is refused `UNSUPPORTED_OPERATION`, as before.

### 14.2 Profiles (CC-14)

`--profile` takes a comma-separated list, and tools are registered per profile, so a client sees only what its profile includes. `surface` (the default) is today's fourteen tools plus `access_status` and `access_request`. `computer` adds `surface_input`, the P1 operations and the seventeen tools below. `automation` adds the `yam_*` tools for the project the server was started with; with no `--profile` at all and a project given, `automation` is included, which is today's behaviour.

### 14.3 The seventeen

Each is a thin mapping onto `screenshot` or `input` on one display session per MCP connection, opened on first use (and so subject to the same grants as any other connect). The parameter names are the computer-use vocabulary's, so an agent's training applies; the map is a table in the contract package that the MCP server generates the tools from.

| Tool | Parameters | Maps to |
|---|---|---|
| `computer_screenshot` | — | `screenshot` of the bound display at the profile's limits; becomes the default frame |
| `computer_zoom` | `region: [x0, y0, x1, y1]` | `screenshot` of that region at full resolution scaled to the screenshot's size; coordinates stay in the last full screenshot's space |
| `computer_left_click`, `computer_right_click`, `computer_middle_click`, `computer_double_click`, `computer_triple_click` | `coordinate?: [x, y]`, `text?`: modifiers | `input` `click` |
| `computer_left_click_drag` | `start_coordinate`, `coordinate`, `text?` | `input` `drag` |
| `computer_mouse_move` | `coordinate` | `input` `move` |
| `computer_left_mouse_down`, `computer_left_mouse_up` | — | `input` `down` / `up` at the cursor, each a batch of its own. The button `down` presses stays down into the next calls, bounded (§12.1; CA-K11), so a down, `computer_mouse_move` and an up are a drag in steps; the answer says the button is down and when it is let go. An `up` with nothing down is refused `NOT_HELD` |
| `computer_cursor_position` | — | the cursor in the last full screenshot's space |
| `computer_scroll` | `scroll_direction`, `scroll_amount`, `coordinate?`, `text?` | `input` `scroll` |
| `computer_type` | `text` | `input` `type` |
| `computer_key` | `text`, `repeat?` (1–100) | `input` `key` |
| `computer_hold_key` | `text`, `duration` (seconds) | `input` `hold`, capped by the grant |
| `computer_wait` | `duration` (seconds) | `input` `wait`, capped |

Coordinates are in the last full screenshot's space; a coordinate given before any screenshot is refused with `next: screenshot`. Every input tool returns a fresh screenshot after the screen settles (§12.5) unless called with `screenshot: false`, and lists masked regions in text beside it. Every input tool is annotated `destructiveHint: true, openWorldHint: true`; `computer_screenshot`, `computer_zoom` and `computer_cursor_position` are read-only. A host that implements a model provider's own computer-use tool can forward each call to the matching tool unchanged; [Yam and MCP](../../mcp.md) gains that recipe when CC-14 ships.

## 15. Recording and promotion

**CC-13 (P0): no coordinate in a flow.** `input` emits one session event per event it dispatched, with the frame, the display point, and the hit-test: application, window and — where `AXUIElementCopyElementAtPosition`, UI Automation's `ElementFromPoint`, AT-SPI's `getAccessibleAtPoint` or the page's `elementFromPoint` found one — the element's role, name and description. The proposal schema cannot keep a coordinate out by its shape — its `flow` is free text, a step argument is any literal, and a binding may hold a `coords` candidate — so a repository check (`coordinatesIn`, packages/schema/src/coordinates.ts) asserts that no committed proposal, plan, story, compiled step, compiled trajectory, `.flow` file or binding file contains one.

**A press's element is looked up before the batch, not once the pointer is there** (W4-103). A display batch's hit-tests run before the batch (`lookUnder`, packages/adapter-display/src/resolve.ts): an event may change what is under the next one — a click opens a menu — and the evidence is of what the agent pointed at. So a control the batch's own move reveals, a toolbar button that appears on hover, is recorded as its window: g4b's click on such a button was recorded as `AXWindow "G4 hover"`. A web session looks a press up once the pointer is at its point (W3B-63), because the adapter sends each step itself. A display batch is not looked up that way, for three reasons. First, the batch runs whole in the driver's helper, next to its guard (§12.4). Second, on X11 it runs inside the server grab, where an accessibility lookup may never be answered: the application that would answer it can be waiting on the grabbed server. Third, splitting the batch at each press would make one batch several runs, each with its own guard set and its own cancellation. An agent, or a flow, that needs the revealed control moves the pointer in one call and presses in the next. The next call's lookup then finds the control, and its evidence names it.

**A point names what a click acts on (CC-12; W4-71, the owner's decision of 2026-10-25).** `point` answers the element the platform's accessibility finds deepest at the point and, as `actionable`, the nearest element at or above it whose role is one a click or a press acts on — a button, a box to tick, a menu's item, a link, a field, a control to set — or none where nothing at or above it is. Chromium's deepest accessible on a button is the text inside it (AT-SPI's `static`), and AppKit's on a button's title can be its `AXStaticText`: the point names the label as `element` and the button as `actionable`; a button is its own. On X11 it is the path AT-SPI's `GetAccessibleAtPoint` descent took, read back from the deepest (`ATSPI_ACTIONABLE`, `packages/adapter-display/src/drivers/x11.ts`); on macOS it is `AXParent` from the element, never past its window, twelve steps at most (`axActionable`, `macos-helper.ts`).

**CC-21 (P1): pixels become steps.** Promotion (`packages/surface-control/src/promotion.ts`) turns each pointer event into a step the way it turns `act`: with an element, the sentence for that element's role and name and an **unverified** binding built from its description; without one, an unbound line with a note saying it was a pixel action on an unlabelled region. The trajectory's `call` vocabulary (`packages/trajectory/src/capture.ts:37`) and the compiler's reading of it gain `input`.

## 16. The views

### 16.1 The model

`SCREEN_IDS` (`packages/screens/src/types.ts:37-49`) gains `access`, placed first in the Settings section (`SECTIONS`, `packages/screens/src/index.ts:193-198`) because it needs no project and is the one a person goes to under pressure; the rail keeps four destinations.

```ts
interface AccessState extends ScreenStateBase {
  screen: "access";
  stop: { global: boolean; agents: string[]; by?: string; at?: string;
          chord?: { keys: string; registered: boolean; reason?: string } };
  you: { channel: "app" | "terminal" | "none"; reason?: string };   // why this view can or cannot decide
  views: { app: boolean; cockpit: number; watch: number };
  brokers: Array<{ pid: number; stateDir: string; canonical: boolean }>;
  agents: Array<{ id: string; label: string; connected: boolean; transport: string;
                  verified: boolean; paired: boolean; since?: string; holds: string[];
                  grants: number; pending: number; lastInputAt?: string; pill: Pill }>;
  requests: Array<{ id: string; agent: string; asks: string[]; preview: string[];
                    risk: "low" | "medium" | "high"; reason?: string; expiresAt: string }>;
  grants: Array<{ id: string; agent: string; permission: string; scope: string[]; effect: string;
                  lifetime: string; attendance: string; origin: "policy" | "launch" | "approval"; suspended: boolean }>;
  os: Array<{ permission: string; state: "granted" | "denied" | "unknown" | "not-applicable" | "prompt-pending";
              holder?: { program: string; path?: string; isYam: boolean }; enables: string[];
              fix?: string; canRequest: boolean; settings?: string }>;
  recent: Array<{ at: string; agent: string; summary: string; outcome: string }>;
  switches: Array<{ capability: string; name: string; covers: string; state: "off" | "ask" | "allowed";
                    label: string; sentence: string }>;                       // D12, §5.4
  known: Array<{ id?: string; who: string; by: string; detail?: string; effect: "allow" | "ask" | "deny";
                 label: string; sentence: string; listed: boolean;
                 names: { agent?: string; program?: string; name?: string }; noAllow?: string }>;
  unlisted: string; knownNote?: string; controlsNote?: string;
}
```

**What Yam may control, and with whom (D12, §5.4).** `switches` is each capability in the contract's words (`CAPABILITY_WORDS`, `SWITCH_WORDS`), which the broker gives with the status so no view restates them; `known` is every known program, every paired agent the person has not set — *Ask* — and every connected agent nobody paired, by the name it gives itself, with `noAllow` saying why it is never *Allow*. A view that is not a person's, or a broker that sent none, has none: a switch nobody read is never drawn as *Ask*. `knownNote` says so when a program is set to *Allow* and nothing is *Allowed*, so it is still asked about everything; `controlsNote`, when the policy could not be read.

What an agent holds is said as a person reads it, in `holds` and on the chip: an app by its name, a page by its address, anything else by what its session was opened on. The broker files a hold under its target's key (`target:app:textedit`, `s_…:target`), and a person's status gives with each hold the session open on it — the label it was opened with, its kind and its adapter — which the model names it by; the chip had drawn the key: *Claude Code is using target:app:textedit* (W2U-75). A hold outlives a session that closes, and is then said as well as its key allows.

Each agent is listed once (W2U-76). The broker lists a paired agent by its record — so one not connected now can still be renamed or forgotten — and again by each connection that presents its credential, and Access listed both: two real agents read *3 agents connected*, and a paired agent holding TextEdit was *controlling* twice. Access lists the record, with its connections under it: it is connected while any of them is, stopped by its record, a connection or that connection's configuration, and what any of them holds, may do or asks is the agent's, under the name the person gave it.

Actions, each with its command (§14.1) and its `availableWhen` reason: `access.approve` (needs: until), `access.deny` (needs: once or always), `access.revoke`, `access.grant` (needs: agent, permissions, scope, until, attendance), `access.share`, `access.confirm`, `access.stop`, `access.stop-agent`, `access.resume`, `access.os-recheck`, `access.os-request` (needs: a confirmation that names the once-only prompt), `access.os-settings`, `access.forget-agent`, `access.rename-agent`, `access.export-log`, `access.adopt-broker`, and for D12 `access.switch` (needs: capability, state), `access.known` (needs: who, effect) and `access.forget-known`. Every action that raises access is unavailable when `you.channel` is `none`, with the reason; `access.switch` and `access.known` are the person's on any person channel because *Off* and *Deny* only lower access, and the renderers draw their *Ask*, *Allowed* and *Allow* inert while an agent may drive Yam, which the broker refuses then from the app (§5.4). The palette fixture, the CLI's help and dispatch, and both renderers' key tables gain them together, which is what `action-parity.test.ts` and `palette-parity.test.ts` hold them to.

**Zero states**, each naming its next action, as `words.test.ts` requires:

| Section | Copy |
|---|---|
| Agents | No agent is connected. Choose *Connect an agent* to set one up, or run `yam access agents`. |
| Requests | Nothing is waiting for you. *(the one good-news exemption)* |
| Grants | No agent may do anything beyond the defaults. Choose *Grant* to allow one, or run `yam access grant`. |
| OS permissions | Why there are none, and what to run (W2-27): a view that may not read them — "This view may not read the operating system's permissions. Run `yam access os` in a terminal of your own to see them."; a broker started without the doctor's checks — "…so it cannot say which permissions Yam has here. Run `yam surface doctor` to see them."; an operating system with none — "This operating system has no permission for Yam to ask for. Run `yam surface doctor` to see what Yam can use here." |
| Requests that could not load | Yam could not check who may use your computer, so this view cannot show what is waiting for you. Stopping every agent still works, without that check. Run `yam access status` in a terminal of your own to see why. *(W2-26: never "nothing is waiting" when nothing was answered; W2U-24: Stop stays, on the chip and on Access)* |
| Agents that could not be listed | Yam could not list the agents just now, so it cannot say who is connected. Run `yam access agents` in a terminal of your own to see them. *(W3A-56: a read that failed is that section's to say, beside everything that was read; no count of agents nobody listed, and the chip says* Agents not checked*, with Stop)* |
| OS permissions that could not be read | Yam could not read this computer's permissions just now. Run `yam access os` in a terminal of your own to see them. *(W3A-56)* |
| Recent | Nothing has been decided yet. Requests and your answers appear here; `yam access log` has the full record. |

Where connected agents are listed is owner decision D3 (§19). Today the Agents screen holds tools, clients and invocations under Automations (`packages/screens/src/screens/secondary.ts:39-148`) and Activity holds only Runs; the recommendation is that Access holds who is connected and what they may do, Activity gains the calls and input batches they made, and Automations keeps what is exposed as tools.

### 16.2 The app

```text
Yam / Settings / Access    ● 1 request · Claude Code controlling   [ Stop ⌃⌥⇧⎋ ]   service ●
┌───────────────┬───────────────────────────────────────────────────┬──────────────────────────────┐
│ SESSION       │ Access   2 agents · 1 request · 5 grants          │ REQUEST ar_7f3c              │
│  Session      │ ┌ Requests ────────────────────────────────────┐ │ Claude Code (MCP) · ~/proj   │
│ AUTOMATIONS   │ │ ▸ Claude Code  use Terminal        high  0:41 │ │ paired · verified            │
│  …            │ └──────────────────────────────────────────────┘ │ wants to use Terminal and    │
│ ACTIVITY      │ ┌ Agents ──────────────────────────────────────┐ │ type: “npm run build⏎”       │
│  Runs         │ │ Claude Code  stdio  paired     controlling    │ │ In its words:                │
│ SETTINGS •    │ │ cursor       http   unverified idle           │ │ “run the build to check it”  │
│ ▸ Access      │ └──────────────────────────────────────────────┘ │ Terminal runs commands as    │
│   Settings    │ ┌ Grants ─── by agent ▾ ───────────────────────┐ │ you: allowing it allows      │
│               │ │ Claude Code  use TextEdit   until disconnect  │ │ everything you can do.       │
│               │ │ Claude Code  program.start bash  config       │ │ [Allow until it disconnects] │
│               │ └──────────────────────────────────────────────┘ │ [Allow once] [Deny] [More ▾] │
│               │ ┌ OS permissions ──────────────────────────────┐ ├──────────────────────────────┤
│               │ │ Accessibility    granted  held by Yam         │ │ OS PERMISSIONS               │
│               │ │ Screen Recording denied   held by Yam  [Fix]  │ │ Screen Recording  denied     │
│               │ └──────────────────────────────────────────────┘ │ held by Yam · [Open setting] │
└───────────────┴───────────────────────────────────────────────────┴──────────────────────────────┘
```

**The chip**, on every screen, has five states: no agents; *N* agents connected; *N* requests waiting; *agent* controlling *what*, shown only while input was dispatched in the last ten seconds, with Stop; stopped by *person*, with Resume. When Access could not be checked it says *Access not checked*, and keeps Stop: a stop needs no answer from the broker (§8; W2U-24). Before the broker's first answer — a window just opened, or a broker that took the connection and has not answered — it says *Checking access…*, and keeps Stop too; and the service gives each read of Access ten seconds, past which it was not checked (W3A-45). A window whose own requests wait says why past eight seconds (W4-133): the app keeps Chromium's cookie encryption (the fuse `EnableCookieEncryption`; the owner, 2026-10-30: "Keep it, say why it waits"), so its cookie store waits for the app's "Safe Storage" key in macOS's keychain, or the desktop's keyring on Linux, and a build signed otherwise than the one that made the key gets a prompt that every request waits behind. On Linux the first start after an automatic login, before any keyring exists, gets GNOME's prompt to choose a password for a new keyring instead, and the window names both (W5-52). Past the bound the chip says *Waiting for the keychain…* (*the keyring* on Linux), and Access, Session and the inspector say that a prompt may be holding the window and to answer it; each loads as soon as it is answered. Its words give way to Stop, never the other way: what an agent is using keeps a page's site and the start of its path, an agent's own long name gives way to its first words, and the whole sentence is a hover away (W3A-47). At 1280 px it compacts to a dot, a count and Stop. Clicking it opens Access, and a dot on the Settings rail entry marks a waiting request.

**The request panel** appears on whatever screen is open. It never takes focus, never defaults to *Allow*, and ignores clicks for 750 ms after it appears, so a person mid-click or mid-sentence — or an agent timing a request to their next keystroke — cannot answer it by accident; a key (`⌘⇧A` / `Ctrl+Shift+A`) moves focus to it, and screen readers hear it through a polite live region.

**The service's door.** The renderer is a `file://` page (`apps/desktop/src/main/index.ts:365-370`), so its requests carry `Origin: null`; the MCP transport's rule — refuse any origin not on a list (`packages/mcp/src/http.ts:232-233`) — would refuse the app, and listing `null` would admit sandboxed frames and `data:` pages too. The service therefore accepts `Origin: null` only with the per-launch header the main process injects (§3.3), refuses every other foreign origin, and requires `Host` to be its own loopback address and port. The service's lock file is written `0600` inside a `0700` directory (`apps/desktop/src/main/service.ts:87-90` sets no mode today), and `yam ui --tmux` stops exporting the token into the tmux session's environment (`packages/cli/src/commands/workspace.ts:128-130`).

**Main-process additions**, none of which widen the preload bridge: the person secret (§3.3); residency (§8) with a `Tray` where the desktop has one and a small window where it does not; the global chord; the overlay window (PA-19) — transparent, click-through, always on top, registered with the driver so hit-testing and masking skip it (on macOS the helper knows it as a window kept out of captures whose owner is the Yam app it answers to, by pid, or another copy of that app, by its executable's fingerprint inside a Yam app's bundle, W4-107; anything else that asks the same is listed and masked), `setContentProtection(true)` where that keeps it out of screenshots (macOS, Windows), hidden for the duration of a screenshot on an X11 desktop with a compositor, and reported unavailable on an X server without one (Xvfb). It says who is using the screen and how to stop it, "<who> is using this screen. Control-Option-Shift-Escape stops it." on macOS, the chord in the words Access, the cockpit and `yam access watch` say it (W5-272), since at its size ⎋ read as a circular arrow (W4-108) and the modifiers' glyphs as "^⌥⇧⊘" (W5-152); a program Yam cannot attribute is "An unnamed program" there, as on the chip, in Access and in `yam access watch`, the glossary's word, never the principal kind's name. It is drawn on the display the batch lands on (W4-69): each pointer event of the plan the access point decides carries its point placed on the display, the broker passes the first as `input.starting`'s `point` and the last one sent as `input.dispatched`'s, and the main process moves the mark to the display whose bounds hold that point, the nearest when none does; a batch of keys alone leaves it where it was, on the primary display at first. Each point comes with the bounds of the monitor that holds it as the driver knows it (`monitor`), and the mark covers that monitor, since on X11 Electron's displays are RandR outputs and one output can hold two RandR 1.5 monitors (`xrandr --setmonitor`); Electron's display is used only when no bounds come or they are not on its screen (W5-60); and on X11, where the window starts a pixel above or left of the monitor so its one input pixel is on no display (W4-82, W4-114), it takes the corner whose extra row and column are on no display either, so no edge of the mark is drawn on a monitor beside it (W5-167). Those displays are the driver's monitors where the broker's `input.starting` and `input.dispatched` carry them (`monitors`), not Electron's outputs, so with two monitors on one output the input pixel and the border are on neither (W5-67). The rest of the main-process additions: refusal of debugging switches in packaged builds (§10.2); and `Notification` for requests when no Yam window has focus. They call the service with the URL and token the main process already holds (`apps/desktop/src/main/service.ts`).

**What Yam may control, and with whom (D12, §5.4).** Access draws two sections under Agents: *What Yam may control*, a row per switch — what it is and covers, a pill for its state, and a button for each other state — and *Known programs*, a row per program — who, how Yam knows it is who it says (its pairing, its program, or only the name it gives itself; the path a hover away), a pill for *Allow*, *Ask* or *Deny*, a button for each other setting, and *Take off the list* for one the person listed. *Allow* for a name is never offered: the button is drawn disabled with its reason, and the sentence that says why is under the list. *Anything not listed asks you first* is said above it.

The primitives the screen needs and `packages/ui` lacks — a confirmation dialog and a switch — are added to the component library with its named-control rule (`packages/ui/src/named.ts`), and `AskOverlay`'s hard-coded "Connect" label (`packages/ui/src/components/session.tsx:293-295`) becomes a parameter. The checks the screen must satisfy are the ones every screen does: `apps/desktop/test/screen-rule.test.ts` lists the shell files and needs a body and an inspector for `access`; every new `shell.spec.ts` case needs its row in `evals/self/checks.yaml` (`self-catalogue.test.ts`); the screen fixtures record `/access` deterministically; and the app client is regenerated (`pnpm app:client`).

### 16.3 The cockpit and `yam access watch`

The cockpit draws the same state in four regions: sections (tree), the selected section's rows (main), the selection (inspector), recent decisions (audit). Two global keys join the command table (`packages/tui/src/keys.ts:70-91`): `^x` stops every agent and `^o` opens a waiting request in an overlay with its own keys (`o` once, `t` until disconnect, `n` deny, `v` view, `Esc`). The Access screen's own keys are chosen against `COCKPIT_ONLY`: `a` approve, `d` deny, `r` revoke, `G` grant (`g` is the cockpit's), `R` resume, and, last so a narrow footer gives them up first, `w` and `p` (D12, §5.4): the switch or the known program the cursor is on, changed to what the person types. The main pane draws the switches and the known programs under what agents may do, each line whole, a name's *never Allow* under it. Decision keys work only when the cockpit is on a person channel (§3.3); otherwise the screen says why. The status line carries the chip's state on every screen, which also closes `TV-13`'s gap where the holder showed only on Session. Adding `access` to the rail rewrites the rail line of every golden frame (thirty-three today, at three sizes) and the chip changes every status line and the app's screenshot baselines; the wave that adds them regenerates all of them.

`yam access watch` is a single-region view for a person who lives in a terminal: requests as they arrive, the same overlay keys, who is controlling what — a line when an agent starts sending input to the screen, after ten seconds without — what a screen helper may have left held down (§8), and `^x`.

What an agent's configuration allows and waits for a person to confirm (§5.3) is listed with Access's permissions as *its configuration allows it once you confirm it*, with a Confirm beside it in the app and `C` in the cockpit, which confirm that configuration. The whole screen is not something Session connects a person to: a person is already using it. Where Yam can control it, Session lists it as *for agents*, which reach it through the computer profile (§14.2) and the grants above; where it cannot, it says why, as any way to connect does (CA-K05). It registers as a person view only when its terminal proves itself (§3.3), and its terminal is excluded from agent input (§10.2).

### 16.4 Events

`SERVICE_EVENT_KINDS` (`packages/service/src/events.ts:78-99`) gains `access.requested`, `access.decided`, `access.revoked`, `access.stopped`, `access.resumed`, `access.confirmed` (a configuration a person confirmed, with who may drive Yam now, so the app's answers are inert at once: W3B-43), `access.view-refused` (an agent refused the window where a person answers Yam, with the stretch of tries it is one of: W5-203), `agent.connected`, `agent.left`, `control.changed`, `input.dispatched` (one per batch) and `screenshot.taken`. The broker gains `GET /events` (server-sent events) for person channels only; agents learn about themselves through `access_status`. Each service subscribes through the CLI-injected `ServiceApi` (§2) and rebroadcasts; `yam access watch` subscribes directly. The broker watches the policy file as it watches the stop file (every 250 ms), and an edit it did not make itself, a deny written in by hand, is `access.decided` `{policy: "edited", by: "the policy file"}`, so every view reads its lists again within a poll and not at its next timed reread (W5-177). The model folds them with `applyAccessEvent`, as it folds runs and recordings today.

### 16.5 First use

The path scenario 11 measures, on macOS; Linux skips step 3.

1. The person opens Yam and chooses *Connect an agent*. The panel asks which agent and whether it may use the computer; yes pairs the agent (PA-16) and adds `--profile computer` to the configuration it copies.
2. The agent's first `computer_*` call raises a request — *Claude Code wants to use TextEdit* — on whatever screen is open, as an OS notification if Yam is in the background.
3. If the OS permissions are missing, the request says so first and offers *Fix*, which opens Access at OS permissions with the program that will hold them named — Yam, because the broker runs under the app.
4. *Allow until Claude Code disconnects*. The agent's waiting call proceeds; the chip says *Claude Code controlling TextEdit · Stop*.
5. The agent moves to Safari: one more request, one more answer. The person presses Stop; everything halts.

## 17. Threat model

| # | Threat | Mitigation | What remains |
|---|---|---|---|
| T1 | An agent raises its own access through a tool, a shell, the host's own shell tool, the person's windows, Yam's own UI or the policy file | Person proven on a channel, never assumed; unattributed never the person; terminals and the app judged by kernel facts (where input and output point, the executable's real path), never by a process's own name for itself; attribution by launched programs, host subtree and job, and session, with the environment able only to agree or lower; no grant tools over MCP; Yam excluded in every adapter; debugging switches refused; decision controls inert while an agent may drive Yam; a paste with the pointer (W4-43), a drop onto a terminal (W5-10, the owner, 2026-10-30: "Count a drag onto a terminal (Recommended)") and a drag inside one (W5-111) are typing there, and need what typing there needs; owner-only, mode-checked policy | A process that escapes its parent, its session and its job and has a terminal of its own — on macOS one line of the system's own tools in an agent's shell (§3.4; W1B-15, accepted 2026-10-10, to be revisited in CA-V01), and on Windows the desktop asked to open a console for an agent (`explorer.exe cmd.exe`), whose parent is Explorer as a person's is (§3.3) — or a copy of a program dressed as the app's bundle; **a program running as the user writing person-only state**: the policy, `developer.json`, the trust store and `broker.json` are ordinary files of the user's, and owner-only modes keep other accounts out, not the user's own processes — an agent's shell is one, and can grant itself anything by editing the policy without Yam knowing. Granting a shell, a terminal or an interpreter is granting that, and the screen says so. A drag inside one terminal window is typing there too (W5-111, the owner, 2026-11-01: "Count it as typing (Recommended)"); a click, a move and a scroll there stay pointer-only, as the owner's rule for the pointer inside a terminal keeps them. |
| T2 | An agent acts in the wrong window: focus moved, a dialog appeared, a window moved | Batch resolved first; guard per event and per character next to the injection; server grab on X11, keys to the process on macOS, re-check on Windows; drags checked at both ends and cancelled at the origin; staleness; settle-and-screenshot | On macOS a window moving under the pointer between hit-test and routing; on Windows one event before a change is seen. |
| T3 | An agent sees what it should not: other apps, notifications, passwords | Masking reveals only what is in scope and attributable; re-list after the grab; secure fields; snapshots and refusals withhold identity; clipboard read and paste chords ask; screenshots not retained | Content inside granted windows, including a password the person types into one while the agent watches. |
| T4 | A page talks the agent into running code | Terminals, IDEs, script runners, file managers, browsers and the OS shell in the sensitive set; reserved chords need `input.system`; `program.start` scoped to arguments with a refused environment; `web.script` asks | A person who names a terminal has allowed this; any application that can save files can change what runs later. The set is the name lists and, beyond them, identity (§10.2; W3B-112, W5-45): a desktop entry's categories, a bundle's `Info.plist`, a Windows executable's version resource, an interpreter, a copy's contents. A terminal built under a new name, with nothing on the system that says what it is, is still an ordinary application, and the driver's guard set knows one started since its last look at what runs only through the decision point's own judgement. |
| T5 | Consent fatigue: the person approves without reading | One bundle per application; one request per batch with its preview; three pending per configuration, ten a minute overall and four a minute from one configuration, the three and the four held for an unpaired agent's server too; merged duplicates; deny-always; cool-down; risk sentence first; agent text quoted, cleaned and labelled; no default focus; 750 ms click guard; specificity before effect | A person can still click Allow. |
| T6 | Runaway or stuck input | Stop in 200 ms from many places, written to disk and sent to helpers without the broker; rate limits; capped holds and waits; release on every path and on disconnect; mirror updated before injection; watchdog for hung helpers; the pressed set noted on disk before each press, let go of by the next helper, the broker as it starts, or `yam stop`, which also ends a helper that still holds after a stop (CA-K05; W3A-30) | What the helper and the broker held when they died together stays down until one of those runs — the next helper, a broker starting, a stop — on this display: no platform lets go on disconnect (W3A-01, W3A-29). A note the user's own processes delete is a key held until a person presses it. |
| T7 | One agent uses another's or the person's session | Sessions belong to principals; sharing is explicit; holds keyed on principal ids and targets | None beyond T1. |
| T8 | The audit is edited | Hash chain; separate head; owner-only; `--verify` | The user's own processes can rewrite chain and head together. |
| T9 | A web page reaches a local endpoint | Loopback, bearer tokens, the service's `Origin` and `Host` checks that admit only the app | None known. |
| T10 | A token leaks through a process listing, a shell environment or a timing difference | Constant-time comparison; no tokens in arguments or exported environments where a pipe or file will do; lock files owner-only; connection tokens bound to a verified pid | The descriptor file is readable by the user's own processes, by design. |
| T11 | The OS permission is broader than the person thinks | On macOS, control runs only when Yam holds the OS permission; the Access screen names the holder | On X11 any program with the display can use XTEST without Yam. |
| T12 | Control happens while nobody is looking | Attended grants need a live person view; residency; notifications; unattended only by a person's explicit choice, for a display and a time | A person who makes a grant unattended on their own desktop has chosen this. |
| T13 | A configuration starts a broker nobody sees | Every broker registers with the per-user registry; the Access screen lists it; `yam stop` reaches it | A configuration that sets both `YAM_BROKER_STATE_DIR` and `YAM_TEST_REGISTRY` starts a broker in a registry of its own, which the person's views and stops do not read (W3A-05; accepted by the owner on 2026-10-14 as the same same-user residual as T1). |
| T14 | The environment chooses what runs | The broker's environment is an allowlist; helpers run by absolute path in isolated mode; an agent's environment for `program.start` is an allowlist; MCP ignores `YAM_TRUST_*` | None known. |
| T15 | Project operations run outside the broker | They ask `POST /decide` and enforce the answer; `project.run` and `project.edit` are permissions | A caller that does not ask is a bug, and the permission catalogue's repository check is what finds it. |

## 18. Compatibility and migration

- Today's flags, refusal codes and messages are kept; the decision point produces them. The **launch-refusal fixture** — every refusal `launchRefusal`, `urlRefusal`, the upload check, the held-target connect check and the close check produce today, with exact code and message, extracted at `e5cd7c2` from `packages/mcp/src/server.ts` and the cases `packages/mcp/test/server.test.ts:913-1000` matches by pattern — is the oracle, run through MCP, the attributed CLI and raw `/op` with an isolated state directory and no person view. A message is changed only by the owner's decision, as an amendment the extractor lists with the old sentence, the new one and its changelog line: the held-target sentence no longer ends "ask them to hand it over", which no tool can do (W4-47, the owner, 2026-10-25). (`tools/repo-checks/test/refused-corpus.test.ts` is something else: the compiler's Tier 2 corpus.)
- New paths, listed so nobody mistakes them for regressions: with a person view live, what today refuses is asked instead (§4).
- Deliberate tightenings, each in the changelog with its reason: what `--allow-program` and `--allow-app` allow waits for a person to confirm the configuration (D10, wave 3b), refused with its own sentence when nobody can be asked; agents can no longer act on, read or capture sessions they did not open unless shared (PA-15); holds and leases are per target, not per session; `evaluate` asks (`web.script`); session TTLs and hold limits are enforced (PA-17); Yam is no longer covered by `--allow-app '*'`, so the self-test suite names it; an unattributed CLI can no longer change access; the MCP server ignores `YAM_TRUST_PROJECT`, which an agent configuration's `env` could set to run a cloned repository's code (`packages/cli/src/trust.ts:136-139`); `program.start` refuses agent-supplied `PATH`, loader and shell variables; packaged builds refuse debugging switches; the broker writes screenshots only into its store.
- The catalogue fingerprint changes, because operations, flags and the access list are added — which is what it is for: an older broker is refused rather than silently ignoring `display` (the `attach` incident the fingerprint was added for, `packages/contract/src/catalogue.ts`).
- Tests that pin today's shape move with it: `catalogue.test.ts`'s count and tool-name pattern, `transport-parity.test.ts`, `layout.test.ts`'s package count, `import-boundaries.test.ts`, the golden frames and screenshot baselines, `screen-rule.test.ts`, the palette fixture.
- The desktop's "Connect an agent" stops copying a bare `npx -y @svatah/yam-mcp` and copies a paired configuration with the profile the person chose.

## 19. Decisions for the owner

Each has a recommendation. The wave 1a prompt stops and asks when D1–D4 and D11 are not recorded here with a date, and the wave 1b prompt when D5 is not.

| # | Decision | Recommendation | Blocks | Owner's answer |
|---|---|---|---|---|
| D1 | Default for permissions when a person view is live: `ask`, or `deny` as today | `ask` | wave 1a (CA-F04) | `ask` (2026-10-05) |
| D2 | `web.script` (`evaluate`): ask, or stay open | ask — `SF-15` already requires it | wave 1a (CA-F04) | ask (2026-10-05) |
| D3 | Where connected agents are listed: Access under Settings, Activity (Draft 2.28), or both with different jobs | Access for who and what they may do; Activity for what they did | wave 1a (CA-F01) | both, with different jobs (2026-10-05) |
| D4 | An unattributed CLI keeps today's behaviour for the fourteen existing operations, and cannot change access | yes | wave 1a (CA-F03) | yes (2026-10-05); narrowed 2026-10-30 (W4-147): a screenshot of an application's session shows that application alone, whoever asks — "Mask it for everyone (Recommended)" (§11.4) |
| D5 | Sessions belong to whoever opened them, and holds are per target (PA-15) | yes | wave 1b (CA-F05) | yes (2026-10-05) |
| D6 | Attended-only computer control by default (PA-09), with `unattended` as a person's explicit, bounded choice | yes | wave 3a | yes (2026-10-10) |
| D7 | The approval unit is *Use application*; *always* only for paired agents | yes | wave 2 | yes (2026-10-10) |
| D8 | Screenshot retention | none by default; opt-in up to 30 days | wave 3a | none by default; opt-in up to 30 days (2026-10-10) |
| D9 | macOS helper: JXA, or a signed helper inside Yam.app | the spike's evidence decides; shipping a binary is the owner's call | wave 4 | JXA now, a signed Swift helper later (2026-10-18); the [spike](spikes/macos-helper.md) found JXA able to do every §13.3 question measured, through a rebound `CGEventKeyboardSetUnicodeString`, and the permission held by the responsible process for either helper |
| D10 | Bring `--allow-program` and `--allow-app` under one-time confirmation too | yes, when computer control ships (wave 3b): an allowed program reaches the screen without Yam | wave 3b | yes, in wave 3b (2026-10-12) |
| D11 | Packaged builds refuse debugging switches unless a developer setting is on | yes | wave 1a (CA-F04) | yes (2026-10-05) |
| D12 | What a person keeps ahead of time on Access: a switch per capability, and a list of known programs | Access gets (a) a switch per capability — the screen, the pointer, the keyboard, the clipboard, windows, programs, apps — each *Off*, *Ask* or *Allowed*, where *Off* is a deny no grant overrides; (b) known programs, each *Allow*, *Ask* or *Deny*, anything unlisted *Ask* by default and the person's to change; an entry is an identity — a paired agent, or an executable Yam verifies (its real path, and its code signature on macOS) — never a name an agent declares, so an agent known only by its name may be *Ask* or *Deny*, not *Allow*; (c) *Allowed* never covers Yam, the sensitive set or a stop, and the chip and the audit stay | wave 3b (W2U-90) | yes (2026-10-14, at CA-X07) |
