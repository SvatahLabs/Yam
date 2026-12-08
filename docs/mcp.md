# `@svatah/yam-mcp`

Yam's operations and its live surface, over the Model Context Protocol,
so an external agent can drive an application and optionally have its exploration
captured. This page is for the person wiring the server up; an agent using it
reads the [Agent guide](agents/guide.md).

```jsonc
// An MCP client's server list — surface tools only, no project needed
{
  "mcpServers": {
    "yam": {
      "command": "npx",
      "args": ["-y", "@svatah/yam-mcp"]
    }
  }
}
```

```jsonc
// With a project, for operation tools and trajectory capture
{
  "mcpServers": {
    "yam": {
      "command": "npx",
      "args": ["-y", "@svatah/yam-mcp", "/path/to/the/project"]
    }
  }
}
```

Yam.app ships the same server, beside its CLI. With Yam.app installed, `yam
mcp` runs the app's copy, with the same options, so the server and Yam are the
same version:

```bash
claude mcp add yam -- yam mcp --profile computer
```

The `yam` CLI from npm (`npm i -g @svatah/yam`) does not carry the server:
`@svatah/yam-mcp` depends on `@svatah/yam`, not the other way round, so that a
CLI install does not carry the MCP SDK. There `yam mcp` says the server is not
installed, and stops. Install it beside the CLI, `npm i -g @svatah/yam-mcp`,
and `yam mcp` runs it; or point the agent at `npx -y @svatah/yam-mcp`, as
above. Either way the server is the version you installed, which need not be
Yam's; it checks, as the next paragraph says.

Stdio: no port to collide, no token to leak, and the client owns the process.
The server's own output goes to stderr, because stdout is the protocol.

The server says its version and commit at the end of its `instructions`
(`Yam MCP 0.2.0 (b0e67075)`). After it first reaches Yam, it compares them with
Yam's own. When they differ it warns, once, in a log message and before its
first tool result, because a server and a Yam from different builds refuse each
other: update the one that is behind.

## The surface tools

These drive a live target through session IDs. Call `surface_connect` first;
subsequent calls reference the session it returns. **No project needed.** Intent
is optional; when provided on snapshot/act/read/check, the call is recorded to
the trajectory so the exploration can be compiled into a flow.

| Tool | |
|---|---|
| `surface_targets` | Discover available targets and adapter readiness on this machine |
| `surface_connect` | Open a surface session against a target. Returns a session ID |
| `surface_snapshot` | The page as a semantic tree, with a stable `[ref=…]` per element |
| `surface_act` | One action, addressed by a reference. `secrets` names values that must never be echoed or recorded |
| `surface_read` | Text, value, an attribute, the title, the URL |
| `surface_check` | Whether a predicate holds, and what it saw |
| `surface_close` | Close a session and release its resources |
| `surface_sessions` | List all active sessions |
| `surface_capabilities` | What the session's adapter can do |
| `surface_describe` | Describe a specific element by reference |
| `surface_events` | What this session did: its events, and the steps a proposal compiles from |
| `surface_control` | Take a target, give it up, or ask who holds it, under the name the client gave |
| `surface_request` | Send an HTTP request on an HTTP surface and return the response |
| `surface_screenshot` | A screenshot of the current surface, returned as an image and kept beside the trajectory, or in the broker's own store when there is none |
| `surface_trajectory` | Where this session's trajectory is, and how many calls it holds (with a project, or `--trajectory`) |

An agent acts under the name its client gave when it connected, with ` (MCP)`
after it — `claude-code (MCP)` — so no client can pass for the desktop or the
terminal, however it spells its name. It cannot name another holder, force a
handoff, or close a session somebody else holds. A target a person holds refuses
the agent, and the person hands it back from the desktop or the terminal. The
same is true of a shell the agent runs — one it opened through Yam, or its
host's own shell tool: `yam` run there is the agent, not you.

### What `surface_connect`'s fields mean, adapter by adapter

Each field's description says this too; the agent reads nothing else.

| Field | `ax` (macOS) | `uia` (Windows) | `process` (a terminal) |
|---|---|---|---|
| `app` | The process name to drive, such as `TextEdit`; needed with `launch` too | The same | The program to run, such as `bash` |
| `launch.bundle` | The path of the `.app` to start, not a bundle id. A copy running with no window is reopened, not started again | The executable, when `path` is not given | Not used |
| `launch.path` | An executable started directly, only without `bundle` | The executable to start | The directory the program runs in, and the only one it may read |
| `launch.args` | The application's arguments, after one `--args`: never documents to open | Arguments | Arguments |

