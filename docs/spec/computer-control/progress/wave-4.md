# Wave 4 — progress record

The evidence the [wave 4 prompt](../wave-4-implementation.md) asks for, in [wave 3b's](wave-3b.md) format: per task, its status and commit, the commands that demonstrate each Done item, what they showed, how "shown failing" was done, deviations and known gaps, and the owner's answers.

**Where it was done.** This Mac: an Apple M3 Ultra (Mac15,14; 28 cores, 96 GB), macOS 26.6.2, Node 22 through mise, pnpm 10.30.2. Each measurement says its own load. Every live X11 run was in Docker under colima (aarch64) in the image `yam-v3b-x11` (id `94576e47c33e`, wave 3b's verification's X11 image) — **arm64; GitHub's runners are x86_64, and nothing here ran on x86_64**. Branch `computer-control-wave-4`, cut from `computer-experiment` at `308966a2` on 2026-10-18. Local only: nothing pushed, merged, tagged or published.

**Every live X11 run** used Xvfb `:99` at **1280×800×24** and, for the scaled cases, `:98` at **2560×1600×24** (both `-listen tcp -ac`), with **openbox** (its `_NET_SUPPORTING_WM_CHECK` set) and with **no window manager** (unset), started and ended by pid in a container of its own (`run-suite.sh`, copied from wave 3b's verification). The records — the suite's TSV reports and consoles, each with the container's `/proc/loadavg` at its start and end — are in `.local/reports/2026-10-18-computer-control-wave-4/`.

## The owner's answers

| Question | Recommended | Answer (date) |
|---|---|---|
| The virtual machine tool for the macOS guest | Lume, installed with no background service and its telemetry off | **Lume, install it** (2026-10-18) |
| The packaged-app suite on this Mac, and retaking the committed screenshots once at the end with the display unlocked | Yes to both | **Yes to both** (2026-10-18) |
| The guest's OS permissions (Accessibility, Screen Recording, Input Monitoring) | The owner grants them in the guest when it is ready | **Ping me when ready** (2026-10-18) |

Recorded before this session and not asked again: macOS first and Windows later, CA-D03 waiting for a Windows machine or CI (2026-10-17); every injecting macOS check in a virtual machine (2026-10-17); W3B-07, a button held across calls, bounded (2026-10-17); D9, JXA now and Swift later (2026-10-18); the W3B decisions in the tracker's "Wave 4 start owner answers".

## The wave 4 tasks

### CA-K11 — a button held across calls, bounded (W3B-07)

**Status.** Done — the commit "CA-K11: a button held across calls, bounded (W3B-07)" on `computer-control-wave-4`. Closes W3B-07 and W3B-68's residual.

**What changed.** A batch that ends with a button its own `down` pressed, and nothing refused, keeps that button down for the next call; every key and every other button is let go as before (design §12.1, CC-05, `DisplayDriver`'s contract, all amended in the same commit). The broker always asks for it (`hold: { idleMs: 10 000 }` on every batch a display session runs); the result says `held: { button, letGoAfterMs }`, and `DisplayDriver.held()` names the button with where it went down.

- **While it is down** a call may only move, wait, take a screenshot or let go: anything else is refused `BUTTON_HELD`, and lets go of it (the helper's `run_batch`; the fake's `heldRule`). An `up` with its button not down is refused `NOT_HELD` and sends nothing.
- **Every bound lets go where it went down** — back to the origin, Escape first where the keys reach an application in scope, then the release there, as a refused drag does (`let_go_of_drag`): after 10 s with no call, on a stop, on any refusal of the owner's call, before a person is asked about a call, and when the agent's connection ends.
- **Kept twice.** By the helper, which counts its own requests (`LAST_REQUEST`) and reads the stop file in its idle loop, so it holds while the broker's loop is blocked; and by the broker (`DisplaySurface`'s clock, a second behind, re-armed by every call on the session), so it holds while the helper has stopped answering: its `release()` is the next word the helper gets, the watchdog ends a hung one, and the replacement lets go.
- **The broker's side.** `buttonHeldByAnother` (dispatcher): another session's mutation on that display is refused `CONTROL_BUSY`, naming the holder. `letGoOnRefusal` (server's `recordOperation`, which every answer passes): a call of the session's owner that did not succeed lets go — the decision point, the gate, the ownership check, a stale frame; another caller's refusal does not. `letGoBeforeAsking` (access point, both places a request is made).
- **MCP.** `computer_left_mouse_down` says the button stays down into the next calls, what may come, and the bounds; `computer_left_mouse_up` says it lets go after it; an answer that leaves the button down says so in words. docs/mcp.md and the CHANGELOG say the same.
- **W3B-68's residual.** A replacement let go where the pointer was, so a helper hung mid-drag still dropped. The helper now says where each button went down (`{"d": "b1", "o": [x, y]}`) before it presses it; the mirror keeps it, the pressed note on disk carries it (`drags`), and the release-only replacement and whoever lets go of a note (`release_noted`) move back there before each release.

**Done items.**

- `DRIVER_CASES` gains six cases, each with its broken fake (`test/broken-drivers.ts`): `hold-across-calls` (`KeepsNothing`), `hold-idle` (`HoldsForever`), `hold-refusal` (`AnythingWhileHeld`), `hold-stop` (`KeepsHeldOnStop`), `hold-disconnect` (`KeepsHeldOnDisconnect`), `hold-not-held` (`UpAnywhere`); and `DropsWhereItIs`, which lets go in place, in `CAUGHT`. The matrix (`conformance-fake.test.ts`): each fails its own case and no other; `DropsWhereItIs` fails `hold-idle`, `hold-refusal`, `hold-stop` and `hold-disconnect`. A case standing on a held button skips, naming `hold-across-calls`, on a driver that keeps none, so one rule broken fails one case.
- On Xvfb, with openbox and without: at `8a56edf1` (`x11-k11b/`), all six cases pass with openbox (container load at the start 1.81 1.43 1.11) and with none (1.09 1.16 1.06): `hold-across-calls` 405/394 ms, `hold-idle` 994/994 ms, `hold-refusal` 452/457, `hold-stop` 307/288, `hold-disconnect` 294/298, `hold-not-held` 215/203 (openbox/none). The X11 driver's files: 124 passed and 1 skipped (readiness, as in wave 3b) of 125, both modes.
- Through MCP (`packages/mcp/test/x11-computer.test.ts`, "a drag across calls"): an unmodified SDK client builds the drag from `computer_left_mouse_down`, two `computer_mouse_move` and `computer_left_mouse_up`, and dnd-client.py's target logs one drop; the idle time, a `computer_type` while it is down, a stop as `yam stop` writes and signals one, and the client going away each let go with nothing dropped and nothing down by `xinput query-state`; another agent's click is refused `CONTROL_BUSY` while it is down. 11 of 11 in both modes at `8a56edf1`: the idle let-go 10 106 ms after the last call with openbox (load 1.18 1.18 1.07), 10 160 ms with none (0.94 0.97 1.00); the disconnect 12 / 9 ms; the stop 13 / 10 ms.
- On the oracle page in a headed Chromium (`test/x11/drop.test.ts`, "a drag held across calls"): the drag in calls of its own records a trusted drop at the drop zone; the idle time, a refused click, a stop between calls, the owner going away and a helper hung between calls each end the drag at its origin with no drop and nothing down, Escape before the release where the helper is there to press it. And "its helper hung (SIGSTOP)" mid-drag in one batch: no drop, the drag ended at its origin (W3B-68's residual). the across-calls drag records `drop` on `dst` in both modes; the idle case lets go 1 510 ms (openbox, load 1.04 1.29 1.08) and 1 495 ms (none, 0.65 1.04 1.03) after a call with `idleMs` 1 500; refused, stopped, closed and hung between calls each record `dragstart`, `dragenter`, `dragend` on `src` at the origin and no drop; the helper hung mid-drag in one batch, the same (its batch answers `DRIVER_FAILED`, "said nothing for 2000 ms and was ended").
- Units: `packages/adapter-display/test/surface.test.ts` (4: the result's `held`, the broker's `letGo` at the origin, the broker's own clock and its re-arming, a lone `up`); `packages/surface-control/test/display-decided.test.ts` (2: `CONTROL_BUSY` naming the holder until it lets go, another agent's refusal not letting go; let go before asking and on a refusal); `packages/mcp/test/profiles.test.ts` (W3B-57's test, now the descriptions say the button stays down and the bounds, over stdio and HTTP, and docs/mcp.md's row).

**Shown failing** (`.local/reports/2026-10-18-computer-control-wave-4/k11-shown-failing/`): `buttonHeldByAnother` taken out — the CONTROL_BUSY test fails (`busy.log`); `letGoBeforeAsking` in `decideBatch` taken out — the asking test fails (`asking.log`); `letGoOnRefusal` taken out — the same test fails at the refusal (`refusal.log`); the broker's clock letting go of nothing, and a call not re-arming it — the clock test fails each time (`broker-clock.log`, `broker-touch.log`). The broken fakes are the driver's rules taken out one at a time. On Xvfb (openbox; the helper changed in the container only, built, run, and the tree copied back): the helper's idle bound taken out (`elif time.time() - LAST_REQUEST[0] >= HOLD["idle"]:` → `elif False:`) — `hold-idle` on X11 and the page's idle case fail, and nothing else (`x11-idle.log`, 2 of 71); the refusal while it is down taken out (`if still and kind not in ("move", "up", "wait"):` → `if False:`) — `hold-refusal` and the page's refused click fail, and nothing else (`x11-refusal.log`, 2 of 71). The fault suite's own mutations of the release at the batch's end and on a refusal now find the line the hold changed (`release_all(keep)`), and fail as before.

**Found by the first X11 run** (`x11-k11a/`, at the WIP commit; 3 failed in the driver's files and 6 of 11 over MCP, both modes), and fixed before the commit:

- The MCP test's halfway step was in the gap between the two windows — the root, where a move is refused `OUT_OF_SCOPE`, and the refusal let go as it should. The step is now inside the source window, and every step's answer is checked.
- The stop case took back the person's grants for a while (design §8 step 4, W2U-06), so the case after it was asked for `screen.view`. It is the file's last.
- The idle case read `held()` before the helper's `let-go` line arrived (the server shows nothing down a moment earlier); it waits up to a second for it, as `letGoAtOrigin` in the conformance suite now does.
- `release()` to a helper hung between calls answers `HelperGone` once the watchdog ends it; the surface's `letGo` takes that as let go, since the replacement lets go. The case accepts either answer.
- The fault suite's two mutations of the release at a batch's end looked for the line the hold changed.

**Deviations and known gaps.** arm64 only, as above. The broker's clock is 11 s, a second behind the helper's, so the helper's is the one seen on X11; a macOS or Windows helper must keep its own (CA-D02's contract). The owner's folder (`owner-yam-folder-k11-after-units.txt`) had changed since wave 3b's verification by the owner's own use of the packaged app (its broker since 16:34, its audit entries by "You (Yam)"), not by this session's tests, which each use a state directory of their own; that listing is wave 4's baseline.

**The gate at `51c49614`** (`gate-51c49614/`, `gate.sh` as wave 3b's verification ran it): every step exited 0 — install 4 s, browsers 1 s, build 22 s, typecheck 15 s, test 536 s (apps/desktop 440 passed and 1 skipped; tools/repo-checks 1401 passed), lint 8 s, docs 2 s, licenses 1 s, clients 0 s, status clean; load 3.16 2.72 4.54 at the start, 3.98 6.07 5.68 after the tests.

#### CA-K11's review: W4-01 to W4-06

W4-01 to W4-05 were fixed one commit each (`4e4e445e`, `4b30973a`, `0639a4ca`, `d0ac73bb`, `eb6429a8`) and merged at `69627b38`. W4-06's first fix (`c4fe453b`, only input restarts the idle time) was reverted (`b3f30b34`): it let a holder that only looked lose its drag. Its fix is `a285fa0c`: the helpers restart the idle time only on a `touch` control line and at the end of a batch, the surface's `ready()` no longer restarts it, and the broker sends the touch (`touchHeld`) for a call of the holder's own that succeeded. A person or another agent reading the session does not keep the button down.

**Shown failing on Xvfb** (`x11-w4a/old77-openbox/`): `77ef30d1`'s `x11-helper.ts` put into a clean tree of `a285fa0c` and built in the container, then `test/x11/drop.test.ts -t "a drag held across calls"` with openbox (start load 2.99 0.76 0.25, end 2.38 0.85 0.30). It failed 4 of 10 cases, the review's four:

- W4-03: "held, moved by another client, then idle: the page received no drop". The page received a drop.
- W4-04: "held then a batch without hold". A drop again.
- W4-05: two buttons down, and `held()` still named the left one.
- W4-06: "let go though read meanwhile": the reads kept it down.

The six earlier cases passed. W4-06 was also shown failing in units before its fix (`w4-06/surface-before.txt`, `w4-06/broker-before.txt`).

**At `a285fa0c`, unchanged** (`x11-w4a/openbox`, `x11-w4a/none`): the X11 driver's files passed 128 and skipped 1 (readiness, as before) of 129, and MCP passed 11 of 11, in both modes. Container load: openbox 2.38 0.85 0.30 → 0.94 0.81 0.41; none 0.94 0.81 0.41 → 1.11 0.84 0.49. This Mac's load: 3.37 3.82 4.56 at the start, 4.03 3.75 4.15 at the end.

### CA-D01 — the macOS helper spike

**Status.** Done — the commit "CA-D01: the macOS helper spike, measured in a macOS 26 guest" on `computer-control-wave-4`. The record is [spikes/macos-helper.md](../spikes/macos-helper.md); D9 is written into design §19 (*JXA now, a signed Swift helper later*, the owner, 2026-10-18), and §13.3 names what the driver absorbs.

**Where.** A Lume 0.6.1 guest on this Mac: macOS 26.6.2 (25G83), 8 virtual CPUs, 16 GiB, one display 2560×1600 at scale 2.0, NAT. The owner granted Terminal (Accessibility, Screen Recording), SpikeOracle (Input Monitoring) and Yam Test (Accessibility, Screen Recording) in the guest's window, and later answered macOS 26's capture prompt for Terminal there. That machine is the base `yam-w4-granted`; every run started from a fresh copy (`guest/restore.sh`, which keeps the base's machine identifier). Nothing was injected on this Mac, and no part of the owner's home or of a checkout was shared into the guest.

**Done items.**

- Every §13.3 question has a measured answer for both candidates, in the spike's table: Unicode posting (JXA only through a rebinding), `CGEventPostToPid` to Safari, Chromium, Electron and Terminal, the cost of one event (post 0.40 ms JXA / 0.02 ms Swift; arrival 15.8 / 44.4 ms median), the TCC service per call, what capture triggers (the *private window picker* prompt, for both), AX hit-testing (0.40 / 0.18 ms median), and the stamp kept to the window and the session tap (100/100 each). Run 11 (`guest/out/run11/`), at guest load 12.50 3.62 1.35 (JXA) and 6.71 3.48 1.44 (Swift).
- How a grant survives a rebuild: measured for an ad hoc rebuild (lost: `CGPreflightListenEventAccess` false for the rebuilt oracle, true for the first build), and the responsible process shown to carry the grant for both helpers; a Developer ID update argued from the designated requirement, not measured.
- What shipping a signed binary costs, and the npm-only install: in the spike, against docs/project/signing.md.
- What could differ on a real Mac: the spike's *What it does not show* — NOT RUN, wave 5.

**Found by the runs that measured nothing** (runs 1–10, `guest/out/run2`…`run9`, `run10` Swift alone): the JXA bridge's silent failures (the Unicode setter, missing preflight bindings, `usleep`, `NSUInteger` as a string — the helper spun at end of input, stale `NSWorkspace`); System Settings and then Setup Assistant in front of the oracle; Lume's stale `LastSeenBuddyBuildVersion` and `lume clone`'s new machine identifier, each reopening Setup Assistant; the capture prompt eating the frontmost keys; text split inside a surrogate pair. Each is in the spike's *What it found*, with what CA-D02 does about it.

**Deviations and known gaps.**

- **Input Monitoring.** Terminal reports Input Monitoring in every run (`CGPreflightListenEventAccess` true, `IOHIDCheckAccess` 0) though it is not in the guest's Input Monitoring list: TCC answers it `authValue=2, authReason=4`, granted by the system (the owner checked the list on 2026-10-19: only SpikeOracle and Yam Test). So whether the stop chord can be registered without Input Monitoring is answered from the TCC log (the active tap checks `PostEvent`), not measured. It is CC-16's, P1; CA-D04 (a person's hand wins) measures it with Yam Test, the responsible process that matters, its Input Monitoring switched off and on.
- **TextEdit.** `CGEventPostToPid` to TextEdit is not shown either way (the AX readback threw, and its autosaved file did not show the background text in time).
- **The capture prompt.** Answered once and seen gone for one run; how often macOS 26 asks again is wave 5's.
- **The owner's folder.** Not touched: nothing here started a broker or an app on this Mac.

### CA-D02 — the macOS driver (JXA)

**Status.** Done in the guest: 114 of 114 at `18cbeb80` (`guest-bench9/`), and 115 of 115 at `aa9f9db2` (bench 12, guest load 3.75 at the start). Benches 10 and 11, started at guest load 17–19, each lost one event (W4-14, open). Scenario 8 and the brief's items 7 and 8 are below. The commits:

- `76eb20da` "A macOS driver on a JXA helper, over X11's protocol (CA-D02)".
- `076d5272`: the broker names applications as macOS does, and runs only under Yam.
- `b230d04d`: the whole screen is offered on macOS, and Session says why it is not ready there.
- `5fb50505`: the conformance suite's macOS bench, for a guest.
- `e300f312`: the support matrix's macOS row comes from the guest's console.
- The fixes the guest's benches found, listed with the table below.

**What changed.**
- **The helper.** The helper owner moved out of `x11.ts` into `helper-process.ts`, which both drivers share. `MacDriver` runs `/usr/bin/osascript` with an environment of its own. It uses X11's line protocol, watchdog, pressed notes, release-only replacement and held button.
- **Units and captures.** Display units are points, and a capture is brought to points. A window over the whole display that paints only part of it (the Dock's) hides only what it paints.
- **The spike's findings.** The helper carries CA-D01's findings: the rebound Unicode setter, the bound preflights and `usleep`, unsigned values through `Number()`, focus from Accessibility, text one grapheme cluster per event, and keys posted to the focused pid.
- **Applications.** On macOS, an application is matched by bundle identifier, executable or process name. Terminal and the other shells stay sensitive. SecurityAgent, coreautha, the notification centre and loginwindow are never driven.
- **Under Yam only.** Input and a screenshot are refused with kind `os` until the broker runs under Yam, because macOS gives a broker a terminal started the terminal's permissions.
- **The bench.** A Swift oracle runs as the bench's two applications and a windowless person. Every `DRIVER_CASE` runs against the JXA driver only in a macOS guest (`YAM_MACOS_LIVE=1` and `kern.hv_vmm_present` 1). Seven cases macOS cannot arrange skip, each with its reason.

**Where.** This is CA-D01's guest: Lume, macOS 26.6.2 (25G83). Each bench's `steps.txt` reads 8 CPUs and 17179869184 bytes (16 GiB). The machine was created with `display=2560x1600` (`guest-create2.log`), and a whole frame held 1 024 000 points, 1280×800.

`guest-bench.sh <sha> yam-w4-run3 <label>` runs a bench:
- It makes a clean clone of the commit and a fresh copy of `yam-w4-signed`.
- The suite runs as Yam Test's descendant, so Yam Test holds the grants.
- The oracle is compiled on this Mac and runs only in the guest.
- The VM is stopped at the end.

Each bench runs `npx vitest run` over `test/macos/*` and the macOS unit files with `YAM_MACOS_LIVE=1 YAM_MACOS_GUEST=1` (its `run.sh`). Nothing was injected on this Mac.

**The benches** (`guest-benchN/steps.txt` and `macos-console.txt`; load is `vm.loadavg`, the guest's around vitest, this Mac's at the bench's start and end):

| Bench | Head | Files | Tests | What failed | Fixed by | Guest load | This Mac |
|---|---|---|---|---|---|---|---|
| 3 | `10e63a6f` | 5 | 89 of 94 | `buttons` and `drag`: a click and a drag on the in-scope window refused `OUT_OF_SCOPE`. `border-mask` and `shape-mask`: the in-scope window showed 0 pixels. The windows case: the move was refused `NOT_TAKEN` | `5c11d3bb` (the AXValue cast) for the move; the masks and the refusals in later rows | 18.84 → 12.98 | 2.37 → 5.40 |
| 4 | `fb59cf6a` | 5 | 90 of 94 | `move` refused `OUT_OF_SCOPE`. Both masks again, the failure now listing the table, the Dock bottom-most at 1280x800 with a 22-part shape. The windows case: move sent, resize `NOT_TAKEN` ("Accessibility does not show that window") | `b6489e4f` (the table bottom first), `eb661604` (an AX window by its id, and one just moved) | 17.85 → 10.31 | 3.29 → 6.33 |
| 5 | `eb661604` | 5 | 93 of 95 | `shape-mask`: 25 600 pixels of the other application's window through the hole. The windows case read back 402 wide on its way to 500 | `acc93c4a`, `791c3b68` | 19.52 → 11.09 | 3.08 → 8.30 |
| 6 | `791c3b68` | 5 | 94 of 95 | `multi-click` refused `OUT_OF_SCOPE` | `9df726e2` (a click on a window in scope taken for the one under it) | 17.59 → 11.23 | 4.15 → 6.05 |
| 7 | `7b971ff3` | 5 | 94 of 95 | `release-on-refusal`: its first key was refused, "No application window has the keyboard", just after the oracle came forward | `92445a98` (AX focus answered no value a moment after an application came forward) | 16.69 → 11.25 | 3.43 → 7.00 |
| 8 | `9cf96375` | 8 | 111 of 112 | CA-D04's typing batch stopped by a person's hand answered `typed` 0 (W4-09) | `18cbeb80` | 24.32 → 13.04 | 4.07 → 5.38 |
| 9 | `18cbeb80` | 9 | **114 of 114** | — | — | 19.86 → 10.72 | 3.12 → 5.23 |
| 10 | `237b193b` | 10 | 114 of 115 | `scroll`: three notches up arrived as two wheel events, `[4,4]` (W4-14); bench 9 passed it | — | 19.23 → 11.00 | 2.04 → 5.27 |
| 11 | `aa9f9db2` | 11 | 114 of 115 | `move`: the window's last motion was at (402,352), not the (317,227) it was sent to (W4-14); `scroll` passed | — | 16.60 → 8.29 | 2.86 → 5.40 |
| 12 | `aa9f9db2` | 12 | **115 of 115** | — (the bench waited about 120 s for the guest's load to fall after its build) | — | 3.75 → 3.40 | 2.93 → 3.73 |

The guest's load figures are the first number of each triple. The full triples are in `steps.txt`; bench 9's were 19.86 6.88 2.64 before and 10.72 6.27 2.63 after.

**Done items** (bench 9, `macos-report.tsv`):
- **The conformance suite on macOS.** `test/macos/conformance.test.ts` ran its 53 cases. 46 passed, at 391–2203 ms each (`claims` to `border-mask`). The other 7 pass by saying why macOS cannot arrange them: `unattributed`, `grabs`, `unproducible`, `decorations` and `embedded-click`, `-keys` and `-mask`.
- **CA-K11's six hold cases** pass on macOS (`hold-idle` 1142 ms). So do the release cases, the exclusions by executable, name, fingerprint and tree, `sensitive`, `stale`, both masks and both shape cases.
- **The other files** pass too: `driver-macos.test.ts` 19, `macos-focus` 3, `macos-typed` 2, `macos-mark` 4, `macos-physical` 12, `macos-clipboard-window` 18, `test/macos/windows.test.ts` 1 and `test/macos/physical.test.ts` 2.
- **Brief items 7 and 8 in the guest:** below.

#### Items 7 and 8 — exclusions, never stuck and the stop, on macOS

Run at `237b193b` in a fresh copy of `yam-w4-signed`, 06:30–06:56 PDT: guest load 0.3–2.5, host load 2.5–3.8. The broker ran under Yam Test, opened through LaunchServices, and the grants were written into the policy (no person channel, W4-10). The scripts are `guest-i78.sh` and `items78/in/`, and the evidence is in `items78/out/`. Runs from one window, when a harness mistake left a mutation in the guest's build, are kept as `p7-run2-contaminated` and not used. No SecurityAgent or notification prompt was raised or driven.

| Case | Result |
|---|---|
| 7a: a click on Yam Test's window; `connect --app "Yam Test"` and `--app Yam`, with `*` | refused `excluded`. Keys could not be aimed at Yam: Yam Test would not come to the front |
| 7b: `connect --attach` to Yam's renderer port | **succeeded** (W4-17), fixed in `aa9f9db2` |
| 7c: copies at other paths, one renamed `Notes Copy.app` | refused `excluded` |
| 7d: Terminal and Safari with `*` only | refused `grant`, and the audit names them; the agent's sentence names neither (W4-20) |
| 7e: Secure Event Input on (a scratch oracle turns it on) | typing refused `SECURE_INPUT`, "Typed 0 characters first"; turned on part-way, "Typed 4 characters first", and the oracle got exactly 4. Clicks are still allowed |
| 7f: the decision point's and the guard's Yam exclusion taken out | 7a still refused, as `grant` instead of `excluded`: the case does not catch it (W4-19) |
| 8h: the helper hung (SIGSTOP) holding shift, and again button 1 | released at 1897 and 1909 ms (shift) and 2015 and 1977 ms (button 1): the 2 s watchdog |
| 8h: the fault shown | with only the release-only replacement taken out, still released at about 1.95 s, by the next helper's `releaseNoted`; with that taken out too, shift and button 1 stayed down 9.0 s |
| 8h: the broker killed holding button 1 | **not released after 8 s, 3 of 3** (W4-16), fixed in `1b128498` |
| 8h: both killed, then `yam stop` | **nothing released** (W4-16), fixed in `0020f8eb` |
| 8h: both killed, then the next broker | released 836 and 857 ms after it started |
| 8i: `yam stop` under a fifty-event batch with the broker's loop blocked 2.5 s, 10 times | last event 9–46 ms after the trigger, nothing left down, next call `ACCESS_STOPPED` |
| 8i: SIGUSR2 to the broker under the same block, 10 times | **the whole batch ran**, last event 1957–2035 ms after the signal (W4-18); with the loop free it stops at once |

**NOT RUN**:
- The stopped release-only replacement: it lives a few milliseconds, too short for a script to stop it.
- The triggers a person fires: the app's chord and Stop, the Access screen's Stop, the cockpit's `^x` and `yam access watch`'s `^x`.
- Scenario 1 on macOS and W2-03.
- The helper's own chord: no macOS helper chord was found to try.

**Re-run at `aa9f9db2`**, 07:07–07:12 PDT, in a fresh copy of `yam-w4-signed`, still without the Command Line Tools. The evidence is in `items78/out/`; the `237b193b` run's is now in `items78/out-237b193b/`.

| Case | Result | Guest load |
|---|---|---|
| 7b: `connect --attach` to Yam Test's renderer | refused `excluded` | 2.9 |
| 8h: the broker killed holding button 1, 3 runs | pressed before the kill each time; released 36, 23 and 18 ms after it, and the note gone | 13.9, 8.3, 5.4 |
| 8h: both killed, then `yam stop`, 3 runs | released 770, 732 and 789 ms after `yam stop` started, which answered `letGo: ["Shift_L", "button 1"]`; the notes gone | 12.1, 7.4, 5.2 |
| 8h: both killed, then the next broker | released 808 ms after it started | 4.6 |
| 7a and 8i's `yam stop` again | as before: refused `excluded`; the last event 10 ms after the stop | 1.6 |

Host load was 3.7–5.8 throughout. `yam stop` ran with the leg's own state and stop registry, under Yam Test.

#### Scenario 8 — who holds the OS permission (brief item 6)

Run at `04702df7` in `yam-w4-run3`, a fresh copy of `yam-w4-signed`: guest macOS 26.6.2 (25G83), one display at scale 2.0. Guest load 0.8–1.4, host load 3.1–6.9. The scripts are `guest-s8.sh` and `guest-s8/in/`, and each leg's output is in `guest-s8/out/s8-<leg>/` in the wave's report directory. No system prompt was raised or answered.

**No person channel in the guest.** From Terminal, every call only a person may make was refused "Only a person can do this": `access grant`, `access os`, `access adopt-broker` and the Access screen's data. On macOS the broker tells a person's terminal by the developer tools' python3 (`process-table.ts`, W1A-01, failing closed), and the guest has no Command Line Tools. Installing them in the copy was not allowed in this run. So each leg's grants were written into its own policy, as `display-decided.test.ts` writes them, and the doctor ran as `--adapter display` only: the full doctor asks System Events, which could raise an Automation prompt.

| Leg | Holder named | First input | Oracle |
|---|---|---|---|
| Broker started from Terminal | Terminal (doctor's holder row and the refusal) | refused `PERMISSION_REQUIRED`, `kind: "os"`, pointing to `yam access adopt-broker` | nothing, nothing left down |
| Same state, broker killed by pid, Yam Test opened through LaunchServices | "Yam Test … and it is Yam" | runs | the click at (700,500) and `s8`, nothing left down |
| Broker started over SSH | "process 4164" (the sshd session), then "osascript" once that login ended (W4-11) | refused, `kind: "os"` | no click and no key; see the note |
| Yam Test's executable spawned directly (W2-02) | its parent: Terminal from Terminal, osascript or "process 4656" from SSH (W4-12) | refused, `kind: "os"` | nothing |

The SSH leg's first drive logged two pointer motions at (700,500), with `point` and `input` both refused. That is where the previous leg's click left the pointer, and the fresh oracle window `[400,300,600,400]` opened under it. macOS reports a window appearing under a pointer that has not moved. Every later drive put its window elsewhere and logged nothing, and none logged a button or a key. The agent's own summary said this oracle log was empty; the record above is read from `drive-1.json`.

**NOT RUN**, for want of a person in the guest:
- `yam access os` and the Access screen naming the holder, in any leg.
- `adopt-broker` as a person: the broker was moved by killing it and opening the app.
- W2-01 and W3B-01 row for row (only the doctor's display rows were read).
- W2-03, which needs the owner to answer macOS's own ask.

**Words found wrong** (W4-13):
- On macOS, `display/reachable`'s fix speaks of X11 and Xvfb.
- `access os`'s refusal says "it changes what agents may do", though it only reads.
- `display/capture-confirmed` says "Yam" while Terminal holds the permission.

**Shown failing.** Each fix in the table was shown by the bench before it failing and the one after passing. `5c11d3bb`'s test runs the helper's own code under JXA and fails without the cast (its commit). `18cbeb80`'s `test/macos-typed.test.ts` was shown failing without it (the tracker's W4-09). No mutation of the driver was run in the guest.

**Deviations and known gaps.**
- **`OUT_OF_SCOPE` refusals.** A click, drag or move on the in-scope window was refused `OUT_OF_SCOPE` in a different case each time: `buttons` and `drag` at bench 3, `move` at bench 4, `multi-click` at bench 6. After `9df726e2` it was seen in none of benches 7–9. That is three runs, not a rate.
- **The support matrix.** `display.json` and `docs/reference/generated/support-matrix.md` are regenerated in this tree from three consoles. macOS is validated from bench 12 at `aa9f9db2`: 115 of 115 in a virtual machine, not a physical Mac. The row names benches 10 and 11, each started at a guest load of 17–19, which lost one event each (W4-14). linux (X11) is validated from CI's display-conformance-x11 steps at `aa9f9db2`, on arm64 colima (below). Wayland and Windows stay not available.
- **Where it ran.** One display, a virtual machine at scale 2.0 and an arm64 guest. A real Mac is wave 5's, as in CA-D01. Two displays are CA-D07's.
- **NOT RUN:** Windows (CA-D03, waiting for a Windows machine or CI).

### CA-D04 — a person's hand

**Status.** Done with a stand-in for the hand, on Xvfb and in the guest. The commits:

- `8623433d`: the contract's `watchPhysical`, and X11.
- `22043aa5`: macOS.
- `9cf96375`: the surface, the broker and the views.
- `18cbeb80`: W4-09.

A real person's input is **NOT RUN** anywhere (below).

**What changed.**
- **The contract.** `watchPhysical` says whether a person's input can be told apart here, and gives each physical event by kind only.
- **On X11.** The helper selects XInput 2 raw key, button and motion events on the root. One from a device other than XTEST is a person's. Xvfb answers that it is not watching, and says why.
- **On macOS.** With Input Monitoring, which is read with its preflight and never requested, a global AppKit monitor listens. An event without Yam's stamp in `kCGEventSourceUserData` is a person's.
- **The helpers.** Both helpers stop a batch at a person's event and let go of everything. They refuse a batch within 3 s of the last event, with `CONTROL_BUSY`, and let go of a button held across calls. `physicalForTest` stands in for one event without injecting anything, and exists only when the driver is made with `testPhysical` (`YAM_TEST_PHYSICAL=1`).
- **The surface.** Within the grace period, the surface refuses before the helper is asked, with next `wait-for-release` and when the pause ends.
- **The broker and the views.** The broker relays `display.person`. The chip, Access, the cockpit and `yam access watch` show "Paused: someone is using this computer" or "Not detectable here".

**Done items.**
- **The X11 units.** `test/x11-physical.test.ts` has 16 tests: the helper's section under a libX11 stand-in, the driver against a fake helper, and the program's wrapper (`agents/ca-d04-x11.md`).
- **Live on Xvfb** (`x11-d04/`, at `9cf96375`: `x11-one.sh 9cf96375 d04 test/x11/physical.test.ts test/x11-physical.test.ts`). Both modes passed 20 of 20. `test/x11/physical.test.ts` has 4 cases:
  - Xvfb is not detectable, and the answer says why.
  - There is no stand-in unless the helper was started for it.
  - A batch is stopped within 100 ms of the stand-in key (the bound the case holds; the milliseconds are not written to the report). Everything is let go, at most 4 key presses arrive, a batch 1 s later is refused, and one about 3.2 s later runs.
  - A button held across calls is let go at its origin at a person's motion.

  Container load: openbox 2.94 2.02 1.49 → 3.26 2.10 1.52; none 3.00 2.06 1.52 → 2.84 2.04 1.51. This Mac: 3.26 3.99 4.13 → 4.15 4.15 4.18.
- **The macOS units.** `test/macos-physical.test.ts` has 12 tests: the helper's program under a stand-in for the bridge (`agents/ca-d04-macos.md`).
- **In the guest** (bench 9, the `physical` lines):
  - `watchPhysical` answered `{"watching":true}` with Input Monitoring true. Yam Test, whose descendant the bench runs as, holds Input Monitoring (CA-D01).
  - A move, a click and `type` of 3 into the oracle were not heard as a person's (`heard []`).
  - The stand-in key stopped a long typing batch: `CONTROL_BUSY`, with `typed` 14 and the next key `not-run`. Nothing was left down (`{"keys":[],"buttons":[]}`).
  - A batch within 3 s was refused, and one after it ran (`typed` 1).
- **The surface, broker and views** (`agents/ca-d04-surface.md`): `surface-person.test.ts` 6, `access-person.test.ts` 4, `display-person.test.ts` 1, `access-state.test.tsx` +2 and `access-watch-person.test.ts` 1, the last a PTY watch against a fake copy.

**Shown failing.** By mutation, each restored and diff- or cmp-checked:
- **X11:** M1–M8 in `agents/ca-d04-x11.md`, including the XTEST check, the throttle, the gate on the stand-in and the wrapper.
- **macOS:** ten in `agents/ca-d04-macos.md`: the stamp ignored, the grace term, the checkpoint's line, the preflight bypassed, and others.
- **The surface, broker and app:** M1–M6, S1–S2, B1–B2 and D1 in `agents/ca-d04-surface.md`.
- **In the guest:** bench 8 (`9cf96375`) failed the typing case (`expected 0 to be greater than 0`, W4-09), and bench 9 passed it.

**Known gaps.**
- **NOT RUN: a real person's hand.** On X11 it needs an Xorg reading a uinput device, which is a privileged X server. On macOS it needs the owner at the guest's keyboard and mouse. The owner's yes for either was not given.
- **What the stand-in leaves unshown.** The stand-in injects nothing. So a real raw XInput event reaching the helper is not shown, and neither is a global monitor delivering a real HID event inside `osascript`. The guest's `heard []` shows Yam's own events are not taken for a person's. It would pass the same way if the monitor delivered nothing (`agents/ca-d04-macos.md`, *Unverified*).
- **The rest.** A pause writes no audit entry, so the views show it only live. MCP is unchanged, since the refusal already carries next and details. **NOT RUN:** Windows.

### CA-D05 — the overlay

**Status.** Done on X11 with a compositor. The commits:

- `44b99b19`: the app's mark names the agent and the stop chord.
- `e20f1b2d`: the mark is not in the macOS window table.
- `bbdc64ea`: the mark is up as input starts, from `input.starting`.
- `80db5003`: on X11 with a compositor, the mark is up and in no screenshot.
- `b15a4590`: a macOS overlay's shape made every capture look changed.

The macOS pixels are not yet shown (below).

**What changed.**
- **On X11.** The app shows the mark when the compositing-manager selection has an owner.
- **How the helper knows it.** By its owner's executable, its title and an input shape of at most a pixel. Only where a compositor runs does the helper leave it out of the window table.
- **For a capture.** The helper sets the mark's opacity to 0, and confirms from the pixels that it is gone before and inside the grab. A frame it cannot clear is refused.
- **Without a compositor.** No mark, and the words say why.
- **On macOS.** Only a window of the Yam app the helper answers to, by pid and with sharing state none, is left out. Another program's window that asks the same is listed and masked.

**Done items.**
- **Live on Xvfb** (`x11-d05/`, at `80db5003`, with `xcompmgr` added to the image for this run, `apt.txt`). Both modes passed 5 files and 61 of 61. The other four files are `borders-children-shapes`, `canaries`, `guard` and `conformance-x11` (53). In `test/x11/overlay.test.ts`:
  - The stand-in mark is a copy of python3 named `Yam`. It is absent from the frame's pixels, with the application under it whole, and back on the screen after.
  - A plain-python3 look-alike is listed and masked.
  - Without the compositor, the driver says why in words. The stand-in is listed and masked: the in-app pixels are the baseline less 300×200.

  Container load: openbox 1.62 0.64 0.83 → 1.08 0.73 0.85; none 1.08 0.73 0.85 → 1.10 0.81 0.86. This Mac: 7.68 5.75 4.84 → 3.09 4.94 4.73.
- **macOS:** `test/macos-mark.test.ts`, 4 passed in bench 9.

**Shown failing.** Sixteen breaks were applied one at a time, each file restored and sha256-checked (`agents/ca-d05-x11.md`). Each failed its intended test. Among them: the input shape ignored, any owner accepted, the 1 px bound, hiding on the client and not the frame, the in-grab check, and the driver dropping the `why`.

**Open.**
- Whether Electron's `setIgnoreMouseEvents(true)` leaves a 1×1 input shape is not confirmed. If it is 1×1 at (0, 0), a click there lands on the mark and is refused as Yam's.
- A helper killed mid-capture leaves the mark at opacity 0 until the app makes it again.
- The macOS mark kept out of the pixels in the guest is not yet shown.
- Electron on Wayland with the helper on XWayland is not covered.
- A reparenting window manager's frame is wave 5's real desktop.

### CA-D06 — the clipboard, windows and points

**Status.** Done on X11 and in the guest. **NOT RUN on Windows.** The commits:

- `b85f7585`: the three operations in the contract, with `clipboard.read`, `clipboard.write`, `window.manage` and `screen.view` for a point.
- `9bf1d4f0`: the fake, X11 and macOS drivers. Each change is read back, and one that did not take is refused `NOT_TAKEN`.
- `2c009345`: the broker's switches, stop and audit, `yam surface clipboard|window|point`, MCP and the service.
- `67311096`: the live macOS windows case.

And the fixes:

- `3d94011e`: an X11 window was sent as the request's own number.
- `5c11d3bb`: the macOS AXValue cast.
- `eb661604`: an AX window by its id.
- `791c3b68`: a resize read back at rest.

**Done items.**
- **On Xvfb.** These are the runs whose consoles hold `clipboard-window`:

| Run | Head | Files | openbox | none |
|---|---|---|---|---|
| `x11-d06/` | `57c3994a` | `clipboard-window`, `monitors` | 5 failed, 5 passed, 8 skipped of 18 | 7 failed, 5 passed, 6 skipped of 18 |
| `x11-d06b/` | `3d94011e` | `clipboard-window` | 8 passed, 8 skipped of 16 | 10 passed, 6 skipped of 16 |
| `x11-d06c/` | `07207fd6` | `clipboard-window`, `mask`, `borders-children-shapes` | **33 passed, 5 skipped of 38** | **35 passed, 3 skipped of 38** |

- **The final run, `x11-d06c/`.** `xclip` 0.13 was added to the image for it. All three clipboard cases ran:
  - Held by the helper after a write, and pasted exactly by another program.
  - Let go when another program copies, whose text is read and named.
  - Nothing pastes once the helper ends.

  The skips are the other mode's windows cases: 5 with no window manager under openbox, and 3 through EWMH under none. The windows cases passed in their own mode: with no window manager, bounds and state read back exactly, minimising refused in words, and a close only through `WM_DELETE_WINDOW`; under openbox, moving, resizing, minimising and closing through EWMH, each read back. In both modes, another application's or an excluded window was refused and nothing moved. Container load: openbox 2.49 1.04 0.66 → 2.16 1.04 0.66; none 2.16 1.04 0.66 → 1.91 1.04 0.67. This Mac: 4.25 4.17 4.81 → 4.17 4.26 4.79.
- **`x11-d06b/`** skipped the clipboard cases, because neither `xclip` nor `xsel` was installed.
- **In the guest** (bench 9):
  - `test/macos-clipboard-window.test.ts` passed 18 of 18, including the live case that writes the real pasteboard and reads the same text back.
  - `test/macos/windows.test.ts` passed: the oracle's window was moved and resized, and read back at `{"x":260,"y":240,"width":500,"height":320}`.
  - Another application's window was refused `OUT_OF_SCOPE` and stayed at 700, 200, 300×200.
  - The conformance suite has no clipboard case.

**Shown failing.**
- `x11-d06/`, before `3d94011e`: every window case failed in both modes, since every window was read as `0x2`.
- Benches 3–5, before `5c11d3bb`, `eb661604` and `791c3b68`: the windows case failed `NOT_TAKEN`, then read back 402 of 500 wide (CA-D02's table).
- `5c11d3bb`'s test fails without the cast.

**Known gaps.**
- **The element at a point.** On X11, these runs show only the answer where the application publishes no accessibility tree. On macOS, it is tested against a fake `osascript` and the helper's own program under a stand-in bridge, not live in the guest.
- **The clipboard on X11** is shown only with `xclip` added to the image for the run.
- **NOT RUN:** Windows.

### CA-D07 — more than one display

**Status.** Done on X11 — `d3d3a8f4` "CA-D07: two displays on X11 are two, each framed and driven by its own origin" and `64770462` (the X11 case's server set up as it must be). **NOT RUN on macOS:** the guest cannot have two displays. Lume 0.6.1 gives a machine one display (`lume set --display WIDTHxHEIGHT`), so negative origins are not shown anywhere. The macOS helper lists every active display (`CGGetActiveDisplayList`, `CGDisplayBounds`); only one has been seen.

**What changed.**
- **The X11 helper lists RandR 1.5 monitors** (`XRRGetMonitors`): the primary first, as `primary`, then the others by their RandR name in lower case, each with its bounds. With fewer than two, the whole screen is one monitor, as before.
- **A capture of one monitor is that monitor's rectangle** (`XGetImage` on its bounds), with its top-left at the monitor's origin, as the capture contract says. `capture.ts` crops and masks relative to that origin.
- **The fake takes a list of monitors**, so the surface's two-display cases run everywhere.

**Which X11 arrangement, and why.** RandR monitors set on one screen (`xrandr --setmonitor`), not Xinerama over two screens. A desktop with two monitors today is one X screen with RandR monitors: the window table, the pointer and XTEST are the screen's. Xvfb can be given monitors at run time without a configuration file. Xvfb with `+xinerama` placed both screens' heads at (0, 0) here. Two things the first run found:
- Xvfb starts its server again when its last client disconnects, and loses the monitors with it, so it runs with `-noreset`.
- A monitor with no output leaves the output's own automatic monitor listed beside it, so the left monitor takes the screen's output (`screen`) and the right one has none.

An X root's origin is never negative, so negative origins are the guest's to show.

**Done items.**
- `packages/adapter-display/test/surface.test.ts`, "two displays (CC-18; CA-D07)", 2 cases on the fake:
  - Both monitors are listed with their bounds. A frame of each, taken by name, has the right pixels: the right one's window colour at (200, 200, 10), the left one's at (10, 200, 10).
  - A frame point of the right display lands at its origin plus the point: (1320, 30).
  - A frame point off the display its frame shows is refused, and so is a display point named `right` at (100, 100) beyond its edge.
- On Xvfb (`x11-d07/`, at `64770462`: `x11-one.sh 64770462 d07 test/x11/monitors.test.ts`), with openbox and with none: 2 of 2 passed in each mode. The monitors were `yam-left` 1280×800+0+0 on `screen` and `yam-right` 1024×768+1280+0, on one Xvfb screen of 2304×800×24.
  - Both are listed: `primary` (yam-left) and `yam-right`, each with its bounds and scale 1.
  - Each frame names its display, origin and size.
  - Three frame points on each land on a window of the oracle client there, all six within 1 px, read from the client's own button-press records.
  - Below the right display's bottom edge (768) is still the left one's screen (800 tall). A point there, from the right one's frame, is refused, and so is a display point of `yam-right` past its width. Nothing reaches the window under both.
  - Container load: openbox 1.48 0.91 0.60 → 1.52 0.92 0.61; none 1.52 0.92 0.61 → 1.48 0.93 0.61. This Mac: 3.28 3.93 4.16 → 5.16 4.39 4.32.
- A frame's time on two monitors (W3A-90, below): `test/x11/walk.test.ts` with two monitors set, at `85ae2b5b` (`x11-w3a90/`). The p95 on two monitors was 44 / 58 / 170 ms with none (1, 50 and 3,500 windows), and 46 / 80 / 774 ms with openbox (1, 50 and 3,500 mapped). Every case was within the 300 ms budget but openbox's 3,500.

**Shown failing.** The fake's capture without the crop: the right frame's pixel test failed, `expected [ 10, 200, 10 ] to deeply equal [ 200, 200, 10 ]`. The first X11 run (`d3d3a8f4`, set up without `-noreset`) failed both cases, because the helper saw one monitor: `expected [ [ 'primary', …(2) ] ] to deeply equal [ [ 'primary', …(2) ], …(1) ]`. That shows the case reads the server's own list, not one it was told.

**Known gaps.** Two displays on macOS and negative origins: NOT RUN, as above; a real Mac's, wave 5. A second monitor at another scale: NOT RUN (Xvfb's monitors share one screen's depth and DPI).

### CA-D08 — consent the protocol can carry

**Status.** Done for MCP and the app — `16e49d0a` "CA-D08: an MCP client that can show a link is shown Yam's approval, and its answer grants nothing" and `034072a0` "CA-D08: Yam's approval link opens the app, and reads nothing but a request id".

**What changed.**
- **When a link is sent.** A tool's answer can leave an access request waiting on the person: a refusal naming it, a `wait-for-person` next step, or `access_request`. If the client declared URL-mode elicitation (protocol 2025-11-25), it then gets one elicitation per request, linking to `yam://access/requests/<id>`.
- **What the link holds.** It is built only from an `ar_<hex>` id, so it has no token, query or fragment.
- **What the client's answer does: nothing.** The elicitation is not awaited and its answer is not read. Form mode is never used for consent. A client without URL mode gets today's refusal, word for word.
- **Opening the link.** The packaged app declares `yam://` (Info.plist's URL types on macOS, `x-scheme-handler/yam` on Linux; not the test build). Opening `yam://access/requests/<id>` brings Yam forward, where Access shows the request. Any other path, a user, a port, a query or a fragment, and the link is ignored. Nothing registers the scheme at run time, so no test changes this Mac's handlers.
- **The pin's move to 2026-07-28** is written in docs/mcp.md, not built.

**Done items.**
- `packages/mcp/test/consent-link.test.ts`, 5 tests; failing before the change: 4 failed, 1 passed.
  - A client that accepts every elicitation gets a link, never a form. Its request stays pending and its call is still refused, and a refusal repeated sends no second link.
  - The link carries no authority: its id, used by a script running `yam access approve`, is refused "Only a person can do this", and the request stays pending.
  - `access_request` is offered the link too, and a client without URL mode is sent nothing.
- `apps/desktop/test/approval-link.test.ts`, 3 tests: the parser reads the id and ignores eleven other shapes.

**Known gaps.** Scenario 13's browser half needs the packaged app: a link opened by a browser, with no person view, grants nothing. The parser and the main process are tested; the installed app opening a link is not. Notifying the client that a request was answered (`notifications/elicitation/complete`) needs the broker to tell MCP the request's answer as it happens, and is left.

## W3A-90 and W4-08 — a frame's time with many windows

**Status.** W3A-90 is fixed for up to 50 windows under a window manager, and for 3,500 without one. Its residual is open: openbox with 3,500 clients. W4-08 is fixed. The commits:

- `ea2dc6d9`: the measurement. It is opt-in (`YAM_X11_WALK=1`): one client maps N windows, and twenty frames give p50 and p95 against the 300 ms budget, with the load.
- `18a789f2`: the window table asks through XCB on Xlib's own connection. Each batch is sent before its replies are read, so a capture's grab still holds.
- `85ae2b5b`: W4-08.

**W4-08.** It was introduced on this branch by `18a789f2`. The helper's program reached about 148 KB as one `python3 -I -c` argument, past Linux's 128 KiB limit for one argument, so every X11 session failed with `spawn E2BIG`. It now goes as a short bootstrap that inflates the deflated, base64 program, about 54 KB, still with no file. The W3A-90 container run under openbox found it (the tracker). That failing run's console is not in the reports folder. The wrapper's tests were shown failing with no wrapping: 3 failed (`agents/ca-d04-x11.md`, M7).

**Measured** (`x11-walk/` at `ea2dc6d9`, before; `x11-w3a90/` at `85ae2b5b`, after; `x11-one.sh` with `test/x11/walk.test.ts`; the `walk` lines of each mode's `report.tsv`). p95 in ms, on one monitor / two:

| Mode | Windows mapped (on the server) | Before | After |
|---|---|---|---|
| none | 1 (1) | 109 / 52 | 92 / 44 |
| none | 50 (50) | 145 / 104 | 118 / 58 |
| none | 3,500 (3,500) | 1581 / 1983 | **218 / 170** |
| openbox | 1 (97) | 101 / 59 | 105 / 46 |
| openbox | 50 (3,919) | 505 / 435 | **139 / 80** |
| openbox | 3,500 (93,070 after) | failed: `FrameRefused`, "the windows on the screen kept changing" (4 tries) | 1538 / 774 (p50 805 / 760) |

- **Load before**, in the container: openbox 2.50 1.06 0.68 → 1.60 1.89 1.34 (exit 1, at the 3,500 case); none 1.60 1.89 1.34 → 0.91 1.58 1.28. This Mac: 3.19 3.82 4.09 → 8.96 7.65 6.03.
- **Load after**, in the container: openbox 2.11 1.20 0.92 → 2.36 1.97 1.42; none 2.17 1.94 1.41 → 1.91 1.89 1.41. This Mac: 2.66 4.14 4.13 → 3.99 4.27 4.23.
- **The after run.** `walk.test.ts`, `borders-children-shapes.test.ts` and `readiness.test.ts` passed 13, with 1 skipped (readiness, as before), of 14 in both modes.
- **The tables agree.** The batched table and the one-by-one table (`YAM_X11_ONE_BY_ONE=1`) were the same: 5 and 5 rows on `:99` and `:98` with none, 16 and 16 with openbox (the `table` lines).

**Known gaps.** Openbox's frame subwindows at 3,500 clients are still over budget, on one monitor and on two. That is wave 5's X11 desktop leg. arm64 only.

## The final head's Linux and X11 runs

At `aa9f9db2`, on arm64 under colima. x86_64 is NOT RUN locally.

- **CI's display-conformance-x11 steps, as written** (image `yam-v3b-x11`, `94576e47c33e`; two Xvfb):

  | Window manager | X11 suite | MCP (the seventeen) |
  |---|---|---|
  | none | 191 passed, 11 skipped | 11 of 11 |
  | openbox | 189 passed, 13 skipped | 11 of 11 |

  Requirements scenarios 1, 3, 4, 9, 10 and 13: 45 of 45 checks. The container's load was 0.6–2.2.
- **The Linux leg** (install, browsers, build, typecheck, test, status). Every step was 0 in both images:

  | Image | Test result | Time |
  |---|---|---|
  | `yam-v3b-x11` (`94576e47c33e`) | 7,135 passed, 234 skipped, 0 failed, in 38 packages | 14:36–14:47 UTC |
  | `yam-verify-linux-full` (`cfd8eee63822`) | 7,135 passed, 234 skipped, 0 failed, in 38 packages | 14:47–14:58 UTC |

  This Mac's load was 4.30 → 7.40 during the first image.
- **Evidence:** `.local/reports/2026-10-18-computer-control-wave-4/linux-x11img/`, `linux-fullimg/` and `x11-final/`.

## Carried findings fixed this wave

From the tracker's rows (`.local/tracker/computer-control/STATUS.md`) whose state names a wave 4 commit:

- **W3B-02** `b10af757`: `yam access watch` follows a copy of Yam that starts after it.
- **W3B-07** `51c49614` (CA-K11): a button held across calls, bounded.
- **W3B-21, W3B-99** `23949eb6`: what Yam could not check is said one way, the watch's.
- **W3B-24** `4f8c9ddb`: at the reflow sizes the top bar and a docked request stay on screen.
- **W3B-54** `0d009dd2`: a batch's risk is drawn once, as a warning. Follow-up: carry `risks` as a contract field.
- **W3B-68** (its residual) `51c49614`: the origin goes in the pressed note, and the replacement lets go there.
- **W3B-69** `7c1eef8f`: the X11 chord stops every live copy of Yam in the stop registry. macOS has no helper chord.
- **W3B-80** `6a04f3e9`, `9ca0c2ca`, `e4ed2a38`: the CLI, the app and the cockpit open their event streams again, and a failed read keeps a request shown.
- **W3B-84** `7c1eef8f`, partly: F5, F6, F8 and F9. Open: F6's view, F7, F10, and the server status reading helpers' `chord`.
- **W3B-101** `6ce204b7`: a view inside tmux no longer leaves its terminal open to agents. Not run against a real tmux; GNU screen always fails safe.
- **W3B-102** `851d41a7`: a request no longer asks again for what the person already allowed.
- **W3B-105** `f010ff92`: the chip says a key or button may still be held, and how to let go.
- **W3B-112** `c2616cef`: a terminal no name list knew is sensitive by its desktop entry, Info.plist, interpreter or fingerprint.
- **W3B-113** `67cb0401`: the cockpit's golden test fails on a golden no case draws.

The wave's own findings:

- **W4-01 to W4-06:** under CA-K11's review, above.
- **W4-07** `db48df0b`: Runs showed a person the runner's own error for a failing step. The screens test was shown failing.
- **W4-08** `85ae2b5b`: above.
- **W4-09** `18cbeb80`: a typing batch stopped by a person's hand answered `typed` 0 (guest bench 8). `test/macos-typed.test.ts` was shown failing.

Also committed this wave, with their tracker rows still saying open: W3B-01 (`4aec7f3d`), W3B-32 (`7b971ff3`), W3B-37 (`672d8ecf`), W3B-39 (`dcd0e793`), W3B-64 (`7a35b3b5`), W3B-66 (`62b27d23`), W3B-70 (`175a025c`), W3B-90 (`047f0f33`), W3B-91 (`61a1178c`), W3B-94 (`5e4339ad`), W3B-110 (`dd3c604c`) and W3B-111 (`c77bab14`). They are listed here by their commit subjects only, until the tracker records them.
