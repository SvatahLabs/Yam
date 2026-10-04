# Yam computer control and access — design

Status: proposed, reviewed. Implements [requirements](requirements.md); starts from the [assessment](assessment.md). Interfaces below are targets unless labelled *existing*. File references are to `e5cd7c2`.

## 1. Two rules, before any mechanism

1. **The broker decides.** Every operation reaches one decision point inside `@svatah/yam-surface-control` before it reaches an adapter or a driver. A transport may ask the same question earlier to answer faster; it is never the only place it is asked.
2. **The person's view is the authority.** What an agent may do is what the Access screen says it may do. Anything that changes that — a grant, an approval, a revocation, a stop — comes from a person's connection and is shown and logged.

Today neither holds. The only policy is four command-line flags checked inside `packages/mcp/src/server.ts` (`launchRefusal`, lines 216–272); the broker's `dispatchConnect` (`packages/surface-control/src/dispatcher.ts:209`) launches whatever it is asked, and the command line, the service, the SDK and any process that reads `broker.json` reach it without the flags. The assessment's [access inventory](assessment.md#access-control-today) has the full list.

## 2. Architecture

```mermaid
flowchart TB
  subgraph Clients
    MCP["MCP server (stdio, HTTP)<br/>agent connections"]
    CLI["yam CLI<br/>person, or attributed agent"]
    SVC["Local service<br/>app · cockpit · SDK"]
  end
  subgraph Broker["Broker (one per user, @svatah/yam-surface-control)"]
    HELLO["Connection handshake<br/>principal binding"]
    PDP["Decision point<br/>catalogue · grants · exclusions · stop"]
    ASK["Request queue<br/>ask · approve · deny"]
    STOP["Stop state"]
    DISP["Dispatcher<br/>existing gates: refs · forms · capability · lease"]
    AUD["Audit log<br/>hash-chained, owner-only"]
    BUS["Broker event stream"]
  end
  subgraph Targets
    ADP["Adapters<br/>playwright · bidi · appium · ax · uia · atspi · http · process"]
    SCR["screen adapter"]
    DRV["Platform driver helper<br/>x11 · macos · windows · portal"]
  end
  MCP --> HELLO
  CLI --> HELLO
  SVC --> HELLO
  HELLO --> PDP
  PDP -->|allow| DISP
  PDP -->|ask| ASK
  ASK -->|approved| DISP
  STOP --> PDP
  DISP --> ADP
  DISP --> SCR --> DRV
  PDP --> AUD
  DISP --> AUD
  ASK --> BUS
  STOP --> BUS
  BUS --> SVC
```

New code lives where the boundaries already allow it:

| Piece | Package | Why there |
|---|---|---|
| Capability catalogue, principal and grant schemas, the `access` operations, the `computer` tool map | `@svatah/yam-contract` | One source for CLI, MCP and service (`SF-03`); the fingerprint covers them. |
| Handshake, decision point, policy store, request queue, stop, audit, broker event stream | `@svatah/yam-surface-control` | The broker is the one process every client reaches. |
| `screen` adapter: frames, scaling, masking, PNG codec, batch runner, guard data | new `@svatah/yam-adapter-screen` | An adapter like the others, registered by name; no dependency on the compiler or the service. |
| Platform helpers and their bridges | inside `@svatah/yam-adapter-screen` (`src/drivers/*`) | One interface, injectable, so everything above a helper is testable with recorded answers — the arrangement `adapter-ax` and `adapter-uia` already use. |
| Access screen state and actions | `@svatah/yam-screens` | Both renderers draw one model (`TV-01`). |
| `yam access`, `yam stop` | `@svatah/yam` (CLI) | Generated from the catalogue like `yam surface`. |
| Tray, global stop chord, overlay window | `apps/desktop` main process | No change to the frozen preload bridge (`apps/desktop/test/security.test.ts:116-149`): the main process already holds the service URL and token. |

`eslint.config.js`'s package list gains `adapter-screen` with the same constraints as the other adapters (no gateway, no compiler, no service). The list currently omits `surface-control`, `contract` and `mcp`, which is how `packages/service/src/server.ts:34` imports `readClients` unchecked; wave 1 adds them so the new imports are checked rather than tolerated.

## 3. Principals

### 3.1 What a principal is

```ts
interface Principal {
  id: string;                 // "p_…": stable for a paired agent, per connection otherwise
  kind: "person" | "agent";
  label: string;              // what every view shows: "Claude Code (MCP)", "You (Yam desktop)"
  transport: "stdio" | "http" | "cli" | "service";
  client?: { name: string; version?: string };   // declared by the client; a label, never trusted
  host?: {                    // the program that started this client
    executable: string;       // e.g. /Applications/Claude.app/Contents/MacOS/Claude
    signer?: string;          // code-signing identity, where the OS reports one
    pid: number;
    verified: boolean;        // the broker confirmed the connecting process is this pid
  };
  agent?: string;             // a paired agent record (PA-16)
  attributedFrom?: string;    // set when a CLI was attributed to an agent (PA-02)
}
```

### 3.2 The handshake

Today every client sends the one bearer token from `broker.json` and a free `holder` string per call (`dispatcher.ts:87`, `:108`). That token stays: it is what proves a caller is this user's process at all. On top of it:

1. A client calls `POST /hello` with `{kind, transport, client, pid, ppid, executable}` and gets a **connection token** valid for its process lifetime. Every `/op` carries both.
2. The broker verifies the pid owns the connecting socket where it can: on Linux by matching the peer's port to a socket inode in `/proc/net/tcp` and the inode to `/proc/<pid>/fd`; on macOS with `lsof -nP -iTCP@127.0.0.1:<port> -Fp`; on Windows with `Get-NetTCPConnection`. It is done once per connection. When it cannot be done, `verified: false`, and the Access screen says "unverified".
3. **Attribution.** A program an agent's session starts receives `YAM_PRINCIPAL=<opaque token>` in its environment (the process adapter already builds that environment, `packages/adapter-process/src/surface.ts:721-739`). A CLI that finds it connects as that agent. Because an environment variable can be removed, the broker also records the pids it launched for each principal and walks a new connection's parent chain (verified pid upward) looking for one. Either match makes the connection that agent's.
4. `kind: "person"` is accepted only from the service, the cockpit and a CLI that matched no attribution. An MCP server is always `agent`.
5. For an agent connection the `holder` argument is ignored and the holder is the principal's label. `force` is refused (as MCP already refuses it, `packages/mcp/test/server.test.ts:719-732`).

The service is a single client of the broker serving several views. It authenticates its own clients as today and forwards the view's identity (`app`, `cockpit`, `sdk`) as a sub-label; its HTTP clients are attributed the same way, so an SDK script started from an agent's shell is that agent.

### 3.3 What this does not protect against

Every process running as the user can read the broker's token, the policy file and the audit log, and can impersonate any principal. Identity here exists to stop an **agent that was talked into something** from acting as the person — through a tool, through a shell it was given, through the person's own windows — not to contain malware. The design says so in [the threat model](#17-threat-model), and the Access screen says so where it matters: next to a grant of a shell, a terminal or an interpreter, which is a grant of everything the person can do.

## 4. The capability catalogue

Every operation names the capabilities it needs, and every capability is a row in one table published by the contract package. The views render the `sentence` column; nothing restates it.

| Capability | Scope | Default for agents | What it allows (the sentence the views show) |
|---|---|---|---|
| `web.open` | URL pattern | `allow` http, https, about; `deny` the rest | Open and navigate pages at these addresses. |
| `web.attach` | endpoint | `allow` loopback; `deny` the rest | Join a browser that is already running. |
| `web.script` | origin | `ask` | Run its own script inside these pages. |
| `program.start` | program | `ask` | Start these programs as you. |
| `app.drive` | application | `ask` | Use these applications through their accessibility interface. |
| `file.upload` | path prefix | `ask` | Put files from these folders into a page. |
| `http.request` | host pattern | `allow`, except link-local (existing rule) | Send HTTP requests to these hosts. |
| `session.observe` | principal | `deny` | See sessions another agent or you opened. |
| `screen.capture` | display or applications | `ask` | See these windows on your screen. |
| `input.pointer` | applications | `ask` | Move and click the pointer in these applications. |
| `input.keyboard` | applications | `ask` | Type and press keys in these applications. |
| `clipboard.read` | — | `ask` | Read what you last copied. |
| `clipboard.write` | — | `ask` | Replace what is on your clipboard. |
| `window.manage` | applications | `ask` | Move, resize, minimise and close these windows. |

`ask` falls back to `deny` when no person can be asked (§7). That fallback is what keeps today's refusals byte-for-byte: with nobody watching, an unlisted program is refused with the message `launchRefusal` gives now, followed by one sentence saying how to approve it.

**Application scopes** name an application the way a person sees it, or by platform identity: `TextEdit`, `bundle:com.apple.TextEdit`, `exe:C:\Windows\notepad.exe`, `class:firefox` (X11 `WM_CLASS`). `*` means every application except the sensitive set and the hard exclusions (§10.2).

**Which operations need which.** The existing fourteen operations map onto `web.*`, `program.start`, `app.drive`, `file.upload`, `http.request` and `session.observe` exactly where `launchRefusal` and the upload check apply today, plus `web.script` for `act evaluate` and `session.observe` for reads of another principal's session. The new operations: `capture` → `screen.capture`; `input` → `input.pointer` and/or `input.keyboard` by event kind; `clipboard` → `clipboard.read`/`write`; `window` → `window.manage`; `point` → `screen.capture`.

## 5. Grants and evaluation

### 5.1 Shape

```ts
interface Grant {
  id: string;                      // "g_…"
  principal: string | "agent:*";   // a principal or paired agent id, or any agent
  capability: Capability;
  scope: string[];                 // matchers; ["*"] for any
  effect: "allow" | "ask" | "deny";
  lifetime: { kind: "once" | "session" | "until"; until?: string } | { kind: "always" };
  origin: "policy" | "launch" | "approval" | "default";
  createdBy: string;               // a person principal, or "configuration"
  createdAt: string;
  reason?: string;
}
```

### 5.2 Evaluation

```
decide(principal, capability, target):
  if principal.kind == "person":            return allow            # recorded all the same
  if stopped(globally or for principal):    return refuse ACCESS_STOPPED
  if hardExcluded(target):                  return refuse PERMISSION_REQUIRED (kind "excluded")
  candidates = grants matching (principal or agent:* or paired agent) × capability × target
               that are live (lifetime) and not suspended
  if target in sensitiveSet and no candidate names target explicitly:
                                            candidates = candidates minus those whose scope is "*"
  order candidates: deny before ask before allow;
                    named principal before agent:*; narrower scope before wider
  effect = first(candidates)?.effect ?? catalogue.default(capability, target)
  if effect == ask and no person channel:   effect = deny (with the ask sentence)
  return effect
```

A person is never refused by policy, so the desktop and an unattributed CLI behave as today; their operations still pass through `decide` so they are logged the same way.

### 5.3 Layers

| Layer | Source | Persists | Who can change it |
|---|---|---|---|
| Defaults | the catalogue | — | a Yam release |
| Policy | `<state>/access/policy.json` | yes | a person |
| Launch grants | MCP flags of one server process | for that process | the person who wrote the configuration |
| Approvals | answers to requests | per lifetime chosen | a person |
| Stop | `<state>/access/stop.json` | yes, until resumed | a person, or any client for its own principal's stop |

Launch grants for computer-control capabilities are held as `ask` until confirmed (PA-06). A confirmation is recorded against the **configuration fingerprint**: the hash of the server's flags, its host executable and, for a paired agent, its agent id. A changed flag, a different host or a different agent is a different configuration. CI provisions confirmations as part of runner setup (`yam access grant … --for agent:*`), which is the runner owner's decision rather than the agent's.

## 6. Policy storage

`<state>` is `brokerStateDir()` (existing, `packages/surface-control/src/broker.ts:26-54`). New files, all `0600` in `0700` directories, written by temporary file and rename, each with a `schemaVersion`:

```
<state>/access/policy.json        persistent grants, paired agents, settings (retention, chord)
<state>/access/confirmations.json launch-configuration confirmations
<state>/access/stop.json          present while stopped: { by, at, scope }
<state>/access/requests/          pending requests, so a broker restart does not lose one
<state>/audit/YYYY-MM-DD.jsonl    the audit log (§9)
<state>/captures/<frame>.png      retained captures (§11.5)
```

The broker refuses to load `policy.json` or `stop.json` when either is readable or writable by anyone but the owner, with a message naming `chmod 600` (or the ACL on Windows). A refused policy means defaults plus "policy unreadable" on the Access screen — never "allow everything".

## 7. Asking

```mermaid
stateDiagram-v2
  [*] --> pending: decide = ask
  pending --> approved: person approves
  pending --> denied: person denies
  pending --> expired: no answer by expiry
  pending --> cancelled: agent disconnects
  approved --> [*]
  denied --> [*]
  expired --> [*]
  cancelled --> [*]
```

A request is `{id: "ar_…", principal, capability, target, operation (one line: "click at Save in TextEdit"), risk, reason: {text, by: "agent"}, createdAt, expiresAt}`. The agent's `intent`, when it gave one, is the reason — shown in quotation marks under the agent's name, never as Yam's words.

**Person channels.** The app and the cockpit register as *watchers* the way MCP clients register today (`packages/surface-control/src/clients.ts`: a heartbeat file the reader drops after 30 s). A request is shown in every watcher and listed by `yam access requests`.

**The waiting call.** If at least one watcher is live, the broker holds the call up to 25 s. The MCP server sends `notifications/progress` every 5 s when the client gave a progress token. If the request is approved in time, the operation runs and its result carries `access: {request, decision}`. Otherwise the call returns:

```json
{ "status": "refused",
  "error": { "code": "PERMISSION_REQUIRED", "retryable": false,
             "message": "Yam asked the person to allow Claude Code to click in Terminal (request ar_12). Nothing was done. Call again after they answer.",
             "details": { "kind": "grant", "capability": "input.pointer", "target": "Terminal",
                          "accessRequest": { "id": "ar_12", "status": "pending", "expiresAt": "…" } } } }
```

With no live watcher the same refusal comes back at once, with the request kept pending for its expiry so a person can answer from a terminal.

**Approval lifetimes.** *Once* runs the waiting operation only. *This session* lasts while the agent's connection lives. *For an hour* (any duration the person picks). *Always* writes a policy grant — offered only for a paired agent or a verified host, because "always" for a name any client can claim is nobody's grant. Denial is *once* or *always*.

**Spam.** At most three pending requests per principal; identical ones merge; a request denied *always* is refused without a prompt; a principal whose requests are denied three times in five minutes is refused without a prompt for the next five, and the Access screen shows that it was.

**MCP's own mechanisms (PA-18).** The pinned protocol is 2025-11-25 (`packages/mcp/src/http.ts:68`). Its URL-mode elicitation can show the person a link to Yam's approval — Yam decides, the client only carries the link. Form-mode elicitation is never used for consent, because the client could answer it. The 2026-07-28 revision replaces server-initiated requests with multi-round-trip requests (`resultType: "input_required"` with `inputRequests` and `requestState`); when the pin moves, the waiting call becomes that, and the `requestState` Yam issues is signed, bound to the principal and the operation, and expires.

## 8. Stop

```mermaid
stateDiagram-v2
  running --> stopping: stop (all, or one agent)
  stopping --> stopped: dispatch halted, inputs released, holds released
  stopped --> running: a person resumes
```

**Triggers.** The app's top-bar Stop and tray item; a global chord the app's main process registers with Electron's `globalShortcut` (default `Ctrl+Alt+Shift+Esc` on every platform, configurable; if registration fails the Access screen says so); the cockpit; `yam stop`; the Access screen; and `SIGUSR2` to the broker on POSIX for scripts and service managers.

**What stopping does, in order, inside 200 ms:**

1. The stop state is set in memory and written to `stop.json`. From here `decide` refuses every agent operation `ACCESS_STOPPED`.
2. Every driver helper is sent `stop`. A helper checks for it between events, abandons its batch, releases every key and button in its pressed set, and answers with what it released.
3. Running agent operations are cancelled at their next cancellation point (`AbortSignal`, which adapters already accept on long waits). An adapter call that cannot be interrupted finishes, and its outcome is recorded `unknown` if it lands after the stop.
4. Temporary grants (`once`, `session`, durations) of the stopped principals are revoked; persistent ones are suspended until resume.
5. Agents' holds are released, so the person can take any target.
6. `access.stopped` is logged and broadcast.

**Never stuck.** The broker mirrors each helper's pressed set. A helper releases its set and exits when its standard input closes, so a broker that dies does not leave keys down. A helper that dies is replaced, and the replacement is told to release the mirror; X11 in particular keeps XTEST presses down after the client that made them disconnects. CC-05's fault-injection tests are the proof.

**A person's hand (CC-16).** Each driver reports physical input where the platform can distinguish it: on macOS by a listen-only event tap that checks the `kCGEventSourceUserData` field Yam stamps on its own events (needs Input Monitoring); on Windows by low-level hooks reading the `LLMHF_INJECTED`/`LLKHF_INJECTED` flags; on X11 by XInput2 raw events whose source is not the XTEST device. Physical input pauses agent input for a grace period (default 3 s after the last physical event) and refuses agent events with `CONTROL_BUSY` naming the person.

## 9. Audit

One JSON line per entry, in `<state>/audit/YYYY-MM-DD.jsonl`:

```json
{"seq":1042,"at":"2026-10-04T22:41:07.512Z","prev":"sha256:9f1…","hash":"sha256:4c0…",
 "kind":"input","principal":{"id":"p_7","label":"Claude Code (MCP)","verified":true},
 "decision":{"effect":"allow","source":"g_31","capability":"input.keyboard","target":"TextEdit"},
 "operation":{"name":"input","session":"s_19","request":"req_88","frame":"f_203"},
 "events":[{"type":"click","at":[412,288],"app":"TextEdit","window":"Untitled","element":{"role":"textbox","name":"Body"}},
           {"type":"type","length":14,"secret":false}],
 "outcome":"succeeded"}
```

`hash = sha256(prev ‖ canonical(entry without hash))`, the first entry of a day's file chains to the last of the previous one, and a file removed by retention leaves a `retention-cut` entry naming the hash it cut from. `yam access log --verify` walks the chain. The chain detects corruption and careless edits; it does not stop the user's own processes from rewriting the whole file, and says so.

Retention: 30 days and 100 MB by default, the first limit reached. Typed text is recorded as its length, unless the person turns on `audit.typedText`, and then never for a value in `secrets` or a field the platform marks secure. Keys and chords are recorded by name. Reads by the person are not recorded; every agent read is.

The broker's in-memory event store (`packages/surface-control/src/events.ts`) stays as the per-session view; the audit is what outlives it.

## 10. The `screen` surface

### 10.1 Session and snapshot

`SurfaceKind` gains `screen`. `connect {screen: "primary" | "<display id>"}` opens a session on the `screen` adapter; `targetIdFor` keys it `screen:<display>` so one hold covers the display however many sessions name it.

```
screen "Primary display" [ref=s0]
  display "Built-in Retina Display" 1512x982 @2x origin 0,0 [ref=s1]
    window "Untitled — TextEdit" app=TextEdit box=412,120,640,480 focused [ref=s2]
    window "Yam" app=Yam box=0,25,1280,800 excluded [ref=s3]
    window (masked) app=1Password [ref=s4]
```

A window node carries `native: { app, pid, windowId, bundle?, exe?, class? }`. Window names and boxes of applications outside `screen.capture` scope are withheld: the node says only that a window is there and masked, so the snapshot cannot be used to read titles the capture would hide.

### 10.2 Exclusions and the sensitive set

Hard exclusions, per platform, resolved by process identity rather than by title:

| Platform | Never driven |
|---|---|
| all | Yam's own windows (the app's process and its helpers) |
| macOS | `SecurityAgent`, `coreautha`, `UserNotificationCenter` permission prompts, `loginwindow`, any window while Secure Event Input is on |
| Windows | `consent.exe` and the secure desktop (unreachable anyway), `CredentialUIBroker.exe`, `LogonUI.exe` |
| Linux | polkit authentication agents, `gcr-prompter`, screen lockers |

The sensitive set, covered only by a grant that names the application: terminals (Terminal, iTerm2, Warp, Ghostty, kitty, Alacritty, WezTerm, Windows Terminal, `cmd.exe`, PowerShell, GNOME Terminal, Konsole, xterm), password managers (1Password, Bitwarden, KeePassXC, Dashlane, LastPass), credential stores (Keychain Access, Passwords), and system settings (System Settings, Settings, Control Panel). The lists are data in the contract package, and an addition is a reviewed change.

## 11. Frames and coordinates

### 11.1 Spaces

| Space | Unit | Origin | Used by |
|---|---|---|---|
| Display | the OS's logical points (macOS points, Windows physical pixels after per-monitor DPI awareness, X11 pixels) | the primary display's top-left; others may be negative | drivers |
| Frame | pixels of the image the agent was given | the frame's top-left | agents, by default |
| Viewport | CSS pixels | the page's top-left | web sessions (CC-12) |

A frame records `origin` (display space) and `scale` (display units per frame pixel). `toDisplay(p) = origin + p × scale`, rounded to the nearest display unit; `toFrame` is its inverse. Frames are immutable and expire after 120 s by default.

### 11.2 Scaling to what agents can read

`capture` takes `maxLongEdge` and `maxPixels`. The `computer` profile defaults them to 1568 and 1,150,000, the limits of most models agents run on today; newer models accept 2576 and about 3.75 megapixels, and a profile option raises them. Scaling is area-averaging over raw pixels, in TypeScript, so all three drivers share it.

### 11.3 Staleness (CC-08)

Before dispatching a pointer event addressed to a frame, the driver resolves the window under the display point and compares it with the frame's window table: the same application passes by default, the same window id in strict mode. A changed display configuration (resolution, scale, arrangement) invalidates every frame of that display. A refusal names what changed and offers a capture.

### 11.4 Masking (CC-09)

From the frame's window table, in stacking order, the visible region of every window whose application is outside the capture scope, excluded, or sensitive and unnamed is painted opaque before encoding; regions where the platform reports a secure text field are painted too. The frame lists each region with its reason. Masking happens on raw pixels before anything is written, so an unmasked image never reaches the disk.

### 11.5 Where images go

Under `<state>/captures/`, `0600`, named by frame id, deleted after 24 hours by default (configurable from 0 to 30 days). The MCP tool returns the image inline when it is under 5 MB, as `surface_screenshot` does now. A caller can never name a path: the existing broker route that writes to `input.path` (`dispatcher.ts:1018`) is closed in wave 1, and `surface_screenshot`'s own directory under the system temporary folder (`packages/mcp/src/server.ts:1286-1288`), never cleaned today, moves under retention.

## 12. Input

### 12.1 The operation

```ts
interface InputRequest {
  session: string;
  frame?: string;                 // default space for every point in the batch
  events: InputEvent[];           // 1..50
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
  | { type: "key"; keys: string; repeat?: number }            // "ctrl+s", "Return", "alt+Tab"
  | { type: "keyDown" | "keyUp"; key: string }
  | { type: "hold"; keys: string; durationMs: number }        // ≤ 10 000 by default
  | { type: "wait"; durationMs: number };                     // ≤ 10 000 by default
```

The result lists one outcome per event — `succeeded`, `failed`, `refused`, `not-run` — with the application and window that received it, the element where hit-testing found one, and the cursor position after the batch in the batch's frame space. The envelope's status is the first non-success, as in the computer-use batch convention: run in order, stop at the first failure, answer every event. `verified` is false: dispatch is not proof of an outcome (`SF-11`).

### 12.2 Key names

`super` is the Windows key, Command on macOS, and Super on Linux; `cmd` and `meta` are accepted as `super`, and `option` as `alt`. Key names follow X keysyms (`Return`, `Tab`, `Escape`, `BackSpace`, `Page_Up`, `F1`…), which is what agents trained on computer use emit, mapped per platform by one table in the screen adapter. An unknown name is refused before anything is dispatched.

### 12.3 Typing

Text is typed as Unicode where the platform can (macOS `CGEventKeyboardSetUnicodeString`, Windows `KEYEVENTF_UNICODE`); on X11 by keysym, temporarily remapping a spare keycode for a character the layout lacks and restoring it afterwards. Pacing defaults to 8 ms between characters; some applications drop faster input. A character that cannot be produced refuses its event before the first character of it is sent.

### 12.4 The guard, next to the injection (CC-06)

The broker resolves the grant into a guard set before dispatch — the applications the principal may point at, the ones it may type into, the hard exclusions, and the frame's window table — and sends it with the batch. The helper checks each event against it immediately before injecting: hit-test for pointer events, focused window for key events. A miss refuses that event and stops the batch. The window between the check and the injection is microseconds, not a round trip; the design says so rather than calling it closed.

A menu, a tooltip or a drop-down is a window of its own, and on X11 often an override-redirect one that no window list publishes. The guard attributes such a window to the application that owns it — `WM_TRANSIENT_FOR`, or the X Resource extension's client id when `_NET_WM_PID` is absent; the owning window on Windows; the owning process on macOS — because [the spike](spikes/x11-xtest.md) found a context menu silently swallowing a click and eighteen keystrokes that were aimed elsewhere. Without that attribution a granted application's menu would be refused and another application's menu could be driven.

## 13. Drivers

### 13.1 The interface

```ts
interface ScreenDriver {
  readiness(): Promise<DriverReadiness>;               // OS permissions, holder, session type, tools
  displays(): Promise<Display[]>;
  windows(): Promise<WindowInfo[]>;                    // stacking order, app identity, bounds, flags
  capture(display: string, region?: Box): Promise<RawImage>;
  run(batch: DriverBatch, signal: AbortSignal): Promise<DriverOutcome[]>;   // guard inside
  release(): Promise<Released>;                        // everything in the pressed set
  focused(): Promise<WindowInfo | undefined>;
  hitTest(point: DisplayPoint): Promise<HitTest>;      // window, app, element where possible
  clipboard?(op: ClipboardOp): Promise<ClipboardResult>;
  watchPhysical?(handler: (e: PhysicalInput) => void, signal: AbortSignal): Promise<void>;
}
```

Every driver is a long-lived helper speaking JSON lines on standard input and output, so a batch costs one write, not one process. The bridge rule already in the repository holds — no native module, nothing compiled on install, a program the platform ships (`packages/adapter-uia/src/bridge.ts:12-23`) — with one decision left to a spike on macOS (§13.3).

### 13.2 Linux X11

Python 3 with `ctypes` over `libX11` and `libXtst`: `XTestFakeMotionEvent`, `XTestFakeButtonEvent` (buttons 4–7 scroll), `XTestFakeKeyEvent`; `XQueryPointer`; window list from `_NET_CLIENT_LIST_STACKING` and `_NET_WM_PID`, or the root's children when no window manager publishes them; `XGetImage` for capture, raw pixels handed to TypeScript. Python 3 is already required by the AT-SPI bridge and the terminal's pty fallback. Window ownership for the guard follows §12.4, including override-redirect menus. [The spike](spikes/x11-xtest.md) drove a headed Chromium under Xvfb with this approach: clicks landed on the exact pixel, double click, right click, wheel, an 18-character string, a chord and release-all all arrived as trusted events, at 4–31 ms per step.

### 13.3 macOS

Two candidates, decided by the first macOS task's spike:

- **A long-lived `osascript -l JavaScript` helper**, the machinery `packages/adapter-ax/src/bridge.ts` already uses, calling CoreGraphics through the Objective-C bridge: `CGEventCreateMouseEvent`, `CGEventCreateKeyboardEvent`, `CGEventKeyboardSetUnicodeString`, `CGEventPost`, `CGWindowListCopyWindowInfo`, and `AXUIElementCopyElementAtPosition` for hit-testing; capture with `screencapture -x` per region. Nothing to ship.
- **A small Swift helper inside Yam.app**, signed with the app, using ScreenCaptureKit and the same CoreGraphics calls. Better capture and a stable TCC identity; a binary to build, sign and ship, and nothing for an npm-only install.

The spike answers: can the JXA bridge pass a `UniChar` buffer to `CGEventKeyboardSetUnicodeString`; what one event costs; which TCC service each call checks (`kTCCServicePostEvent` and Accessibility appear under the same setting); what `screencapture` triggers on current macOS; and whether hit-testing through AX is fast enough per event. Whichever wins, the TCC rule is the one the assessment found (`D6`): the grant belongs to the *responsible process* of the broker. With the broker started by Yam.app, that is Yam; started from a terminal by an MCP host, it is the terminal. The Access screen says which, and offers to restart the broker under the app when no session is open.

### 13.4 Windows

A long-lived Windows PowerShell 5.1 helper (not `pwsh`, as the UIA adapter requires) with `Add-Type` P/Invoke: `SetProcessDpiAwarenessContext(PER_MONITOR_AWARE_V2)` first; `SendInput` with `MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK` and `KEYEVENTF_UNICODE`; `WindowFromPoint`, `GetAncestor`, `GetWindowThreadProcessId` and `QueryFullProcessImageName` for the guard; `EnumWindows` with the DWM cloaked check for the window list; `BitBlt` of the virtual screen for capture. User Interface Privilege Isolation silently drops input to a window of higher integrity, so the helper compares integrity levels and refuses with that reason instead of reporting success — the failure mode the native audit found three times.

### 13.5 Wayland (CC-20)

`org.freedesktop.portal.RemoteDesktop` with `ScreenCast` for pointer, keyboard and capture, through `gdbus` as the AT-SPI availability check already uses. The portal's own dialog is the OS permission; its restore token is kept in `policy.json`. A spike decides whether `gdbus` can follow the portal's request and response signals reliably enough, or whether the helper is Python with `dbus` bindings where present.

### 13.6 Readiness rows

| Platform | Rows |
|---|---|
| macOS | Accessibility (event posting), Screen Recording, Input Monitoring (optional, for CC-16), the program that holds them, Secure Event Input state |
| Windows | integrity level and what is above it, the session (console or remote), DPI awareness |
| Linux X11 | display reachable, XTEST present, `python3` with `ctypes`, window manager publishing the client list |
| Linux Wayland | portal service present, RemoteDesktop version, restore token present |

The rows extend `yam surface doctor` (`packages/cli/src/commands/surface-doctor.ts`) and `probeAdapter` (`packages/surface-control/src/probes.ts`) rather than adding a third reporter, which `D7` warned against.

## 14. Catalogue, transports and the `computer` profile

### 14.1 New operations

| Operation | CLI | MCP | Service | Capability |
|---|---|---|---|---|
| Capture | `yam surface capture` | `surface_capture` | `POST /sessions/:session/capture` | `screen.capture` |
| Input | `yam surface input` | `surface_input` | `POST /sessions/:session/input` | `input.pointer`, `input.keyboard` |
| Clipboard (P1) | `yam surface clipboard` | `surface_clipboard` | `POST /sessions/:session/clipboard` | `clipboard.*` |
| Window (P1) | `yam surface window` | `surface_window` | `POST /sessions/:session/window` | `window.manage` |
| Point (P1) | `yam surface point` | `surface_point` | `POST /sessions/:session/point` | `screen.capture` |
| Access status | `yam access status` | `access_status` | `GET /access` | — |
| Access request | — | `access_request` | `POST /access/requests` | — |
| Requests | `yam access requests` | — | `GET /access/requests` | person |
| Decide | `yam access approve`, `deny` | — | `POST /access/requests/:id` | person |
| Grants | `yam access grants`, `grant`, `revoke` | — | `GET`, `POST /access/grants`, `DELETE /access/grants/:id` | person |
| Stop, resume | `yam stop`, `yam access resume` | — | `POST /access/stop`, `POST /access/resume` | person (an agent may stop itself) |
| Log | `yam access log` | — | `GET /access/log` | person |
| OS permissions | `yam access os` | — | `GET /access/os`, `POST /access/os/:permission` | person |
| Agents | `yam access agents` | — | `GET /access/agents`, `PATCH`, `DELETE` | person |

`OperationDescriptor.mcp` becomes optional: a person-only operation has no tool, so an agent cannot even list one. `access_status` answers an agent about itself only — its grants, its pending requests, whether it is stopped — so an agent can ask for what it needs before it fails. `access_request` lets it ask in advance, with its reason.

Errors gain `ACCESS_STOPPED` (CLI exit 24, after confirming no flow exit code uses it: they end at 12, then 20–23, 64, 75). `PERMISSION_REQUIRED` gains `details.kind` — `grant`, `os` or `excluded` — so a view offers the right fix. Frame staleness uses `STALE_REFERENCE` with `details.kind: "frame"`, because the recovery is the same as for a stale reference: look again.

### 14.2 Profiles (CC-14)

`--profile` takes a comma-separated list. `surface` (the default) is today's fourteen tools plus `access_status` and `access_request`; `computer` adds `surface_capture`, `surface_input`, the P1 operations and the seventeen tools below; `automation` adds the `yam_*` tools when a project is given (today they appear whenever a project is given, and that stays true for compatibility). Tools are registered per profile, so a client sees only what its profile includes.

### 14.3 The seventeen

Each is a thin mapping onto `capture` or `input` on one screen session per MCP connection, opened on first use (and so subject to `screen.capture` and the input grants like any other connect). The parameter names are the computer-use vocabulary's, so an agent's training applies; the map is a table in the contract package that the MCP server generates the tools from.

| Tool | Parameters | Maps to |
|---|---|---|
| `computer_screenshot` | — | `capture` of the bound display at the profile's limits; becomes the default frame |
| `computer_zoom` | `region: [x0, y0, x1, y1]` | `capture` of that region at full resolution scaled to the screenshot's size; coordinates stay in the last full screenshot's space |
| `computer_left_click`, `computer_right_click`, `computer_middle_click`, `computer_double_click`, `computer_triple_click` | `coordinate?: [x, y]`, `text?`: modifiers | `input` `click` |
| `computer_left_click_drag` | `start_coordinate`, `coordinate`, `text?` | `input` `drag` |
| `computer_mouse_move` | `coordinate` | `input` `move` |
| `computer_left_mouse_down`, `computer_left_mouse_up` | — | `input` `down` / `up` at the cursor |
| `computer_cursor_position` | — | the cursor in the last full screenshot's space |
| `computer_scroll` | `scroll_direction`, `scroll_amount`, `coordinate?`, `text?` | `input` `scroll` |
| `computer_type` | `text` | `input` `type` |
| `computer_key` | `text`, `repeat?` (1–100) | `input` `key` |
| `computer_hold_key` | `text`, `duration` (seconds) | `input` `hold`, capped by the grant's maximum |
| `computer_wait` | `duration` (seconds) | `input` `wait`, capped |

Every input tool is annotated `destructiveHint: true, openWorldHint: true`; `computer_screenshot`, `computer_zoom` and `computer_cursor_position` are read-only. A host that implements a model provider's own computer-use tool can forward each call to the matching tool unchanged; [Yam and MCP](../../mcp.md) gains that recipe when CC-14 ships.

## 15. Recording and promotion (CC-13)

`input` emits one session event per event it dispatched, with the frame, the display point, and the hit-test: application, window and — where `AXUIElementCopyElementAtPosition`, UI Automation's `ElementFromPoint`, AT-SPI's `getAccessibleAtPoint` or the page's `elementFromPoint` found one — the element's role, name and description. Promotion (`packages/surface-control/src/promotion.ts`) turns each into a step the way it turns `act`: with an element, the sentence for that element's role and name and an **unverified** binding built from its description; without one, an unbound line with a note saying it was a pixel action on an unlabelled region. The proposal schema has no field a coordinate could go in, and a repository check asserts that no proposal fixture contains one.

## 16. The views

### 16.1 The model

`SCREEN_IDS` gains `access`, in the Settings section beside `settings` (`packages/screens/src/index.ts:193-198`); the rail keeps four destinations.

```ts
interface AccessState extends ScreenStateBase {
  screen: "access";
  stop: { state: "running" | "stopped"; by?: string; at?: string; scope?: string;
          chord?: { keys: string; registered: boolean; reason?: string } };
  agents: Array<{ id: string; label: string; connected: boolean; transport: string;
                  host?: { program: string; verified: boolean }; paired: boolean;
                  since?: string; holds: string[]; grants: number; pending: number; pill: Pill }>;
  requests: Array<{ id: string; agent: string; capability: string; target: string; operation: string;
                    risk: "low" | "medium" | "high"; reason?: string; expiresAt: string }>;
  grants: Array<{ id: string; agent: string; capability: string; scope: string[]; effect: string;
                  lifetime: string; origin: "policy" | "launch" | "approval"; suspended: boolean }>;
  os: Array<{ permission: string; state: "granted" | "denied" | "unknown" | "not-applicable" | "prompt-pending";
              holder?: { program: string; path?: string }; enables: string[];
              fix?: string; canRequest: boolean; settings?: string }>;
  recent: Array<{ at: string; agent: string; summary: string; outcome: string }>;
}
```

Actions, each with its CLI and its `availableWhen` reason: `access.approve` (needs: lifetime), `access.deny` (needs: once or always), `access.revoke`, `access.grant` (needs: agent, capability, scope, lifetime), `access.stop`, `access.stop-agent`, `access.resume`, `access.os-recheck`, `access.os-request` (needs: a confirmation that names the once-only prompt), `access.os-settings`, `access.forget-agent`, `access.export-log`, `access.adopt-broker`. The palette fixture, the CLI's help and dispatch, and both renderers' key tables gain them together, which is what `action-parity.test.ts` and `palette-parity.test.ts` hold them to.

The model's `clients` list moves from the Agents state to the Access state; the Agents screen keeps tool exposure (Draft 2.28's split, refined).

