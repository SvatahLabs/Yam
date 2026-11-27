# Yam 0.2.2: the owner's decisions of 2026-11-26

Status: **specified 2026-11-26, before the code.** 0.2.1 (54b4ea7e) fixed YB-28 to YB-34. It left one finding open for the owner, YB-35, and six questions from the second triage of the agent-MCP UAT (§4: d, f, g, h, i, j; j is YB-24). The owner answered all of them on 2026-11-26: YB-35 "Go with this" (option A), and §4 "Go with all recommended". This page says what each answer changes, what it does not, and how each change is shown. [design.md](design.md) is amended where it said otherwise.

| Item | The owner's answer | 0.2.2 |
|---|---|---|
| YB-35 | A: under a handover, Ubuntu's Desktop Icons window and the keys sent while GNOME Shell's overview is open count as the shell | Code, §1 |
| (g) | Stop every agent acts on the first click, even when Yam is in the background | Code, §2 |
| (j), YB-24 | C: Run and Bind targets say that a flow whose story declares inputs runs from the command line with `--input`; an inputs form comes later | Code, §3 |
| (d) | The menu-bar item, its name and Stop as its first item, stays the visible cue while an agent works; no always-on-top strip | No change |
| (h) | A terminal stays answerable in the harness prompt, named, with Deny first | No change |
| (i) | A request a person reads stays at most 500 characters | No change |
| (f) | Apply for Apple's persistent-content-capture entitlement once the Apple Developer Program membership exists | Waits on enrolment |

## 1. YB-35: the GNOME desktop and the overview under a handover

What the 0.2.1 run found on Ubuntu 24.04.5 GNOME on X11, under a handover, with xterm in front:

- Every screenshot was masked whole. Ubuntu's desktop is the full-screen window of the Desktop Icons extension (`ding@rastersoft.com`), which is `gjs` running a script. `gjs` runs whatever script it is handed, so it is a program that runs code, which `*` never covers (§10.2). Only the windows of shared applications showed through it.
- `super` opened the overview, allowed as `input.system` with no form (YB-29). Typing "gedit" next was judged as typing into the terminal, and asked about: mutter leaves X's input focus on the old window while the overview is open.
- A second `super` was refused `HELD_BY_ANOTHER_PROGRAM`: the overview holds the keyboard with a grab, and the helper refuses every key while any program holds one.

### 1.1 The Desktop Icons window counts as the shell

- **By its script, never by `gjs`.** A process is the Desktop Icons window's when its executable is `gjs` or `gjs-console` and the script it runs, its first argument that is not an option, is an absolute path ending in `/gnome-shell/extensions/ding@rastersoft.com/app/ding.js`. The X11 helper reads that argument from `/proc/<pid>/cmdline`, for `gjs` processes alone, and reports it as the owner's `script`. Every other `gjs` stays a program that runs code.
- **A row of the floor.** `LINUX_APPLICATIONS` gains "Desktop Icons", in the operating system shell category, matched by that script and by no executable name. So it is in `OPERATING_SYSTEM_SHELL`, and a handover's grants name it as they name GNOME Shell (YB-31); and its name is one of the sensitive set's names a guard set carries (`LINUX_SENSITIVE_NAMES`), so `*` never covers it by any name, whatever its executable is judged. Without a handover it is asked about by name, as the shell is. A grant or a denial that names `gjs` still reaches it, since `gjs` stays one of its names.
- **In both places that judge.** The decision point names the application "Desktop Icons" in the shell's category, and requests still say "the desktop" for it (W5-412). The driver gives the owner the name `desktop icons` beside its executable's and its process's, so the guard set's `screen.view`, `input.pointer` and `input.keyboard` matchers cover it by name under a handover, in the TypeScript mask and in the Python helper alike.
- **Not a terminal.** An application in the shell's category is never judged a terminal for typing, though `gjs` runs code: the category comes from its identity, so a terminal cannot have it.
- What a script path can be: any program the person runs could start `gjs` with that path. That gives it the desktop's place, nothing more: what it shows is masked by nothing a handover keeps, and what it is typed is what a handover covers anyway. Without a handover nothing changes.

### 1.2 Keys sent while the overview is open are the shell's

