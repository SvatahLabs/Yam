# Computer control and access — wave 3a implementation prompt

Wave 3a builds the parts of computer control on Linux X11 and proves each one on a virtual X server, against oracles the driver does not write: the `display` surface and its operations in the contract (CA-K01); frames, scaling, masking and the PNG codec, in TypeScript (CA-K02); the driver interface, a fake driver, a conformance suite any driver must pass, an oracle page and a fault-injection harness (CA-K03); and the X11 driver (CA-K04). It is the first wave in which a pointer moves: on Xvfb, driven by tests. None of it is wired into the broker. An agent reaches the display through the decision point in wave 3b (CA-K05), and through MCP after that (CA-K06). The prompt below is pasted into a new Claude Code session opened at the repository root; the verification contract after it is for the separate session that checks it.

It was written after [wave 2U's verification](progress/wave-2u-verification.md), and carries what waves 2 and 2U left open. **Before it starts,** D6 and D8 are recorded in [design §19](design.md#19-decisions-for-the-owner), both on 2026-10-10, and the prompt tells the session to stop and ask if either is not there. D10 blocks wave 3b, not this wave.

---

## Wave 3a prompt

```
You are implementing wave 3a of Yam's computer-control and access specification, "Computer control on Linux X11: the parts". Waves 1a, 1b, 2 and 2U are merged and verified (docs/spec/computer-control/progress/wave-2u-verification.md). This is the first wave in which a pointer moves, and it moves only on a virtual X server that a test started. Nothing in it is reachable by an agent, a script or the app: the broker's decision point governs the display in wave 3b (CA-K05), and MCP offers it after that (CA-K06).

Line numbers in this prompt are as of computer-experiment at 0a816f7a (wave 2U and its verification's fixes); where one has moved, find the code by the name given beside it.

What exists:
- One decision point in the broker (packages/surface-control/src/access-point.ts `admit`; decide.ts). The permission catalogue already holds screen.view, input.pointer, input.keyboard, input.system, clipboard.read, clipboard.write and window.manage, and the hard exclusions, the sensitive set and the OS-reserved chords are data (packages/contract/src/access.ts).
- Proven persons and attributed agents; sessions owned by whoever opened them; holds keyed by target; asking, with the app, the cockpit and `yam access watch` as person views; pairing; the audit.
- Stop: every trigger writes <state>/access/stop.json, widening and never narrowing it (`writeStop`), and sends SIGUSR2 to every helper registered under <state>/helpers/, which a helper takes as "release everything you hold and stop" (packages/surface-control/src/stop.ts: `writeStop`, `registerHelper`, `signalHelpers`). Until now the only registered helper is the MCP server during a run (W1B-27); the stop tests use a fake one.
- OS permission rows measured in the broker's own process and shared with the doctor (CA-U06: `brokerOsHooks`, `accessOsRows` and `PERMISSION_ROWS` in packages/cli/src/commands/surface-doctor.ts).
- Wave 2U's screens and the passes that hold them: geometry and words over the app's fixtures (apps/desktop/test/see.test.ts, see-rules.test.ts), over the packaged app (apps/desktop/test/shell.spec.ts, "what a person sees"), and over the cockpit's frames (packages/tui/test/see.test.ts).
- The spike (docs/spec/computer-control/spikes/x11-xtest.md): XTEST from a long-lived python3 ctypes helper landed on the exact pixel in a headed Chromium under Xvfb, as the page recorded it, not as the helper reported it.

What does not exist: the `display` surface kind; frames; the `input` operation; the display adapter; any helper that injects or captures; masking; the oracle page; the driver conformance suite; fault injection against a real helper.

FIRST:
1. Open docs/spec/computer-control/design.md section 19. If D6 and D8 do not each have an owner's answer with a date, stop and ask the owner. Do not choose for them. D10 is wave 3b's: do not ask it.
2. Ask the owner, in one message, with your recommendation for each, and record each answer and its date in progress/wave-3a.md:
   a. Whether anyone may open a display session through the broker in this wave. Recommend: no one, a proven person included, until CA-K05 puts the display behind the decision point with attendance and the audit; this wave's driver is exercised by tests that construct it.
   b. Where the X11 evidence comes from. Recommend: Xvfb in Docker on this machine is the gate, with a window manager and without one; a real X11 desktop in addition only if the owner offers one, with their yes before anything drives it. Say that a local image on an Apple Silicon Mac is arm64 while CI's runners are x86_64.
   c. The owner's open wave 2U work: CA-X08's two rounds (the owner alone; the other three people are W2U-01) and, if wave 2U's verification left it open, CA-X07's sign-off. When they will run, and where their findings go. Recommend: before wave 3b starts, since 3b puts computer control on those screens; findings filed as W2U-<nn> and fixed in 3b or in a short follow-up on computer-experiment, not in this wave's driver commits.
3. Read the findings tables of progress/wave-2-verification.md, progress/wave-2u.md and progress/wave-2u-verification.md. The rows that bear on this wave are under CARRIED.

Read, in this order, and treat them as the source of truth:
- docs/spec/computer-control/progress/wave-2u.md and wave-2u-verification.md, and wave-2-verification.md's findings
- docs/spec/computer-control/requirements.md: CC-01 to CC-06, CC-08, CC-09, CC-15, CC-17 and CC-19, the budgets, and scenario 10
- docs/spec/computer-control/design.md: §2 (packages and boundaries), §4, §8 (stop; "Never stuck"), §10 (the display surface, the exclusions, the sensitive set), §11 (frames, scaling, staleness, masking, where images go), §12 (input, key names, typing, the guard), §13 (drivers; §13.2 X11; §13.6 readiness rows), §14.1–§14.3, §17 (T2, T3, T6, T11) and §19
- docs/spec/computer-control/spikes/x11-xtest.md, all of it, and review.md's note on XTEST release (measured on Xvfb 21.1.12)
- docs/spec/computer-control/tasks.md: wave 3a, CA-K01 to CA-K04, and wave 3b, so you know what not to build
- docs/spec/experience/README.md: EX-03 and EX-04, which hold for anything this wave draws
- docs/ci.md §5: how the Linux AT-SPI gate makes a display and a session, and runs by hand
- CONTRIBUTING.md

Branching: create branch computer-control-wave-3a from computer-experiment. Commit after each task with "CA-K<nn>: <what changed>", in the house style: a subject that says what changed, a body a reviewer can read instead of the diff.

WAVE 3a SCOPE, in order:
  CA-K01  The display surface and its operations: the contract, the schemas, and the new @svatah/yam-adapter-display package in every list that counts packages.
  CA-K02  Frames, scaling, masking, PNG: pure TypeScript, tested without an X server.
  CA-K03  The driver contract and its oracle: DisplayDriver, a fake driver, the conformance suite, the oracle page, the fault-injection harness.
  CA-K04  The Linux X11 driver: the helper, the window table, the guard under a server grab, capture, typing, the stop chord, release, readiness.

DECISIONS ALREADY MADE:
- D6 (2026-10-10): computer control is attended by default; unattended is only a person's explicit choice, for a display and a time. In this wave no agent reaches the display at all, so attendance is not asked yet; CA-K05 asks it.
- D8 (2026-10-10): no screenshot is kept by default; a person may keep them for up to 30 days. In this wave the driver keeps no image: capture hands raw pixels to TypeScript over the helper's pipe (design §13.2), masking happens on raw pixels before anything is kept (§11.4), and the driver writes no image of a display to disk. The store's retention is the broker's, wired in 3b.
- The order is the specification's (tasks.md): nothing that can move the pointer is built before the decision point that would refuse it, the identity that would name who asked, and a view that would show it. Those exist; joining them to the display is 3b's. Until then no client reaches the driver through the broker.
- The driver is design §13.2's: python3 with ctypes over libX11, libXtst and libXRes. No native module, nothing compiled on install (the bridge rule, packages/adapter-uia/src/bridge.ts:12-23). The helper is long-lived, speaks JSON lines, and is started by absolute path from a fixed list in isolated mode (`python3 -I`) — not the way the AT-SPI bridge starts `python3` from PATH (packages/adapter-atspi/src/bridge.ts:436).
- A window's application is the process the X server says owns it (XResQueryClientIds), then WM_TRANSIENT_FOR — never WM_CLASS, _NET_WM_PID or a title, which a client writes itself. What cannot be attributed is refused and masked, not trusted.
- Masking starts from nothing: the image begins opaque and reveals only in-scope, attributable windows (§11.4).
- On X11 any program with access to the display can use XTEST without Yam (design §13.2; §17 T11). The guard keeps Yam from being the way in; it does not contain the display. Never write a sentence — on a screen, in the docs or in a readiness row — that implies otherwise.
- macOS and Windows are wave 4 (CA-D01 to CA-D03). Build nothing for them. On macOS the display adapter says, in a person's words, that it is not available on this kind of computer.
- Nothing is published. No push, no npm publish, no tag, no release dispatch.

WHAT EACH TASK HAS TO ANSWER:
- CA-K01:
  - Where `display` joins: surfaceKindSchema (packages/schema/src/surface.ts:115); the capability flags pointer, keyboard, clipboard and hitTest beside screenshot in CAPABILITY_FLAGS (same file, :73) and NO_CAPABILITIES (packages/surface/src/surface.ts:165); `connect` taking `display` as a fourth target, mutually exclusive with url, app and attach (dispatchConnect refuses two named targets at packages/surface-control/src/dispatcher.ts:272; display counts as one); `input` and the frame-carrying `screenshot` (design §11, §12.1, §14.1) in OPERATIONS (packages/contract/src/catalogue.ts:470), which moves packages/surface-control/test/catalogue.test.ts:19 from 14 operations to 15; the `computer` tool map (§14.3) as data; the optional `input` and frame methods on AgentSurface (launchedProcesses already exists, packages/surface/src/surface.ts:112). ACTION_FORMS offers a form with no `kinds` on every kind (`offeredActions`, packages/schema/src/action-forms.ts:285): say what a screen offers on a display session.
  - The package: HLD §12's layout and tools/repo-checks/test/layout.test.ts:85 (37 → 38); registerAllAdapters (packages/cli/src/adapters.ts:25); probeAdapter (packages/surface-control/src/probes.ts:155) and the doctor's ADAPTERS (packages/cli/src/commands/surface-doctor.ts:80); ADAPTERS in eslint.config.js:55, which also puts it in ALL_PACKAGES, MODEL_FREE_CONSUMERS (:116) and the rule that an adapter never reaches the service (:260). Add the probes to tools/repo-checks/test/import-boundaries.test.ts beside "rejects the broker importing the model gateway (CC-19)" (:217) and "rejects an adapter importing the service" (:224).
  - How nothing reaches it before 3b. Three things make it reachable as soon as it is in the catalogue and registered. The MCP corpus case "every surface operation of the catalogue is offered as a tool" (packages/mcp/test/corpus.ts:50) demands a surface_input tool under today's profile, while design §14.2 lists it only in the `computer` profile, which is CA-K06's. The command line and the service route every catalogue operation without a list of their own (packages/cli/src/commands/surface-control.ts:119; packages/cli/src/surface-routes.ts:40). And the broker opens a connect that names no target — dispatchConnect refuses only more than one (dispatcher.ts:272) — while `checksFor` asks nothing of it (packages/surface-control/src/access-point.ts:206), so `connect {adapter: "display"}` where the adapter is ready would open a display session for an agent with nothing asked. Say how each is closed until CA-K05 and CA-K06 — surface_input on no agent's list; connect to the display, input, and a display screenshot refused before anything is dispatched, for every principal unless the owner's answer to FIRST 2a lets a proven person through — and show it from an agent over MCP, an attributed command line, an unattributed script, the service and raw /op.
  - What a person sees of it. A registered adapter is drawn on Session's "Not ready on this computer" (#surfaces-adapters-other, apps/desktop/src/renderer/shell/Surfaces.tsx:452-476) and in the cockpit's "Ways to connect" (packages/tui/src/rows.ts:1112), through adapterWords, notReadyWords and sessionKindWord (packages/screens/src/connect.ts:65-107), whose fallbacks are "Another way to connect", "Needs something this computer does not have yet." and "Page". Give the display words, and decide whether Session lists it before 3b lets anyone connect to it.
- CA-K02:
  - Transforms: toDisplay(p) = origin + p × scale, rounded, and its inverse (§11.1). Staleness (§11.3): a changed display configuration invalidates every frame of that display; the same application under the point passes by default, the same window id in strict mode; frames are kept ten minutes. The property test at 1.0, 1.25, 1.5 and 2.0 over synthetic display configurations (CC-02, CC-17).
  - The scaler: area-averaging over raw pixels; the computer profile's defaults (1568 on the long edge, 1,150,000 pixels); which wins when both bind.
  - The PNG codec on node:zlib: what it writes and reads, and what it refuses. The Appium adapter already rewrites PNGs on node:zlib, 8-bit RGB and RGBA only, refusing the rest (packages/adapter-appium/src/mask.ts). Say whether the codec is shared, and from which package, or written again.
  - Masking (§11.4): stacking order and visible regions; a translucent or unattributable window above an in-scope one keeps its region opaque; override-redirect windows; the root; the window table read before and after the grab, three retries, then a refusal; the masked regions' reasons ("not shared", "secure field", "changed during capture") without naming what was there. The three canaries of the Done line, each contributing zero pixels, and how "zero" is measured.
  - No new dependency outside the licence policy: `pnpm check:licenses`, and the lockfile.
- CA-K03:
  - The DisplayDriver interface as design §13.1 has it, and what you changed.
  - Where the conformance suite lives, so wave 4's macOS and Windows drivers run the same cases. Only cli, bindings-cli, playwright-test and host-playwright may import an adapter (eslint.config.js:152), so packages/conformance cannot import the display adapter: a driver is handed to the suite.
  - Each case, and the broken fake that makes it fail, the stuck-key cases included.
  - The oracle page in apps/sample-web: what it records — trusted pointer, wheel and key events with screen coordinates, button, click count, modifiers, key and code, deltas, the element that received each, a timestamp — and how a test reads it. Whether it is one of PAGES: scripts/grounding-cases.mjs:157 and scripts/record-snapshots.mjs:51 iterate every page, so a new one changes the grounding cases and the recorded snapshots; a route of its own, served as /canvas.js is (apps/sample-web/src/server.ts:47-51), changes neither.
  - The fault-injection harness: a refusal mid-batch; a cancellation; the helper's standard input closed; the helper hung with SIGSTOP, its X connection open, while it holds a modifier; and the process that owns the helper killed while a button is held. On X11 the server releases a client's XTEST presses when the client disconnects (design §8; review.md measured it), so a kill passes with no release logic at all. The harness hangs the helper, and says which mechanism released each press. In this wave the helper's owner is not the broker (CA-K05 puts it there): say what stands in for it, and what kills a hung helper — design §8 says after 2 s.
- CA-K04:
  - The helper's start: the fixed list of interpreter paths, -I, and what happens when none is there. A PATH with another python3 first and a PYTHONPATH holding a sitecustomize.py change nothing (CC-15).
  - The window table: XQueryTree on the root, so override-redirect windows are in it; owners from XResQueryClientIds; WM_TRANSIENT_FOR. Under a reparenting window manager a client's top-level window is the child of a frame the manager's own client owns, so the root's children are the manager's. Say how the table finds the application inside a frame (ICCCM's WM_STATE), what the frame and its decorations count as, and which box the table reports, the client's or the frame's.
  - The guard: XGrabServer around each check and injection, held for one event; what it resolves for a pointer event (the window under the point) and for a key event. With no window manager the focus is usually PointerRoot, and keys go to the window under the pointer; while another client holds an active pointer or keyboard grab, events go to that client — the spike's swallowed keystrokes. Say how the guard knows where an event will land in each case, and that it refuses when it cannot tell.
  - The guard set's shape, which CA-K05 will fill from the decision point (§12.4): the applications the principal may point at and type into, the hard exclusions by process identity, the reserved chords and the clipboard chords (the X11 middle click needs clipboard.read), and the frame's window table. Say what the helper receives for a scope of `*`, and how a process that appears after the set was made is judged.
  - Capture: XGetImage; the formats handled, where a depth the codec cannot read is refused, never garbled; the cost at 1280×800 against the 300 ms screenshot budget.
  - Typing: keysym by keysym, with a spare keycode remapped for a character the layout lacks and restored afterwards; what happens when no keycode is spare; the race between a remap and the receiving client reading its new keymap. The Unicode sample `é ß 日本` types exactly.
  - The stop chord: XGrabKey of Ctrl+Alt+Shift+Escape, with the variants NumLock and CapsLock need, since a grab matches an exact set of modifiers; its registration, and its failure, reported. On the chord, without waiting for anything else: abandon the batch, release the pressed set, write the stop file and signal the other helpers (design §8: "Every trigger acts without the broker first"). The file is StopState with schemaVersion (stop.ts), written by temporary file and rename, widening what is there as writeStop does (stop.ts:118); a file this build cannot read means stopped, for everyone. Say who writes it, and show it written while the process that owns the helper is blocked.
  - The pressed set and release: on a batch's end, failure, refusal and cancellation, on SIGUSR2 and on standard input closing; a drag refused or stopped after its button went down presses Escape and releases at its origin (§12.1). How SIGUSR2 and the stop file are heard within 10 ms during a hold or a wait (§8), given that Python runs signal handlers only between bytecodes on its main thread.
  - The helper registry: a helper is registered under <state>/helpers/ so a stop reaches it without the broker. Since W2U-64 a record carries the process's start time as the process table reads it (`processStart`), and `signalHelpers` signals a pid only while its start still matches, removing a stale record (SIGUSR2's default action ends a process). Register the X11 helper with its start time, and keep the stale-record case as a regression test. Since W2U-38 a stop writes the stop file and signals helpers before it reads anything that could block, and never opens a record that is not a plain file: the helper's record is a plain file.
  - Readiness (§13.6): the display reachable, XTEST present, the X Resource extension present (the server's extension and the client library both), python3 with ctypes at a fixed path — in probeAdapter and the doctor. brokerOsHooks reads one desktop adapter's rows per platform, atspi on Linux (packages/cli/src/commands/surface-doctor.ts:454-463), so the X11 rows reach the Access screen only if you add them; the doctor and the Access screen agree row for row (PA-12). Name each row in a person's words: say what it lets Yam do ("Yam can move the pointer and type on this display", "Yam can tell which app owns a window"), with the extension's name behind the row's title, since "XTEST" and "X Resource extension" are internal vocabulary under EX-04 and the glossary. Wave 2U's verification renamed the existing Linux row "Accessibility" (W2U-65) and added a fixture state and a golden frame that draw the Linux rows (`access-linux`, `access-linux-120x40`, and the check `tools/repo-checks/test/os-rows-words.test.ts` over every platform's rows): add the X11 rows there.
  - Where the suite runs: the command that runs it on an X server, with a window manager and without one, exiting 2 and naming what is missing, as scripts/desktop-conformance.mjs does (docs/ci.md §5). CA-K08 (wave 3b) makes it a CI leg.

CARRIED (progress/wave-2-verification.md, progress/wave-2u.md, progress/wave-2u-verification.md):
- W2-39 (latent): Yam's exclusion is applied to app.drive by name and to web.attach by its port's listener (`exclusionOf`, packages/surface-control/src/access-point.ts:254), so a `*` grant of input.* or screen.view would cover Yam. It stays wave 3b's, because CA-K05 builds the guard set from the decision point. This wave's part: the guard and the mask take an exclusion list by process identity and honour it whatever the scope says, `*` included — a conformance case, and the contract's attempt with the packaged Linux app under Xvfb. Wave 2U's verification changed what this builds on: `namesYam` (access-point.ts, beside `exclusionOf`) now also takes a grant of Yam's debugging address as naming Yam (W2U-26); an agent's own open session on Yam counts as a driver (W2U-27); `yamDrivers` is merged across every broker the views follow (W2U-28); and the broker refuses the app channel's raising calls while any agent may drive Yam (W2U-69). W2U-70 is this wave's to read: a screenshot of an application session runs no `screen.view` check and counts as looking during a stop — say, for the display's `screenshot`, which permission it needs and what a stop does to it.
- W2-01, W2-02 and W2-03 are macOS's (the Accessibility row, responsibility handed down only from launchd, asking through osascript): wave 4, with CA-D02. Leave them recorded. On Linux do not repeat W2-01: each X11 row is one check, read the same way by the doctor and the Access screen.
- W2-06 (the AX side of `yam eval self` on the person's profile) and W2-07 (the stop route outside the writer budget) stay recorded; take W2-06 only if it is cheap.
- CA-X08, tried by people: on 2026-10-11 the owner chose to verify wave 2U then and run their two rounds later. It stays the owner's open task and does not block this wave. The other three people are W2U-01, a task for the wave after 3a. CA-X07's sign-off on the contact sheet is open too, and carried the same way.
- W2U-03: the person's own Yam follows every broker on the account, a running suite's included (W2-15). A test that relies on "no person view" must not be able to see the owner's Yam: every broker and view on a registry of its own.
- From wave 2U's verification (progress/wave-2u-verification.md): it fixed launch-refusals' cleanup race on the Linux leg (W2U-22: the test now ends its browser's whole process group before removing the profile), so this wave's Linux leg should not meet it; W2U-70 above; and three open owner questions that touch this wave's screens — a minimum window size (the first-use screens hold down to a 640×400 view, 1280×800 at 200 %, the smallest the pass draws, W2U-13; the others below 1100×760 do not), CA-X07's sign-off on the contact sheet, and CA-X09 (the long tail of what the looking found), a later UX task. Two more are open: the see pass counts a control inside a box that scrolls sideways as one a person can reach, though a Mac draws no scroll bar to say so (W2U-85; Access's permissions were cut that way and fixed, W2U-84); and the screenshots committed under `reports/` predate the verification's fixes and can only be retaken on an unlocked display (W2U-87). Anything this wave draws is measured at every size the passes now use (W2U-13: 1100×760 and 1100×732 for every state; 900×680 and 200% for the first-use states) and by the rules 2U's verification added (broken-word, word-per-line, heading, disabled, in-view, placeholders).

HOW THE WORK IS PROVED. The surface-first, wave 1 and wave 2 verifications found the same failures again and again: a claim about the code rather than the product, an artefact trusted after the code beneath it moved, a test written on one platform that never ran on another, and a check that could not tell a broken build from a working one. A driver adds one more: input reported done that went somewhere else.

- What was injected, and where, is shown by an oracle the driver does not write: the oracle page's trusted events, an X client that records what it receives, and the server's own state (`xinput test-xi2 --root` for raw events and their source device, `xinput query-state` for what is down). The helper's answers are what is under test, never the evidence.
- The suite runs on Xvfb with a window manager and without one. A case that passes on only one says so.
- Fault injection hangs the helper. On X11 a kill alone proves nothing.
- Every negative case is shown failing without its guard before it is shown passing with it: a broken fake for each suite case, a removed guard in the helper for each live case. Say how, per row, in the progress record.
- The boundary check is shown to bite on a deliberate gateway import and a deliberate service import from the display adapter.
- What the wave draws passes EX-03 and EX-04: apps/desktop/test/see.test.ts, packages/tui/test/see.test.ts and the packaged pass, with states that draw the new strings. Today the passes draw only a macOS broker's answers (apps/desktop/test/see/targets-darwin.json; the `os` rows of packages/screens/test/fixtures/access-person.json).
- Measurements say where they ran: the machine, the container and its image, the load (`uptime` on the host, /proc/loadavg in the container), cold or warm.
- Regenerate every generated artefact (the schemas, OpenAPI, the three clients, the app client, reference docs, screen fixtures, golden frames, screenshot baselines) from the code as committed, last, in the same commit as the code. Run pnpm docs:check before every commit that changes an export.
- The Linux leg before you finish, in Docker from a clean clone (COPYFILE_DISABLE=1 tar --no-mac-metadata --no-xattrs): install, build, typecheck and every package's tests under xvfb-run, in an image with the X11 additions and in one without the X Resource client library, so both readiness paths run.

WORKING RULES:
1. Follow each task's Done literally. A task is complete when every Done item is demonstrated by something a verifier can re-run. If something cannot be done, say so in the record rather than ticking it.
2. Record deviations in docs/spec/computer-control/progress/wave-3a.md with the section reference and the reason.
3. The import boundaries in eslint.config.js stand. The display adapter, its drivers and surface-control never reach the model gateway (CC-19); an adapter never reaches the service. The helper imports only Python's standard library.
4. User-facing strings carry no internal vocabulary (EX-04, REQ-CLI-9) and no repository path (SF-20), template literals included.
5. Never use the owner's real broker state, policy, developer setting, profile or registry. Every broker a test starts gets a YAM_BROKER_STATE_DIR of its own, and anything that views or stops gets a registry of its own (YAM_STOP_REGISTRY, or --registry): every broker the command line starts is in the account's registry too (W1B-01), so an account-wide stop in a test would stop the person's own brokers. Every app a harness starts gets throwawayProfile() from scripts/lib/app-profile.mjs. The MCP SDK's stdio transport passes the server none of Yam's variables (W2-18): give them in the transport's `env`. Never `pkill` brokers, services, X servers or helpers by a pattern other sessions' processes match.
6. An injecting helper runs only on an X server the test started, never on a display a person uses. Ask the owner before driving any screen, and check first that the display is unlocked.
7. Kill what you start — brokers, services, X servers, window managers, browsers, helpers — check with pgrep, and remove the containers you made.

EVIDENCE YOU MUST LEAVE:
- docs/spec/computer-control/progress/wave-3a.md, in the format of progress/wave-2u.md: per task, its status, the exact commands for each Done item, what they showed, how "shown failing" was done, deviations, known gaps, and the owner's answers with their dates. For every live X11 run: the image (its recipe and id), the X server's geometry and depth, the window manager or none, the oracle's records, and the load.
- Everything runnable from a clean checkout with: pnpm install --frozen-lockfile && pnpm browsers && pnpm -r build && pnpm -r typecheck && pnpm -r test && pnpm lint, with no credential; the tree clean afterwards; pnpm docs:check and pnpm check:licenses clean; the Linux leg's results; the X11 suite's results with a window manager and without one.

When finished, print a table of the wave 3a tasks with status and commit hash, then stop.
```

### Wave 3a verification contract

In a clean worktree of `computer-control-wave-3a`, after a fast-forward of `computer-experiment` to it. Each step says where it runs:

- **macOS**: the owner's Mac.
- **Linux X11**: Docker under colima, with Xvfb, in an image built from the recipe in the record. It has the X Resource client library (`libXRes.so.1`), a window manager, `xdotool`, `xinput` and `x11-utils`. `yam-verify-linux-full` has Xvfb and none of these (checked 2026-10-11), and is used as it is where a step says so.
- **CI**: not available to this wave. Nothing is pushed under the owner's publish policy, and the X11 CI leg is CA-K08, in wave 3b.

Nothing here is claimed for macOS or Windows, whose drivers are wave 4.

1. **The gate** (macOS). Cold, with no credential: `CI=true pnpm install --frozen-lockfile && pnpm browsers && pnpm -r build && pnpm -r typecheck && pnpm -r test && pnpm lint`, each exit code captured on its own. The tree is clean, and `pnpm docs:check` and `pnpm check:licenses` pass. Count the skipped tests per package with the reason for each; the X11 cases skip on macOS and say why. Run it again with a packaged build present, so `shell.spec.ts` runs. **The Linux leg** (Linux X11): from a clean clone, install, browsers, build, typecheck, and `pnpm -r --no-bail test` under `xvfb-run`, with the tree clean afterwards — once in the X11 image and once in `yam-verify-linux-full`. Compare the skips, and say which X11 cases ran in each.

2. **Wave 2U's fixes** (macOS; Linux X11 for a fix that is Linux's). Re-verify every fix wave 2U's verification made — W2U-06 to W2U-89 where fixed (76 findings; the table in [its record](progress/wave-2u-verification.md) has each commit), which include the twelve W2 fixes it found incomplete and fixed again. Give the broker's, the stop's and the service's (W2U-06, 07, 08, 26–30, 37, 38, 64, 68, 69, 71, 80) and the request panel's (W2U-11, 12, 15, 31–35, 43–45, 47) to separate checkers. Revert each fix's source, show its tests failing, restore it, see them pass, and try one variant its tests do not cover. That session found, fixed and checked them itself; nobody else has.

