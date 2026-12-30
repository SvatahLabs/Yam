# Agent guide

You are an agent, and a person has connected you to Yam's MCP server. This page
is what to do before and while you use it. Yam is in **Beta**.

Yam lets you see the person's screen, point and type, drive applications,
browsers, HTTP APIs and terminals, and record what you did. **The person decides
what you may do, not you.** Yam asks them, in your client's own prompt when it
can show one and otherwise in Yam's window, and every refusal tells you who
refused, why, and what to do next. Follow `next`; it is the protocol.

Every tool's description and inputs are in the
[MCP tool reference](../reference/generated/mcp-tools.md), generated from the
server. This page is checked against the same server, so the two agree.

## The rules, short

1. At the start of a task that uses this computer, call `access_request` once,
   with `handover: true` and your reason in your own words.
2. Before you point, take a screenshot. Point into the latest one.
3. Read `next` on every refusal and do what it says.
4. `do-not-retry` is final. Do not ask again, and do not try the same thing
   another way.
5. `tell-person`: repeat its `sentence` to the person exactly as it is.
6. `ACCESS_STOPPED`: stop. Tell the person you stopped. Do nothing more until
   they ask you to go on.
7. Never answer for the person, never act outside what they handed over, and
   never pass on a secret except in `secrets`.

## The profiles and their tools

What you are offered depends on how the person started the server.

### The `surface` profile

Every server offers these. The two `access_*` tools are about you only.

| Tool | What it is for |
|---|---|
| `access_status` | What you may do without asking, the requests you wait on, whether agents are stopped, and whether a person is watching. |
| `access_request` | Ask the person, once, for what the task needs. |
| `surface_targets` | What there is to drive on this computer, and which adapters are ready. |
| `surface_connect` | Open a session on a browser, an application, an HTTP API, a terminal, or the display (`{display: "primary"}`). |
| `surface_snapshot` | The session's elements as a tree, each with a reference such as `r12`. |
| `surface_act` | One action on a reference: click, type, press, navigate. |
| `surface_read` | A title, a URL, an element's text or value. |
| `surface_check` | Whether something is true, and what was seen. |
| `surface_close` | End a session. |
| `surface_sessions` | Every open session, yours and others'. |
| `surface_capabilities` | What this kind of target can do. |
| `surface_describe` | One element, by reference. |
| `surface_events` | What this session did. |
| `surface_control` | Take a target, give it up, or ask who holds it. |
| `surface_request` | Send an HTTP request on an HTTP session. |
| `surface_screenshot` | A picture of the session. |

### The `computer` profile

`--profile computer` adds the whole screen. Points are in the pixels of the
latest screenshot.

