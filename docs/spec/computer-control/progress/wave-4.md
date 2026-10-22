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