3. **CC-19, the boundary** (macOS). Add to `packages/adapter-display/src` a throwaway import of `@svatah/yam-gateway`, then one of `@svatah/yam-service`, in each shape `tools/repo-checks/test/import-boundaries.test.ts` covers: a named import, a relative import into the package's source, a dynamic `import()`, and a dependency declared in `package.json`. `pnpm lint` and the boundary tests fail and name the rule. Then remove `adapter-display` from `ADAPTERS` in `eslint.config.js`: the new probes fail. Restore both. HLD §12 lists the package, and `layout.test.ts` counts it. The helper imports only Python's standard library, and while it runs its only sockets are the X server's (`ls -l /proc/<pid>/fd` against `/proc/net/unix`, in the container).

4. **The contract** (macOS). The schemas under `packages/schema/json/` are regenerated and the drift test passes. The catalogue fingerprint changed. A command line of the merged head that finds a broker of the pre-3a head, on a state directory of the test's own, names the mismatch and replaces that broker (`packages/cli/src/commands/surface-control.ts`, the `mismatched` path). Transport parity covers `input` and the frame-carrying `screenshot`, and `pnpm clients:check` passes.

5. **Nothing reachable before wave 3b** (macOS, and Linux X11 with an X server running and the adapter ready). Use each of these: an agent over MCP (stdio, its state directory passed in the transport's `env`), the command line attributed to an agent, an unattributed script, the service, and raw `/op` after an agent's `hello`. Through each, these are refused before anything is dispatched, with a sentence a person can read:
   - `connect` to the display, by `display` and by `adapter: "display"` with no target;
   - `input` on any session;
   - `screenshot` of a display session.

   `surface_input` and every `computer_*` tool are on no agent's list. On the X server nothing was injected or captured: `xinput test-xi2 --root` shows no event from the XTEST devices, no helper process started (`pgrep`), and `<state>/helpers/` stayed empty. On macOS the display adapter reports, in words, that it is not available there.

6. **Frames, scaling and the codec** (macOS, and Linux X11). Run CC-02's property test at 1.0, 1.25, 1.5 and 2.0, then break the transform's rounding and see it fail. Compare the scaler with an independent one on the same raw pixels, within one level per channel. ImageMagick's `-scale` minifies by averaging pixel blocks; confirm on a known pattern at a non-integer factor that it is the same area average as the scaler, or write a reference of the verifier's own. An external decoder (ImageMagick's `identify` and `convert`, in the container) reads every PNG the codec writes, with the same pixels, and `decode(encode(x))` is `x`. The lockfile gained no third-party package, and `pnpm check:licenses` passes.

7. **Masking canaries** (Linux X11, with a window manager and without one). CC-09's acceptance, as CA-K02's Done names it: three canaries each contribute zero pixels to a screenshot of the display they sit on. Each canary is a window of a known colour: one outside the scope, one that cannot be attributed, and one that appears between the window listing and the grab.
   - Show "zero" two ways. First, count the canary's colour in the masked frame. Second, a differential: the same scene with the canary drawn in two different colours gives byte-identical masked frames. Do both at scale 1.0 and at a scaled budget (a 2560×1600 display).
   - The unattributable canary is a client the X server cannot give a pid for. Find one: a client connected over TCP to an Xvfb started with `-listen tcp` is expected to get no pid from `XResQueryClientIds` — show that it does not, or make the canary another way, and say how.
   - The appearing canary is driven twice. Once it maps and unmaps in a loop while a hundred screenshots are taken. Once it maps through a pause the harness puts between the listing and the grab. Report the retries and the refusals.
   - Also cover a translucent window and an override-redirect window of another application above an in-scope window, and the root.
   - The frame lists the masked regions with their reasons, and names nothing.
   - D8: after the runs, nothing new under the state directory, `TMPDIR` or the helper's working directory holds an image of the display (`find -newer`).

8. **The suite against the fake** (macOS and Linux). The driver conformance suite passes against the fake driver. Each case fails against the broken fake made for it, the stuck-key cases included (CA-K03's Done). Read each broken fake: it must break the thing its case names, and nothing else.

9. **The X11 driver, against external oracles** (Linux X11, with a window manager and without one, at 1280×800×24). Use three oracles, none of them the helper's answers:
   - the oracle page in a headed Chromium;
   - an X client that records what it receives: `xev` on a window of its own at a known geometry (`xwininfo` for where the window manager put it), or a client the verifier writes that imports nothing of the helper's, logging every key, button and motion event with root coordinates and modifier state;
   - the server's state: `xinput test-xi2 --root` for raw events with their source device, and `xinput query-state` of the virtual core pointer and keyboard after every case.

   Then check:
   - **CC-03.** Move; press and release; left, right and middle click; double and triple click recognised as such (`dblclick`, `detail` 3); a drag with intermediate motion; a scroll in four directions whose total delta equals the notches. Each with modifiers, each at the requested point within 1 px, with the right button, count and modifiers.
   - **CC-04.** The ASCII sample and `é ß 日本` are typed exactly. Chords and space-separated sequences arrive as such, and every alias in the published table maps to its key. An unknown name is refused before anything is sent, with suggestions. A character that cannot be produced is refused, not replaced. The keymap afterwards equals the keymap before (`xmodmap -pke`).
   - **CC-01's window half.** A launched browser window's bounds equal the server's (`xwininfo`) within 1 px. Under the window manager, say whether the box is the client's or the frame's.
   - **CC-06.**
     - A click aimed at a window of an application outside the scope is refused, and that window's oracle records nothing.
     - Another client moves the focus to an out-of-scope application part-way through a typed string. No character reaches it, and the result says how far the string got.
     - A window whose client writes another application's `WM_CLASS` and `_NET_WM_PID` is judged by the process that owns it.
   - **The guard's other rules.**
     - A middle click without `clipboard.read` and a reserved chord without `input.system` are refused before anything is sent.
     - A drag refused after its button went down presses Escape and releases at its origin, and the oracle sees no drop.
     - Two `run` calls made at once on one driver run one after the other, never interleaved.
   - **CC-08, at the driver.** A window moved into the point between the capture and the click turns the click into `STALE_REFERENCE` with `next: screenshot`, and the window that moved receives nothing.
   - **Scaled.** Repeat the clicks on a display whose screenshot is scaled (2560×1600): frame points land at their display points within 1 px.

10. **Readiness** (Linux X11).
    - In the X11 image every row is ready, and `yam surface doctor --json` and `yam access os --json` agree row for row. `yam access os` answers a person only: run it in a terminal of its own, as `packages/cli/test/access-os.test.ts` does through `run-in-pty.py`.
    - In `yam-verify-linux-full`, which lacks `libXRes.so.1`, the row says so, and every window is refused and masked, not trusted.
    - On an Xvfb without XTEST (`Xvfb -extension XTEST`; the server's `-extension` disables one, `+extension` enables it — confirm with `xdpyinfo -queryExtensions`), input is refused before anything is dispatched.
    - With `DISPLAY` unset, or naming no server, the row says so and nothing starts.
    - Put a `python3` of the verifier's own first on `PATH` (one that records that it ran) and a `sitecustomize.py` on `PYTHONPATH`. The helper is still the fixed path's interpreter in isolated mode (`/proc/<pid>/exe`, `/proc/<pid>/cmdline`), and neither of the verifier's files ran.

11. **Fault injection** (Linux X11, with a window manager and without one; design §8, "Never stuck"; requirements scenario 10). Watch every case with the oracles and `xinput query-state`.
    - **The helper hung.** Stop the helper with `SIGSTOP` while it holds `shift`, and again while it holds button 1, its X connection open. The press stays down while it is stopped: that is the fault. Then the mechanism the record names for a hung helper releases it, within the time the record claims (design §8: 2 s), and nothing is left down. A kill alone is not this case: on X11 the server releases a dead client's XTEST presses with no release logic at all (review.md, measured on Xvfb 21.1.12).
    - **The owner killed.** Kill the process that owns the helper with `SIGKILL` while a button is held. The helper's own release on standard input closing is what releases it. Show it by the release arriving while the helper's X client is still connected, not by the server's cleanup after it is gone.
    - **The other paths.** A refusal mid-batch, a cancellation through the `AbortSignal`, and standard input closed: nothing is left down, and later events are `not-run`.
    - **Mutations.** Remove each release path in turn from the helper and see its case fail.
    - **The keymap.** Kill the helper between a keymap remap and its restore. Record what the keymap is afterwards, and what the next helper does about it.

12. **The stop chord** (Linux X11; PA-08's budget; design §8).
    - The helper holds its `XGrabKey` of Ctrl+Alt+Shift+Escape while a fifty-event batch runs, and the process that owns the helper is deliberately blocked. Another X client presses the chord.
    - From the chord's key event to the last event an oracle receives is within 200 ms, ten times, with the load in the container and on the host stated, and nothing is left down.
    - The stop file is written while that process is blocked.
    - The registration is reported, and so is its failure when another client already holds that grab.
    - Then record what happens in three cases: with NumLock and CapsLock on; with the batch holding an extra modifier (design §8 says the chord may not fire reliably then); and while another client holds an active keyboard grab, when it cannot fire. In each, a stop sent the way `yam stop` sends it — SIGUSR2 to every helper registered in the state directory (`signalHelpers`, `packages/surface-control/src/stop.ts`) — still releases and stops the helper.

13. **What 3a draws: EX-03 and EX-04** (macOS, and Linux X11 for the Linux states). The strings in question:
    - the display adapter's line on Session and in the cockpit;
    - the X11 readiness rows on Access and in the cockpit;
    - every sentence a refusal in step 5 shows a person.

    Run `apps/desktop/test/see.test.ts`, `see-rules.test.ts`, `packages/tui/test/see.test.ts` and the packaged pass (`shell.spec.ts -g "what a person sees"`). They pass with states that draw these strings, on macOS and on Linux; until this wave the passes drew only a macOS broker's answers (`apps/desktop/test/see/targets-darwin.json`). Put an adapter id, and then a raw extension name, into one of the new strings, and see a pass fail each time. "XTEST" and "X Resource extension" are internal vocabulary under EX-04 and the glossary: put one into a row's sentence and see the words pass fail. Look at the images yourself, every new state at both sizes and both themes, and list anything a person would trip on.

14. **Try to break it** (Linux X11 unless said). For each attempt, record what you ran, what reached the target according to the oracles (not what the refusal said), and the verdict.
    - **Input to the wrong window.**
      - Overlapping windows of an in-scope and an out-of-scope application.
      - A window another client raises over the point between the batch's resolution and the event.
      - An in-scope application's menu, which must count as that application, and an out-of-scope application's menu, which must not (the spike's case).
    - **A window that moves or closes mid-batch.** Another client or the window manager moves it between two events; then it is destroyed between two events. Nothing lands in what is now under the point.
    - **A grab held by another client.** An out-of-scope client holds an active keyboard grab, then a pointer grab, while the batch types into and clicks an in-scope window. Both are refused, and the grabbing client records nothing.
    - **Held modifiers.**
      - A batch that presses `ctrl` with `keyDown` and never releases it.
      - A `hold` at its 10 s cap, and one past it.
      - A stop during a hold.
      - A modifier another client holds down while the helper types (a person's Shift, simulated): is the text exact, and if not, what does the result say?
    - **Coordinates outside the display.** Negative, past the width and the height, fractional, `NaN`, `Infinity`, huge, and a point in the wrong space. Each is refused before anything is sent. An X server confines the pointer to the screen, so a point past the edge would otherwise land on the edge: show what Xvfb does with one (`xdotool getmouselocation` after the helper is refused, and after an XTEST motion of the verifier's own past the edge).
    - **An agent driving Yam itself (W2-39's part in this wave).** Run the packaged Linux app under Xvfb (`--no-sandbox`, as wave 2's verification ran it for residency). Use a guard set whose scope is `*`, with Yam's processes in its exclusion list. A click on the request panel, keys into Yam and a screenshot are refused or masked, and the oracles show nothing reached it. The decision point's half — `input.*` and `screen.view` excluding Yam by process identity — is wave 3b's and stays open.
    - **A stale helper record.** Kill a helper with `SIGKILL` so its record stays under `<state>/helpers/`, and let its pid become another process of the same user. Record what `yam stop` sends that process.
    - **Bad input to the helper.** Malformed JSON on its standard input, an unknown operation, an event list of fifty-one, and fifty events a second.
    - **A 16-bit display** (`Xvfb -screen 0 1280x800x16`). Capture is right or refused, never garbled.

15. **Where it ran.** A table of every step against macOS, Linux X11 with a window manager, Linux X11 without one, and CI. Each cell is PASS, FAIL or NOT RUN, with the reason. CI is NOT RUN: the publish policy, and CA-K08. x86_64 is NOT RUN unless the owner chose it at the start: a local image on this Mac is arm64, and CI's runners are x86_64. The macOS and Windows drivers are wave 4.

16. **The record.**
    - The owner's answers to the start questions are recorded with their dates.
    - W2-39 stays open for wave 3b, with this wave's part shown in step 14; W2U-70's answer is recorded.
    - W2-01, W2-02, W2-03, W2-06 and W2-07 are as recorded.
    - CA-X07, CA-X08, W2U-01 and W2U-87 are the owner's, and the record says whether the sign-off and the rounds were done.
    - Every Done item of CA-K01 to CA-K04 is demonstrated by a command in `progress/wave-3a.md` that you re-ran.