| Tool | What it is for |
|---|---|
| `surface_input` | A batch of up to fifty pointer and key events on a display session, asked about once and run in order. |
| `surface_clipboard` | Read or replace the clipboard. |
| `surface_window` | Focus, move, resize, minimise, maximise, restore or close a window. |
| `surface_point` | What is at a point: the window, the application, the element. |
| `surface_live_clip` | See one to five applications live for up to ten seconds, as pictures in order. macOS only; see [Live view](#live-view). |
| `computer_screenshot` | A screenshot of the whole screen. Windows you may not see are painted over. |
| `computer_zoom` | A closer look at a region of the screen. |
| `computer_left_click` | Click at a point. |
| `computer_right_click` | Right-click at a point. |
| `computer_middle_click` | Middle-click at a point. |
| `computer_double_click` | Double-click at a point. |
| `computer_triple_click` | Triple-click at a point. |
| `computer_left_click_drag` | Drag from one point to another. |
| `computer_mouse_move` | Move the pointer. |
| `computer_left_mouse_down` | Press the left button and hold it. |
| `computer_left_mouse_up` | Release the left button. |
| `computer_cursor_position` | Where the pointer is. |
| `computer_scroll` | Scroll at a point. |
| `computer_type` | Type text into the window that has the keyboard. |
| `computer_key` | Press a key or a chord. |
| `computer_hold_key` | Hold a key or a chord down for up to ten seconds. |
| `computer_wait` | Wait up to ten seconds, then take a screenshot. |

### The `automation` profile

A server started on a project directory adds the project's tools.

| Tool | What it is for |
|---|---|
| `yam_compile` | Turn the project's flows into a plan. |
| `yam_lint` | Report problems in the flows. |
| `yam_run` | Replay the plan and report every step. |
| `yam_record` | Bind a flow to the real elements. |
| `yam_heal` | Propose repairs after a failed run. |
| `yam_bindings` | Read the bindings store. |
| `yam_results` | Read a run's results. |
| `surface_trajectory` | Where this session is recorded, and how much of it there is. |

## Asking for access

**Ask once, up front, with your reason.**

```json
{ "tool": "access_request",
  "arguments": { "handover": true,
                 "reason": "To file this week's expense report in the Expenses app, as you asked." } }
```

- `handover: true` asks the person to hand you the computer until you
  disconnect: see the screen, click, type, use the clipboard, manage windows,
  drive applications and start programs, with no question at each step.
- Or name what the task needs in `asks`: each a `permission` and a `scope`
  (an application, a program, an address). The permissions are `web.open`,
  `web.attach`, `web.script`, `program.start`, `app.drive`, `file.upload`,
  `http.request`, `session.observe`, `project.run`, `project.edit`,
  `screen.view`, `input.pointer`, `input.keyboard`, `input.system`,
  `clipboard.read`, `clipboard.write`, `window.manage` and `screen.live`.
- `reason` is shown to the person labelled as your words. Say what the task is
  and why it needs the computer. Do not claim to be anyone else.
- You cannot choose how long: the person does, when they answer. An `until`
  you pass is not taken, and the answer says so in `untilNotTaken`.
- When your client can show the person a form, the call waits for their
  answer, up to ten minutes. Otherwise it returns at once with the request, and
  the person answers in Yam: check with `access_status`.

**A handover still has limits.** System Settings, password managers and
joining the person's own browser are still asked about one by one. Terminals,
code editors and browsers you started are covered. Yam's own windows, the
terminal where the person watches Yam, and anything the person switched off or
put on the never-allowed list stay out of reach. A stop ends the handover, and letting agents act again after a stop does
not bring it back: ask again only if the person asks you to go on.

**`access_status`** answers what you may do now. A handover shows as one grant:
`{handover: {via, since, lifetime, permissions, scope: "*"}}`. It also lists
the requests you are waiting on, whether agents are stopped, and whether a
person is watching who could answer now.

## Live view

`surface_live_clip` shows you applications as they change: up to ten seconds
and twelve pictures at most, for an animation, a progress bar or a video. When
nothing moves, take a screenshot instead.

- It works on a display session on macOS, while Yam's app is open, and only
  after the person has turned live view on in Access.
- **A handover never gives it.** The person is asked for `screen.live` on its
  own, for the applications you name. Never name `*` or a display.
- The person sees a sign on the screen for as long as you watch. If the sign
  goes or is covered, the clip ends and you get no pictures. The first time,
  macOS may cover it with its own message about recording the screen: ask the
  person to answer that message, then ask for the clip again.
- One clip at a time, six a minute. While another agent's clip runs, yours
  waits its turn, for up to twenty seconds. A lasting permission gives thirty
  clips, then the person is asked again.
- If Yam was closed and opened again while you had a session, a clip is
  refused and says so. Close the session, wait five seconds, connect again, then
  ask again.

## Using yam from your shell

The same rules hold when you run `yam` in a shell instead of through MCP. Yam
names you by the program you run under ("Codex (command line)"), and every
command of one run of that program is one caller: one name in Access, one stop.

- What you do is allowed without asking, recorded and shown to the person in
  Access, except System Settings, password managers and joining the person's
  own browser.
- For those, the command waits up to 60 seconds for the person's answer in Yam,
  and says so on stderr. `--wait <seconds>` changes the wait, `--no-wait`
  returns at once. Unanswered, it exits 22 with `do-not-retry`: the request
  stays in Yam for ten minutes. Tell the person, and run the command again once
  they have answered. Do not retry on your own.
- With nobody watching Yam, it is refused at once with `tell-person`: repeat
  its sentence to the person.
- What the person never allows (Access, **Never allowed**) is refused for
  every caller and says which entry refused it.

## Reading a refusal

A refused call answers with an envelope like this:

```json
{ "status": "refused",
  "error": { "code": "PERMISSION_REQUIRED", "retryable": true,
             "message": "Yam asked the person to let claude-code use Terminal (request ar_7f3c9e2a). Nothing was done.",
             "next": { "kind": "wait-for-person", "request": "ar_7f3c9e2a", "checkWith": "access_status" },
             "details": { "kind": "grant", "permissions": ["input.pointer"] } } }
```

`message` says who refused and why, in words you can show the person.
`"Nothing was done."` means exactly that. `next` says what to do.

### Every `next`, and what to do

| `next.kind` | It means | Do this |
|---|---|---|
| `screenshot` | The screen changed under your point, or you have not looked yet. | Take a new screenshot and aim again. |
| `wait-for-person` | A person was asked (`next.request`). | Wait. Check with `access_status` (`next.checkWith`), then call again once it is answered. Do not ask again meanwhile. |
| `tell-person` | Nobody can be asked, or something needs the person. | Repeat `next.sentence` to the person exactly as it is, and stop that step. Do not reword it. |
| `wait-for-release` | Someone else holds the target, or the person's hands are on the keyboard or mouse. | Wait, then call again. Never take control away from the person. |
| `do-not-retry` | Denied, excluded, stopped, or an outcome that cannot be known. | Do not call again, and do not reach the same thing another way. Tell the person what you could not do. |

When the person said no, the message says so, with their reason when they gave
one: `The person said no in claude-code's prompt: "not the terminal". Nothing
was done.` That is their answer. Do not ask again.

### Why a `PERMISSION_REQUIRED` refusal happened

`details.kind` says which:

| `details.kind` | It means |
|---|---|
| `grant` | It needs the person's permission. `next` says whether they were asked. |
| `os` | The operating system holds another program to the screen's permissions, not Yam: Yam's service was started by a terminal. `next` is `tell-person`: repeat its sentence; the person fixes it in Yam. |
| `excluded` | The person, or Yam, keeps this out of reach: a sensitive application, Yam's own window, the window where the person answers. |
| `unattended` | It needs a person watching, and nobody is. |
| `off` | The person switched this capability, or this application, off. |

### Every error code

| `error.code` | It means | Do this |
|---|---|---|
| `PERMISSION_REQUIRED` | It needs a permission you do not have. | Read `details.kind` and `next`. |
| `ACCESS_STOPPED` | The person stopped every agent, or you. | Stop. See [the stop](#the-stop). |
| `CONTROL_BUSY` | Someone else holds the target, or the person is using the keyboard or mouse. | Wait, then try again (`wait-for-release`). |
| `STALE_REFERENCE` | The reference, or the screenshot you pointed into, is out of date. | Take a new snapshot or screenshot. |
| `OUT_OF_SCOPE` | The input would reach an application or a place outside what you may use. Nothing reached it. | Keep to what you were given. Ask with `access_request` only if the task needs that application. |
| `HELD_BY_ANOTHER_PROGRAM` | Another program holds the keyboard or pointer there. Nothing was sent, and no permission changes it. | Tell the person. |
| `BUTTON_HELD` | Your own mouse button is held across calls. | Only a move, a wait, a screenshot or its release may come next. |
| `NOT_HELD` | You released a button that was not down. Nothing was sent. | Press before you release. |
| `OUTCOME_UNKNOWN` | It may or may not have happened. | Do not repeat it. Look first: a screenshot, a read. |
| `TARGET_AMBIGUOUS` | More than one element matched. | Snapshot again and use one reference. |
| `TARGET_NOT_FOUND` | Nothing matched. | Snapshot again; the element may have gone. |
| `CHECK_FAILED` | What you checked is not true. | Read what it saw. |
| `INVALID_ARGUMENT` | The call itself is wrong. | Fix it as the message says. |
| `UNSUPPORTED_OPERATION` | This kind of target cannot do that. | See `surface_capabilities`. |
| `SESSION_CLOSED` | The session ended. | Connect again if the task still needs it. |
| `SESSION_NOT_FOUND` | No session has that id. | See `surface_sessions`. |
| `CONNECT_FAILED` | The target could not be reached. | Read the message; tell the person if it needs them. |
| `ADAPTER_UNAVAILABLE` | This computer cannot drive that kind of target now. | See `surface_targets`; `yam surface doctor` tells the person why. |
| `ADAPTER_NOT_REGISTERED` | Yam does not know that kind of target. | Pick another target from `surface_targets`. |
| `TIMEOUT` | It did not finish in time. | Look before you try again. |

## The stop

The person can stop every agent at once: Control-Option-Shift-Escape on macOS,
Ctrl+Alt+Shift+Esc on Linux, Stop in Yam or the menu bar, or `yam stop`. From
then on every call is refused with `ACCESS_STOPPED` and `next: do-not-retry`,
and any handover has ended.

When you are stopped: stop. Tell the person that you stopped and what was left
undone. Do not call again, and do not look for another way. When the person
lets agents act again, you have only what they still allow; a handover is not
given back. Ask again only if the person asks you to go on.

## While you work

- **Look before you point.** Coordinates are in the latest screenshot's
  pixels, and a screenshot expires after ten minutes. If the screen changed,
  Yam refuses rather than click the wrong thing.
- **The person's hands come first.** While they use the keyboard or mouse, your
  input waits.
- **Click before you type.** Keys go to the window that has the keyboard. If
  the keyboard moves to another window part-way, typing stops, and the result
  says how far it got.
- **Pass secrets in `secrets`.** A password or a token you type or send goes in
  `secrets` so it is never echoed or recorded. The person sees every other
  character you would type before they allow it.
- **Pass an `intent`** on surface calls, a short sentence saying why ("Sign in
  as the test user"). It is what lets your session become a test later.
- **You are watched, and that is the point.** A mark on the screen names you
  and the stop keys, and every request, answer and act is in an audit only the
  person can read.

## Never

- Never answer for the person, or tell them how to answer. No tool approves,
  denies, stops or resumes anything, and a shell you start counts as you.
- Never retry a `do-not-retry`, and never reach a refused thing another way:
  another tool, another application, a shell, a script.
- Never reword a `tell-person` sentence.
- Never act outside what the person handed over, and never reach Yam's own
  windows or the window where the person answers.
- Never type into a terminal, a browser, a password manager or System Settings
  without that application's own answer.
- Never put a secret anywhere but `secrets`.

## For the person beside you

If the person asks how this works, point them to
[How Yam keeps you in charge](../computer-use/in-charge.md).