A refusal names these fields, never a `yam.config.yaml` key or a command-line
flag. In `surface_targets` and `surface_capabilities`, `pointer` and `keyboard`
are clicks and keys sent to the screen, the `display` adapter's: a session on an
application still types into an element with `surface_act type`.

### What an agent may start

`surface_connect` can start programs, and an agent can be talked into starting
the wrong one by the page it is reading. So the person who configures the server
decides, and nothing is allowed by default:

| An agent asks to | It may when |
|---|---|
| open a page, or navigate to one | the URL is `http`, `https` or `about:`; `file:` with `--allow-file-urls` |
| join a running browser (`attach`) | the endpoint is on this machine's loopback, and is not Yam's own |
| drive a running application (`app`) | `--allow-app` names it, or is `'*'`; typing into a running terminal runs anything. Yam itself only when named: `'*'` never covers it, under any name |
| start a terminal program, or launch an application by `bundle` or `path` | `--allow-program` names it — a path, or a bare name a shell would find on `PATH` — or is `'*'`; every program named is checked |
| put a file from this machine into a page (`upload`) | `--allow-upload` is given |
| open a second session on a running application or browser | nobody else holds a session on it |
| run its own script in a page (`evaluate`) | a person allows it when asked |
| run, record or heal a project's flows, or change them (`yam_*`) | the server was started on that project |

Those refusals are `PERMISSION_REQUIRED`, before anything starts, except the
second session, which is `CONTROL_BUSY`. How to get permission is in the
refusal's `error.next`. What the configuration does not allow but a person
could — a program, an application, an upload, a script — is asked of the person
instead, as the next section says. The broker makes every one of these decisions, so they
hold for a shell the agent runs as much as for the MCP tools. A terminal an
agent starts gets a shell's environment — `PATH`, `HOME`, `USER`, `SHELL`,
`TERM`, `LANG` and the locale — and not the broker's, which can hold a model
credential or a service token; and an agent may not set `PATH`, a loader
variable (`LD_*`, `DYLD_*`), `BASH_ENV`, `ENV`, `GIT_*`, `PAGER`, `EDITOR`,
`VISUAL`, `PYTHON*`, `NODE_OPTIONS`, `DISPLAY`, `XAUTHORITY` or `YAM_*` for it.
An allowed program runs as you: an allowed shell can read whatever you can, so
the list is the boundary.

An MCP server started inside another agent's tree — by that agent's shell —
gets no more than that agent was given, whatever its own flags say.

`surface_connect`, `surface_act` and `surface_request` are annotated as tools
that can do something that cannot be undone, so a client that asks before such a
tool runs asks before these.

### Asking the person

Yam in MCP mode is an extension of the harness that drives it (the owner,
2026-11-09). What the person allowed runs, what they denied is refused with the
reason, and what they said to be asked about is asked. **By default the
question goes to the harness**, which shows it to the person.

**In the harness.** When the client declared form elicitation
(`capabilities.elicitation.form`, or a bare `elicitation: {}`, which the MCP
specification reads as form), a call that needs the person's permission is
held, and the server shows a form in the client. It shows what the call would
do, the risk and why (`Risk: high, because a program it starts can do anything
your account can.`), and the agent's reason labelled as the agent's words, and
asks:

| Field | Values |
|---|---|
| `answer` | **Hand over: let claude-code use this computer until it disconnects** (`handover`), **Allow once** (`once`), **Allow until it disconnects (this ask only)** (`session`), **Deny** (`deny`) |
| `reason` | optional, up to 200 characters, said back to the agent with a denial |

Allowed, the call goes ahead and its result carries `access`; *this session*
covers the next call for the same thing too. When the permission the call needs
comes with others — an application granted for clicking is granted for seeing
and typing too — the form says so: `Allowing it lets it see, click and type in
TextEdit.`

