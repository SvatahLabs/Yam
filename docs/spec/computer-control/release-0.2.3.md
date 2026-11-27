# Yam 0.2.3: the eight blockers of the 0.2.2 guest UAT

Status: **specified 2026-11-27, before the code.** 0.2.2 (f168e8aa) was put through the owner's guest UAT sheet (T1,
T5–T12) by an agent on 2026-11-27, in a macOS 27.2.1 guest and an Ubuntu 24.04.5 GNOME 46 (Xorg) guest
(`~/setup-logs/guest-rebuild/uat-022/REPORT.md`). It was not certified: eight findings block readiness. The owner
said "Yes, fix all eight".

| Finding | What the UAT found | 0.2.3 |
|---|---|---|
| YB-50 | On Linux a closed Yam never opens itself when an agent connects | §1 |
| YB-51 | The person's Allow goes to a phantom agent, and its grant never ends | §2 |
| YB-52 | An agent has no way to start a program with windows on Linux | §3 |
| YB-53 | The Session card's Hand over is broken | §4 |
| YB-54 | Under a handover the agent sees a blank screen on stock Ubuntu | §5 |
| YB-56 | An answer given after the call stopped waiting is lost | §6 |
| YB-57 | A stray key in the cockpit approved a high-risk ask | §7 |
| YB-62 | On the Mac every `computer_*` click or key over an ordinary app is refused UNATTRIBUTABLE | §8 |
| YB-36 | The Accessibility check crashes `osascript` every ~40 s on macOS 27 (found with YB-62) | §9 |

Still the owner's, not settled here: YB-60 (an agent's outbound `http` GET is allowed without an ask), whether YB-62
blocks the Mac, and YB-63 (a fresh macOS 27 needs the admin password twice, Quit & Reopen and more prompts at first
use). The other findings of the run (YB-37 to YB-49, YB-55, YB-58, YB-59, YB-61) are not in 0.2.3.

## 1. YB-50: a closed Yam opens itself on Linux when an agent connects

The UAT (Linux T7, Ubuntu GNOME on Xorg, the `.deb`): with Yam quit, the agent's first call started Yam's background service under the agent's own MCP server, and the agent was told "Nobody is at Yam to approve this. Open Yam, or run yam access watch…". Yam never opened; the person opened it by hand, and the app then took the service over (log seq 7, `broker.adopted`).

Root cause:
- `packages/cli/src/commands/surface-control.ts` `throughTheApp`: `if (platform !== "darwin") return undefined;`, so on Linux a client never looks for the app, and the caller starts the broker under itself. `adoptBroker` has the same `platform === "darwin"` test.
- `openAppArgv` is `["open", appPath]`, a macOS command.
- `packages/cli/src/app-owner-live.ts` `findYamApp` finds only a `.app` bundle (`bundlePathOf`) or `/Applications/Yam.app`. On Linux the app's record (`apps/desktop/src/main/service.ts` `recordAppOwner`) has `executable` (`/usr/lib/yam/Yam`) and no `appPath`, and the CLI inside the `.deb` runs from `/usr/lib/yam/resources/yam/dist/bin.js`, which is in no bundle.

The change:
- A closed Yam opens itself on Linux as it does on macOS. A client that would start the background service, with no app running, looks for the installed app and opens it, then waits up to 45 s for the app's service, exactly as on macOS. It starts none under itself while it waits.
- Where the Linux app is, in order:
  1. the app that holds the CLI this process runs: the folder above the `resources` folder its `bin.js` sits in (through any link), when that folder holds Yam's executable (`Yam`, or the test build's `yam-test`). It is the same build.
  2. the executable in the app's record, when it is there;
  3. `/usr/lib/yam/Yam`, for a CLI installed as a package (under `node_modules`) only. A workspace checkout's CLI, its tests and the gate never open the person's Yam.
  As on macOS, a state directory of its own (`YAM_BROKER_STATE_DIR`: a test run) counts only its own record.
- How it is opened: as the person's own app, in their desktop session, not as a child of the agent's client. An agent's MCP server may have no `DISPLAY` (started from ssh or a service). On GNOME the systemd user manager holds the session's `DISPLAY`, `WAYLAND_DISPLAY` and `XAUTHORITY`, so the client runs `systemd-run --user --collect --quiet -- <executable>`. The app then runs in its own unit, and quitting the agent or its terminal does not end it. When the client itself has `DISPLAY`, `WAYLAND_DISPLAY`, `XAUTHORITY` or `DBUS_SESSION_BUS_ADDRESS`, they are passed with `--setenv`, since it is in the person's session then. `XDG_RUNTIME_DIR` is set to `/run/user/<uid>` when missing, so `systemd-run --user` finds the manager.
- Fallback: with no systemd user manager (`systemd-run` missing, or it fails), the client starts the executable itself, detached (its own session, no standard input or output, not waited on).
- What the client says: "Opening Yam (/usr/lib/yam/Yam) so that it starts its background service and you can answer requests in its window." While Yam runs it waits with words that do not name macOS. If the app's service does not come within the wait, it says so and adds: "If no Yam window opened, open Yam from your applications, then run this again."
- `yam access adopt-broker` opens the app the same way on Linux.
- macOS is unchanged: `open <bundle path>`, the same order of places.
- Out of scope: Windows. A client there still starts the background service under itself, as before (`platform` is neither `darwin` nor `linux`).

Shown by:
- `packages/cli/test/yb50-linux-opens-app.test.ts`: where the Linux app is (the folder of the running `bin.js`, then the record's executable, then `/usr/lib/yam/Yam` for an installed CLI only, and a test state directory's record only). A closed app on Linux is opened through `systemd-run --user --collect --quiet -- <executable>` and the client waits for its service, starting none. The fallback starts it detached when `systemd-run` fails. `adopt-broker` opens it on Linux. A record with no executable opens nothing.
- `packages/cli/test/broker-owner.test.ts` (macOS, unchanged).
- Live, in the guest rerun (T7): quit Yam (app, service and broker), and the agent's first call opens Yam's window with no hand on the keyboard. The agent's MCP log says "Opening Yam (/usr/lib/yam/Yam)…", and the first request shows in Yam's window under the agent's name.