### 16.2 The app

```text
Yam / Settings / Access        ● Claude Code is controlling the screen   [ Stop ⌃⌥⇧⎋ ]   service ●
┌───────────────┬───────────────────────────────────────────────────┬──────────────────────────────┐
│ SESSION       │ Access   2 agents · 1 request · 5 grants          │ REQUEST ar_12                │
│  Session      │ ┌ Requests ────────────────────────────────────┐ │ Claude Code (MCP) asks to    │
│ AUTOMATIONS   │ │ ▸ Claude Code  click in Terminal   high  0:41 │ │ click in Terminal.           │
│  …            │ └──────────────────────────────────────────────┘ │ Its reason, in its words:    │
│ ACTIVITY      │ ┌ Agents ──────────────────────────────────────┐ │ “run the build to check it”  │
│  Runs         │ │ Claude Code  stdio  verified  controls screen │ │ Terminal is a sensitive app: │
│ SETTINGS      │ │ cursor       http   unpaired  idle            │ │ typing in it runs commands   │
│  Settings     │ └──────────────────────────────────────────────┘ │ as you.                      │
│ ▸ Access      │ ┌ Grants ─── by agent ▾ ───────────────────────┐ │ [Allow once] [This session]  │
│               │ │ Claude Code  input.pointer  TextEdit  session │ │ [Deny] [Deny always]         │
│               │ │ Claude Code  program.start  bash  config      │ ├──────────────────────────────┤
│               │ └──────────────────────────────────────────────┘ │ OS PERMISSIONS               │
│               │ ┌ OS permissions ──────────────────────────────┐ │ Accessibility   granted      │
│               │ │ Accessibility   granted   held by Yam         │ │ Screen Recording  denied     │
│               │ │ Screen Recording denied   held by Yam [Fix]   │ │ held by Yam · [Open setting] │
│               │ └──────────────────────────────────────────────┘ │                              │
└───────────────┴───────────────────────────────────────────────────┴──────────────────────────────┘
```