- **The Shell's own state, not X's focus.** On a display whose keyboard another program holds, the X11 driver asks the session bus, with `gdbus`, for `org.gnome.Shell`'s `OverviewActive` property on `/org/gnome/Shell`, and for the process that owns the name `org.gnome.Shell` (`org.freedesktop.DBus.GetConnectionUnixProcessID`). Only when the overview is open and that process is GNOME Shell by its executable (`gnome-shell`, the floor's row) does the shell hold the keyboard. Every step is bounded; a failure or a "no" leaves things as they were.
- **The plan.** While the shell holds the keyboard, the window with the keyboard the plan starts from is a window of GNOME Shell's, not X's focus. So `type "gedit"` after `super` is judged typing into GNOME Shell, which a handover covers: no form, and not as the terminal. That window is never one the keyboard is given back to after a person answered in Yam's window.
- **The send.** The batch carries the shell's process. When the helper finds the keyboard held and that process is alive as the batch named it (pid and start), it judges each key by that process against the guard's `input.keyboard`, instead of refusing `HELD_BY_ANOTHER_PROGRAM`; a key the system keeps for itself (`super`) is sent. Anyone else's grab is refused as before.
- **Within one batch.** The shell's hold is read as the batch is planned and sent, not predicted: in a batch of `super` then typing, the typing is judged where the keyboard is when the batch is planned. An agent sends `super`, then types in its next call.
- **Not in scope:** `alt+F2`'s dialog, the screenshot tool, and GNOME Shell's other modal states, which hold the keyboard the same way. They are refused `HELD_BY_ANOTHER_PROGRAM` as before.

### 1.3 Shown by

- `packages/surface-control/test/yb35-desktop-icons-shell.test.ts`: the decision point, under a handover and without one; another `gjs` script stays a program that runs code.
- `packages/adapter-display/test/yb35-desktop-icons-names.test.ts`: the owner's names and the TypeScript mask; the helper's Python names, by running the helper's own functions.
- `packages/adapter-display/test/yb35-overview-keys.test.ts`: the plan starts from the shell's window while the overview holds the keyboard; the driver's D-Bus reading, with a stand-in `gdbus`; the helper's judgement of a held keyboard, by running its functions.
- Live, on the Ubuntu guest, after it is rebuilt: a handover, then a screenshot that shows the desktop; `super`, `type "gedit"`, `key Return`, with no form; a second `super` that closes the overview. Not done in 0.2.2's build; the guests are being rebuilt.

## 2. (g): Stop every agent on the first click

On macOS, a click on a window of an application in the background only brings it forward; the web contents never get the click (IA-2, the 2026-11-10 UAT). Stop every agent then needed two clicks. The chord and the menu-bar Stop already acted at once.

- The main window takes the first click on macOS (Electron's `acceptFirstMouse`), and the renderer lets that click through only to the controls marked to act on it: Stop every agent, wherever it is drawn (the bar, Access's chip, Access's own button). On any other control the click that brought the window forward is swallowed whole, as before: its press, its release and its click, so nothing is answered, chosen or focused by it. A click is the one that brought the window forward when the window did not have the focus as it was pressed, or came forward (got the focus back after losing it) less than 500 ms before and no press since was that one. A window that opens with the focus was never in the background, so its first click acts; the press that found the window without the focus stays the one when the focus follows it, so the next click acts. Durations are read on the monotonic clock.
- Windows and Linux already pass the first click through; nothing changes there.
- Shown by `apps/desktop/test/first-click-stops.test.tsx` (the renderer's rule, in jsdom) and a check of the main window's options. On the Mac itself: the owner's UAT.

## 3. (j), YB-24: a flow with inputs runs from the command line

A story with a signature declares inputs, and one with no default must be given. The app has no way to give one. `POST /run` refused it with 400 and API words ("Every story's signature is in GET /project"); Bind targets started a session that failed with the runtime's CLI advice ("Pass it with --input, or give it a default in the signature"), and Record added "Check that the application is running…", which had nothing to do with it.

- Flows' state carries the open file's required inputs, from `GET /project`'s signatures. While there are any, Run and Bind targets are unavailable, and Run story is while the chosen story needs one (another story of the file may need none, and runs). Each says why, in one sentence a person can act on: the story, the inputs it needs, that Yam's window cannot give them yet, and the command that can, for example "“Sign in” needs inputs that Yam's window cannot give yet: username, password. Run it from the command line, with --input for each: yam run --flow flows/login.flow --input username=… --input password=…". Bind targets says `yam record --flow …` the same way, and Run story `yam run --story …`. A story name a shell would split is quoted.
- A run the service refuses for missing inputs anyway (Run again on Run, a story chosen elsewhere) says the same, not the service's words.
- A binding session that fails for a missing input says the same, with no "Check that the application is running…".
- `yam run` and `yam record` list `--input <name>=<value>` in their help, which they always took.
- An inputs form for Run and Bind targets is later, not 0.2.2.
- Shown by `packages/screens/test/yb24-inputs-say-cli.test.ts`.

## 4. Release

The lockstep version is 0.2.2 ([versioning](../../project/versioning.md); a delivered build bumps the patch, the owner, 2026-11-11). The CHANGELOG says the three changes and the four decisions. The build is signed with the local self-signed identity "Yam Local Signing", so macOS keeps its permissions across local builds; Developer ID and notarisation still need the Apple Developer Program.