## 2. YB-51: a request made while Yam was closed is filed under the agent that made it, and a grant never outlives its agent

The UAT (Linux T7): request `ar_8666…` was made at 07:30:01 on the background service the agent's client had started. That service was then handed over to the app (07:30:21, `broker.adopted`). At 07:31:08 the person allowed it "until it disconnects". The agent, connected again at 07:31:10 as `p_tUtL…`, got nothing and was asked again. The grant for `p_EJHH…` was still listed at T10, until the T12 stop cleared it.

Root cause, from the access log and the code:
- Every introduction (`POST /hello`) gets a new random principal id (`packages/surface-control/src/principals.ts`, `hello`: `p_${randomBytes(9)}`), held in memory by that broker alone. A broker that starts again, or a new broker after a handover, gives the same MCP server a new id when it introduces itself again.
- Requests are kept as files and loaded by the next broker (`requests.ts`, `load`), with `asker.agent` still the old id. The new broker never knew that id, so it never heard it disconnect.
- `approve` gives an answer to "every connection that asked it and is still here", and with none to the asker's id anyway (`requests.ts`: `here.length === 0 ? [kept.asker.agent]`). The grant went to `p_EJHH…`, which no connection is. `forgetAgent` is the only thing that ends an "until it disconnects" grant, and it never ran for that id, so the grant never ended. The same happens on one broker when the agent left before the person answered.

The change:
- **An answer reaches the agent that asked, whichever connection it has now.** A request remembers the MCP server process that asked it, by pid and start time, for a server over stdio. (Over HTTP one server serves many agents, so it is not remembered.) When an agent introduces itself from that same process, with the same configuration, and the request's asker is not connected, the request is moved to the new connection. Its principal is the new id, and the views name it by the agent's name. This holds across a broker restart and a handover to the app. The audit says so (`agent.rebound`).
- An identical ask that merges into a request whose asker has left moves that request to the new asker too. A request is always filed under a connection that is here when one is.
- Requests loaded by a broker that has just started belong to no connection yet: every connection was the previous broker's.
- **An answer for an agent that is not connected is kept for it, not granted to nobody.** Answered "once" or "until it disconnects" while no connection that asked it is here, the answer is held aside. It goes to the agent when its MCP server introduces itself again (as above), and is dropped when the request expires (10 minutes after it was asked). It is never listed as something an agent may do while it is held, and it allows nothing.
- **An "until it disconnects" grant ends when its agent has no connection.** As before, a connection's grants go when it disconnects. With the two rules above no such grant is ever made for an id that is not connected, and grants live in the broker's memory, so a broker restart or handover ends them all. None can outlive its agent.
- Out of scope: what Yam's window, the cockpit and `yam access watch` call a request whose agent has not come back yet (the request's own label is unchanged). The `UNATTRIBUTABLE` code mapping is §8.

Shown by:
- `packages/surface-control/test/yb51-requests-follow-agent.test.ts`, the queue: a request loaded after a restart is moved to the same server's new connection. An answer given while the agent was away reaches its next connection, and is dropped at the request's expiry when it never comes back. Another process, or the same process with another configuration, gets nothing. An "until it disconnects" answer for a gone agent is never listed. A merged ask moves a left asker's request.
- The same file, a broker of its own, over HTTP: an agent asks; the broker is stopped and a new one started on the same state; the person allows it "until it disconnects" before the agent comes back. The agent's next call from the same process is allowed without a new request, and its grant ends when it says goodbye.
- Live, in the guest rerun (T7, T10): no request or grant under an id other than the agent's in `access_status`, and Access at T10 lists only what the connected agent was given.

## 3. YB-52: an agent starts a program with windows on Linux through AT-SPI

What the 0.2.2 UAT found (T7, Ubuntu 24.04.5 GNOME on Xorg): an agent asked `surface_connect {adapter: "atspi", app: "gedit", launch: {path: "/usr/bin/gedit"}}`. Yam asked the person "start /usr/bin/gedit" (high risk), then "use gedit", and the connect then said `succeeded` in 6 ms with nothing started. The first snapshot said "That application publishes no window on the accessibility bus." The `process` adapter started gedit in a terminal with a shell's environment, which has no `DISPLAY`, so gedit said "cannot open display"; and `launch.env.DISPLAY` is refused ("An agent may not set DISPLAY for a program it starts…"). The agent reached gedit only by pressing Super and typing.

Root cause:

- `packages/adapter-atspi/src/surface.ts:194-210` (`open`) reads `session.processName` and checks only that the bus answers. It never reads `session.launch`, and never asks whether an application of that name is on the bus, so a connect to an application that is not running opens a session on nothing. The comment at `close()` (~line 220) says it: "This adapter only ever *attaches* — it does not launch".
- The ask comes from `packages/surface-control/src/launch-rules.ts:152` (`programsStarted`), which counts `launch.path` for every adapter but `process`, whether or not the adapter would start it. So the person was asked to let the agent start a program Yam was never going to start.
- The broker may run with no `DISPLAY` (a client started it from ssh, a service, a terminal outside the session), and a program it spawns itself is its own descendant, so it would be judged one of Yam's processes (design §10.2, `trees`).

The change:

- **The AT-SPI adapter starts the program when `launch` is given and the application is not there.** `open` asks the bus for the applications called `app` and how many windows each has. When none has a window and `launch.path` is given, it starts the program in the person's graphical session and waits for a window of that application to appear on the bus; then the session is open. When one already has a window, it attaches and starts nothing, as the macOS adapter does ("the session opens by launching when no process of that name owns a window", T11.2).
- **In the person's graphical session, not in Yam's environment.** The program is started by the person's systemd user manager: `systemd-run --user --collect --quiet --unit yam-launch-<app>-<random> --property=TimeoutStopSec=5 -- <path> <args>`, with `--setenv` for each `launch.env` entry. Its environment is the session's (`systemctl --user show-environment`: `DISPLAY`, `XAUTHORITY`, `WAYLAND_DISPLAY`, the session bus), which GNOME, KDE and every desktop started by a display manager put there; nothing of the broker's environment is passed, so a credential in it never reaches the program (SF-15). It is the person's session's child, not Yam's, so it is never judged one of Yam's processes. This is used only when the user manager's environment names a display (`DISPLAY` or `WAYLAND_DISPLAY`).
- **Where there is no such user manager** (no systemd, or a session that never told it its display), the adapter starts the program itself, detached, with a shell's environment (`PATH`, `HOME`, `USER`, `LOGNAME`, `SHELL`, `LANG`, `LANGUAGE`, `LC_*`, `TZ`) plus the display's variables the broker has (`DISPLAY`, `WAYLAND_DISPLAY`, `XAUTHORITY`, `XDG_RUNTIME_DIR`, `XDG_SESSION_TYPE`, `XDG_CURRENT_DESKTOP`, `DBUS_SESSION_BUS_ADDRESS`), plus `launch.env`. It reports the program's pid as one it started for the session (`launchedProcesses`), so the broker does not judge it Yam's. With neither, the connect fails: "Yam could not find your desktop session to start gedit in: the session's user manager names no display, and neither does Yam's service. Start gedit yourself, then connect without launch." Nothing is started.
- **A desktop entry too.** A `launch.path` ending `.desktop` (`org.gnome.gedit.desktop`) is started by `gtk-launch <id>` the same way, so a program that is started through D-Bus by its entry starts as the desktop starts it. The application's name on the bus is still `app`.
- **The application's name.** `app` names the application as the bus publishes it. When `app` is not given and `launch.path` is a program, its file name is the name (`/usr/bin/gedit` is `gedit`). A desktop entry with no `app` is refused before anything starts: "Name the application with `app`, as the accessibility bus publishes it (for example \"gedit\"); a desktop entry does not say it."
- **Waiting, and giving up cleanly.** The adapter waits up to `launch.timeoutMs` (20 s when not given), reading the bus every 250 ms. A start that failed (`systemd-run` refused, or the program not found) fails at once with what the system said. When no window appears in time, it stops what it started (`systemctl --user stop <unit>`, or the pid it spawned) and fails: "gedit was started but showed no window on the accessibility bus within 20000 ms. Nothing is left running. Check that it is a program with windows, and that toolkit accessibility is on."
- **What it started, it stops.** A session that started the program stops it when it closes (`systemctl --user stop <unit>`: SIGTERM, then SIGKILL after 5 s; or the spawned pid), as the macOS adapter quits what it launched (T11.2: "closes by quitting"). A session that attached stops nothing. A desktop entry whose program D-Bus starts (`DBusActivatable=true`, as gedit's is) runs under the session's bus, not the unit, so it is left running when the session closes: the desktop started it.
- **A connect to an application that is not running fails plainly.** With no `launch`, and no application of that name on the bus, the connect fails and no session is made: "gedit is not running: no application called \"gedit\" is on the accessibility bus. Start it, or connect with launch.path so Yam starts it." It no longer says `succeeded`.
- **The ask, only when Yam will start it.** Yam asks "start …" only for a connect that will start the program. This is decided before the connect, outside the adapter (`packages/surface-control`): for `adapter: "atspi"` with `launch`, the access point asks the adapter's probe, `atspiWillLaunch(app)` (exported by `@svatah/yam-adapter-atspi`: true unless an application called `app` has a window on the bus). When it is false, the `program.start` check is left out and `launch` is taken off the connect's arguments, so the adapter cannot start anything without the person's answer even if the application quits between the two; `app.drive` is asked as before. The adapter also starts nothing when the application already has a window, whatever it is given.
- **The `process` adapter is unchanged, and keeps refusing `DISPLAY`.** It runs a program in a terminal Yam reads, which is what it is for; a program with windows is not a terminal program, and an agent that could set `DISPLAY` or `XAUTHORITY` for a program it starts could point it at another display or another person's. A program with windows goes through AT-SPI now. The refusal's sentence says so (`access-point.ts` ~line 2697): "An agent may not set DISPLAY for a program it starts: each can make an allowed program run another one. Nothing was started. To start a program with windows on Linux, connect with adapter \"atspi\", app and launch.path."

Out of scope:

- Wayland without an accessibility bus, and Flatpak or Snap applications whose bus name differs from their program's file name (the agent names `app`).
- Asking once rather than twice ("start gedit", then "use gedit") without a handover: that is YB-39's question, and a handover already covers both.
- Arguments to `launch.args` are passed as given; `launch.size` is not applied on Linux (no `setSize` on AT-SPI).

Shown by:

- `packages/adapter-atspi/test/yb52-launch.test.ts`: with a stand-in bridge and a stand-in runner, a connect with `launch` and no window on the bus runs `systemd-run --user --collect … -- /usr/bin/gedit`, waits for gedit's window, opens, and stops the unit on close; one whose application has a window starts nothing and stops nothing; one with no `launch` and nothing on the bus fails with the sentence above; a start whose window never appears stops the unit and fails; the user manager with no display falls back to a detached start with the display's variables and reports its pid; with neither, it fails and starts nothing; a desktop entry starts with `gtk-launch`; `atspiWillLaunch`; the applications script, run in python3 against a stand-in `pyatspi`.
- Live, on the Ubuntu guest (2026-11-27, `yam-w5l-dev023`): from ssh with no `DISPLAY`, `systemd-run --user --collect -- /usr/bin/gedit` started gedit on `:0`, and within 4 s `gedit` (pid 2795) was on the accessibility bus with the window "Untitled Document 1 - gedit"; the user manager's environment has `DISPLAY=:0`, `XAUTHORITY=/run/user/1000/gdm/Xauthority`, `XDG_SESSION_TYPE=x11`. The changed adapter, run there with Yam's own Node from ssh: no `launch` and gedit not running gave the "not running" sentence; `launch.path: /usr/bin/gedit` opened in 525 ms and read "Untitled Document 1 - gedit", and its close left no gedit; the same with gedit open attached in 94 ms and started no second one; gedit's parent was the user manager. `org.gnome.gedit.desktop` opened in 463 ms and was left running on close. For the guest rerun: `access_request` handover, then `surface_connect {adapter: "atspi", app: "gedit", launch: {path: "/usr/bin/gedit"}}` with gedit not running starts gedit and opens; `surface_act type` puts words in it; the same connect with gedit already open asks nothing about starting; a connect to `app: "gnome-calculator"` with no `launch` and no calculator running fails with "…is not running…".

### YB-52 (broker side): "start …" is asked only when Yam will start the program

The AT-SPI adapter (above) starts a GUI program in the person's session, or attaches when an application of that name already has a window. The broker asked "start …" for any connect with `launch.path`, so a person was asked to start a program that was already open, and Yam then only attached.

Root cause: `packages/surface-control/src/access-point.ts` `checksFor` (connect) adds `program.start` for any adapter's `launch`, and the environment check (`refusedEnvironment`) ran for `adapter: "process"` alone, while AT-SPI now hands `launch.env` to `systemd-run --setenv`.

The change:
- An AT-SPI connect with `launch` whose application already has a window (`atspiWillLaunch`, from `@svatah/yam-adapter-atspi`) has its `launch` taken off before it is decided: it attaches, and the person is asked only to let the agent drive it. Taken off, the adapter cannot start anything unasked if the application quits meanwhile. The broker learns this through a `willLaunch(adapter, app)` option, which the command line's broker passes; without it, a connect with `launch` is asked about as before.
- The variables that make an allowed program another one (`LD_*`, `DISPLAY`, `XAUTHORITY`, `YAM_*`, …) are refused in `launch.env` for every adapter. A process connect refused for `DISPLAY` or `XAUTHORITY` is told: "To start a program with windows on Linux, connect with adapter "atspi", app and launch.path: Yam starts it on the person's screen."

Shown by: `packages/surface-control/test/yb52-start-only-what-starts.test.ts` (an open application asks only `app.drive`; a closed one asks `program.start`; `DISPLAY` in an AT-SPI launch is refused with the grants in place; the process adapter's refusal points to AT-SPI). Live: the guest rerun's GUI start through MCP (needs a packaged build).

## 4. YB-53: the Session card's "Hand over until it disconnects" hands over in one step

What the 0.2.2 guest UAT found (Linux, T7, `linux/l-t7-12…24`): on the request card Yam shows over Session, "Hand over
until it disconnects" opened a "For how long" prompt. Its "disconnect" was only a placeholder, so Allow with the field
left empty did nothing. With "disconnect" typed in, it said "Choose a request to allow first." The same answer typed on
Access worked.

Root cause, two halves:

- `packages/screens/src/registry.ts` (`access.approve`, ~1913): the action declares that it needs `until`, and nothing
  else answers that need. Hand over sends `{ request, handover: true }` (`apps/desktop/src/renderer/shell/Access.tsx`
  ~458, ~487) and no `until`, because a handover's length is fixed: until the agent disconnects. So the shell asked
  "For how long" for a choice that already says how long.
- `apps/desktop/src/renderer/shell/Shell.tsx` ~1883: the prompt's answer re-ran the action with the typed field alone,
  `runAction(pending.action, { [pending.field]: value })`. Everything the press had given it (the request, its copy of
  Yam, the handover) was dropped. On Access the screen's own choice supplies the request again (`argsFor`), so it
  worked there; over Session nothing does, so the action refused with "Choose a request to allow first." The same drop
  hit every action that asks more than one thing: "Allow an agent to do something" from the palette asked for the agent,
  then for the permission with the agent gone, and so on for ever.

The change:

- **Hand over never asks how long.** `access.approve`'s `until` is answered by `handover` too (`satisfiedBy`), so Hand
  over, wherever it is pressed (the Session card, Access, the inspector, the small window), sends the approve with its
  handover at once. The broker records it until the agent disconnects, as before.
- **A prompt keeps what the press gave it.** When an action asks for something it needs, the shell keeps the arguments
  it was run with. The answer runs the action again with all of them plus the one typed, and each later prompt of the
  same action keeps the earlier answers too. Nothing the person pressed or typed is dropped between one prompt and the
  next. This is the rule the cockpit already follows (`packages/tui/src/app.tsx`, "Every answer so far").
- **A press the shell refuses, or the prompt cancelled, keeps nothing.** Cancel or Escape drops the kept arguments with
  the prompt.

Out of scope:

- An empty answer in a prompt still does nothing. The prompt is `AskOverlay` in `packages/ui`, outside this change;
  with the rule above no answer on the request card opens a prompt any more. Taking the shown default when the field is
  left empty belongs to `packages/ui`, later.
- Allow once, Allow until it disconnects, Allow for an hour, Allow always and Deny already send how long themselves,
  and are unchanged.

Shown by:

- `apps/desktop/test/yb53-hand-over-one-step.test.tsx` (jsdom): Hand over on the request card over Session sends
  `postAccessRequestsByIdApprove(<id>, { until: "disconnect", handover: true })` with no prompt drawn; a prompt that an
  action opens keeps the press's request when answered (Allow the request from the palette over Session, answered
  "once", reaches the request, not "Choose a request to allow first."); "Allow an agent to do something" asked four
  things ends in one grant carrying all four answers.
- `packages/screens/test/yb53-handover-needs-no-until.test.ts`: `access.approve`'s `until` need is answered by
  `handover`.
- Live, on the guest rerun (T7): with a request waiting, press Hand over until it disconnects on the Session card. No
  prompt; the request goes; Access lists the handover; the log has one `access.decided` approved with the handover.

## 5. YB-54: the GNOME desktop shows in the agent's screenshot under a handover

What the 0.2.2 UAT found (T5, T7, Ubuntu 24.04.5 GNOME 46 on Xorg): under a handover every screenshot was one grey frame, `masked: [{box: [0, 0, 1356, 847], reason: "not shared"}]` (`l-t7-25`, `l-t5-04`). With gedit in front, everything but gedit's window was masked. 0.2.2's YB-35 A gave the Desktop Icons window its name, `desktop icons`, so a handover's grants name it; that part works.

Root cause, from the guest (2026-11-27, `yam-w5l-dev023`, a clone of the UAT's machine): the Desktop Icons process is `gjs /usr/share/gnome-shell/extensions/ding@rastersoft.com/app/ding.js -E -P /usr/share/gnome-shell/extensions/ding@rastersoft.com/app` (pid 2037; `/proc/2037/exe` is `/usr/bin/gjs-console`, `comm` is `gjs`, parent `gnome-shell`). The X11 helper, run on that display, reads it right: its window `0x2600008` "Desktop Icons 1" is attributed to that process with `script` set, so its names include `desktop icons`. But the window is **translucent**: depth 32, as every GTK window is under a compositor, and it says no opaque region, so the helper reports `opaque: false` and no `opaqueParts`. `revealable` (`packages/adapter-display/src/scope.ts:120`) refuses a window that is not opaque ("translucent"), and the mask (`mask.ts:86-90`) reveals nothing of it. The 0.2.2 tests drew the desktop as an opaque window (`yb35-desktop-icons-names.test.ts`: `opaque: true`), which the real one never is. With gedit in front, gedit's opaque parts show; the desktop around it, the top bar and the dock over it, are the desktop window's pixels and stay masked.

The change:

- **The desktop window, over nothing but the root, counts as drawn opaque.** In the X11 driver, a visible window that the window table marks as the desktop (EWMH `_NET_WM_WINDOW_TYPE_DESKTOP`), that may blend, and that no visible window below it in the stacking order meets, is given its whole box (its shape's parts, when it is shaped) as the parts it draws opaque (`opaqueParts`). What it blends with there is the root: on GNOME the wallpaper the shell draws. So the mask reveals it exactly when `screen.view` covers its owner, as for any window with opaque parts (W3A-93).
- **Who it is, still by identity.** The window type is the client's word, so it decides only how the window blends, never who it is or what may see it. Whether it is revealed is still its owner's: under a handover the Desktop Icons process is named by its script (YB-35); `*` alone still never covers it (it is in the shell's category); any other program that marks a window as the desktop is judged by its own executable. Whatever window claims to be the desktop, it can reveal only itself and the root, since nothing of another window is under it.
- **Below anything, never over it.** A desktop window with any visible window below it that meets its box is left as it is: masked where it may blend.
- In both of the driver's tables, `windows` and `capture`, so the table read before and after a capture stays the same table.
- **The rest of the stock session.** The guest's table has no other visible window of GNOME's: the shell's own windows are 1×1 at (−100, −100) or unmapped, `mutter-x11-frames`, `xdg-desktop-portal-gnome`, `ibus-x11`, `gsd-xsettings` and `snapd-desktop-integration` are unmapped. The top bar and the dock are drawn by the compositor over the desktop window, so under a handover they show with it; GNOME Shell is named by a handover anyway (YB-31). gedit shows by its opaque parts, as before. Without a handover nothing changes: the desktop is asked about by name, and masked unless shared.

Out of scope:

- The shadow around a window that may blend (gedit's 26–38 pixels outside its opaque parts) stays masked: it blends with what is below it, and the mask does not judge a blend of two shared windows. It is a thin grey edge, not the frame.
- What the compositor draws above every window (GNOME Shell's own prompts, notifications, the overview) is counted as the window below it, as it already is for any window; under a handover GNOME Shell is shared.

Shown by:

- `packages/adapter-display/test/yb54-desktop-over-root.test.ts`: the guest's own window table (Desktop Icons translucent at the bottom, gedit with its opaque parts over it, GNOME Shell's 1×1 windows off screen): under the handover's names the desktop and gedit's opaque parts are revealed and only gedit's shadow is masked; with `*` alone the desktop stays masked; a desktop window with a visible window below it is left masked; a window that is not the desktop is unchanged; the driver gives both tables the same parts. Shown failing first: before the change the same table under the handover reveals only gedit's parts.
- Live, on the Ubuntu guest: the helper's `capture` on `:0` with gedit open, masked by the changed code under the handover's names, reveals the desktop, the top bar and gedit (numbers in the report). For the guest rerun: handover, then `computer_screenshot` shows the desktop, the top bar, the dock and gedit, with only shadows and Yam's own window masked.

## 6. YB-56: an answer given after the call stopped waiting is kept for the agent's next call

The UAT (Linux T8): `computer_screenshot` asked (`ar_9361…`, log seq 103). The call stopped waiting after 25 s and told the agent `wait-for-person`. The person answered "allow once" 26 s after the ask (seq 105). The agent called `computer_screenshot` again. Its first half, opening the screen session (`connect`), used the answer (seq 106, 107). Its second half, the screenshot itself, needed `screen.view` again and asked again (`ar_865…`, seq 109). The person was asked twice for one screenshot. They then pressed a stray key that allowed the second ask "until it disconnects" (YB-57).

Root cause:
- An *Allow once* is bound to the exact call it was asked for: its grant's `lifetime.batch` is the hash of the agent's id, the operation and its arguments (`requests.ts` `batchOf`). `decide.ts` `grantLive` allows only that batch.
- MCP's `computer_screenshot` with no screen session open makes two calls to the broker, `connect` (display) and `screenshot`, and each needs `screen.view` on the display (`access-point.ts` `admitDisplay`). The once answer for the first was spent by it, so the second asked again. The batch hash also names the connection's id, so after YB-51's reconnect an Allow once never matched the next call.
- The `wait-for-person` refusal said only "Yam asked the person… Nothing was done." It did not say that calling again after the answer is what to do, or that the answer would be used.

The change:
- **A late answer is kept for the agent's next call that it covers.** An answer is late when no call is held on its request as the person gives it: the hold ended, or nobody was at Yam when it was asked. A late "once" is used by that agent's next call with the same permission on a target its scope covers. That call need not be the same batch, until the request's own expiry. It is not asked again. The agent is the same principal, or the same MCP server after YB-51's move.
- What stays exact: where what the person read is the exact content of the call (typing, keys, clicks, the clipboard: any `input.*` or `clipboard.*` ask), a late once still allows only that same call, as before. Nothing widens what the person allowed.
- Used once: a kept once is spent by the one call it allows, and the rest of that answer goes with it when the call ends (W5-670). Opening a screen session (`connect` on the display) is not seeing the screen. It is allowed by a kept once on that display without spending it, so the screenshot that follows in the same `computer_screenshot` spends it. One answer, one screenshot.
- **A late deny is kept too.** Denied with no call held, the answer is kept for the agent's next call with the same permission and scope (the same call for `input.*` and `clipboard.*`), until the request expires. That call is refused with the person's no and `next: do-not-retry`, and the person is not asked again. It is used by one call, as a deny given during the hold is.
- **The agent is told to call again.** A `wait-for-person` refusal's message ends: "Once the person has answered (access_status shows it), make this call again: their answer is kept for it until HH:MM, so they are not asked again." HH:MM is the request's expiry. Where the sentence before already says until when the request waits in Yam (a harness prompt taken back with Yam open), it ends "…their answer is kept for it, so they are not asked again."
- A late no covers a call only when what the call asks is what the person refused: a call that now asks for more (a switch turned back on) is asked about.
- In-hold answers are unchanged: an Allow once given while the call waits is bound to that call.
- Out of scope: the in-hold case of the same split. `computer_screenshot` with no session, allowed once during the hold, is asked again for its screenshot half. That is the owner's to decide; fixing it is a choice between binding once to a tool call in `@svatah/yam-mcp` and treating a display `connect` as not needing `screen.view`. YB-57 is §7.

Shown by:
- `packages/surface-control/test/yb56-late-answer-kept.test.ts`, the queue and `grantLive`: a late once matches another batch of the same agent and scope, not another scope, another agent or after expiry. An in-hold once stays bound to its batch. A late once for `input.*` stays bound to its call. A late deny is kept for one covered call, and not for a call that asks for more than was refused.
- `packages/surface-control/test/display-decided.test.ts`, "a late answer is kept for the agent's next call (YB-56)", with that file's display and a person view live: an agent's display `connect` is held and lapses with `wait-for-person` and the "make this call again" words. The person allows once. The agent's `connect` and `screenshot` then both go through with no new request. A third screenshot asks again. A late deny refuses the next covered call with `do-not-retry` and makes no request.
- Live, in the guest rerun (T8): ask with `computer_screenshot`, answer "allow once" after 30 s, call `computer_screenshot` again. It succeeds, and the log has no second request.

## 7. YB-57: no run of ordinary typing can give an agent access

What the UAT found (Linux, T8, `linux/l-t8-*`, log `linux/access-log-t11.json` seq 109–111): while the cockpit
(`yam ui`) showed a high-risk request (`ar_865…`, see the screen), the person typed `q` and then
"yam access watch", Return, meaning to quit the cockpit. The `t` of "watch" answered the request "until it
disconnects" (seq 111, 07:51:37, `by: You (terminal)`). The letters after it went on to the screen behind: seq 112 is
the service connecting to an application called "h".

Root cause:

- `packages/tui/src/app.tsx` ~1141–1180: in the request box, `o`, `t` and `A` each send the approve the moment they
  are pressed. The only guard is the 750 ms after the box opened, which a person reading for 20 s is long past.
- `packages/tui/src/app.tsx` ~1180: `q` in the box only said "The request box is open: answer it with o, t or n…",
  so the person's way out did not work, and the next letters they typed were read as answers.
- `packages/cli/src/commands/access.ts` (`yam access watch`, ~1585–1697): `o`, `t`, `A`, `h` and `N` each answer at
  once, the same way. `q` already leaves there.

The change, the same in the cockpit's request box and in `yam access watch`:

- **An answer that gives access is two steps.** `o` (once), `t` (until it disconnects), `A` (always) and, in the
  watch, `h` (hand over) do not answer. They open a confirm line that says what it allows and to whom, in the words
  of the request: "Allow cursor to start bash until it disconnects? Press Return to allow; any other key cancels."
  For `h`: "Hand this computer over to cursor until it disconnects? …".
- **Only Return confirms, and not straight after the answer key.** Return sent at least half a second (500 ms) after
  the answer key answers. A Return sooner came with typing, as "…t" and Return do at the end of a word; it cancels,
  and says so: "Nothing was allowed: Return came right after t, as it does when you type. To allow it, press t,
  read the line, then press Return."
- **Any other key cancels, and does nothing else.** It is not passed on: a letter that cancels a confirm is not
  also an answer, a screen key or a quit. The line says: "Nothing was allowed: a key other than Return came after t.
  The request still waits." So typing "watch" gives `t` a confirm, `c` cancels it, and nothing is answered.
- **`q` and Esc never answer.** `q` quits, in the cockpit's request box as everywhere else in the cockpit, and in
  the watch as before: it is what the person meant in the UAT, and the letters typed after it then reach their shell,
  not the screen behind the box (putting the box away would have let "a" of "access" press Access's Allow). Esc puts
  the cockpit's box away; the request still waits and `^o` opens it again. Either cancels a confirm that was open,
  with nothing sent.
- **`^x` stops every agent from anywhere,** as before, and cancels a confirm that was open.
- **A confirm answers the request it named, or nothing.** If that request goes (answered in Yam's window or the
  harness, withdrawn) or another takes its place on screen before Return, Return sends nothing and says so.
- **The checks come first.** Everything that refused an allow key before (once for a request asked ahead, always for
  an agent that is not paired, a request not read to its end, a key in the first moment, an agent that may type into
  this terminal, a handover request answered with `t`) still refuses it at the answer key, and no confirm opens.
- **No, this once, stays one key (`n`, and `d` on the cockpit's Access).** It gives nothing away and lasts for this
  one request: a stray `n` costs at most one refused call, which the agent may ask again; a person who wants to say
  no should be able to say it at once. It keeps the guard on a key in the request's first moment.
- **No, for good, is confirmed (`N`, the watch).** It lasts, and tells the agent not to ask again, so it takes
  Return like an allow: "Refuse cursor for good: it may never start bash? Press Return to refuse; any other key
  cancels."
- **The keys say so.** In the cockpit's box the confirm line takes the place of the keys' rows while it waits, in the
  box's warning colour, so what Return does is on screen where the keys were; the keys' rows are otherwise unchanged.
  The watch says under its keys "Each answer but [n] asks you to press Return before it is sent; any other key cancels
  it."; `yam access watch --help` (and the generated CLI reference) names `h`, the Return rule and `q`.

Out of scope:

- The cockpit's `a` on Access, which asks "For how long" on a typed line answered with Return: a duration typed in a
  line is not a single stray letter. It keeps the read-to-the-end gate it has.
- Yam's window, which is answered with buttons, and `yam access approve`, a command typed whole.
- YB-58 (`yam access watch` does not show a request already waiting when it starts): not reproduced in code. The
  watch reads the requests already waiting from the broker's first event (`access.snapshot`) and shows the first
  (`packages/cli/src/commands/access.ts` ~2037; `access-watch-handover.test.ts` asks first and then opens the
  watch, and sees the request). In the UAT the watch started at 07:52, after the stray `t` had answered `ar_865…` at
  07:51:37 (seq 111), so nothing was waiting. No change; the guest rerun checks it.

Shown by:

- `packages/screens/test/yb57-confirm-answer.test.ts`: the confirm line's words for each answer; Return at or past
  500 ms answers; sooner, or any other key, cancels with its words.
- `packages/tui/test/yb57-stray-keys.test.tsx`: with a request shown, typing "yam access watch" and Return, a key at
  a time as a person types, answers nothing and the request still waits; `q` quits and answers nothing;
  `t`, a pause, then Return allows until it disconnects; `t` then Return at once cancels; a confirm whose request
  went answers nothing.
- `packages/cli/test/yb57-watch-confirm.test.ts`: in a terminal of its own, `t` then "c" sends nothing; `t`, a pause,
  Return allows; `t` then Return in one burst sends nothing; `N` needs Return.
- Existing cockpit and watch tests that answered with one key now answer with the key, a pause, and Return.
- Live, on the guest rerun (T8): with a request in `yam ui`, type `q`, then "yam access watch", Return. The cockpit quits
  on `q` and the watch starts; nothing is answered (the log has no `access.decided` for it). With a request in the box, `t` then Return
  allows it, and the line named what it allowed first. The same in `yam access watch`.

## 8. YB-62: the agent's clicks and keys reach an ordinary app on the Mac

In the 2026-11-27 Mac re-run (macOS 27.2.1 guest, Yam 0.2.2, Accessibility and Screen Recording on, a handover granted), every `computer_left_click` and `computer_mouse_move` over TextEdit was refused "Yam cannot tell which window is at that point, so it sent nothing there.", and every `computer_key` (Cmd-S) with TextEdit in front was refused "Yam cannot tell which window has the keyboard." (`mac/agent.jsonl` 08:13–08:17Z, `r2-24`, `r2-25`). Both came back `code: PERMISSION_REQUIRED`, `retryable: false`, `outcome: UNATTRIBUTABLE`. The AX adapter typed into TextEdit fine (T7).

**Not the rig.** A person's hand on the keyboard or mouse (Lume's VNC included) stops a batch as `CONTROL_BUSY` with "Someone is using this computer's keyboard or mouse, so Yam stopped…" (`macos-helper.ts` `checkpoint()` → `personHere()`), before the point or the keyboard is checked. It never answers UNATTRIBUTABLE and never asks Accessibility anything. The refusals were the same with a fresh helper.

**Not macOS 27 either. Root cause: a name used twice in the helper.** The display helper is one JXA program. `macos-helper.ts:387` sets `var SYSTEM = $.AXUIElementCreateSystemWide();`, the element Accessibility's hit test and focus are asked through. YB-29 (commit 3c3bdc5c, 2026-11-12, first shipped in 0.2.2) added `var SYSTEM = null;` at `macos-helper.ts:604`, as the "send this key to the system" marker. In JavaScript the second `var` is the same variable, and it runs later at start-up, so by the time any batch runs `SYSTEM` is `null`. So:
- `axAt()` (`:437`) asks `AXUIElementCopyElementAtPosition(null, …)`, which answers -25201 (illegal argument) whatever the grants, and `under()` returns null: "cannot tell which window is at that point".
- `focusPid()` (`:481`) asks `AXFocusedUIElement` of `null`: -25201. Its fallback runs only for -25204 and "no focus", so it returns false: "cannot tell which window has the keyboard".
- The same broke the point's element (`elementAt`), `hitTest`, the scroll's application name, `focusedWindow` and a window's `focused` state. Every macOS is affected, not only 27.

A probe on this Mac (macOS 27.0, an untrusted `osascript`): the system-wide element answers -25211 (not trusted) and `null` answers -25201, so the error depends on the null, not on trust. T9's `STALE_REFERENCE` on Yam's own window did not come from the helper's hit test: the broker's plan compares the frame's window table before the helper is asked (`resolve.ts` ~483), so it never showed that Yam's own window was attributed.

The tests missed it because each test of `under()` and `focusPid()` replaces `axAt` and `axFocused` with stand-ins, so the real calls, and what `SYSTEM` holds when they run, were never exercised.

**The change, as rules:**
- The helper keeps one name per thing. The system-wide Accessibility element is `AX_SYSTEM`. The marker for a key sent to the system is `TO_SYSTEM`. A test runs the whole helper program and fails if any top-level name is declared twice.
- What is at a point: Accessibility's system-wide hit test first, as before (§12.4, the retries when it names a window under another app's window are unchanged).
- When the system-wide hit test cannot answer (any error), the point is attributed by the window server's own list: the frontmost on-screen window that holds the point, not fully transparent, not Yam's own mark. That window's application is asked through its own Accessibility element (`AXUIElementCreateApplication(pid)` + element at that position) for the element there.
  - If it names an element of its own there, the point is that window's.
  - If it cannot, the point is that window's only when the window is an ordinary one (layer 0): the window server delivers a click to the frontmost ordinary window that holds it. The element is then unknown.
  - Over a window above the ordinary ones (the menu bar, a notification, an overlay, a panel) whose own application cannot name an element there, the point stays refused UNATTRIBUTABLE: Yam cannot tell whether that window lets the point through (§12.4: "a hit test that is unavailable, fails or names anything else leaves the point on the overlay, refused as before").
  - With no window at the point (the desktop), it stays refused.
  - The stale check is unchanged: the window found (by either path) must be the frame's window at that point.
- Who has the keyboard: the system-wide focused element's application, as before. When the system-wide element cannot say (any error, not only -25204 or "no focus"), the application of the frontmost ordinary window is asked. If it says nothing has the keyboard, the keys go nowhere (OUT_OF_SCOPE "No application window has the keyboard."). Otherwise the keys are that application's: they are posted to its process by pid (`CGEventPostToPid`), so they cannot reach another application whatever its own answer.
- A refusal UNATTRIBUTABLE says why in `details.accessibility`: the system-wide element's error and, where asked, the application's (`{ "systemWide": -25201, "application": -25204 }`), so a future run shows what macOS answered.
- The envelope's code for UNATTRIBUTABLE is not a permission. That mapping is in `packages/surface-control/src/dispatcher.ts`: `batchEnvelope` (~1525) and `displayEnvelope`'s `byOwn` (~2114) map UNATTRIBUTABLE to `CHECK_FAILED`, retryable, with `details.outcome: "UNATTRIBUTABLE"` kept (below).

**Out of scope:** whether YB-62 blocks the Mac (the owner's). The macOS 27 first-use prompts (YB-63). Looking through an overlay on the fallback path (it stays refused, as the design says).

**Shown by:**
- `packages/adapter-display/test/yb62-ax-system-element.test.ts`: the whole helper program runs under a stand-in bridge (nothing reaches the Mac); the real `axAt` and `axFocused` pass the system-wide element, not null, to Accessibility; no top-level name is declared twice; a key for the system still goes through the HID tap.
- `packages/adapter-display/test/yb62-point-by-window-list.test.ts`: with the system-wide hit test failing, a point over an ordinary window is that window's (with and without its app's element); a point over another program's window above the ordinary ones that its app cannot name is refused with the codes in the details; Yam's mark and a transparent window are passed over; the desktop is refused; the stale check still refuses a different window.
- `packages/adapter-display/test/macos-focus.test.ts` (updated): any system-wide error asks the frontmost application; its "nothing" still means none; a refusal carries the codes.
- Live, in the macOS 27 guest with the owner's grants, before any stale or negative test (the positive control the UAT lacked): with TextEdit in front, `computer_screenshot`, then `computer_left_click` in TextEdit's text area, then `computer_type` "Yam 0.2.3 positive control", then `computer_key` cmd+a. All three succeed and the words are in TextEdit. Then T9's stale click as before.

### YB-62 (error code): an event Yam could not attribute is CHECK_FAILED, to call again

The Mac refused clicks and keys into an ordinary application `UNATTRIBUTABLE` (§8 says why). The envelope said `PERMISSION_REQUIRED`, which sends an agent to ask for a permission no person's answer gives.

Root cause: `packages/surface-control/src/dispatcher.ts` `batchEnvelope` maps a driver code outside the contract to `PERMISSION_REQUIRED` when refused, and `displayEnvelope`'s `byOwn` maps `UNATTRIBUTABLE` to `PERMISSION_REQUIRED`.

The change: an event, or a window change, whose window Yam could not tell is refused `CHECK_FAILED` (Yam's check before sending could not complete; nothing was sent), `retryable: true` when the driver gives no `next`. The driver's code stays in `details.outcome`, with its details (`accessibility`). `EXCLUDED` stays `PERMISSION_REQUIRED`. Whether YB-62 blocks the Mac stays the owner's decision.

Shown by: `packages/surface-control/test/outcome-codes.test.ts` (a batch refused `UNATTRIBUTABLE` with `details.accessibility` → `CHECK_FAILED`, retryable, details kept; a window change the same).

## 9. YB-36: the Accessibility check no longer crashes on macOS 27

On the macOS 27 guest, `osascript` crashed about every 40 s (`mac/guest/osascript-*.ips`): `EXC_BAD_ACCESS` at 0x8 in `CFGetTypeID`, called from `AXIsProcessTrustedWithOptions`, called from JXA. It reproduces on this Mac (macOS 27.0): the same three top frames, exit 139.

**Root cause, not YB-62's.** `packages/adapter-ax/src/grant.ts` (~255–264) builds the options as `NSDictionary(false, $.kAXTrustedCheckOptionPrompt)`. On macOS 27, JXA does not bridge that constant as a string: `$.kAXTrustedCheckOptionPrompt` is a function (a `Ref`), so the dictionary's key is not the prompt key, `AXIsProcessTrustedWithOptions` finds no value for it, and reads a null pointer. Yam's app asks this question while Access is open, on a Mac without the developer tools' Python (a fresh guest), so every ask crashed and answered "could not ask". CA-U06's "osascript ended with no status in 59 ms" was this crash.

**The change, as rules:**
- The quiet question (is Yam trusted, show nothing) calls `AXIsProcessTrusted()`, bound by hand as the display helper does. It has no options to get wrong.
- The question that asks macOS to show its prompt builds its options with the key's own string, `"AXTrustedCheckOptionPrompt"` (the value of `kAXTrustedCheckOptionPrompt`), and binds `AXIsProcessTrustedWithOptions` by hand.

**Out of scope:** the app's 40 s polling rate.

**Shown by:** `packages/adapter-ax/test/yb36-trusted-check.test.ts`: neither script uses the unbridged constant; on a Mac, the quiet script really runs through `osascript` and answers `true` or `false` with exit 0 (it shows nothing). The prompting script is never run by a test. Live: no new `osascript-*.ips` in the guest's `~/Library/Logs/DiagnosticReports` during the rerun.


## 10. Release

The lockstep version is 0.2.3 ([versioning](../../project/versioning.md); a delivered build bumps the patch, the
owner, 2026-11-11). The CHANGELOG says the nine changes and the open decisions. The Mac build is signed with the local
self-signed identity "Yam Local Signing"; the Linux `.deb` is built in the Ubuntu guest.

Certified by a rerun in fresh `-uat-023` copies of both guests, with the rig of the 0.2.2 run
(`~/setup-logs/guest-rebuild/uat-022/rig/`): T7 on both, and every task that touches a fixed finding (Linux T5, T8,
T10; Mac T9 and T10 after the positive control of §8). The evidence and the report go in
`~/setup-logs/guest-rebuild/uat-023/`.