The top-bar chip has four states — no agents; *N* agents connected; *agent* is controlling *what* with Stop; stopped by *person* with Resume — and is on every screen. A new request raises a non-modal panel on whatever screen is open, with the same buttons as the inspector, focus moved to it and returned after; it never steals keystrokes the person is typing elsewhere.

Main-process additions, none of which widen the preload bridge: a `Tray` with the chip's state and Stop/Resume; the global chord; the overlay window (PA-19) — transparent, click-through, always on top, `setContentProtection(true)` so it is absent from captures; and `Notification` for PA-19. They call the service with the URL and token the main process already holds (`apps/desktop/src/main/service.ts`).

The primitives the screen needs and `packages/ui` lacks — a confirmation dialog and a switch — are added to the component library with their named-control rule (`packages/ui/src/named.ts`), and `AskOverlay`'s hard-coded "Connect" label (`packages/ui/src/components/session.tsx:293-295`) becomes a parameter.

### 16.3 The cockpit

The same state in four regions: sections (tree), the selected section's rows (main), the selection (inspector), recent decisions (audit). Keys come from the cockpit's key table: `a` approve, `d` deny, `r` revoke, `g` grant, `S` stop all, `R` resume — capitals for the two that change everything. The status line carries the chip's state on every screen, which also closes `TV-13`'s gap where the holder showed only on Session. Golden frames at 80×24, 120×40 and 200×50, as `TV-11` requires of every screen.