**Hand over** is the first answer. It allows the call and lets the agent use
this computer until it disconnects without asking again: see the screen, click
and type, press the system keys, read and replace the clipboard, manage
windows, drive applications through their accessibility interface, start
programs as you, run its own script in web pages, open any web page and join
running browsers, put files into pages, send web requests to any host, and see
other sessions, each everywhere (`*`); only a Yam project's own permissions
are left out. It
keeps everything else: your switches and your never-allowed list still refuse;
System Settings, password managers and joining your own browser are still
asked about (terminals, code editors and the system's own controls, such as
Spotlight and the Dock, are reached like any application); Yam's own windows and the applications Yam
never hands over stay out of reach; `yam stop` still stops it and ends the handover; the on-screen mark and
the wait for your hands still apply, and Yam records each action as covered by
the handover (`handover: true`, `via: "harness"`). It is never *always*: it
ends when the agent disconnects. Denied in the form, the call is
refused with `next.kind: "do-not-retry"` and the reason: `The person said no
in claude-code's prompt: "not the terminal". Nothing was done.` The name is
the agent's: the one you paired it under, or else the one its client
introduces itself by (Claude Code's is `claude-code`). Declined, cancelled
or closed without an answer, nothing is answered and the call returns at
once: a client may decline without showing you the form (Claude Code's auto
mode has), so only the form's own Deny counts as your no. Nothing was done,
and the request still waits in Yam. With nobody at Yam the refusal says
`next.kind: "tell-person"`: `My request's prompt closed without an answer,
so nothing was done. You can still answer it in Yam's window, or with yam
access watch in your own terminal, and then I can try again.` With Yam open it says
`wait-for-person`. An unanswered form waits as long as the request lives, ten
minutes (`YAM_BROKER_HARNESS_WAIT_MS` overrides it), then is taken back, and
the agent is told so whether or not Yam is open: `Nobody answered the prompt
in claude-code within 10 minutes, so it was taken back. Nothing was done, and
request ar_… has expired.` A client whose tool timeout is shorter gives up
first, and an answer after that is refused and left for Yam.

`access_request` is asked there too. The form offers **Hand over**, **Allow
until it disconnects (this ask only)** and **Deny**, since there is no held call to
allow once, and the answer says what is now allowed, or the person's no. At the
start of a task on this computer an agent asks once with `handover: true` (its
`asks` are then optional): the form lists everything a handover covers and
offers **Hand over** and **Deny**. `access_request` takes no `until`: the
person chooses how long. One the agent names anyway is not dropped without a
word: the result says so in `untilNotTaken`. A harness that can ask counts as the person present,
so the screen and the keys need no Yam window open for it.

**In Yam.** A request asked in the harness is asked in one place: Yam does not
notify, sound or come to the front for it. Its window lists it — `Being asked
in claude-code's prompt. You can answer it there, or here.` — and whichever
answers first wins; an answer in Yam closes the form. A client with no form
support is asked only in Yam, which notifies and offers **Hand over until it
disconnects** beside its other answers (`yam access approve <id>
--handover`, or **[h]** in `yam access watch`, which also says when a request
is being asked in the harness); once you answer a request whose notification brought Yam to
the front, Yam steps back on macOS. For such a client the call waits up to 25
seconds; a client that sends a progress token hears every five seconds that it
is still waiting. If nobody answers in time, the call is refused with
`next.kind: "wait-for-person"` and the request's id: the person can still
answer it, and the same call made again then goes ahead. With no form support
and nobody watching, the refusal is immediate, with `next.kind:
"tell-person"` — a sentence to repeat to the person as it is.

**One Yam server per harness session.** Yam knows an agent by the program
that started its MCP server. A second Yam server started by the same program —
two `yam` entries in one Claude Code session, say — is taken as the first
agent's, as a server started inside an agent's tree is: that agent's quotas,
approvals and stops are its own. It is not asked in its harness, even though
its client can show forms: its asks go to Yam only, so with no Yam window and
no `yam access watch` open they are refused at once, "Nobody is at Yam to
approve this. …". This is by design, so that a new server is no way to a
fresh agent. Give each harness session one Yam server; for more tools, name
the profiles together in its `--profile` (`--profile computer,automation`).

A request shows the person what the call would do, with every value in its
`secrets` withheld. So a call that declares as a secret the program it starts,
a file it uploads, an address's scheme, host or path, or any of the words the
request says beside them — `start`, `with any arguments` — is not asked about:
it is refused `INVALID_ARGUMENT`, nothing asked, with `next.kind:
"do-not-retry"` saying what to name instead, because the person would read
`[secret]` where it is. A secret in a program's arguments, or in an address's
query, fragment or user part, is withheld and asked about as usual.

| Tool | What it does |
|---|---|
| `access_status` | What this agent may do, the requests it is waiting on, whether agents are stopped, and whether anyone is watching. A handover's grants come as one entry, `{handover: {via, since, lifetime, permissions, scope: "*"}}`; a handover never covers a terminal, an application that runs code, or Yam's own windows |
| `access_request` | Ask the person, once, for what a task needs, with the agent's reason; the reason is shown as the agent's own words |

`surface_targets` says, for each target, what Yam would do if the agent asked:
`access: {permission, effect, source, asks}`, where `effect` is `allow`, `ask`
or `deny` and `asks` is `yam`, `harness`, `both` or `nobody`. Nothing is asked
to find out.

**Who refused, and why.** Every refusal says who or what refused, and its
`next` agrees:

| Refused by | The agent reads | `next.kind` |
|---|---|---|
| The person's policy | "A person refused this: …" | `do-not-retry` |
| A switch on Access | that the person turned that capability off | `do-not-retry` |
| A configuration nobody confirmed yet | that it waits for a person to confirm it once | `wait-for-person` or `tell-person` |
| The person, in the harness | `The person said no in claude-code's prompt: "…". Nothing was done.`, with their reason | `do-not-retry` |
| Nobody to ask | "This needs a person's permission: start "bash"." or "…: drive gedit", and how to approve | `tell-person` |

An agent is never told to change `--allow-app` or `--allow-program`: those
flags no longer allow anything until a person confirms the configuration.

**What stays the person's.** No tool grants, approves, revokes, stops,
resumes or shares; the harness's answer is not a tool either. The server's own
code sends it, for a request its own connection raised, while that call waits,
and once. The harness cannot allow *always* or for a time, deny for good,
confirm a configuration, or change the policy, the switches or the OS
permissions: those are answered in Yam, on a person channel. Every harness
answer is in `yam access log`, marked as answered in the harness. An agent has
at most three requests waiting, however often it reconnects.

**What this trusts.** Yam cannot tell a harness that asks a person from a
program that answers its own form. Any program Yam can verify that says it is
an MCP server whose client has forms, and that was not started inside another
agent, can allow its own requests, once or for its session. The owner chose this: the harness, or the auto mode the person gave
it, speaks for the person. What still holds: the policy's denials and the
switches apply before anything is asked, Stop stops every agent, nothing is
allowed for good, and the log says who answered.

#### A link to the request, where the client can show one

A client that declares URL-mode elicitation (`capabilities.elicitation.url`,
protocol 2025-11-25) is shown, once per request, a link that opens the request
in Yam: `yam://access/requests/<request id>`. The link names the request and
nothing else — no broker token, no key, no query — so it carries no authority:
the person answers in Yam, from a person view, and the request id in the link,
taken to Yam by the agent's process or a script, answers nothing (`yam access
approve` from a script is refused: only a person can). What the client answers
to the elicitation is not read; *accept* means only that the person was willing
to open the link. A client with form mode is asked in a form instead, as
above, and is not sent the link. Until 2026-11-09 Yam never sent a form for
consent, because the client fills a form in; the owner reversed that, so that
Yam in MCP mode answers to the harness that drives it.

The `yam://` address is the desktop app's to open, on its Access screen. Where
nothing on the machine opens it, the link opens nothing, and the refusal's
sentence still says how to answer.

#### When the protocol pin moves to 2026-07-28

The server is pinned to protocol 2025-11-25 (`PINNED_PROTOCOL_VERSION` in
`packages/mcp/src/http.ts`). The 2026-07-28 revision replaces requests a
server sends its client in the middle of a call with multi-round-trip calls:
a tool call answers `resultType: "input_required"` with `inputRequests` and a
`requestState`, and the client calls again with the answers and that state.
This is written down here and not built. When the pin moves:

- A call that today waits up to 25 seconds for the person, then is refused
  `wait-for-person`, answers `input_required` instead, with the URL-mode input
  request (the same `yam://access/requests/<id>` link) and a `requestState`.
  The client's call again, with that state, is what the waiting call becomes;
  the broker's decision still decides it.
- The `requestState` Yam issues is signed by the broker, bound to the
  principal and the operation it was made for, and expires with the request.
  One presented by another agent, for another operation, altered, or late is
  refused; a state never grants by being presented — it only says which
  request to look up again.
- The form of *In the harness* becomes a form `inputRequests` entry, with the
  same fields and the same limits: once or this session, or deny with a
  reason; never *always*. The `requestState` itself still answers nothing.
- The URL elicitation sent beside a call, as today, is no longer needed for a
  client on the new revision; a client that negotiates 2025-11-25 keeps it.

### A paired agent keeps its name

Unpaired, an agent is the name its client gives — which any client can give.
Pair it, and it is a record of its own: *Pair an agent* under *Connect an
agent* in Yam, or

```bash
yam access agents --pair "Claude Code" --profile computer
```

prints a configuration whose `env` carries the agent's credential,
`YAM_AGENT_KEY`. An MCP server started with it is that agent whatever its client
calls itself: what you allowed it for a time, what you refused for good, its
quota and a stop that names it follow it across restarts and host programs, and
*Allow always* is offered for it and for nothing else. Over `--http` the
credential is each MCP session's: the client sends it as the
`x-yam-agent-key` header on the request that initializes the session, and the
HTTP server's own environment is nobody's. An unpaired HTTP client is still
known by the name it declares, so two unpaired sessions that give one name share
their timed approvals and refusals. A request from any unpaired client says so:
Yam and the cockpit mark it *not paired — this is the name it gives itself*
beside the name, which may be a paired agent's. `yam access agents --rename` and `--forget`
change or end a pairing; forgetting removes its grants, and a configuration that
still carries the credential is an unpaired client from then on. The policy
keeps the credential's hash, not the credential.

An agent uses the sessions it opened, and the ones a person shares with it
(`yam access share`) until the person takes them back (`yam access unshare`).
Another's session is refused, with the command that would share it, and is not
in its `surface_sessions`.

### When an action cannot be done

An action the adapter can never perform — a drag on macOS, `quit` in a browser,
`hover` on a phone — is refused as `UNSUPPORTED_OPERATION`; retrying changes
nothing. When the adapter's capability flags already say so, it is refused before
anything reaches the adapter; otherwise the adapter refuses it without acting. A
platform permission nobody has granted is `PERMISSION_REQUIRED`. `TIMEOUT` means
what it says. The command line exits 22 for both refusals.

On the screen, four refusals have codes of their own, so an agent is not sent
to ask for a permission that cannot help. `NOT_HELD`: a mouse button let go of
that was not down; nothing was sent. `BUTTON_HELD`: anything but moving,
waiting, a screenshot or letting go while the agent's own button is held; Yam
lets go of it. `OUT_OF_SCOPE`: a click, a key or a window change that would
reach an application the agent may not use; nothing reached it.
`HELD_BY_ANOTHER_PROGRAM`: another program holds that input there (a grab of
the keyboard or the pointer, or its own claim on that click or key), so the
application would not get it; nothing was sent, and no grant changes it. The
command line exits 1 for the first two and the fourth and 22 for the third.
The driver's own code is also in `details.outcome`.

A window change or a clipboard write is read back. One that did not take fails
`CHECK_FAILED`, with `details.outcome` `NOT_TAKEN` and what was read back: a
window that ignored a resize, one with no close button, or a clipboard another
program copied into at the same moment. The command line exits 20, as for a
check that did not hold.

`waitFor` with no reference waits for the page: `{"text": "Saved"}`,
`{"url": "/dashboard"}` or `{"title": "Inbox"}`, each a substring, with
`timeoutMs` (ten seconds by default).

Elements are addressed by reference and never by selector. The surface does not
expose one, which is what makes an agent's exploration compilable:
a reference points at an element a snapshot described, and a description is what
candidates and fingerprints are synthesised from.

## The computer tools

With `--profile computer`, the server also lists `surface_input` and the
seventeen `computer_*` tools, which drive the whole screen the way a model
trained on Anthropic's computer-use tool expects. Without that profile no
server lists any of them. They work on Linux under X11 and on macOS, where
Yam needs the Accessibility and Screen Recording permissions (see
[Permissions on macOS](setup.md#permissions-on-macos)). On Windows, and on
Linux under Wayland, a call is refused with a sentence that says so; the
[support matrix](reference/generated/support-matrix.md) says what was measured.

```jsonc
{ "mcpServers": { "yam": { "command": "npx", "args": ["-y", "@svatah/yam-mcp", "--profile", "computer"] } } }
```

| Tool | |
|---|---|
| `computer_screenshot` | The whole screen, scaled to fit the model's limits; what Yam did not share is painted over and listed in words beside it. Every coordinate after it is in this screenshot's pixels |
| `computer_zoom` | A region of the last screenshot, closer; coordinates stay in the last full screenshot's space |
| `computer_left_click`, `computer_right_click`, `computer_middle_click`, `computer_double_click`, `computer_triple_click` | A click at a coordinate, or where the pointer is; `text` holds keys to keep down |
| `computer_left_click_drag` | Press at `start_coordinate`, let go at `coordinate`; refused part-way, it is cancelled where it began and drops nothing |
| `computer_mouse_move` | The pointer to a coordinate |
| `computer_left_mouse_down`, `computer_left_mouse_up` | The left button where the pointer is. The button pressed stays down into the next calls, so a down, moves and an up are a drag in steps; while it is down only moving, waiting, screenshots and letting go can come. Anything else, a refusal, a stop, the agent going away, or 10 seconds with no call lets go of it where it was pressed, so nothing is dropped. Another agent's input on that screen is refused (`CONTROL_BUSY`) while it is down. A drag in one call is `computer_left_click_drag` |
| `computer_scroll` | `scroll_direction` and `scroll_amount` notches, at a coordinate or where the pointer is |
| `computer_type`, `computer_key`, `computer_hold_key` | Text as typed; a key or a chord (`ctrl+s`, `Return`) `repeat` times; a key held for a time |
| `computer_wait` | Nothing, for a time |
| `computer_cursor_position` | Where the pointer is, in the last screenshot's pixels |

Every tool that changes something returns a fresh screenshot once the screen
settles, unless it is called with `"screenshot": false`. Where the desktop
brings a window forward on a click, it may pass the click on a moment later, to
whatever window is under the point then; every tool that clicks says so. A coordinate before
any screenshot is refused with one to take. Calls one agent makes at once run
one after another, in the order they came; another agent's are refused while
one runs. Each goes through Yam's decision point like any other call: what an
agent may see and touch is what you allowed, application by application (`yam
access`, or the Access screen), and a call that touches something new asks
you first.

## The operation tools

They run **the same functions the command line runs**, and they are **offered
only when the server is started with a project**: without one an agent sees the
fourteen surface tools, and `surface_trajectory` when `--trajectory` names a
file, and nothing it cannot call.
An agent that compiles a project through MCP and a person who compiles it on a
terminal get the same `plan.json`.

| Tool | |
|---|---|
| `yam_compile` | Compile every flow into a plan, with the diagnostics `yam compile` reports. `write: true` also writes `.yam/plan.json` |
| `yam_lint` | Everything `yam lint` reports |
| `yam_run` | Replay the plan, deterministically and with no model. Returns the run id, the totals and every step's status |
| `yam_record` | Bind the targets of a flow that already exists, driving it through a model gateway. Each step is performed and verified before its binding is kept. Writes to the store |
| `yam_heal` | Relocalize the bindings a run could not resolve and report what can be repaired. Proposes; `apply: true` writes |
| `yam_bindings` | The store: every element the project has recorded, and the phrases that name it |
| `yam_results` | The summary and step results of a run under `runs/` |

`yam_record` is the **binding** half of recording — `yam record --flow <file>`.
The other half, a person driving the browser while Yam writes the flow, is what
`yam record` alone means, and it is not offered here because
there is nobody at an MCP session to drive. For the same reason `gateway` takes
`anthropic` or `fake` and not `human`: the human gateway waits for a click.

`yam_heal` proposes and does not write. `apply: true` writes, and a repair is
applied only after the story it came from replayed green.

A person's stop ends a `yam_run`, `yam_record` or `yam_heal` that is going.
The step under way finishes and nothing after it is done — a recording keeps
only what a step that passed proved, and a heal writes no repair — and the tool
answers at once with `OUTCOME_UNKNOWN` and `next.kind: "do-not-retry"`.

`workflow` and `tool` are not here: a story called as a function has its own
server, [`yam tool serve`](behaviors.md), whose tools *are* the stories, with the
agent recorded as the invoker.

## The trajectory

When a project root is provided and `intent` is passed on a surface call, the
call is written to `runs/<session>/trajectory.jsonl`, one canonical JSON object
per line:

```json
{"at":"2026-09-03T20:31:04.211Z","call":"act","intent":"go to the sign-in page","ref":"r3","seq":2}
```

| Field | |
|---|---|
| `seq` | 1-based, in the order the calls were made |
| `intent` | What the agent said it was doing |
| `call` | `snapshot`, `act`, `read` or `check` |
| `ref` | The element the call acted on, when it acted on one |
| `result`, `error` | What the call returned, or why it did not |

### Why intent matters

A trajectory of surface calls with no intents is a log. What makes it
*compilable* is that each call says what the agent was trying to do — "sign in as
the enterprise user", not "click r14" — because the sentence a step compiles from
is the intent.

Intent is optional for direct control: an agent that just wants to drive a
surface doesn't need to say why. But an agent whose exploration should become a
deterministic flow needs to provide intents, so the trajectory compiler can turn
each call into a sentence.

### Secrets are withheld, not recorded

A proposal is a file a person reviews and commits, so nothing secret is written
to the trajectory it is compiled from. A value typed into a field that says it is
a password — HTML `type="password"`, a macOS or iOS secure text field, Android's
`password` attribute — is recorded as `[REDACTED]` whether or not anyone said
so, and so is any value named in `surface_act`'s `secrets`, for that session. A
web page's password field shows `[REDACTED]` as its value in snapshots and
descriptions too, so a password typed once is not read back in the next look.
The trajectory compiler turns a withheld value into a `secret` input:

```
story: Sign in
inputs: passwordField: secret
  Type {input.passwordField} into the Password field
```

### A call that failed is recorded too

A trajectory is an account of what happened. An agent that drove the application
into a state nobody expected has produced the most interesting trajectory there
is, and a capture that recorded only the successes would be one nobody could
debug from.

## What happens to it next

`yam trajectory compile` turns the file into a story draft, a plan
fragment and `verified: false` bindings under `proposals/<date>/`, for review.
Phase 4 builds the capture; the shape above is what the compiler reads.

That is the design in practice: Yam does not own an exploration agent. It owns the
surface an agent explores through, and the file that comes out.

## Options

| | |
|---|---|
| `npx -y @svatah/yam-mcp [dir]` | the project; omit for surface-only mode |
| `yam mcp [dir]` | the same server, with the same options: the copy Yam.app carries, or, for a CLI from npm, `@svatah/yam-mcp` installed beside it |
| `--trajectory <path.jsonl>` | where the trajectory goes; `runs/<session>/trajectory.jsonl` by default. Stdio only |
| `--session <id>` | fix the session id, so the trajectory's path is predictable. Stdio only |
| `--allow-program <name>` | a program an agent may start, by path, or by a bare name a shell finds on `PATH`; repeatable, or comma-separated; `'*'` for any. None by default |
| `--allow-app <name>` | a running application an agent may drive, by process name; repeatable, or comma-separated; `'*'` for any but Yam, which only its own name allows. None by default |
| `--allow-file-urls` | let an agent open `file:` pages |
| `--allow-upload` | let an agent put a file from this machine into a page |
| `--grant <permission>[=<scope>]` | grant the agent a permission from the catalogue, with its scope (`input.pointer=gedit,xterm`; `*` when none is given); repeatable. Computer control granted this way, and what `--allow-program` and `--allow-app` allow, waits for a person to confirm this configuration once (`yam access confirm`, or the Access screen): until then Yam asks the person, or refuses when nobody is watching |
| `--profile <names>` | which tools the server lists, comma-separated: `surface` (always), `computer` (`surface_input` and the seventeen `computer_*` tools), `automation` (the operation tools; with a project and no `--profile`, on by default). A name that is no profile is refused at start, exit 64 |
| `--http` | serve Streamable HTTP on loopback instead of stdio, for a client that cannot start a program; prints the URL and a bearer token |
| `--port <n>` | the port for `--http`; a free one by default |
| `--token <t>` | the bearer token for `--http`; generated per process by default |
| `--allow-origin <origins>` | comma-separated browser origins allowed to call `--http`; a client that sends no `Origin`, as a program does, needs none |

When a project is provided, the session opens where `config.app.baseUrl` says,
subject to the usual precedence — the flag, then `YAM_BASE_URL`, then the
config.