### 16.4 Events

`SERVICE_EVENT_KINDS` (`packages/service/src/events.ts:18-99`) gains `access.requested`, `access.decided`, `access.revoked`, `access.stopped`, `access.resumed`, `agent.connected`, `agent.left`, `control.changed`, `input.dispatched` (one per batch) and `capture.taken`. The broker gains `GET /events` (server-sent events, connection-token authenticated); each service subscribes on start and rebroadcasts. The model folds them with `applyAccessEvent`, as it folds runs and recordings today.

## 17. Threat model

| # | Threat | Mitigation | What remains |
|---|---|---|---|
| T1 | An agent raises its own access through a tool, a shell, the person's windows or the policy file | No grant tools over MCP; person-only routes; attribution by environment and ancestry; Yam's windows and OS consent dialogs excluded; owner-only policy | A program running as the user can write the policy. Granting a shell is granting that, and the screen says so. |
| T2 | An agent acts in the wrong window: focus moved, a dialog appeared, a window moved | Guard per event next to the injection; frame staleness; batch stops at first refusal | Microseconds between check and injection. |
| T3 | An agent sees what it should not: other apps, notifications, passwords | Capture masking by scope; secure-field masking; snapshot withholds titles; clipboard read asks | Content inside granted windows, including a password the person types into one while the agent watches. |
| T4 | A page talks the agent into running code | Terminals and interpreters in the sensitive set; `program.start` separate; `web.script` asks | A person who names a terminal has allowed this. |
| T5 | Consent fatigue: the person approves without reading | Three pending per agent, merged duplicates, deny-always, cool-down; risk sentence first; the agent's words quoted as the agent's | A person can still click Allow. |
| T6 | Runaway or stuck input | Stop in 200 ms; rate limits; capped holds and waits; release on every path; broker mirror of pressed keys | A key pressed in the microseconds before a crash of both helper and broker on a platform that does not release on disconnect. |
| T7 | One agent uses another's or the person's session | Sessions belong to principals; sharing is explicit | None beyond T1. |
| T8 | The audit is edited | Hash chain; owner-only; `--verify` | The user's own processes can rewrite the chain. |
| T9 | A web page reaches a local endpoint | Loopback, bearer tokens, Origin and Host checks on the service as on the MCP transport (new for the service) | None known. |
| T10 | A token leaks through a process listing or a timing difference | Constant-time comparison; no tokens in arguments where a file or standard input will do | The descriptor file is readable by the user's own processes, by design. |
| T11 | The OS grant is broader than the person thinks | The Access screen names the program that holds each OS permission and what else runs under it | The OS's model, not Yam's. |

## 18. Compatibility and migration

- Today's flags, refusal codes and messages are kept; the decision point produces them. The refusal corpus (`tools/repo-checks/test/refused-corpus.test.ts`) runs through MCP, the attributed CLI and raw `/op`.
- Deliberate tightenings, each in the changelog with its reason: agents can no longer act on, read or capture sessions they did not open unless shared (PA-15); `evaluate` asks (`web.script`); session TTLs and hold limits are enforced (PA-17); the broker's screenshot route ignores a caller's path.
- The catalogue fingerprint changes, because operations and flags are added — which is what it is for: an older broker is refused rather than silently ignoring `screen` (the `attach` incident the fingerprint was added for, `packages/contract/src/catalogue.ts`).
- The desktop's "Connect an agent" stops copying a bare `npx -y @svatah/yam-mcp` and copies the paired configuration (PA-16), including the profile.

## 19. Decisions for the owner

These are the questions the review left open; each has a recommendation, and wave 1 does not depend on any of them except the first.

1. **Default for new capabilities when a person can be asked: `ask`** (recommended) or `deny`.
2. **`web.script`: `ask`** (recommended; a tightening) or keep `evaluate` open.
3. **Access lives under Settings** (recommended; keeps `REQ-ADE-11`) or becomes a fifth destination.
4. **Capture retention: 24 hours** (recommended) or none.
5. **macOS helper:** the spike's evidence decides; shipping a signed binary is the owner's call.
6. **Stop chord:** `Ctrl+Alt+Shift+Esc` everywhere (recommended), or per-platform.
7. **Bring `--allow-program` and `--allow-app` under one-time confirmation too** (PA-06 does it only for computer control): not now (recommended), revisit after wave 3.
