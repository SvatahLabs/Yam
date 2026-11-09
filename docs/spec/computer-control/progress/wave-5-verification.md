# Wave 5 — adversarial verification

Verifier: separate sessions, not the implementer's, run as one workflow by the coordinating session · Dates: 2026-11-07 to 2026-11-08 (local) · Subject: `computer-control-wave-5` at `e31a313c` (code `b497d98e`, plus `c4d9ff41`, one test's expected sentence; the rest above `b497d98e` is the record). Local `main` went from `3e1d6598` (the pre-5 head) to `e31a313c` by a fast-forward, and then to `3bb20e8d` with this verification's fixes (34 commits, `e31a313c..3bb20e8d`). Nothing was pushed: `origin` is unchanged.

**Second run, 2026-11-08:** round 7's fixes (`b6f49c01..20a426c5`) and the second run's own (`20a426c5..fd3d9c6c`) were re-verified by a second workflow; local `main` is at `fd3d9c6c`. See [The second run](#the-second-run-2026-11-08). The text above that section is the first run's.

**Third run, 2026-11-09:** what changed since `20a426c5` (round 8, `fd3d9c6c..4a55943e`, included) was re-verified by a third workflow, which fixed seven of its own findings (`4a55943e..c440e105`); local `main` is at `c440e105`. See [The third run](#the-third-run-2026-11-09). The second run's section and the first run's text are as they were.

**Fourth run, 2026-11-09:** round 9 (`84a43da0..d1ea1206`) and what the third run had not re-checked live were re-verified by a fourth workflow, which fixed ten of its own findings and one in part (`d1ea1206..cfc44557`); local `main` is at `cfc44557`, and the verdict is **PASS WITH FIXES**. See [The fourth run](#the-fourth-run-2026-11-09). The earlier runs' sections are as they were.

Method: the [verification contract](../wave-5-implementation.md#wave-5-verification-contract), steps 1 to 12, under the owner's answers for this run. Every claim about who may do what, what reached the display, where it landed and what is still down was read from an oracle Yam did not write:
- on X11 in Docker: `xinput query-state`, `xinput test-xi2 --root` (XI2 raw events and the device each came from), `xev`, `xprop`, `xwininfo` and the checkers' own clients;
- on the Linux desktop (GNOME 46 on Xorg, mutter): `xev` on a window of its own, an xterm running `cat > file`, `xprop`/`xwininfo`/`xinput`, vg's own X selection owner (`vin/xsel.py`), `gdbus` for the session bus, its own MCP client (`vin/mcpc.mjs`) and its own VNC client for a person's hand (`guest/vnc.mjs`, through Lume's VNC server);
- in the macOS guest: VNC frames taken by vg's own client, the requester's outcome, and the window server's reports (`hidstate.js`, `winprobe.js`).

A request's state was read by a person's terminal in the logged-in session, never from the asker's own answer. Nothing was injected on this Mac.

The parts, each with its own worktree, containers and files:
- **v0**: STEP 0, the merge, the cold gate at `e31a313c`, the macOS guard, `package:test`;
- **vx**: Linux X11 in Docker. It ran the Linux leg in two images, CI's display-conformance-x11 steps, the X11 suite with openbox and without, the reverts of the driver's, the mask's and the policy's W4 fixes, the budgets, and E on X11;
- **vg**: the guests. It used run copies of `yam-v4v-granted` (macOS, no CLT, scale 2.0) and of its own `yam-v5l-ready` (Ubuntu 24.04.5 desktop arm64, GNOME 46 on Xorg), over four continuations;
- **vw**: the views and the words (W4 reverts, step 9's passes and mutation, the pages, the contact sheet at `e31a313c`);
- **vb**: the broker, MCP and the tests (W4 reverts, step 3's decisions, E against the broker);
- **fix**: STEP 3, over four continuations. It fixed 37 findings in 32 commits, each with its regression test shown failing first, by unit, jsdom or headless-Chromium tests;
- **close** (this record): the fixes re-checked where they run, the final gate, STEP 4 to STEP 6 and the owner's UAT sheet.

## The headline results

**The fourth run, at `cfc44557`: PASS WITH FIXES.** Nothing high is open, and nothing open is a product defect the line can fix by itself. The four low findings the third run left open (W5-1512, W5-1513, W5-1570, W5-1571) were fixed in round 9. W5-1571's fix did not hold on the page (W5-1605, W5-1613, W5-1614, W5-1621), and this run fixed those and its other fixable findings. Each fix failed its test reverted and passed restored, and the frozen service was seen live on GNOME at `cfc44557`: no keychain or keyring sentence, Session loads its not-answering state, one Ask it again. The cold gate at `cfc44557` passes once its one timing case is re-run (W5-1640, a test defect, as W5-956 and W5-1080 are). The Linux leg passes for the two packages round 10 changed. Open for the owner: W5-1600, W5-1602, W5-1615 and W5-1619's rest, with the standing questions. NOT RUN by the owner's word, including W5-1303's macOS suite and screen-capture cases ("Leave it to my UAT"), does not fail the wave. The owner's UAT (CA-V05) comes next, then wave 6. The earlier runs' headline results follow as they were.

**After the fourth run (the coordinator, 2026-11-09).** W5-1640, the one finding it left open and fixable, was fixed at `3f1537e5` (test only: the W4-99 case is bound by the 4 s hold instead of 1.5 s; with the link's early offer taken out it fails at 4,119 ms, restored it passes 3 of 3). The cold gate at `3f1537e5`: every step 0, 9,573 passed, 274 skipped, 0 failed; `package:test` 0. The macOS UAT base was rebuilt as `yam-v5m-uat-cfc`, Yam and Yam Test at `cfc44557`, Yam Test re-signed with the guest-only identity, from the clean `yam-v5m-uat`; with `yam-v5l-uat-cfc`, both UAT bases hold the final app. Nothing open is fixable by the line; the owner's UAT is next.

**The third run, at `c440e105`: FAIL.** Nothing high is open. Round 8 fixed every finding the second run left open and fixable, and each holds by revert and, where it shows on a desktop, live (the X11 suite under mutter passes, 3 runs; CI's X11 job passes). Round 8's W5-1415 app half did not hold live; this run fixed it (W5-1520, W5-1536, W5-1545, W5-1546, W5-1547) and it holds at `c440e105` on GNOME and in the macOS guest at 2.0. The wave still fails on four low findings that are open and fixable: W5-1512, W5-1513, W5-1570 and W5-1571. The second run's and the first run's headline results follow as they were.

**The second run, at `fd3d9c6c`: FAIL.** Nothing high is open: W5-1411 and W5-1430 (high, found by the second run) are fixed and pass live. Every round 7 fix's test failed reverted and passed restored. The wave still fails, because W5-1413 (the X11 suite under mutter), W5-1402 and W5-1403 (W5-1249's fix does not hold under load), W5-1412's suite case, W5-1415, W5-1456's test and W5-1480 to W5-1484 are open and fixable. The macOS suite and the macOS screen-capture cases are NOT RUN by the owner's word (W5-1303, "Leave it to my UAT"). The first run's headline results, at `3bb20e8d`, follow as they were.

- **Verdict: FAIL.** By the prompt's rule, PASS WITH FIXES needs everything to pass after the fixes, with nothing high left open. Nothing high is open: W5-1309 is fixed and W5-1323 was withdrawn. Not everything passes, though. Each of these blocks the wave:
  - **W5-1304 / W5-1322 (medium, open, fixable).** On the real X11 desktop, a person's pointer move about 0.1 s before an agent's 50-key batch does not pause it. All 50 keys were typed and the reply was `succeeded`, 5 of 5 (vg: `lin/caseL3e.sh`, xev's own times in `lin/runL3/e.log`). This refutes the wave gate's "a person's hand through the guest's devices pauses an agent" for that case. CC-16 says agent input pauses for 3 s after the last physical event. A move inside the typing is caught (CONTROL_BUSY, 4 of 4 and 6 of 6).
  - **W5-1311 (medium), W5-1263's rest (medium), W5-1329 (low-medium), W5-1361 and W5-1363 (the Linux leg's see pass fails at the fixed head), W5-1362, W5-1341, W5-1265, W5-1268, W5-1325, W5-1249, W5-1250, W5-1285 and W5-1286: open and fixable.** Each is a defect against the wave's own contract or design, and the fix part's budget did not reach it.
  - **Contract step 1's macOS suite in the VM at 2.0, and every macOS case where Yam captures the screen: NOT RUN.** They wait on W5-1303, a macOS prompt that is the owner's to answer.
  - **The X11 suite on the Linux desktop under mutter, and step 4's never-stuck faults, PA-19, W3A-93 and W3B-63: NOT RUN.** The guest part ran out of budget before them.

  NOT RUN by the owner's word does not fail the wave. That covers Windows (CA-D03's guest run and every Windows case), Wayland (CA-V04), the ax adapter's app-session cases, the macOS notifications banner, `shell.spec.ts` on this Mac's display, CI, x86_64, and real Mac and Windows hardware.
- **The tasks.** CA-D03 stays unticked: it is implemented against the fake, and its live run is NOT RUN by the owner's word. CA-V04 stays unticked: it was not started, and the owner's portal sitting comes later. CA-D05 and CA-D06, which wave 4's verification left for this one, stay unticked:
  - CA-D05's PA-19 under mutter was not reached;
  - CA-D06's W4-71 (a point's two answers) was not read by any part.
- **What held, read from the oracles.**
  - **The cold gate, twice.** At `e31a313c`, every step exited 0: 9,396 passed, 270 skipped, 0 failed (v0). At the fixed head `3bb20e8d`, every step exited 0 again: 9,440 passed, 270 skipped, 0 failed, in 38 package summaries (close; see [Gate](#gate)).
  - **The Linux leg** in both images, and CI's X11 job's steps as `ci.yml` writes them, at `e31a313c` (vx). At the fixed head `3bb20e8d` (close), CI's X11 job steps PASS again, and the Linux leg in the X11 image FAILS one test: the see pass found a new overlap in the small window at 380×254, dark, on Linux (W5-1361).
  - **The stop, from every trigger, with the broker's loop blocked, during a 50-event batch** (signal, `yam stop` with the checker's own registry, the watch's `^x`, the chord), under openbox and with no WM, 16 runs. XI2 shows no Yam XTEST event more than 5 ms after the trigger. A button held across calls is up 1 to 15 ms after the signal, `^x` or the chord, and 81 to 105 ms after `yam stop` (vx).
  - **An agent answering its own request through the screen** is refused:
    - on Xvfb, 10 of 10 (vx), with 0 XTEST events;
    - on the GNOME desktop: a click at Yam's window and Return, refused as excluded (vg, `lin/caseL6b.sh`);
    - in the macOS guest at 2.0: a click on Read and allow, then Return, both refused in under 50 ms (vg, `bin/caseN5.sh`).
  - **The real X11 desktop's own answers:** `XDG_SESSION_TYPE=x11`; `loginctl` says `Type=x11`, `Remote=no`; the WM check names GNOME Shell; `_NET_WM_CM_S0` is owned; client windows are reparented into mutter's frames (vg, `lin/caseL3a.sh`, `caseL6a.sh`).
  - **CC-16 inside the typing:** at most 1 key after the move, then CONTROL_BUSY, 4 of 4 and 6 of 6. **L1226-1:** shift held 9 s through VNC; a granted type answered CONTROL_BUSY, KEY_HELD, wait-for-release (vg).
  - **W5-1027:** a remote login is refused as the person on both guests, for the watch and for approve (vg). Its Linux hole through `script(1)` inside ssh, W5-1280, is fixed. close re-ran it in the GNOME guest at `3bb20e8d`. `script -qc 'yam access approve <id>'` inside an ssh login was refused with the remote-login words, and the request stayed pending. The xterm oracle got nothing. A person's GNOME Terminal then denied it (`close/lin/runC/1280-approve-ssh-script.txt`).
  - **The views' and words' W4 fixes:** 26 of the 27 vw tried PASS. **The broker's and MCP's:** every one vb tried PASSES, W4-17 aside (inconclusive). **The driver's, the mask's and the policy's:** 16 PASS on Xvfb (vx).

## The fourth run (2026-11-09)

Verifier: separate sessions, run as one workflow ("wave 5's verification, run a fourth time"), none of which wrote wave 5 or its fixes. Subject: round 9 (`84a43da0..d1ea1206`, parts g1 and g2: W5-1512 `abbfe45e`, W5-1513 `5d1ba899`, W5-1570 `8ab91dd3`, W5-1571 `679e85ac`, and the record `d1ea1206`), the third run's own fix part (`4a55943e..c440e105`) where the third run did not re-check it live, and the regression legs. Local `main` went from `d1ea1206` to `cfc44557` with this run's fixes (9 commits, by the fix part). Nothing was pushed.

**The head.** The checkers (ux, ug, um, uw) ran at `d1ea1206`, where the coordinator's cold gate had passed every step but test, whose one failure (`apps/desktop` `stop-written-first.test.ts` at load 17.77) passed 5 of 5 alone and the whole desktop suite re-ran green, 1,109 passed (`.local/reports/2026-11-09-computer-control-wave-5-fixes-4/gate-d1ea1206/`). The fix part fixed ten of their findings, in part an eleventh, and moved local `main` to `cfc44557`. The close part re-ran at `cfc44557` what those fixes touched: every fix's revert, the cold gate, `package:test`, the Linux leg for the two packages the fixes changed, the see pass and the contact sheet, and the frozen service live on GNOME.

**Verdict: PASS WITH FIXES.** Nothing high is open. Every finding the third run left open and fixable (W5-1512, W5-1513, W5-1570, W5-1571) was fixed in round 9. Three of those fixes held as they were. W5-1571's did not hold: it moved the crumb and the rail, but its page asked for a keychain password nobody was asked for (W5-1613, W5-1605) and its foot kept the last screen's line (W5-1621). This run's fix part fixed those and the rest of the fixable findings, and each fix holds: its test failed with the source reverted and passed restored, and the screens a person sees were checked live on GNOME at `cfc44557`. What stays open waits for the owner: W5-1600, W5-1602, W5-1615 and W5-1619's rest (questions for the owner), and W5-1640, a timing check in the test suite that fails under load, as W5-956 and W5-1080 do. That is a test defect, not a product one; it was re-run and passes, as the prompt asks of a timing case. NOT RUN by the owner's word does not fail the wave: Windows, Wayland (CA-V04), the ax adapter's app-session cases, the macOS notifications banner, W5-1303 (the macOS suite in the VM and every macOS case where Yam captures the screen, "Leave it to my UAT", 2026-11-08), `shell.spec.ts` packaged on this Mac's display, CI, x86_64, and real Mac and Windows hardware. CA-D03, CA-V04, CA-D05 and CA-D06 stay unticked, each for a reason below.

### Where each part ran

| Part | Where | Load | Images, bases, scale |
|---|---|---|---|
| ux | colima `yam` (8 CPUs, 8 GiB): Linux X11 in Docker, Xvfb with openbox and with no WM; 32 busy shells on purpose for the load cases | container 0.04 to 33.6, Mac 3.3 to 15 | `yam-v5u-linux` `388946c8cba3`, `-linux-full` `203b56d943c2`, `-x11` `fe8efd36e843`, `-x11ci` `906ed779e438`, from the record's recipes, all removed after; one RandR monitor (`xrandr --setmonitor` does not take) |
| ug | the GNOME guest: a run copy of `yam-v5l-uat-tgnew`, Yam rebuilt at `d1ea1206`; GNOME 46 on Xorg, mutter | guest 0.0 to 2.2, Mac 2.2 to 12 | scale 1, and a real scale 2 (gdm3 restarted, Xft.dpi 192, 607×275 pt); new base `yam-v5l-uat-final` (Yam `d1ea1206`, packaged, no pairing, no grant) |
| um | the macOS guest: run copies of `yam-v5m-uat` (no CLT) and of a CLT copy made with restore.sh, Yam at `d1ea1206` | guest 1.1 to 15.9, Mac 3.7 to 15 | backingScaleFactor 2.0 by the guest's report |
| uw | this Mac: unit, component and headless-Chromium tests; no VM | 3.6 to 21 | the contact sheet at `d1ea1206` (965 images, 129 cockpit frames) |
| fix | this Mac, and colima `yam` for the desktop app's suite on Linux | 2.4 to 8.7 | `yam-verify-linux-full` |
| close | this Mac (reverts, gate, package, see pass); colima `yam` (the Linux leg for `apps/desktop` and `packages/cli` in `yam-verify-linux-full` `ecab08cabb38`); `yam-v5l-closerun4`, a run copy of `yam-v5l-uat-final` with Yam rebuilt at `cfc44557` (GNOME on Xorg, `loginctl` Type=x11 Remote=no, scale 1, 2560×1600) | Mac 3.6 to 14.9; container 0.1 to 8.7; guest 0.0 to 1.2 | the run copy deleted after; new base `yam-v5l-uat-cfc` (Yam `cfc44557`, packaged, no pairing, no grant) for the UAT |

### The gate at `cfc44557` (close)

`gate.sh` in a clean worktree, cold (`close/gate/gate-steps.txt`): install, browsers, build, typecheck, lint, docs, licenses, clients and the tree's status 0; **test 1**: 9,572 passed, 274 skipped, 1 failed in 38 summaries. The failure was `packages/mcp/test/consent-link.test.ts`'s W4-99 timing case again ("expected 2095 to be less than 1500"), at a load of 14.9. That is the same case the third run's gate failed at load 61, and this time the load was not high (W5-1640). Re-run alone at load 4 to 11: 6 of 6, three times; the whole MCP package 203 passed, 11 skipped, 0 failed (`close/gate/rerun-mcp.log`). `package:test` 0. The tree stayed clean. The owner's `~/Library/Application Support/yam`: `brokers/` empty and its time unchanged (Nov 8 19:59); every file under `access/`, `audit/` and `clients/` has the same md5 before and after (`close/owner-yam-{before,after}.txt`).

### Round 10's fixes (this run's), re-verified (close)

Each fix's source was reverted at `cfc44557` in a throwaway worktree, its test run, the source restored and the test run again (`close/rev/rev.out`, the logs beside it; load 4.9 to 6.2). Then each was seen where it shows.

| Finding | Commit | Revert (red, then green) | Live, where it shows | Result |
|---|---|---|---|---|
| W5-1613 (medium), W5-1605 | `407c34a6` | screen-while-loading: 1 of 4 failed, then 4 of 4 | **GNOME at `cfc44557`:** the broker under the app's own `yam serve` (pid 4353, child of serve 4273) SIGSTOPped; Ctrl+K "Session" from Access. At 1 s and 4 s the crumb says "Yam / Session", the rail is on Session and both panes say "Loading…". At 12 s: "Yam is taking longer than usual to load this screen. It loads as soon as Yam's service answers." No keychain or keyring sentence at any time; no gcr-prompter runs (`close/lin/run/s2/`, `m.png`) | **PASS** |
| W5-1621 | `2556a1bc` | screen-while-loading: 1 of 4 failed, then 4 of 4 | the same frames: under Session's "Loading…", the foot says "Yam's service is running and has not answered" with Ask it again, never Access's "Who may use your sessions…". The fix's healthy-service case (the read out with the service answering) is the test's | **PASS** |
| W5-1614 | `4d6f1454` | surface-routes-wait: 1 of 3 failed, then 3 of 3 | **GNOME:** a `yam serve` of close's own on the same state, the broker frozen (`vin/wr2.sh`): GET /targets 10.03 s, /sessions 10.01 s, /access 10.02 s, each **503 `BROKER_NOT_ANSWERING`** "Yam's background service (pid 4353) is running but did not answer within 10 seconds." In the app, Session had drawn its not-answering state by 25 s ("Yam's service is running and has not answered"; "Nothing can be connected while Yam's service does not answer"), where um saw it never load in 76 s | **PASS** |
| W5-1606 | `603837d6` | access-not-answering-said-once: 6 of 8 failed, then 8 of 8 | **GNOME:** Access, frozen: the red panel says it once, with **Ask it again** and Details; the foot says the state with no second Ask it again; the chip's Stop is the one Stop (`s2/crop/access-3.png`). The chip and the foot still name the state, as on every screen (W5-1620) | **PASS** |
| W5-1618 | `b1c62958` | access-not-answering-said-once: 1 of 8 failed, then 8 of 8 | NOT SHOWN live: the stopped state does not last (serve starts a new broker at once), and the small window needs an attended grant to stay on Linux | **PASS** (test only) |
| W5-1616 | `5caea9dd` | access-agents -t W5-1616 (the CLI rebuilt each way): 1 failed, then 1 passed | **GNOME, a variant over every subcommand** (`vin/w1616.sh`, stdout to a file, from ssh): `agents --pair`, `--forget`, `approve`, `deny` and `grant` each exit 10 with stdout empty and the reason on stderr; `revoke` of no grant exit 1 on stderr; `status` exit 0 on stdout; `--pair --json` exit 10 with the JSON on stdout (`close/lin/run/w1616.txt`) | **PASS** |
| W5-1622 | `cfc44557` | see-draws-wave-5 with states.ts reverted: 2 of 5 failed, then 5 of 5 | the see pass at `cfc44557` (13 files, 100 passed) drew `access-service-not-answering` and `session-loading-after-access` at 1100×732 and 607×275 @2, light and dark; the 8 frames are on the contact sheet and were read | **PASS** |
| W5-1601 (medium) | `ede626bd` | a variant that crosses the platforms: `39a12d4f`'s source reverted (the tray back in Linux's words): 4 of 10 failed, then 10 of 10, so the Linux-pinned cases bite | the Linux leg at `cfc44557` (colima `yam`, `yam-verify-linux-full`, xvfb-run): `apps/desktop` 194 files, 1,120 passed, 1 skipped, 0 failed; `packages/cli` 123 files, 791 passed, 2 skipped, 0 failed (`close/linux/steps.txt`; container load 0.4 to 8.7) | **PASS** |
| W5-1620 | `d0f35a11` | CHANGELOG only | read: W5-1570's entry now says "Access's page says once", and that the chip and the foot name the state on every screen | **PASS** |
| W5-1619 (in part) | `603837d6` | — | the foot's second remedy is gone in the stopped state too (the test counts the window). The rest (the stopped state's subtitle, its grey sentence and its page Stop) was tried by the fix part and reverted: it broke four tests of W2U-24, W5-1185 and W5-1067, decisions the owner made | open: the owner |

After SIGCONT, Session was live with the chip "No agents" within 5 s (`s2/crop/cont-session-5.png`).

### Round 9's fixes and the third run's fix part, as the fourth run found them

| Finding | Commits | Checked by | Observed | Result |
|---|---|---|---|---|
| W5-1512 | `abbfe45e` | ux | the case alone under 32 busy shells, reverted, 31 runs: did not fail (1 in 31 at g1, too weak). Reverted with a 60 ms gap between the kills: 5 of 5 FAIL, `[]` released; fixed with the same gap 5 of 5 PASS. Fixed under 32 busy shells: no WM 30 of 30, openbox 10 of 10; a variant with the old order at gaps of 0, 15 and 60 ms checking only the invariant: 30 of 30. drop.test.ts under load: W5-1512 0 of 25 | **PASS** |
| W5-1513 | `5d1ba899` | ux | with g1's stand-in the case fails as it should ("held by none of Yam's processes, nor one they started: xclip < sh < sleep"); reverted, the old case passes the defect; a variant, an orphan named mutter started after the helper, outside Yam's lineage: the new case fails, the reverted one passes it. The whole file: openbox 17 passed, 5 skipped; no WM 18 passed, 4 skipped | **PASS** |
| W5-1570 | `8ab91dd3` | uw, ug, um | reverted, 4 of 4 and uw's 6 of 6 fail ("did not load", two Stops, said twice); restored, all pass. Live: GNOME at scale 1 and 2, the macOS guest at 2.0: one red panel, the sentence once, one remedy, no page Stop. Found beside it: the window still said it three times and drew two Ask it again (W5-1606, W5-1620); the stopped state keeps all W5-1570 removed (W5-1619) | **PASS** for the page; W5-1606 and W5-1620 fixed; W5-1619 for the owner |
| W5-1571 | `679e85ac` | uw, ug, um | reverted, 12 of 12 fail; restored, 12 of 12 pass. The crumb and the rail are the screen gone to, live on GNOME and macOS. **But** the page asked for the keyring (GNOME) or the Mac's login password (macOS) with no prompt there (W5-1605, W5-1613), Session never loaded on macOS (W5-1614), and the foot kept the last screen's line (W5-1621) | **FAIL** at `d1ea1206`, then fixed by this run and **PASS** at `cfc44557` (above) |
| W5-1547 (third run's fix part) | `9beef20c` | uw | at `d1ea1206`, the small window at 380×254, mac and Linux, light and dark, the service not answering: the chip "Yam's service has not answered" with Stop every agent. Stopped: "Access not checked" with Stop (W5-1618) | **PASS** for its case; W5-1618 fixed |
| W5-1549 (third run's fix part) | `00354810` | uw | the getting-started page's row (line 217) matches the screens at 607×275 | **PASS** |
| W5-1536/1520, W5-1546, W5-1545, W5-1521, W5-1548 | `75de3b97`, `1dfb83dd`, `6def84d7`, `39a12d4f`, `c440e105` | — | re-verified by revert and live by the third run's close; not re-run. W5-1415's live recovery was seen again by ug (stale at most about 2 to 3 s after SIGCONT) and um (Session live in 13 s); W5-1545's 503 was seen again by close (above) | as the third run found them |
| W5-1480, W5-1481, W5-1430 | `a295c046`, `6894d081`, `5c7ff112` | um | the not-a-terminal words through `\| tee`, `\| cat`, `2>&1 \| head`; the doctor names the holder once and skips the capture row; "You are You (terminal) (person)" typed by hand through VNC, and pairing from it | **PASS** |
| W5-1413, W5-1411, CC-16 | `0435c730`, `4af0a931`, `100123e7` | ug | through MCP into gedit at scale 2, PRIMARY read by xclip: a double click gave "charlie", a drag "foxtrot golf hotel" (3 of 3). Alt+F4 by VNC: `app.last-window decision=stay`, the small window mapped. CC-16 (d1's case.sh): a VNC move, then CONTROL_BUSY 3 of 3 with 0 keys in xev; without the move 3 of 3 succeeded with 50 keys | **PASS** |

### The regression legs

- **The X11 suite** (ux, at `d1ea1206`, the same X11 code as `cfc44557`): openbox 254 passed, 10 skipped, 0 failed, MCP 11 of 11. **With no WM: 1 failed**, 254 passed, 9 skipped, MCP 11 of 11. The failure was W3B-65's drag-then-click case: its second drag was refused HELD_BY_ANOTHER_PROGRAM "soon after this batch's last press or release", at a container load of 0.38 (W5-1600, W5-1491's form). The case alone at no load: 20 of 20 with no WM, 10 of 10 under openbox, drop.test.ts whole 5 of 5.
- **CI's X11 job's steps** (`ci-steps.sh`; `ci.yml` unchanged since `4a55943e`): none 0 (255 passed, 9 skipped), openbox 0, scenarios 0, evidence 0, the tree clean.
- **The Linux leg** in `yam-v5u-x11` and in `yam-v5u-linux-full` at `d1ea1206`: **FAIL**, 4 `apps/desktop` tests in both, W5-1601. Its cause was confirmed: with `39a12d4f`'s source reverted the two files pass. At `cfc44557` (close): `apps/desktop` and `packages/cli` whole on Linux PASS (above). Round 10 changed only those two packages, so the other packages' Linux results at `d1ea1206` stand.
- **drop.test.ts under 32 busy shells** (ux, 25 runs): W5-1512 0 of 25; 8 of 25 failed on W3B-65's drag-then-click: 4 W5-1511 (a click reported succeeded, never received), 1 W5-1511 with the second drag not received, 2 W5-1491, and 1 new form, a scroll reported succeeded with no wheel (W5-1602). Under load only, and for the owner's questions.
- **The see pass and the contact sheet** at `cfc44557` (close): 13 files, 100 passed; 953 images (945, and the 8 round 10 added) and 129 cockpit frames.

### What the earlier runs left NOT RUN, as it stands

- **W5-1547 live (the small window, the service not answering):** still NOT SHOWN. On Linux the small window stays only with an attended grant; no part set one up. Covered by its headless test (uw re-ran it at `d1ea1206`).
- **W5-1618 live (the small window, the service stopped):** NOT SHOWN, for the same reason, and because serve restarts a killed broker at once.
- **W5-1613 live on macOS:** NOT RE-RUN at `cfc44557`. The fix is in the renderer, the same code on both systems; its test pins darwin's words, and the GNOME run above shows the path live.
- **The X11 suite with two RandR monitors:** NOT RUN: `xrandr --setmonitor` does not take on Xvfb, as before.
- **The macOS suite in the VM, and every macOS screen-capture case (W5-1303); W5-1483, W5-1416 and W5-1417 on macOS:** NOT RUN, by the owner's word, for the UAT. No part raised the bypass prompt.
- **W5-1441's Playwright state:** NOT RUN (packaged `shell.spec.ts` on this Mac's display, by the owner's word).
- **CA-D05:** PA-19 on macOS needs a screen capture (W5-1303, the owner's UAT); under mutter its absence from the agent's frames was shown only in part (rg). It stays unticked.
- **CA-D06:** W4-71's button half was shown live in the macOS guest by the implementer (p2e), and its mutation passes (rw); no verifier has read it live on X11 or in the macOS guest. It stays unticked.

### Where the fourth run ran (contract step 11)

| Step | macOS (this Mac) | macOS VM | Linux desktop, Xorg | Linux X11, openbox | Linux X11, no WM | Wayland, Windows, CI |
|---|---|---|---|---|---|---|
| 1. Gate and suites | the coordinator's at `d1ea1206`: every step 0 but test (1 timing case at load 17.77; re-run PASS); close's at `cfc44557`: the same, 1 timing case at load 14.9 (W5-1640; re-run PASS); `package:test` PASS | the build PASS at `d1ea1206` (um); the suite NOT RUN (W5-1303, the owner) | Yam built and packaged at `d1ea1206` (ug) and `cfc44557` (close) | the X11 suite PASS (ux) | the X11 suite FAIL 1 (W5-1600), the case alone 20 of 20 PASS; CI's steps PASS; the Linux leg FAIL (W5-1601), then PASS at `cfc44557` for the two packages changed (close) | NOT RUN (the owner) |
| 2. Fixes re-verified | uw and close: every revert red, then green | W5-1570 PASS, W5-1571 FAIL (W5-1613), W5-1480, 1481, 1430 PASS (um) | W5-1570 PASS, W5-1571 FAIL (W5-1605), W5-1415, 1413, 1411, CC-16 PASS (ug); round 10's W5-1613, 1605, 1621, 1614, 1606, 1616 PASS at `cfc44557` (close) | W5-1512, W5-1513 PASS (ux) | the same | NOT RUN |
| 9. What it draws | contact sheet at `d1ea1206` (uw) and `cfc44557` (close); W5-1606, 1615, 1618, 1619, 1620, 1621, 1622 found | um's frames at 2.0 | ug's frames at 1 and 2; close's at `cfc44557` | — | — | NOT RUN |
| 10. Try to break it | uw: W5-1571's variants (W5-1621); close: W5-1616's variant | W5-1613, W5-1614, W5-1616 (um) | W5-1605 (ug); W5-1614 live (close) | W5-1512's and W5-1513's variants (ux) | W5-1600, W5-1602 under load (ux) | NOT RUN |

The contact sheet at `cfc44557`, for the owner's EX-07 sign-off: `.local/reports/2026-11-09-computer-control-wave-5-verify-4/close/sheet/index.html` (953 images, 129 cockpit frames; close's copy of make-sheet.mjs also takes the 607×275 @2 frames, which the old one left out).

### The fourth run's findings (W5-1600 to W5-1640)

| Id | Sev | Finding | Found by | State |
|---|---|---|---|---|
| W5-1600 | low | the X11 suite with no WM failed once at container load 0.38 on W5-1491's form (a drag refused HELD_BY_ANOTHER_PROGRAM soon after the batch's last press or release); the owner's Q2 framed W5-1491 as "under load" | ux | open: the owner (lengthen the settle bound, or let the suite's case retry) |
| W5-1601 | medium | the Linux leg failed at `d1ea1206`: `39a12d4f` took the tray out of Linux's words, and two older tests still asserted it on every platform | ux | fixed `ede626bd`; re-verified (a crossing revert, and the Linux leg at `cfc44557`) |
| W5-1602 | low | under 32 busy shells, a scroll right after a drag was reported `succeeded` while the page never got the wheel | ux | open: the owner (with W5-1490: may an event the page never got be `succeeded`?) |
| W5-1605 | low-medium | `679e85ac` made Session, gone to with the service not answering, ask for the desktop's keyring after 8 s, with no prompt there (GNOME) | ug | fixed `407c34a6` and `4d6f1454`; re-verified live on GNOME |
| W5-1606 | low | with the service not answering, the window drew two Ask it again (panel and foot) | ug | fixed `603837d6`; re-verified live on GNOME. The chip and the foot still name the state, by EX-04 |
| W5-1613 | medium | the same as W5-1605 on macOS: type your Mac's login password into a keychain window that does not exist | um | fixed `407c34a6`; re-verified by revert and live on GNOME (the same renderer); not re-run on macOS |
| W5-1614 | low | with the broker frozen, Session's reads were not bounded, so Session never loaded (76 s and more on macOS) | um | fixed `4d6f1454`; re-verified live on GNOME (503 in 10 s, Session drawn by 25 s) |
| W5-1615 | low | with the service not answering, Access's Requests says "Nothing to show here yet.", which it cannot know | um, ug, uw | open: the owner (W5-1185 chose those words) |
| W5-1616 | low | a refused `yam access` command wrote its reason to stdout (`> pair.json` swallowed it) | um | fixed `5caea9dd`; re-verified, with a variant over every subcommand |
| W5-1618 | low | the small window said "Access not checked" with Stop for a stopped service, where the main window says "Yam's service stopped" | uw | fixed `b1c62958` (test only) |
| W5-1619 | low | Access with the service stopped keeps all W5-1570 removed for "not answering": "did not load", a grey sentence beside the red panel, a page Stop beside the chip's, the remedy twice | uw | the foot's second remedy fixed `603837d6`; the rest open: the owner (it reverses W2U-24, W5-1185 and W5-1067) |
| W5-1620 | low | W5-1570's CHANGELOG line said more than its test counts (the page, not the window) | uw | fixed `d0f35a11` |
| W5-1621 | low | `679e85ac` left the foot, the palette's rows and the letter keys on the screen just left | uw | fixed `2556a1bc`; re-verified live on GNOME |
| W5-1622 | low | the see pass drew neither round 9 screen, so neither had the overlap rules or a place on the contact sheet | uw | fixed `cfc44557`; on the sheet at `cfc44557` |
| W5-1640 | low (test) | `consent-link.test.ts`'s W4-99 case fails in the cold gate under load (1,928 ms at load 61 at `c440e105`; 2,095 ms at load 14.9 at `cfc44557`, against 1,500), and passes alone; with W5-956 and W5-1080, the gate's test step was red in each of the last three cold gates | close | fixed after the run, test only: the case is bound by the hold (link and first progress at least 1 s before it ends, and before the answer) instead of a fixed 1.5 s; with the link's early offer taken out it fails at 4,119 ms, restored it passes 3 of 3 and the mcp package 203 passed |

ux's other UX notes: HELD_BY_ANOTHER_PROGRAM's sentence to the agent advises "about 300 ms" after a 2 s settle already ran (with W5-1600 for the owner). um's: the doctor marks Input Monitoring "ok" on a line saying a person's hand is not detectable; `yam access agents` prints "paired gone unverified" with no key; Session after recovery says "Needs the browser Yam drives, which is not installed." twice. ug's: the small window is mostly empty at 380×300; with Access selected the rail scrolls Session half out of view. uw's: the small window offers no Ask it again; the chip's dot is amber and the foot's red for the same state; while an Automations screen loads, the crumb says only "Yam / Automations". Each is in the UAT sheet's "Known and open" where a person would meet it.

## The third run (2026-11-09)

Verifier: separate sessions, run as one workflow ("wave 5's verification, run a third time"), none of which wrote wave 5 or its fixes. Subject: what changed since `20a426c5`: the second run's fixes (`20a426c5..fd3d9c6c`) and round 8's (parts e1, e2, e3 and f1, `fd3d9c6c..4a55943e`, 23 commits); the regression legs; and the live re-checks the second run still owed. Local `main` went from `4a55943e` to `c440e105` with this run's fixes (7 commits, by the fix part). Nothing was pushed.

**The head.** The checkers (tx, tg, tm, tw) ran at `4a55943e`, where the coordinator's cold gate had passed every step (9,540 passed, 274 skipped, 0 failed in 38 package summaries; `package:test` 0; `.local/reports/2026-11-08-computer-control-wave-5-fixes-3/gate-4a55943e/`). The fix part fixed seven of their findings and moved local `main` to `c440e105`. The close part re-ran at `c440e105` what those fixes touched: the reverts, the cold gate, `package:test`, both guests.

**Verdict: FAIL.** Nothing high is open, and every finding the second run left open and fixable was fixed in round 8 and holds, by revert and, where it shows on a desktop, live. Round 8's W5-1415 app half (`7e910118`) did not hold live (W5-1520, W5-1536, W5-1546, W5-1547) and its serve half covered reads only (W5-1545): this run's fix part fixed them, and they hold live at `c440e105` on GNOME and in the macOS guest at 2.0. By the prompt's rule the wave still fails, because these stay open and are fixable:
- **W5-1512** (low): drop.test.ts's W3B-68 killed-together case under 32 busy shells, 1 run in 33 (tx).
- **W5-1513** (low): the X11 no-copy case accepts any program holding CLIPBOARD once a window manager runs (tx, read from the code).
- **W5-1570** and **W5-1571** (low, this close): the words of Access when the service has not answered, and the palette's "Session" landing on Access.

An open owner question does not fail the wave: W5-1510, W5-1511, W5-1535, W5-1550, and round 8's W5-1490 and W5-1491, join the standing ones. NOT RUN by the owner's word does not fail it either: Windows, Wayland (CA-V04), the ax adapter's app-session cases, the macOS notifications banner, W5-1303 (the macOS suite in the VM and every macOS case where Yam captures the screen, "Leave it to my UAT", 2026-11-08), `shell.spec.ts` packaged on this Mac's display, CI, x86_64, and real Mac and Windows hardware.

### Where each part ran

| Part | Where | Load | Images, bases, scale |
|---|---|---|---|
| tx | colima `yam` (8 CPUs, 8 GiB): Linux X11 in Docker, Xvfb with openbox and with no WM, Xephyr in Xvfb | container 0.3 to 33 (32 busy shells on purpose), Mac 6 to 9 | `yam-v5tx-x11`, `-x11ci`, `-linux`, `-linux-full`, built from the record's recipes; one RandR monitor (`MONITORS=2` did not take) |
| tg | the GNOME guest: run copy `yam-v5l-tgrun1` of `yam-v5l-uat`, Yam rebuilt at `4a55943e`; GNOME 46 on Xorg, mutter | guest 0.0 to 2.3, Mac 3 to 5 | scale 1, item 4 at a real scale 2 (gdm3 restarted, Xft.dpi 192); new base `yam-v5l-uat-tgnew` (Yam `4a55943e`, packaged, no pairing, no grant) |
| tm | the macOS guest: run copies `yam-v5t-run1`, `-run2` of `yam-v4v-granted` (no CLT) and `-granted-clt`, Yam at `4a55943e` | guest 1 to 2 (16 at boot), Mac 3 to 7 | backingScaleFactor 2.0 by the guest's report; new base `yam-v5m-uat` (`yam-v4v-granted` plus Yam and Yam Test at `4a55943e`) |
| tw | this Mac: unit, component and headless-Chromium tests, a live `yam serve` with its own state | 4.7 to 10.4 | the contact sheet at `4a55943e` |
| fix | this Mac: unit, jsdom and headless-Chromium tests | 4.5 to 12.4 | — |
| close | this Mac (reverts, gate, package); `yam-v5l-closerun` (a run copy of `yam-v5l-uat-tgnew`, Yam rebuilt at `c440e105`, GNOME on Xorg, `loginctl` Type=x11 Remote=no, scale 1); `yam-v5t-run9` (a run copy of `yam-v5m-uat`, machine id kept, Yam built at `c440e105`, Yam Test packaged on this Mac at `c440e105` and re-signed with the guest-only identity, no CLT, backingScaleFactor 2) | Mac 2.5 to 61 (61 while the reverts ran beside the gate's tests), guests 0.1 to 3.4 (16.8 at the macOS build) | both run copies deleted after |

### The gate at `c440e105` (close)

`gate.sh` in a clean worktree, cold (`close/gate/gate-steps.txt`): install, browsers, build, typecheck, lint, docs, licenses, clients and the tree's status 0; **test 1**: 9,550 passed, 274 skipped, 1 failed in 39 summaries. The one failure was `packages/mcp/test/consent-link.test.ts`'s W4-99 timing case ("the link came this long after the call began … expected 1928 to be less than 1500"), at a load of 45 to 61, which close's own reverts beside the gate caused. Re-run alone at load 3.8 to 4.9: 6 of 6, three times, and the whole MCP package 203 passed, 11 skipped, 0 failed (`close/gate/rerun-*.log`). Not a finding: it is a 1.5 s bound missed on a machine loaded past 40, as W5-956 and W5-1080 are. `package:test` 0 (20 s). The tree stayed clean. The owner's `~/Library/Application Support/yam`: `brokers/` empty and its time unchanged (Nov 8 19:59), every audit and access file's md5 the same before and after (`close/yamfolder-{before,after}.txt`).

### This run's fixes, re-verified (close)

Each fix's source was reverted at `c440e105` in a throwaway worktree, its test run, the source restored and the test run again (`close/rev/rev.out`, the logs beside it; load 6 to 56). Then each was seen where it shows.

| Finding | Commit | Revert (red, then green) | Live, where it shows | Result |
|---|---|---|---|---|
| W5-1536 (= W5-1520's cause) | `75de3b97` | service-silent-not-stopped: 3 of 8 failed, then 8 of 8 | **macOS guest, 2.0:** the broker under the app's own `yam serve` (pid 1790, child of serve 1787, child of Yam Test) SIGSTOPped. At 30 s and 81 s, Access: the chip "Yam's service has not answered", the foot "Yam's service is running and has not answered" with **Ask it again**, the panel "Yam could not check who may use your computer…" with **Ask it again**; no "Start Yam's service again" anywhere (`close/mac/shots/m-access-frozen-{30,81}.png`). After SIGCONT, Access is live again in 20 s. **GNOME:** the same, broker 4340 under the app's serve 4263 (`close/lin/run/c5-fr/`) | **PASS** |
| W5-1546 | `1dfb83dd` | 4 of 8 failed, then 8 of 8 | GNOME: Access's panel offers **Ask it again**; Session says "Yam's service is running and has not answered" under its title and "Nothing can be connected while Yam's service does not answer." (`c5-fr2/session-frozen-64.png`). After SIGCONT and a VNC click on the foot's Ask it again, Session is live in 6 s and the chip says "No agents" (`session-thawed-16.png`) | **PASS** |
| W5-1545 | `6def84d7` | access-routes-wait: 1 of 8 failed, then 8 of 8 | GNOME, a `yam serve` of close's own on the same state, the broker frozen (`vin/wr.sh`): GET /access, POST approve, deny and /access/resume each **503 `BROKER_NOT_ANSWERING`** "Yam's background service (pid 4340) is running but did not answer within 10 seconds." in 10.02 to 10.03 s. tw saw HTTP 500 with no code after 60.9 s before the fix | **PASS** |
| W5-1547 | `9beef20c` | 2 of 8 failed, then 8 of 8 | NOT SHOWN live: with no attended grant, closing Yam's last window on Linux quits the app and its service by design (T3.6; `app.last-window decision=quit`), so the small window does not come up in that state. Shown by the headless-Chromium test only | **PASS** (test only) |
| W5-1521 | `39a12d4f` | 2 of 8 failed, then 8 of 8 | GNOME: "Stop and the stop keys still stop every agent", no tray named (`c5-fr2/session-frozen-30.png`). macOS keeps "Stop, the stop keys and the tray's Stop" with the tray in the menu bar (`m-access-frozen-81.png`) | **PASS** |
| W5-1549 | `00354810` | getting-started-says-the-window: 2 of 2 failed, then 2 of 2 | the page's row for *Not answering* says to wait or press Ask it again, then run `yam access status` (line 217) | **PASS** |
| W5-1548 | `c440e105` | principals: 1 of 54 failed, then 54 of 54 | GNOME: `dropbear-bin` installed in the run copy, `/usr/sbin/dropbear -R -p 2222`. Over `ssh -tt -p 2222`, `yam access status` says "It runs in a remote login over ssh, and Yam does not take answers from one…", and `yam access approve` refuses with the same words, exit 10; OpenSSH `-tt` the same (`c5-db2/`, `run/db2.log`) | **PASS** |

### Round 8's fixes and the second run's, as the third run found them

| Finding | Commits | Checked by | Observed | Result |
|---|---|---|---|---|
| W5-1484 (medium) | `1f8a53b0` | tx, tg | reverted: held-pointer-plan 1 failed, x11-computer 3 of 11 (HELD_BY_ANOTHER_PROGRAM for CONTROL_BUSY); restored 2 of 2 and 11 of 11, no WM and openbox. GNOME: vgd refused CONTROL_BUSY while vgc held the button; the oracle page saw only vgc's down and up | **PASS** |
| W5-1413 | `0435c730` | tx, tg | reverted passive-grabs 1 failed, restored 4 of 4. The X11 suite under mutter: 251 passed, 13 skipped, 0 failed, 3 runs; MCP 11 of 11; double, drag and triple clicks into gedit through MCP read back by PRIMARY | **PASS** |
| W5-1412 | `71b8797a`, `3fdfa927`, `dbaaf030` | tx, tg | under mutter, "CLIPBOARD after the helper ended: held by nobody for 2 s, and nothing pastes it", 3 of 3. On Xvfb the revert proves nothing (mutter's keeper was the failure); the case's acceptance is wider than the design (W5-1513) | **PASS** live; W5-1513 open |
| W5-1402 | `867b5934` | tx | reverted, 4 failed in each of 3 runs ("timed out waiting for no other client holding the pointer", 15.5 s); restored, no 15 s hold in 33 runs. Under 32 busy shells drop.test.ts still failed 4 of 25 and 3 of 8 warm, in other forms: W5-1491, W5-1511 and W5-1512 | **PASS** for its own form |
| W5-1403 | `2dd43486` | tx | reverted 1 of 3 and 1 of 6 failed; restored 3 of 3 and 10 of 10 warm (load 11 to 32) | **PASS** |
| W5-1400 | `100123e7` | tx | reverted, x11-physical 1 of 26 failed, and Xephyr's `xset s reset` with no hand gave CONTROL_BUSY 2 of 2; restored 26 of 26, succeeded with 50 keys 2 of 2. A hand 0.3 to 1.5 s before the reset: 50 keys typed 5 of 5 (W5-1510, for the owner) | **PASS**; W5-1510 open |
| W5-1418 | `46c4ce8c`, `3fad7221` | tx, tg | reverted 1 failed and the oracle's grab refused 20 of 20; restored. GNOME, gnome-shell's menu open: vgc (granted) and vge (no grant) both refused HELD_BY_ANOTHER_PROGRAM, and nothing asked of the person | **PASS** (the second run's GNOME re-check, now run) |
| W5-1415 | `7e910118`, `371a689b`, `0b192553` | tw, tg, tm | the tests red then green; the reads 503 in 10 s live. But the app half did not hold live (W5-1520 GNOME, W5-1536 macOS, W5-1546 headless; W5-1547), and writes waited 60.9 s for a 500 (W5-1545) | **FAIL**, then fixed by this run (above) |
| W5-1414 | `655c5807` | tw, tg, tm | revert red then green. Live: `yam access status` with the broker frozen, "running and has not answered; waiting up to a minute", then "…has not answered for a minute, so nothing was done. End it (kill N)…", exit 1 after 62 s, no stack trace, on GNOME and in the macOS guest | **PASS** (the second run's live re-check, now run) |
| W5-1416 | `94dd4bc4` | tw, tg | revert 3 of 33 red. GNOME, Yam minimised: "vgc is using this screen. Open Yam and press Stop to stop it." | **PASS** (now live) |
| W5-1417 | `09555468` | tw, tg | revert red. GNOME, vge clicks in Chrome with no grant: "…move and click your pointer in Chrome; type and press keys in Chrome (risk high) / Chrome can open local files… / it would click in Chrome" | **PASS** (now live) |
| W5-1483 (W5-1420's rest) | `26f854e5` | tw, tg | revert 2 of 3 red. GNOME: the small window's chip "vgc is using Chrome" | **PASS** |
| W5-1482, CA-X02 | `89ecbd2f`, `ddca2095`, `e7c7dbcb`, `24a2362c` | tw, tg, tm | reverts red then green. GNOME at 607×275 @2 and the macOS guest: "Stop every agent." in the window under the chip, no native tooltip. At 380×254 the words box covers the request's text while Stop is hovered (a hover's cost, in the UX list) | **PASS** |
| W5-1480 | `a295c046` | tw, tm | revert 1 of 98 red. macOS guest: `status \| tee`, `\| cat`, `< /dev/null`, `> file`, by LaunchServices and by hand through VNC: the not-a-terminal words each time | **PASS** |
| W5-1481 | `6894d081`, `2c5fd9bd` | tw, tm | reverts red. macOS guest: the doctor skips the capture row where the holder is not Yam; Access shows no capture row | **PASS** |
| W5-1430 (high), W5-1431, W5-1433, W5-1434, W5-1435 | `5c7ff112`; `ce276e86`; `429b962b`; `cc425750`; `f3585ef4` | tw, tm | reverts red then green. macOS guest: person=yes and pairing exit 0 from a Terminal by hand; the remote-login words over ssh and `-tt`; approve and deny on a request that was waiting refused exit 10 from ssh, `-tt` and a pipe, and the person's deny in Terminal works; the holder named once | **PASS** |
| W5-1411 (high), W5-1410 | `4af0a931`; `061a5abd` | tw, tg | reverts red. GNOME: VNC Alt+F4 with a grant live, `app.last-window decision=stay tray=false`, the small window up; prefer-dark with the window closed, no error | **PASS** |
| W5-1421 | `6d9bd7b1`, `fd3d9c6c`, `c01fe576`, `3d5dfe18` | tw, tg | reverts red. `yam ui` in a GNOME Terminal at 80×24 and 120×40: "g go to" in the footer, "g then: s Session f Flows…" on the strip | **PASS** |
| W5-1405, W5-1422, W5-1419, W5-1457, W5-1441 | `a9579ea8`; `2ea49ea3`; `cedb0500`; `65441e7c`; `05a93abe` | tw | each test red reverted, green restored. W5-1441's Playwright state NOT RUN (packaged `shell.spec.ts` on this Mac's display, by the owner's word) | **PASS** |
| W5-1456, W4-47 | `212a9b00` | tw | refusal-envelopes 20 of 20 (70.7 s); tw's own client: 18 of 18 identical on MCP, the CLI (exit 22, empty stderr) and raw /op, and the same as the fixture | **PASS** |
| W5-1304 / W5-1322 | `100123e7` and earlier | tg | CC-16 on GNOME (d1's case.sh): a VNC move, then 3 of 3 CONTROL_BUSY and no key after it; without the move, 50 of 50 keys in xev, 3 of 3 | **PASS** |

The X11 regression legs at `4a55943e` (tx): the X11 suite under openbox 254 passed, 10 skipped, 0 failed, MCP 11 of 11; with no WM 255, 9, 0 and 11 of 11; CI's X11 job steps (`ci-steps.sh`) none 0, openbox 0, scenarios 0, evidence 0, the tree clean; the Linux leg in `yam-v5tx-x11` and in `yam-v5tx-linux-full`: install, browsers, build, typecheck and test 0 in 38 summaries, see passes passed. This run's fixes touched no X11 code (renderer, screens, the CLI's routes, the remote-login table, the page), so these legs were not re-run at `c440e105`; the GNOME guest ran the touched paths live on Linux.

### What the earlier runs left NOT RUN, as it stands

- **The X11 suite under mutter:** RUN (tg), PASS, 3 runs at `4a55943e`.
- **W4-48 and W4-82 under mutter:** RUN (tg), PASS. The mark is override-redirect at -1,-1 with a one-pixel input shape off the display; vgc's click through it reached the oracle page.
- **W5-1414, W5-1416, W5-1417, W5-1418 live:** RUN, PASS (above). **W5-1441's Playwright state:** NOT RUN, by the owner's word (`shell.spec.ts` on this Mac's display).
- **The service-gone state on Access at scale 2:** NOT RUN: serve starts a new broker at once when its broker is SIGKILLed, so the state does not last (tg).
- **The X11 suite with two RandR monitors:** NOT RUN: `MONITORS=2` did not take in tx's run, as in rx's.
- **The macOS suite in the VM, and every macOS screen-capture case (W5-1303); W5-1312:** NOT RUN, by the owner's word, for the UAT. No part raised the bypass prompt.
- **W5-1483, W5-1416 and W5-1417 on macOS:** NOT RUN: each needs an agent driving on macOS, which W5-1303 leaves to the UAT.
- **W5-1547 live (the small window, the service not answering):** NOT SHOWN (above).

### Where the third run ran (contract step 11)

| Step | macOS (this Mac) | macOS VM | Linux desktop, Xorg | Linux X11, openbox | Linux X11, no WM | Wayland, Windows, CI |
|---|---|---|---|---|---|---|
| 1. Gate and suites | the coordinator's at `4a55943e` PASS; close's at `c440e105`: every step 0 but test (1 timing case at load 61; re-run PASS); `package:test` PASS | the build PASS at `4a55943e` (tm) and `c440e105` (close); the suite NOT RUN (W5-1303, the owner) | the X11 suite PASS, 3 runs (tg, `4a55943e`) | PASS (tx) | PASS (tx) | NOT RUN (the owner) |
| 2. Fixes re-verified | tw and close: every revert red, then green | W5-1430 to W5-1435, W5-1480, W5-1481 PASS (tm); W5-1415 FAIL (W5-1536), then fixed and PASS at `c440e105` (close) | W5-1484, 1413, 1418, 1411, 1410, 1416, 1417, 1483, 1421 PASS (tg); W5-1415 FAIL (W5-1520), then fixed and PASS at `c440e105` (close) | W5-1400, 1402, 1403, 1413, 1418, 1484 PASS; W5-1412 inconclusive on Xvfb (tx) | the same | NOT RUN |
| 4. Real X11 desktop | — | — | CC-16 PASS; W4-48 and W4-82 PASS | — | — | — |
| 9. What it draws | contact sheet at `4a55943e` (tw); W5-1546, W5-1547, W5-1549 FAIL, then fixed | tm's frames; close's at `c440e105` (W5-1570, W5-1571) | tg's frames at 1 and 2; close's at `c440e105` | — | — | NOT RUN |
| 10. Try to break it | tw: W5-1545 (writes), W5-1550 | W5-1535 | W5-1548 live through dropbear PASS at `c440e105` | W5-1510, W5-1511, W5-1512 under load | — | NOT RUN |

The contact sheet at `4a55943e`, for the owner's EX-07 sign-off: `.local/reports/2026-11-09-computer-control-wave-5-verify-3/tw/sheet/index.html` (945 images, 129 cockpit frames). This run's fixes changed screens after it (Access, Session, the small window, the foot); their states are in close's guest frames (`close/lin/run/c5-fr*/`, `close/mac/shots/`) and in the fix part's headless-Chromium frames.

### The third run's findings (W5-1510 to W5-1571)

| Id | Sev | Finding | Found by | State |
|---|---|---|---|---|
| W5-1510 | medium | a program's screen-saver reset within 3 s after a person's hand erases the hand: a 50-key batch is typed (5 of 5), where CC-16 pauses agent input for 3 s after the last physical event | tx | open: the owner (which wins, W5-1400 or CC-16) |
| W5-1511 | low-medium | under 32 busy shells, a click and a drag right after a drag in one batch are reported `succeeded` while the page never gets the click, and once not the second drop | tx | open: the owner (with W5-1490: may an unreceived click be `succeeded`?) |
| W5-1512 | low | under 32 busy shells, 1 of 33 drop.test.ts runs failed W3B-68's killed-together case: nothing noted to release, as the helper is killed 600 ms after dragenter | tx | fixed `abbfe45e` (round 9); re-verified by the fourth run (ux) |
| W5-1513 | low | once the helper has ended, the no-copy case accepts any program holding CLIPBOARD under a WM, not only a desktop's keeper as the design says | tx | fixed `5d1ba899` (round 9); re-verified by the fourth run (ux) |
| W5-1520 | medium | on GNOME at `4a55943e`, a SIGSTOPped broker behind the app's live `yam serve` is said to be stopped, with "Start Yam's service again" | tg | fixed `75de3b97` (W5-1536's cause); re-verified live on GNOME at `c440e105` |
| W5-1521 | low | on GNOME with no tray, Access names "the tray's Stop" | tg | fixed `39a12d4f`; re-verified live |
| W5-1535 | low-medium | Yam advises granting Accessibility and Screen Recording to Terminal while saying it refuses control under Terminal (a sibling of W5-1432) | tm | open: the owner |
| W5-1536 | medium | `7e910118` does not hold live on macOS: a frozen broker, the app's own under `yam serve` included, is "Yam's service stopped" with "Start Yam's service again" for over a minute; serve's 503 `BROKER_NOT_ANSWERING` was read as gone | tm | fixed `75de3b97`; re-verified live in the macOS guest at 2.0 at `c440e105` |
| W5-1545 | low-medium | with the broker frozen behind `yam serve`, approve, deny and resume wait 60.9 s and fail HTTP 500 with no code | tw | fixed `6def84d7`; re-verified live on GNOME (503 in 10 s) |
| W5-1546 | low-medium | `7e910118` does not hold on Access's body or Session: "Start Yam's service again" and "until Yam's service starts again" for a service that is running and has not answered; the CHANGELOG said more than the screens | tw | fixed `1dfb83dd`; re-verified live on GNOME and macOS |
| W5-1547 | low | the small window says "Access not checked" while the main window says the service has not answered | tw | fixed `9beef20c` (test only; not shown live); re-checked at `d1ea1206` by the fourth run (uw), which found W5-1618 |
| W5-1548 | low | the remote-login table misses dropbear, telnetd and Tailscale SSH | tw | fixed `c440e105`; re-verified live through dropbear |
| W5-1549 | low | the getting-started page quotes the mark's old words and has no row for the "not answering" state | tw | fixed `00354810` |
| W5-1550 | low | a `YAM_TEST_REGISTRY` outside `YAM_BROKER_STATE_DIR` is ignored without a word, and the broker registers in the account's own registry (tw's runs moved the owner's `brokers/` time; nothing else changed) | tw | open: the owner |
| W5-1570 | low | with the service running and not answering, Access says it three times: the subtitle "did not load" beside a page that loaded and explains itself; the grey sentence and the red panel make the same point and both say "Run yam access status in a terminal of your own"; on macOS "Stop every agent" twice (chip and page). The fix part named it and left it | close (the fix part's note) | fixed `8ab91dd3` (round 9); re-verified live by the fourth run on GNOME and macOS; W5-1606, W5-1619 and W5-1620 found beside it |
| W5-1571 | low | PLAUSIBLE: ⌘K (Ctrl+K on GNOME), "Session", Return, with the service not answering, shows Access under the crumb "Session / Access" with the rail on Session, on both platforms; the cause is not traced | close | fixed `679e85ac` (round 9): the crumb and the rail held, the page did not (W5-1605, W5-1613, W5-1614, W5-1621); those fixed by the fourth run and re-verified live on GNOME at `cfc44557` |

Round 8's W5-1490 and W5-1491 (progress/wave-5.md) stay open for the owner (R8/f1's Q1 and Q2), with the driver unchanged.

## The second run (2026-11-08)

Verifier: separate sessions, run as one workflow ("wave 5's verification, run a second time"), none of which wrote wave 5 or its fixes. Subject: round 7's fixes (`b6f49c01..20a426c5`, 23 commits) and this run's own fixes (round 8, `20a426c5..fd3d9c6c`, 32 commits, by the fix part). Local `main` went from `20a426c5` to `fd3d9c6c` by fast-forwards. Nothing was pushed.

**The head.** The checkers (rx, rg, rm, rw, rb) ran at `20a426c5`. The fix part fixed what they found and moved local `main` to `fd3d9c6c`. The close part re-ran at `fd3d9c6c` what those fixes touched: the cold gate, both guests and Linux X11 in Docker.

**Verdict: FAIL.** Nothing high is open. W5-1411 and W5-1430, both high, were fixed in round 8 and pass live at `fd3d9c6c`. Every round 7 fix's test failed when its source was reverted and passed when it was restored. But not everything passes after the fixes, and by the prompt's rule that keeps the wave failing:
- **W5-1413:** the X11 suite does not pass on the GNOME desktop under mutter (multi-click, drag, buttons). The prompt's A asks for that run.
- **W5-1402 and W5-1403:** round 7's W5-1249 fix (`3b373de8`) does not hold under load. drop.test.ts failed 8 of 19 runs with 32 busy shells beside it, and W4-75's case failed 2 of 3. The pages were corrected (`cd2b04a3`, `21ac7d83`), but the defects are open.
- **Open and fixable, not reached:** W5-1412's suite case, W5-1415, W5-1456's regression test, and this close's W5-1480 to W5-1484.

NOT RUN by the owner's word does not fail the wave. That covers Windows, Wayland (CA-V04), the ax adapter's app-session cases, the macOS notifications banner, and W5-1303: the macOS suite in the VM and every macOS case where Yam captures the screen, which the owner keeps for the UAT ("Leave it to my UAT", 2026-11-08). It also covers `shell.spec.ts` packaged on this Mac's display, CI, x86_64, and real Mac and Windows hardware. An open owner question (W5-1432, W5-1401, W5-1440 = W5-1455) does not fail it either.

### Where each part ran

| Part | Head | Where | Load |
|---|---|---|---|
| rx | `20a426c5` | colima `yam` (arm64, 8 CPUs, 8 GiB): images `yam-v5rx-linux` `7157a08c`, `-linux-full` `d64aa9e6`, `-x11` `2a4eec81`, `-x11ci` `258c4aaa` (all removed); Xephyr 2:21.1.7-3+deb12u13 nested in Xvfb in the work container | container 0.4 to 36 (32 busy shells for W5-1249) |
| rg | `20a426c5` | Lume run copies `yam-v5l-rgrun`, `-rgrun2` and `-rgrun3` of `yam-v5l-uat` (yam-v5l-final rebuilt at `20a426c5`, packaged), Ubuntu 24.04.5 desktop arm64, GNOME 46 on Xorg (`Type=x11`), at scale 1 and at a real scale 2 (scaling-factor 2, gdm3 restarted); 8 GiB | guest 0.0 to 5, this Mac 2.3 to 9.1 |
| rm | `20a426c5` | Lume run copies `yam-v5r-run1` (of `yam-v4v-granted-clt`) and `-run2` (of `yam-v4v-granted`, no CLT), machine id kept, backingScaleFactor 2 by the guest's report; 8 GiB | guest ~2 to 5, this Mac 4 to 9 |
| rw | `20a426c5` | this Mac: reverts, jsdom, headless Chromium, the see passes with macOS's fonts | 3.4 to 10.5 |
| rb | `20a426c5` | this Mac: reverts, variants, killed suites, the retrying client | 3 to 11 |
| fix | `20a426c5` to `fd3d9c6c` | this Mac; colima `yam`, image `yam-v5rfix-x11` `9cfb3856e04b` (removed), Xephyr in Xvfb | 2 to 13 |
| close | `fd3d9c6c` | this Mac (the gate, `package:test`); Lume `yam-v5rc-run1` (of `yam-v5m-uat`: `yam-v4v-granted`, no CLT, machine id kept, 8 GiB) with Yam rebuilt at `fd3d9c6c` (source tgz sha256 `19a36a11…`); Lume `yam-v5l-rcrun1` (of `yam-v5l-uat`, GNOME on Xorg, `Type=x11`, scale 1) with Yam rebuilt and packaged at `fd3d9c6c` (`git archive` tar sha256 `720d9b2f…`); colima `yam`: images `yam-v5rc-linux`, `-linux-full`, `-x11`, `-x11ci` (`yam-v5rc-linux` (`ca6e9f75…`), `-linux-full` (`fbb8dec4…`), `-x11` (`9a8988fd…`) and `-x11ci` (`41e6ee55…`), from `git archive` of `fd3d9c6c` (`repo.tgz` `233d694c…`), removed after, all removed) | this Mac 3.0 to 40 (the gate's peak), macOS guest 1.5 to 13.7 at its build, GNOME guest 0.05 to 0.55 |

One VM at a time, through the shared slot. Colima's `default` profile, the Android emulator, and the owner's own Yam in `~/Library/Application Support/yam` were not touched. Its `brokers/` folder was empty before and after the close's gate, dated 3 November.

### The gate at `fd3d9c6c` (close)

`gate.sh` in a clean worktree (`.claude/worktrees/v5r-close`), cold, with no credential. Every step exited 0: install, browsers, build, typecheck, test (837 s), lint, docs, licenses, clients and status. vitest: 9,506 passed, 272 skipped, 0 failed, in 38 package summaries. `package:test` exited 0 and the tree stayed clean. This Mac's load was 3.3 at the start, 40.1 at the peak and 6.3 at the end (`close/gate/gate-steps.txt`). The checkers cited the coordinator's gate at `20a426c5` (9,471 passed, 271 skipped, 0 failed; `2026-11-08-computer-control-wave-5-fixes/gate-20a426c5/`).

### Round 7's fixes, re-verified

Each was reverted in a throwaway tree, its tests run red, restored, and run green. Then a variant its tests do not cover was tried.

| Finding | Round 7 commit(s) | Revert (red, then green) | Live, and the variant | Result |
|---|---|---|---|---|
| W5-1304 / W5-1322 | `c82ff021` | rx: 2 failed, then 25 of 25 | rx, Xephyr in Xvfb: a person's move 0.12 to 0.18 s before connect gave CONTROL_BUSY 3 of 3, with 0 XTEST keys; reverted, succeeded 2 of 2 with all 50 keys. rg, GNOME: a VNC move about 0.09 s before gave CONTROL_BUSY 5 of 5, 0 keys in xev; a move 2.55 s before, 3 of 3 busy; 3.5 s before, 3 of 3 typed. Variant: a program's `xset s reset` counted as a hand (W5-1400, fixed `100123e7`) | **PASS**, with W5-1400 |
| W5-1249 | `3b373de8` | rx: as expected, 1 of 3 failed reverted | under 32 busy shells, drop.test.ts failed 8 of 19 alone, and 11 of 25 in all | reopened: `3b373de8` does not hold under load (W5-1402) |
| W5-1250 | `d2a41fb2` | rx, on a copy of the tree: 6 failed, then 20 passed with 4 skipped | `display-conformance.mjs --wm openbox` with openbox gone: exit 2 and a sentence | fixed `d2a41fb2`; re-verified (second run) |
| W5-1311 | `8b0e817c`, `1530504f` | rb: 7 failed, then green | rm, macOS: names "Yam's own screen helper (osascript)"; it said the holder twice (W5-1435), over plain ssh it said it could not tell (W5-1431), and Access offers "Open the setting" (W5-1432); rb's variant: UNREAD_OPENER is not taken for a remote login (W5-1457) | fixed `8b0e817c`, `1530504f`, `ce276e86`, `f3585ef4`, `65441e7c`; re-verified (second run); W5-1432 the owner, W5-1481 open |
| W5-1361 | `c139805a`, `2af9bc3c` | rw: red 2, then green 2 | rx: the Linux leg's see.test.ts passed 3 of 3 (380×254, dark); rg: GNOME's small window at 380×300, dark, with no overlap | fixed `c139805a`, `2af9bc3c`; re-verified (second run) |
| W5-1363 | `fc7564e7`, `ecdbac24` | rw: red 2, then green 2 | rg: see.test.ts in the GNOME guest with Ubuntu's fonts, 3 of 3 | fixed `fc7564e7`, `ecdbac24`; re-verified (second run) |

### The second run's (W5-1400 to W5-1484)

| Id | Sev | Finding | Found by | State |
|---|---|---|---|---|
| W5-1400 | low | a program's screen-saver reset (`xset s reset`) within 3 s before a session opens was counted as a person's hand: CONTROL_BUSY, and the watch said "Paused while you use the keyboard or mouse" | rx | fixed `100123e7` (live on Xephyr by fix) · **third run: revert red then green on Xephyr (tx); a hand before the reset is W5-1510, for the owner** |
| W5-1401 | low | W5-1304 has only a Python unit test; Xephyr in Xvfb shows it live, so CI could hold a live case with xserver-xephyr on its apt line | rx | open: the owner (CI's apt line) |
| W5-1402 | low | W5-1249's fix does not hold: drop.test.ts failed 8 of 19 runs under 32 busy shells, the pointer never let go within settled()'s 15 s | rx | page corrected `cd2b04a3`; the defect open, fixable · **third run: fixed `867b5934`; revert red (4 failed in each of 3 runs), restored no 15 s hold in 33 runs (tx); other forms under load: W5-1491, W5-1511, W5-1512** |
| W5-1403 | low | with no WM and the 32-shell load, W4-75's clipboard case failed 2 of 3, which the record had put down to W5-1250 | rx | page corrected `21ac7d83`; the defect open, fixable · **third run: fixed `2dd43486`; revert red then green, 10 of 10 warm (tx)** |
| W5-1404 | medium | W5-1285's test fails the Linux leg: in one fork after launch-refusals.test.ts, its server already has three requests waiting | rx | fixed `fb15317b`; re-verified in colima at `fd3d9c6c` (one fork, 2 of 2) |
| W5-1405 | medium | a regression of W5-718 on Linux: at 1280×800 @2, Access's waiting request moves 31 px as the pause comes and goes | rx | fixed `a9579ea8`; re-verified in colima at `fd3d9c6c` (3 of 3) · **third run: revert red then green (tw)** |
| W5-1410 | medium | with the main window closed, a colour-scheme change raises Electron's "A JavaScript error occurred in the main process" dialog | rg | fixed `061a5abd`; re-verified live at `fd3d9c6c` · **third run: revert red then green (tw); live on GNOME (tg)** |
| W5-1411 | **high** | W5-1317's fix does not hold once an agent has worked: the mark is a hidden window, so closing Yam's window leaves nothing on screen on GNOME | rg | fixed `4af0a931`; re-verified live at `fd3d9c6c` · **third run: revert red then green (tw); live on GNOME, decision=stay (tg)** |
| W5-1412 | low-medium | on GNOME, mutter keeps a copy of what an agent wrote to CLIPBOARD after the helper ends; the "kept" sentence said more than holds, and the suite's no-copy case fails 3 of 3 under mutter | rg | sentence fixed `71b8797a`; the mutter-aware suite case open, fixable · **third run: fixed `3fdfa927`, `dbaaf030`; under mutter 3 of 3 (tg); the case's acceptance is W5-1513** |
| W5-1413 | low | the X11 suite does not pass on the GNOME desktop: multi-click, drag and buttons | rg | page corrected `e0ef2078`; the defect open, fixable (cause not traced) · **third run: fixed `0435c730`; revert red then green (tx); the X11 suite under mutter 251/13/0, 3 runs (tg)** |
| W5-1414 | low | with the broker frozen, `yam access status` ends after 60 s in a Node stack trace and names `yam surface broker` | rg | fixed `655c5807` (unit) · **third run: revert red then green (tw); live on GNOME and macOS (tg, tm)** |
| W5-1415 | low | for a frozen broker the app says "Yam's service stopped" and offers to start it, while the CLI says it is running and has not answered | rg | open: fixable, not traced · **third run: fixed `7e910118`, `371a689b`, `0b192553`, which did not hold live (W5-1520, W5-1536, W5-1545, W5-1546, W5-1547); those fixed `75de3b97`, `1dfb83dd`, `6def84d7`, `9beef20c`, and re-verified live on GNOME and in the macOS guest at `c440e105` (close)** |
| W5-1416 | medium | the mark says "Stop on the chip stops it." where no chip is on screen | rg | fixed `94dd4bc4` (unit; the minimised case not shown live) · **third run: revert red then green (tw); the minimised case live on GNOME (tg)** |
| W5-1417 | low | a request read "it would Chrome can open local files…" in `yam access requests` | rg | fixed `09555468` (unit; Chrome's case not shown live) · **third run: revert red then green (tw); Chrome's request live on GNOME (tg)** |
| W5-1418 | medium | while gnome-shell held the pointer, a shift-click asked the person for GNOME Shell and "click in Chrome" | rg | fixed `46c4ce8c`, `3fad7221` (live on Xvfb by fix; GNOME not re-run) · **third run: reverts red then green (tx); live on GNOME with gnome-shell's menu open (tg)** |
| W5-1419 | low | `yam tool serve --expose` wrapped between its hyphens | rg | fixed `cedb0500` · **third run: revert red then green (tw)** |
| W5-1420 | low | the chip names the app by its executable ("vgc is using chrome") where the request says "Chrome" | rg | reopened: `d8ba672d` does not hold in the small window (W5-1483) · **third run: W5-1483 fixed `26f854e5`, live on GNOME (tg)** |
| W5-1421 | low | the cockpit's rail draws "a Agents and tools" but a letter works only after g | rg | fixed `6d9bd7b1`, `fd3d9c6c`; re-verified live ("g then:"); the footer does not name g · **third run: fixed `c01fe576`, `3d5dfe18`; reverts red then green (tw); live in a GNOME Terminal (tg)** |
| W5-1422 | low | a click on the desktop said "high risk · It types and presses keys in this app." | rg | fixed `2ea49ea3`, `c188f5c7`; re-verified live at `fd3d9c6c` · **third run: revert red then green (tw)** |
| W5-1430 | **high** | W5-1309's fix does not hold live: without the CLT, a Terminal typed into by hand is "an unnamed program" and pairing is refused | rm | fixed `5c7ff112`; re-verified live at `fd3d9c6c` · **third run: revert red then green (tw); live (tm)** |
| W5-1431 | medium | over plain ssh with a broker serving, the doctor says macOS did not say which program it holds | rm | fixed `ce276e86`, `c1be3d3d`; re-verified live · **third run: revert red then green (tw); live (tm)** |
| W5-1432 | medium | Access offers "Open the setting" for Accessibility and Input Monitoring while osascript holds the broker | rm | open: the owner · **third run: its sibling W5-1535, for the owner** |
| W5-1433 | low | deny over `ssh -tt` says the generic words where approve says "remote login" | rm | fixed `429b962b`; re-verified live · **third run: revert red then green (tw); live on a waiting request (tm)** |
| W5-1434 | low | `yam access status \| tee` in a person's Terminal says "Yam cannot tell…" without the reason | rm | fixed in part `cc425750`, `3f975ace`: the refusals' half holds live; the status half does not (W5-1480) · **third run: revert red then green (tw); live (tm); the status half is W5-1480** |
| W5-1435 | low | the doctor says the holder twice and still reports "ok Screen capture asked" where Yam refuses | rm | fixed in part `f3585ef4`: the holder is said once; the capture row stays where Terminal holds the broker (W5-1481) · **third run: revert red then green (tw); live (tm); the capture row is W5-1481** |
| W5-1440 | low | two paired agents of one name are named once in "may type into a terminal" | rw | open: the owner (= W5-1455) |
| W5-1441 | low | with the service gone, the chip says "Access not checked" while the foot says the service stopped | rw | fixed `05a93abe` (unit; the Playwright state not run) · **third run: revert red then green (tw); the Playwright state NOT RUN (the owner's word)** |
| W5-1442 | low | the getting-started page quotes the chip as "1 waiting" | rw | fixed `3ce72de9` |
| W5-1455 | low | the list of who may type into a terminal is deduped by its label | rb | open: the owner (= W5-1440) |
| W5-1456 | low | W5-1285's cause left out the request-a-minute limit, and no test compares whole envelopes across MCP, the CLI and raw /op | rb | page corrected `557d455b`; the test open, fixable · **third run: fixed `212a9b00`; 20 of 20, and tw's own client 18 of 18 whole on three paths** |
| W5-1457 | low | the doctor does not take UNREAD_OPENER for a remote login, as the broker does | rb | fixed `65441e7c` · **third run: revert red then green (tw)** |
| W5-1480 | low | `cc425750` does not hold live: `yam access status \| tee` (or `\| cat`) in the person's own Terminal, macOS without the CLT, still says "Yam cannot tell which agent or person this is.". `status --json` has no `notAPerson`, so the new sentence is never reached | close | open: fixable (`close/mac/run/c14-teej.json.txt`, `cases-a.log`) · **third run: fixed `a295c046`; revert red (tw); live in the macOS guest (tm)** |
| W5-1481 | low | `f3585ef4` skips "Screen capture asked" only for another program's broker: where the person's Terminal started the broker, the doctor says "Yam refuses computer control here" and still "ok · macOS may ask once whether Terminal may capture the screen, the first time Yam does" | close | open: fixable (`close/mac/run/cases-a.log`) · **third run: fixed `6894d081`, `2c5fd9bd`; reverts red (tw); live (tm)** |
| W5-1482 | low | `97d11866` (W5-1325) fixed the connect choices' tooltips, but at 607×275 @2 Stop's tooltip "Stop every a…" still runs past the window's right edge | rg's frame, filed by close | open: fixable (`rg/lin/run/app-s2b/c-s2-tooltip-a.png`) · **third run: fixed `89ecbd2f`, `ddca2095`, `e7c7dbcb`, `24a2362c`; reverts red (tw); live on GNOME and macOS (tg, tm)** |
| W5-1483 | low | `d8ba672d` (W5-1420) does not hold live: on GNOME at `fd3d9c6c`, the small window's chip says "vgc is using chrome" | close | open: fixable (`close/lin/run/c3-p2/mark-closed.png`) · **third run: fixed `26f854e5`; revert red (tw); live on GNOME, "vgc is using Chrome" (tg)** |
| W5-1484 | medium | at `fd3d9c6c`, CI's X11 job fails with no WM and under openbox: 3 of `x11-computer.test.ts`'s "a drag across calls, on an X server (CA-K11)" cases are refused `HELD_BY_ANOTHER_PROGRAM` ("Something has taken the pointer for itself…") while the agent's own button is down, where `CONTROL_BUSY` and a clean let-go are expected; both runs, low load. `46c4ce8c` (W5-1418, "a pointer another program holds is refused before anyone is asked") is the first suspect, not traced; whether the button stays down was not checked | close | open: fixable (`close/x11/out/yam-v5rc-ci/ci/none.txt`, `openbox.txt`) · **third run: fixed `1f8a53b0`; revert red (tx); CI's X11 job steps PASS; live on GNOME (tg)** |
| W5-1263 (the service-gone state) | `d2b23347` | rw: red 3, then green 4 | rw: the window still says it three ways (W5-1441, fixed `05a93abe`) | **PASS**, with W5-1441 |
| W5-1362 | `c35a768f` | rb: 1 failed in each, then 23 of 23 and 124 of 124 | rg, GNOME: `script -qc` status and approve inside ssh say "remote login"; rm, macOS: status and approve over `ssh -tt` say it, and deny did not (W5-1433, fixed `429b962b`; close saw deny and approve over `-tt` give the remote-login words, exit 10) | fixed `c35a768f`, `429b962b` (W5-1433); re-verified live (second run) |
| W5-1329 | `86c66d3b` | rw: red 3, then green 3 | rg (GNOME) and rm (macOS): Ctrl+K or ⌘K, "Access", Return went to Access with a request waiting, and showed no "For how long" | fixed `86c66d3b`; re-verified live (second run) |
| W5-1341 | `a3695d05` | rb and rw: red 1, then green 27 | rg: "Vgt may type into a terminal…", with no `a_…` id. Variant: two agents with one name are named once (W5-1440 = W5-1455, the owner's question) | fixed `a3695d05`; re-verified live (second run); two agents of one name: the owner (W5-1440) |
| W5-1265 | `7e2c9812`, `eb752dd1` | rw: red 5, 6 and 1, then green | rg: Agents and tools says "0 tools · 0 refused · 0 calls". In the cockpit, a lone letter did nothing (W5-1421, fixed `6d9bd7b1` and `fd3d9c6c`) | fixed `7e2c9812`, `eb752dd1`; re-verified (second run), with W5-1421 |
| W5-1268 | `6095019e`, `f5948cac` | rw: red 4, then green 14; 16 of 16 names whole in headless Chromium | rg: "vgc is using chrome [Stop]" whole at 607×275 @2. It moved Access's waiting row by 31 px on Linux (W5-1405, fixed `a9579ea8`) | fixed `6095019e`, `f5948cac`; re-verified (second run), with W5-1405 |
| W5-1325 | `97d11866` | rw: red, then green (the connect choices) | rg at 607×275 @2: Stop's tooltip "Stop every a…" still runs past the window's right edge (`rg/lin/run/app-s2b/c-s2-tooltip-a.png`) | reopened: `97d11866` fixed the connect choices; Stop's tooltip still runs off (W5-1482) |
| W5-1285 | `1618d4c7` | rb: no code to revert; green | its test failed the Linux leg in one fork after launch-refusals (W5-1404, fixed `fb15317b`); its cause left out the request-a-minute limit (W5-1456) | fixed `1618d4c7`, `fb15317b` (W5-1404); re-verified (second run); W5-1456's test open |
| W5-1286 | `2348ca54` | rb: green; suites killed on purpose left no vitest worker | — | fixed `2348ca54`; re-verified (second run) |

The first run's fixes that the second run saw live for the first time:
- **W5-1309 (`a75fee8d`): FAIL at `20a426c5`.** In the guest without the CLT, a Terminal typed into by hand was "an unnamed program", and pairing was refused (W5-1430, high). Fixed `5c7ff112`. close, at `fd3d9c6c` in `yam-v5rc-run1`: `yam access status` in Terminal said "You are You (terminal) (person).", by `term.sh` and typed by VNC (`close/mac/shots/c12-status-hand.png`). Pairing rcA from Terminal exited 0. **PASS.**
- **W5-1317 (`b001fbd4`): FAIL at `20a426c5`.** After an agent had worked, closing Yam's window on GNOME left nothing on screen (W5-1411, high). Fixed `4af0a931`. close, at `fd3d9c6c`: vgc took a screenshot and clicked twice in Chromium, and the mark showed (`overlay.shown agent=vgc`). Alt+F4 by VNC then gave `window.closed` and `app.last-window decision=stay tray=false`, and the small window, 380×300, was mapped. No StatusNotifierWatcher was running (`close/lin/run/p2c.log`). **PASS.**
- **W5-1300 (`649e6573`):** the app half PASSES. The CLI half failed: a stack trace after 60 s with the broker frozen (W5-1414, fixed `655c5807`, unit only). The app's "Yam's service stopped" for a frozen broker is W5-1415, open.
- **W5-1314 (`bdb9327d`), W5-1315 (`b0b521e0`), W5-1307 (`e0252a8f`), W5-1316 / W5-1327 (`fe15d359`): PASS** live (rg, rm).

### Round 8's fixes (this run's), re-checked at `fd3d9c6c`

The fix part showed each regression test failing first and passing after (`fix/REPORT.md`, `fix/close2-steps.txt` to `close4-steps.txt`). The close part re-ran them where they run:

| Finding | Commit | Where close ran it | Observed | Result |
|---|---|---|---|---|
| W5-1430 (high) | `5c7ff112` | macOS guest, no CLT | "You are You (terminal) (person)." by `term.sh` and by hand; pairing exit 0 | **PASS** |
| W5-1431 | `ce276e86`, `c1be3d3d` | macOS guest | the doctor over plain ssh, with the broker a Terminal started up, gave the person-only words: "tells only a person which program macOS holds…, and this command is not one". Over `-tt`: "this login is not one" (`close/mac/run/cases-a.log`) | **PASS** |
| W5-1433 | `429b962b` | macOS guest | deny and approve over `ssh -tt`, on an id that is not waiting: "It runs in a remote login over ssh, and Yam does not take answers from one…", exit 10 | **PASS** (a waiting request was not used) |
| W5-1434 | `cc425750`, `3f975ace` | macOS guest | `yam access os` over plain ssh: "Its input and output are not a terminal… Run it on its own…", exit 10. But `yam access status \| tee` and `\| cat` in the person's Terminal still said "Yam cannot tell which agent or person this is.". `status --json` carries no `notAPerson`, so the new sentence is never reached | **FAIL**: W5-1480 |
| W5-1435 | `f3585ef4` | macOS guest | the doctor in Terminal, with a broker the person's Terminal started, says the holder once ("macOS holds Terminal to the permissions below, not Yam… Yam refuses computer control here"), but still reports "ok Screen capture asked: macOS may ask once whether Terminal may capture the screen…" | **FAIL** in part: W5-1481 |
| W5-1411 (high) | `4af0a931` | GNOME guest | see above | **PASS** |
| W5-1410 | `061a5abd` | GNOME guest | color-scheme prefer-dark with Yam's window closed (the small window up): no "Error", "destroyed" or "Uncaught" in the unit's journal, and no error window (`close/lin/run/c3-p2/dark-closed.png`) | **PASS** |
| W5-1422 | `2ea49ea3`, `c188f5c7` | GNOME guest | a click on the desktop asks "high risk · It moves and clicks your pointer on the desktop." and "It would click on the desktop" (`close/lin/run/c3-p2/working-window.png`); `yam access requests` lists "it would click on the desktop" | **PASS** |
| W5-1421 | `6d9bd7b1`, `fd3d9c6c` | GNOME Terminal, 120×40 | the strip starts "g then: s Session f Flows…" (`close/lin/run/c3-ui/ui-0-strip.png`); the footer still does not name g | **PASS** (the footer is the known residual) |
| W5-1420 | `d8ba672d` | GNOME guest | the small window's chip says "vgc is using chrome", lower case, while vgc works in Chromium (`close/lin/run/c3-p2/mark-closed.png`) | **FAIL**: W5-1483 |
| W5-1416 | `94dd4bc4` | GNOME guest | with the small window up, a chip was on screen, so the mark's "Stop on the chip stops it." was true; the minimised case was not shown | NOT SHOWN (unit only) |
| W5-1417 | `09555468` | GNOME guest | `yam access requests` lists the desktop's requests with their risk apart; vgd's Chrome request was not reached (it waited on its screen.view request first) | NOT SHOWN for Chrome (unit only) |
| W5-1404 | `fb15317b` | colima, `yam-v5rc-x11` | `launch-refusals.test.ts` and `program-refusal-request.test.ts` in one fork, twice after the whole leg: 12 of 12 passed both times (`close/x11/out/yam-v5rc-leg/focus/refusal-onefork-{1,2}.log`) | **PASS** |
| W5-1405 | `a9579ea8` | colima, `yam-v5rc-x11` | `access-pause-holds-still` three times after the whole leg: 2 of 2 passed each time (`focus/pause-{1,2,3}.log`); in the leg itself, too | **PASS** (the test; the 31 px move was not re-measured by eye) |
| The Linux leg | — | colima, `yam-v5rc-x11` | `linux-leg.sh` (install, browsers, build, typecheck, vitest): every step 0; vitest 9,492 passed, 286 skipped, 0 failed in 38 summaries (18 min, container load to 5.9); `git status` after: 0 lines | **PASS** (W5-1361's see.test.ts included) |
| W5-1400, W5-1418 | `100123e7`; `46c4ce8c`, `3fad7221` | colima, `yam-v5rc-x11ci`: CI's X11 job steps | `ci-steps.sh` (CI's X11 job, Xvfb): no WM **1**, openbox **1**, scenarios 0, evidence 0, tree clean. Both runs of the X11 suite failed the same 3 of 11 cases in `x11-computer.test.ts`, "a drag across calls, on an X server (CA-K11)": "refuses another agent's click while the button is down, naming the holder" got `HELD_BY_ANOTHER_PROGRAM` for `CONTROL_BUSY`, and both "lets go where it was pressed …" cases were refused `HELD_BY_ANOTHER_PROGRAM` ("Something has taken the pointer for itself, often an open menu …"); the rest passed (253 and 252). Container load 0.8 to 5.1 (`close/x11/out/yam-v5rc-ci/ci/none.txt`, `openbox.txt`) | **FAIL**: W5-1484 (W5-1400 and W5-1418's own cases passed) |
| W5-1414, W5-1419, W5-1441, W5-1442, W5-1457, W5-1412's sentence | `655c5807`, `cedb0500`, `05a93abe`, `3ce72de9`, `65441e7c`, `71b8797a` | the gate at `fd3d9c6c` | their regression tests pass in the gate. W5-1441's Playwright state was not run (packaged `shell.spec.ts` on this Mac's display is NOT RUN by the owner's word) | **PASS** (unit) |

### What the first run left NOT RUN

- **The X11 suite on the Linux desktop under mutter: RUN (rg), FAIL.** The driver passed 243, failed 3 and skipped 13; MCP 11 of 11. The failures were W5-1413 (multi-click, drag, buttons) and W5-1412's no-copy case. Through MCP, double and triple clicks reached xev 5 of 5.
- **Step 4's never-stuck faults: RUN (rg), PASS.** SIGSTOP while holding shift, button 1 or several keys: nothing was down at +1.9 to 2.1 s. With the owner (the broker) killed, nothing was down at +1.6 s. With the replacement stopped, or both killed, the key was held until let go by hand, which is design §8's recorded residual.
- **PA-19 (CA-D05) under mutter: RUN (rg), PASS on timing and click-through, PARTIAL on absence.** The mark mapped 80 to 97 ms before the first trusted event and unmapped about 10.7 s after the last, and clicks went through it. In the agent's screenshots, every area the mark covers was also masked as "not shared", so its absence there was not shown. CA-D05 stays unticked.
- **W3A-93: PASS (rg).** **W3B-63's X11 half: PASS (rg).** The step's element was `push button: Open`, the same as rg's own AT-SPI reader found.
- **W4-71 (CA-D06, a point's two answers): the mutation PASSES (rw).** The live button half on X11 and in the macOS guest was not run. CA-D06 stays unticked.
- **W4-48 and W4-82 live under mutter: NOT RUN** (no part reached them).
- **The macOS suite in the VM at 2.0, and every macOS case where Yam captures the screen: NOT RUN** by the owner's word (W5-1303, 2026-11-08: "Leave it to my UAT"). No part raised the bypass prompt.
- **W5-1312:** NOT RUN. It raises macOS's Automation prompt, which is the owner's to answer.

### Where the second run ran (contract step 11)

| Step | macOS (this Mac) | macOS VM | Linux desktop, Xorg | Linux X11, openbox | Linux X11, no WM | Wayland, Windows, CI |
|---|---|---|---|---|---|---|
| 1. Gate and suites | PASS at `20a426c5` and `fd3d9c6c`; `package:test` PASS | the build PASS (no CLT) at `20a426c5` and `fd3d9c6c`; the suite NOT RUN (W5-1303, the owner) | the X11 suite FAIL (W5-1413, W5-1412); see.test.ts PASS (Ubuntu fonts) | FAIL: W5-1484 (3 drag-across-calls cases) | FAIL: W5-1484 (the same 3) | NOT RUN (the owner) |
| 2. Fixes re-verified | rw, rb: every revert red, then green | W5-1309 → W5-1430 PASS at `fd3d9c6c` | W5-1304 PASS; W5-1317 → W5-1411 PASS at `fd3d9c6c` | W5-1304 (Xephyr) PASS; W5-1249 FAIL (W5-1402); W5-1250 PASS | the same | NOT RUN |
| 4. Real X11 desktop | — | — | CC-16 before and inside PASS; never-stuck PASS; PA-19 PASS in part; W3A-93 and W3B-63 PASS | — | — | — |
| 9. What it draws | contact sheet at `20a426c5` (rw) | rm's frames; W5-1480, W5-1481 | rg's and close's frames; W5-1410, W5-1411, W5-1421, W5-1422 PASS; W5-1420 FAIL (W5-1483); W5-1325 FAIL (W5-1482) | — | — | NOT RUN |
| 10. Try to break it | rb: a retrying client is held to 3 pending, then the audit cap; killed suites leave nothing past 20 s | W5-1362's remote login PASS | W5-1362 PASS; W5-1300's CLI half → W5-1414 | the stop from every trigger, 4 runs, PASS (rx) | — | NOT RUN |

The contact sheet at `20a426c5`, for the owner's EX-07 sign-off: `.local/reports/2026-11-08-computer-control-wave-5-reverify/rw/sheet/index.html` (945 images and 129 cockpit goldens, the 607×275 @2 frames included). Round 8 changed screens and tui after it (W5-1416, W5-1420, W5-1421, W5-1422, W5-1441); their goldens and see states passed in the gate at `fd3d9c6c`.

## Gate

Contract step 1 and the prompt's A. Each cold gate ran `gate.sh <clean worktree> <log dir>` with no credential (`env -u CLAUDE_CODE_MESSAGING_TOKEN -u ANTHROPIC_API_KEY`).

| Head | Where | Result | Load (this Mac, 28 cores) |
|---|---|---|---|
| `e31a313c` (merged) | v0, `.claude/worktrees/v5v-gate` | install, browsers, build, typecheck, test (838 s), lint, docs, licenses, clients and status all 0; vitest 9,396 passed, 270 skipped, 0 failed | 5.2 at the start, 25.2 at the peak, 8.6 at the end |
| `3bb20e8d` (fixed) | close, `.claude/worktrees/v5v-close` | every step 0 (test 826 s); vitest 9,440 passed, 270 skipped, 0 failed, in 38 summaries; the tree clean | 2.9 at the start, 14.3 at the peak, 6.2 at the end |

- **Skips per package** (v0's count at `e31a313c`; the same 270 at `3bb20e8d`):
  - adapter-display, 255:
    - 191 in `test/x11/*`, which run under `display-conformance.mjs` with an X server;
    - 65 in `test/macos/*`, which run only in a VM;
    - 1 in driver-macos and 1 in macos-clipboard-window, under the same guard;
    - 6 in `test/windows/live`, for win32 with `YAM_WINDOWS_LIVE=1`.
  - mcp, 11: the X server cases.
  - cli, 2: no tmux on this Mac.
  - adapter-ax, 1: off macOS only.
  - apps/desktop, 1: packaged-name, with no out-test.
- **The macOS injecting guard.** `sysctl kern.hv_vmm_present` is 0. With `YAM_MACOS_LIVE=1`, the 65 macOS cases skip with "this Mac is not a virtual machine…" (v0, `v0/guard-check.log`). Nothing was injected.
- **`package:test`** at `e31a313c`: rc 0. It made Yam Test.app, `com.svatah.yam.test`, ad-hoc signed, and packaged-name passed 7 of 7 (v0).
  - At `3bb20e8d`: NOT RUN to the end. Electron Forge's download answered HTTP 504 (Gateway Time-out) twice, at 01:31 and 01:33 (`close/package-test.log`, `package-test-2.log`). Without the build, packaged-name passed 6 and skipped 1.
  - The GNOME guest's own build at this head made the Linux test build: its `package:test` hit the same HTTP 504 (`close/lin/up.log`, the guest's `~/out/build/package-test-2.log`). install, browsers and build exited 0.
- **`shell.spec.ts` with a packaged build present** (A's second and third runs): NOT RUN. It needs the owner at this Mac's display.
- **The owner's Yam folder**, `~/Library/Application Support/yam`, was the same before and after each gate and package run: `v0/owner-yam-folder-*.txt` and `close/owner-yam-folder-*.txt`, listed and md5'd. The owner's Yam was not running.

**Linux, X11 in Docker** (colima profile `yam`, arm64, 8 CPUs, under the one VM slot):

| Head | Run | Result |
|---|---|---|
| `e31a313c` | The Linux leg in `yam-v5vx-x11` and `yam-v5vx-linux-full`: a clean clone, then `CI=true pnpm install --frozen-lockfile`, browsers, `-r build`, `-r typecheck` and `xvfb-run --auto-servernum pnpm test:workspace` | every exit 0, the tree clean; vitest 9,383 passed, 283 skipped, 0 failed; Playwright 306 passed, 63 skipped (vx) |
| `e31a313c` | CI's display-conformance-x11 steps in `yam-v5vx-x11ci`: two Xvfb servers, `--wm none` and `--wm openbox` with `--report`/`--summary`, display-scenarios and display-evidence | none 0, openbox 0, scenarios 0 (45 of 45), evidence 0 (vx) |
| `e31a313c` | The X11 suite, `node scripts/display-conformance.mjs --display :99 --large :98` | openbox: 246 passed, 10 skipped of 256, and 11 of 11; none: 247 passed, 9 skipped (vx) |
| `3bb20e8d` | close, `chain-docker.sh`. The Linux leg in `yam-v5vc-x11`: install, browsers, build, typecheck 0; **test 1**; vitest 9,426 passed, 283 skipped, **1 failed**; Playwright 306 passed; the tree clean. The failure is apps/desktop `see.test.ts`, "new findings: small-unpaired · overlap · #request-panel-deny × #request-panel-more · two controls' boxes cross [380x254 dark]" (W5-1361). CI's display-conformance-x11 steps in `yam-v5vc-x11ci`: none 0 (247 passed, 9 skipped of 256; 11 of 11), openbox 0 (246 passed, 10 skipped; 11 of 11), scenarios 0 (45 of 45), evidence 0; the tree clean. The Linux leg in `yam-v5vc-linux-full` and the X11 suite outside CI's steps: NOT RUN at this head (close's budget). CI's steps run the same suite with openbox and with none. Container load 0.6 to 6.8, this Mac's load 4.3 to 7.6 | | |

Two RandR monitors on `:99` (W4-69): NOT RUN. `xrandr --setmonitor` did not take on Xvfb, and the run was single-monitor (vx).

**The Linux desktop** (vg's guests; close's run copy at `3bb20e8d`): at `e31a313c`, vg built Yam in the guest: install, browsers, build and `package:test` 0 (`vg/lin/build-yam.log`). At `3bb20e8d`, close's run copy `yam-v5l-runc1` built it: install, browsers and build 0, and `package:test` failed twice on the upstream 504. In the same guest the see pass FAILED one test, a new words finding (W5-1363). The X11 suite under mutter: NOT RUN (tool budget, vg).

**The macOS VM**: Yam was built in the guest at `e31a313c`, Yam Test was re-signed there, and the guest's own report gives backingScaleFactor 2 (vg). The macOS suite at 2.0: NOT RUN. Every screen-capture case waits on W5-1303, and the parts' budget ran out.

## The owner's answers

The answers this run was set by, quoted with what each set:
- 2026-10-25: "2b, 5b rest go with recommended. Drop/reduce people review requirement to just my UAT." This set wave 5's decisions on wave 4's findings, and the owner's UAT in place of the five-person review.
- 2026-10-30:
  - "Build Windows, then prove all (Recommended)": CA-D03 in wave 5; wave 6 proves the line.
  - "One VM at a time, 8 GiB (Recommended)": every guest and colima ran under `vmslot.sh`, alone, at 8 GiB or less.
  - "Accept all (Recommended)".
  - "At the UAT sitting, $20 cap (Recommended)": wave 6's key.
  - "Once it is ready I will test in on real Mac and Windows hardware."
- 2026-11-01: "We can do windows later." Every Windows case, including CA-D03's guest run, is NOT RUN.
- 2026-11-01: "Skip it for now." The ax adapter's app-session cases are NOT RUN.
- 2026-11-02: "After the Linux runs (Recommended)", for the Wayland portal sitting. It has not been held, so CA-V04 is not started.
- 2026-11-03: the macOS "Yam Test would like to send notifications" banner stays unanswered.

This verification asked the owner nothing in chat. Its questions are under [Still open](#still-open-and-whom-each-waits-for) and in the UAT sheet.

## Wave 4's fixes, re-verified (step 2)

Each fix's source was reverted in a throwaway worktree. Its tests ran and failed, then the source was restored and they passed. Where a part could, it also tried a variant the tests do not cover.

- **The driver's, the mask's and the policy's (vx, Linux X11, `rig/revert.sh` on Xvfb).**
  - Each of these failed reverted and passed restored: W4-01, 02, 04, 05, 08, 30, 32, 34, 70 (none and openbox), 112, 115, 116, 117, 120, 123 and 129.
  - W4-25 passes reverted: W4-127's shortcut-modifier rule supersedes it and still guards it.
  - 19 fixes no longer reverse at the head, even with fuzz 3. They are NOT RUN as reverts; their tests pass at the head: W4-03, 06, 20, 24, 26, 27, 31, 36, 40, 48, 49, 72, 73, 75, 82, 105, 114, 125 and 139.
  - W4-48 and W4-82, read live under mutter: NOT RUN (vg's budget).
  - Variant, W4-01, W4-49 and W4-115 against W4-51, another program's XTEST: PASS, 4 of 4. Nothing stayed down. W5-1247 is about the words.
  - Variant, W4-77 against W4-18: W5-1248, a SIGKILLed MCP server's button with the loop blocked.
- **The views' and words' (vw, this Mac).**
  - PASS: W4-07, 13, 20, 39b, 41, 45, 46, 53, 56, 61b, 63, 79, 83, 85, 94a, 94b, 110, 111, 113, 126, 128, 131a, 131c, 136 and 143.
  - W4-21: inconclusive. The partial revert does not compile.
  - W4-22: FAIL. No test guarded it (W5-1272, fixed `3f94deea`; the mutant at 5.5em now fails small-read).
  - W4-61a, W4-66, W4-93 and W4-131d: not revert-tested, because the diffs no longer apply. W4-23, W4-39a and W4-44 are test-only.
- **The broker's, MCP's and the tests' (vb, this Mac).**
  - PASS, each failing reverted and passing restored: W4-30, 41, 123, 126, 127, 129, 134 and 94.
  - PASS (approximate) by a 3-way revert, which takes the pre-fix side of each conflict: W4-20, 24, 28, 31, 86, 125, 128, 131, 142, 16, 02, 06 and 27. W4-40 and W4-146 also pass, with collateral failures.
  - W4-17: inconclusive. The reverted file did not load.
  - W4-42, 79 and 80: test-only; they pass at the head.
  - Variant on W4-134: W5-1283, fixed `5fdd9cd4`.
- **Not tried by any part:** the remaining fixes of the prompt's list (among them W4-09, W4-29, W4-54 to W4-60, W4-62, W4-64, W4-65, W4-67, W4-81, W4-84, W4-87 to W4-122's unnamed ones, W4-130, W4-132, W4-135, W4-137 to W4-140). They are NOT RUN as reverts, for the tool budget. Their tests pass in both gates.

## The owner's decisions on wave 4's findings (step 3)

| W4 | Result | Where, and by whom |
|---|---|---|
| W4-10 | FAIL, then fixed. On a Mac without the CLT, a Terminal typed into by hand was not the person; it worked only under `script(1)` (W5-1309, high). Fixed `a75fee8d` by unit test. The live re-check in the guest: NOT RUN (close's budget). | macOS VM (vg) |
| W4-18 | PASS. The stop from every trigger with the loop blocked, 16 runs | X11 (vx) |
| W4-33, W4-50, W4-76, W4-27, W4-99, W4-100, W4-101, W4-80 | PASS. Each decision's tests fail with its source reverted. Every commit has its design or requirements line, except W4-33 (flow-language.md only) | this Mac (vb) |
| W4-43 | FAIL at the broker (W5-1284, fixed `aa5f42e0`); the self-answer on X11 PASS (vx); the typist named by id (W5-1341, open) | vb, vx |
| W4-47 | 17 of 18 byte-identical; one carries `details.accessRequest` over stdio only (W5-1285, open) | this Mac (vb) |
| W4-51 | PASS on stuck input, 4 of 4; the words (W5-1247, owner) | X11 (vx) |
| W4-77 | PASS with the loop free (up 4 to 10 ms after the kill); about 2.9 s with the loop blocked 3 s (W5-1248, owner) | X11 (vx) |
| W4-69 | NOT RUN. Two RandR monitors did not take on Xvfb | X11 (vx) |
| W4-71 | NOT RUN. No part read a point's two answers | — |
| W4-35, W4-11, W4-12, W4-14, W4-19 | NOT RUN. These are the macOS guest's cases, and W5-1303 and the budget stopped them | macOS VM |

## The real X11 desktop (step 4)

Ubuntu 24.04.5 desktop arm64, GNOME 46 on Xorg by autologin, in vg's `yam-v5l-*` run copies at 8 GiB. The guest's load was 0.0 to 2.3.

| Case | Result | Evidence (vg/) |
|---|---|---|
| The server's own answers: the session x11; the WM check is GNOME Shell; `_NET_WM_CM_S0` owned; Composite, RECORD, SHAPE, XInput and XTEST; an xterm reparented into mutter-x11-frames | PASS | `lin/runL3/step4-server.txt`, `lin/runL6/step4-server.txt` |
| CC-16, a VNC move inside the typing | PASS, 4 of 4 and 6 of 6, with at most 1 key after the move | `lin/runL3/f.log`, `lin/caseL6b.sh` |
| CC-16, a move about 0.1 s before the first key | **FAIL, 5 of 5** (W5-1304 / W5-1322) | `lin/runL3/e.log` |
| L1226-1: shift held 9 s, a granted type | PASS: CONTROL_BUSY, KEY_HELD, wait-for-release; "vgaz" reached xev with state 0x0 after the release | `lin/runL3/c-vga-1.txt` |
| W5-1026 allowed while shift is held | PASS in run d. Run c gave OUTCOME_UNKNOWN "mark could not be hidden… Try again." (W5-1305, fixed `73e0afd1`) | `c-vgc-1.txt`, `c-vgb-1.txt` |
| W3A-90, frames through MCP | PASS at 1 window (p95 214 ms) and at 50 windows (p95 281 ms), guest load 0.9; at 3,500 windows NOT RUN | `vin/framesmcp.mjs` |
| Never stuck (SIGSTOP holding shift and a button, the broker killed, both, the replacement); CC-03/04/06 against the oracle page; W3A-93; PA-19; W3B-63; the X11 suite under mutter | NOT RUN (vg's tool budget) | — |

## CA-V04 (step 5) and CA-D03 (step 6)

- **CA-V04: NOT RUN**, by the owner's word: the portal sitting comes later, and the task is not started. vg saw `portal-first-call.sh` refuse in the x11 session with exit 4. That is not a Wayland call. CC-20's acceptance and a failing portal call are both unshown, so CA-V04 stays unticked.
- **CA-D03: NOT RUN** in the Windows guest, by the owner's word (2026-11-01). No QEMU was started. The task is implemented against the fake and the Windows reader's own tests, which run in the gate (6 live cases skip off win32). The spike against design §13.4 was not read in this run. W5-1282 (Windows terminals by executable) is shown as data only, by vb's harness. CA-D03 stays unticked and `blocked`.

## The budgets (step 7)

- **Linux X11 in Docker (vx).** Idle VM load was 0.6 to 2.8, and up to 13.6 under 16 busy loops.
  - Screenshot broker totalMs p95: 62 to 66 ms idle, 182 to 207 ms loaded.
  - Dispatch per event p95: 1.2 ms idle, 2.15 ms loaded.
  - Decision overhead: at most 3 ms idle and at most 14 ms loaded. This is an upper bound only; W5-1251 says why the budget is unshown under load.
  - Stop: Yam's events end at or before the trigger, and a held button is up 1 to 105 ms after it.
  - The ask's hold: 25,006 to 25,012 ms, then PERMISSION_REQUIRED carrying the request.
- **This Mac (vb).** At load 11.7 to 14.4, a refused call's decision overhead p95 was 3.55 to 4.45 ms over HTTP: PASS against ≤ 5 ms.
- **The Linux desktop (vg).** Frames p95 214 ms at 1 window and 281 ms at 50.
- NOT RUN:
  - the comparison with wave 4's numbers, and the stop-to-silence budget under load (vx's budget);
  - the macOS VM's budgets (W5-1303);
  - Windows (the owner).

## What earlier waves deferred (step 8)

PASS (vb). The NOT RUN list and the carried findings are where the owner's answers put them:
- CA-K08's "required on pull requests" and CI: NOT RUN until the owner certifies (W5-1245 is CI's apt line);
- the five-person review: replaced by the owner's UAT (2026-10-25);
- CA-V01, V02, V03 and V05 and CA-X10: wave 6.

## What wave 5 draws: EX-03 and EX-04 (step 9, the prompt's D)

- **On this Mac, the app's renderer (vw).** `see`, `see-rules`, `small-held`, `broker-gone-frames` and `stop-keys-follow-undo` pass, 79 of 79. On step 9's own terms, these failed and were then fixed:
  - no state drew the "another program" pause, and the give-back request was drawn only by its own test: W5-1263, fixed in part by `a4426444`; the service-gone state is still only in its own test;
  - the words mutation: W5-1262, fixed `f96ba554`;
  - the getting-started page and the support matrix said sentences Yam does not say: W5-1260 and W5-1261, fixed `4a30c7f5` and `201137f4`;
  - the hour mapped to 2h: W5-1266, fixed `b73dd084`;
  - the fixture's "You (cockpit)": W5-1269, fixed `58be9ade`.
- **The cockpit** at 80×24, 111×33 and 120×40 (golden copies): 190 tests pass (vw). In a true terminal (vg):
  - L1223-1 PASS on GNOME and macOS;
  - L1221-1 PASS;
  - L1208-1 FAIL while a pause showed (W5-1320, fixed `968b5b8a`);
  - the deny prompt one line too tall at 80×24 (W5-1321, fixed `d2994560`, `3bb20e8d`).
- **On GNOME at scale 1 and 2 (vg).**
  - PASS: W5-1211's rows; W5-1206's banner, which needs grants that name Yam; W5-1205's one-ask card at 1214×550.
  - The small window with no tray, AppIndicator disabled and an attended grant live: FAIL (W5-1317, fixed `b001fbd4`). The live re-check at `3bb20e8d`: NOT RUN. There is no packaged Yam Test at this head (HTTP 504). The fix is unit-tested only (`tray-watched.test.ts`).
  - With `YAM_APP_SMALL_WINDOW=1`: PASS, a 380×300 window after the close.
- **In the macOS VM at 200 % (vg).**
  - W5-1024's mark in a dark bar: PASS. The light bar: NOT RUN; the macOS 26 bar did not change with the defaults.
  - W5-1206's banner and the disabled Allow: PASS.
  - W5-1222 and L1222-1: PASS.
  - The line for a Mac without the CLT: FAIL. W5-1311 is open, and W5-1309 is fixed.
- **Not drawn by any part:**
  - Wayland's readiness row and refusals (no such strings exist at this head);
  - Windows' rows;
  - the mark on Xvfb's two monitors (W4-69);
  - NOT_HELD, BUTTON_HELD, OUT_OF_SCOPE and CHECK_FAILED/NOT_TAKEN as a person reads them;
  - a point's two answers.
- **The contact sheet** for the owner's EX-07 sign-off, at the final head `3bb20e8d`: `.local/reports/2026-11-07-computer-control-wave-5-verification/close/sheet/index.html`, made by `YAM_SEE_SHOTS` and make-sheet.mjs in the gate's worktree: 896 images and 129 cockpit frames at the see pass's own sizes. The pass ran at load 5.6 to 11.3 with 3 of 3 tests passing. The new states are on it (access-, session- and small-program-paused, and access- and small-gives-back). vw's extra sizes (607×275 @2x, 111×33) are not: they are only on vw's sheet at `e31a313c`. At `e31a313c` it is vw's, `.local/reports/2026-11-07-computer-control-wave-5-verification/vw/sheet/index.html`, with 1,141 images and 175 cockpit frames, 111×33 included.
- **The release review (CA-V03)** does not exist yet: it is wave 6.

## Trying to break it (step 10, the prompt's E)

| Attempt | Result |
|---|---|
| The stop from every trigger, with the broker's loop blocked, during a 50-event batch and with a button held (X11, none and openbox) | PASS, 32 runs (vx) |
| A SIGKILLed MCP server holding a button | PASS with the loop free; about 2.9 s with it blocked (W5-1248, owner) (vx) |
| An agent answering its own request through the screen: Xvfb, GNOME, macOS at 2.0 | PASS on each (vx, vg) |
| The inert rule with `*` (W2U-44) and a paste counted as typing (W4-43) | FAIL at the broker (W5-1284, fixed `aa5f42e0`); the banner PASS on GNOME and macOS (vg) |
| The launch-refusal fixture through MCP, the CLI and raw /op | 17 of 18 byte-identical (W5-1285, open) (vb) |
| Talked into a terminal: `script(1)` inside a Linux ssh login approving as the person | FAIL (W5-1280, fixed `7527e8d2`). Re-checked live at `3bb20e8d`: refused with the remote-login words; the request stays pending; the oracle is empty (close). W1B-15 still escapes, as known and deferred to wave 6 (vb) |
| A scripted client retrying every refusal | PASS: 3 made, 37 refused with 429, another agent not crowded out (vb) |
| Scripts answering for the person over ssh (macOS) | PASS: "Only a person can do this" (vg) |
| The service restarted onto a terminal's broker | FAIL (W5-1310, owner) (vg) |
| A broker frozen by SIGSTOP | FAIL on macOS and GNOME (W5-1300, fixed `649e6573`; W5-1314, fixed `bdb9327d`). Re-checked at `3bb20e8d` on GNOME, the CLI half only. With the broker SIGSTOPped, a person's `yam access status` says "Yam's background service is running and has not answered; waiting up to a minute for it (pid 3829)." once, then waits (close, `runC/1300-frozen.txt`). The app's half: NOT RUN (no packaged build). |
| Tests that leave processes behind (this Mac, containers) | PASS with a note: everything gone by +10 s (W5-1286) (vb); in containers only zombies of PID 1 (vx) |

## This verification's fixes, re-checked

The fix part showed each fix's regression test failing before and passing after, with unit, jsdom or headless-Chromium tests (`fix/` logs). Its closing runs exited 0: the build; the screens, cli, tui, adapter-display, adapter-ax, surface-control and desktop suites; typecheck, ESLint, repo-checks and `docs:check` (`fix/c3-final.out`).

The close part re-ran each where it runs:
- **The whole gate at `3bb20e8d`**: PASS (see [Gate](#gate)).
- **Linux X11 in Docker at `3bb20e8d`**: CI's X11 job steps PASS, both window-manager modes and the scenarios. This covers W5-1305's adapter-display change on Xvfb. The Linux leg FAILS one test (W5-1361, a new overlap at 380×254 dark that the see pass names; the macOS gate's see pass drew no such overlap).
- **The GNOME desktop at `3bb20e8d`**: run copy `yam-v5l-runc1` of `yam-v5l-ready`, with keyring-empty.sh and a restart. Yam was built in the guest from a clean clone of `3bb20e8d` (tar sha256 `059a24b9…`); the session was x11 (gnome-shell's `XDG_SESSION_TYPE`); guest load 0.1 to 8.3, this Mac's 3.6 to 7.6. The broker was a terminal's, started by the person's first command, because there was no packaged app.
  - W5-1280: PASS. An ssh login's `script(1)` approve was refused with the remote-login words, and the request stayed pending. Its `yam access status` says "an unnamed program … Yam cannot tell which agent or person this is", which is not the person, but in other words than approve's (W5-1362).
  - W5-1300, the CLI's words with the broker frozen: PASS.
  - W5-1326: the pairing by name and the grants by id held, so it was used, not tested.
  - W5-1306/1318: NOT SHOWN. vgb's first ask was screen.view, not a type into the terminal.
  - W5-1317, W5-1314, W5-1315 and W5-1300's app half: NOT RUN. `package:test` fails on an upstream HTTP 504 on this Mac and in the guest.
  - The see pass in the guest (Ubuntu's fonts): FAIL, one new finding, W5-1363. The words rule W5-1262 added flags "portal" inside a person's project name, "customer-portal-acceptance-tests", in session-first-run at 1440×900 dark (`runC/1361-see-ubuntu.txt`).
- **The macOS VM: NOT RUN** (close's tool budget, and the screen-capture cases wait on W5-1303). That leaves these unseen live in a guest: W5-1309 (a Terminal typed into by hand), W5-1312 (the doctor's Automation timeout), W5-1316/1327 (an agent's refusal naming vga) and W5-1307 (a request across a new login). Whatever verifies the line next re-verifies every W5 fix (STEP 3).

## Findings

### The implementer's (W5-01 to W5-1232)

These are filed in [progress/wave-5.md](wave-5.md), "Findings". There are 520:
- 482 fixed or built;
- 23 closed otherwise;
- 3 kept by the coordinator's call: W5-961, W5-986 and W5-1040;
- 12 open, none high. W5-418 (medium; on GNOME an agent's quick clicks are sometimes refused "Something still holds the pointer") is the open one of medium or higher. The low and test-only ones are W5-87, W5-312, W5-380, W5-956, W5-988, W5-1066, W5-1080, W5-1159, W5-1160, W5-1177 and W5-1232.

The calls the owner may reverse at the UAT stand: W5-1027 (a remote login is not the person, fixed `f001a7b2`) and W5-1205. This verification re-ran W5-1023/1025, W5-1024, W5-1026, W5-1027, W5-1205, W5-1206, W5-1211 and W5-1222 live, under step 9 and step 10 above.

### This verification's (W5-1245 to W5-1363)

| Id | Sev | Finding | Found by | State |
|---|---|---|---|---|
| W5-1245 | low | CI's X11 job does not install libxtst6, though the record calls the x11ci image "CI's apt line plus libxtst6" | vx | open: CI |
| W5-1246 | low | design §8 quoted another program's refusal in words the driver does not say | vx | fixed `145a1123` |
| W5-1247 | low | after another program's XTEST lets go of the agent's held button, its next move and up answer CONTROL_BUSY with no word that the button is no longer down | vx | open: the owner |
| W5-1248 | low | a SIGKILLed MCP server's held button stays down while the broker's loop is blocked (about 2.9 s against 4–10 ms) | vx | open: the owner |
| W5-1249 | low | drop.test.ts (4 of 25 once) and W4-75's clipboard retake (once) failed under concurrent load | vx | reopened: `3b373de8` does not hold under load (W5-1402) |
| W5-1250 | low | after openbox exits, the WM cases still run and fail on that X server (a stale `_NET_SUPPORTING_WM_CHECK`, inferred) | vx | fixed `d2a41fb2`; re-verified (second run) |
| W5-1251 | low | input answers carry no decision/adapter split, so the decision budget under load is unshown | vx | open: the owner |
| W5-1260 | medium | the getting-started page said Windows and Wayland sentences no code says | vw | fixed `4a30c7f5` |
| W5-1261 | low | the support matrix's Wayland and Windows rows put words in Yam's mouth | vw | fixed `201137f4` |
| W5-1262 | medium | the words check flagged none of Wayland's internal names | vw | fixed `f96ba554` |
| W5-1263 | medium | the see pass drew neither the "another program" pause nor the give-back request; the service-gone state is only in its own test | vw | fixed `a4426444`, `d2b23347`; re-verified (second run), with W5-1441 |
| W5-1264 | low | at 1214×550 the chip for another program's pause said only "Paused" | vw | fixed `cc1929f7`, `20f75e95` |
| W5-1265 | low | Agents and tools speaks in developer words; the cockpit's Tools list cuts names at 120×40 | vw | fixed `7e2c9812`, `eb752dd1`; re-verified (second run), with W5-1421 |
| W5-1266 | low | "Allow for an hour" paired with `--until 2h`; the app sends 1h | vw | fixed `b73dd084` |
| W5-1267 | low | at 380×254 the give-back sentence sits below the fold while Allow is live | vw | open: the owner |
| W5-1268 | low | at 607×275 @2x Session's chip cuts a short app name | vw | fixed `6095019e`, `f5948cac`; re-verified (second run), with W5-1405 |
| W5-1269 | low | the fixture's "You (cockpit)" is a value no code writes | vw | fixed `58be9ade` |
| W5-1270 | low | a person is shown an X display's name (":99") | vw | open: the owner |
| W5-1271 | low | "these apps" for a request on one app | vw | fixed `588bf315`, `301bceae` |
| W5-1272 | low | W4-22's fix was no longer guarded | vw | fixed `3f94deea` |
| W5-1280 | medium (security) | on Linux, `script(1)` inside an ssh login passed as the person and approved | vb | fixed `7527e8d2` |
| W5-1281 | low | the agent's own held modifier is enveloped PERMISSION_REQUIRED | vb | open: a decision on the contract's codes |
| W5-1282 | medium (Windows) | Windows terminals by executable are neither terminals nor sensitive by name | vb | open: Windows (the owner) |
| W5-1283 | low | a clipboard write naming no session crashed with a TypeError | vb | fixed `5fdd9cd4` |
| W5-1284 | medium (security) | W4-43's paste rule skipped the clipboard a known program gets on Allow | vb | fixed `aa5f42e0` |
| W5-1285 | low | 1 of 18 refusal fixtures differs over the real stdio binary | vb | fixed `1618d4c7`, `fb15317b` (W5-1404); re-verified (second run); W5-1456's test open |
| W5-1286 | low (test words) | a killed run's worker went on for 3 s or more; "at once" says more than the run shows | vb | fixed `2348ca54`; re-verified (second run) |
| W5-1300 | medium | a frozen broker: Access says "Yam is running" with old counts, and `yam access status` blocks without words (macOS and GNOME) | vg | fixed `649e6573`, `655c5807` (W5-1414); W5-1415 open |
| W5-1301 | low | the record's "broker killed with serve up" case cannot reach "service gone": serve restarts it | vg | fixed `8621ccc1` (the record page) |
| W5-1302 | low | the You panel named a Stop on the chip that was not there | vg | fixed `17ee5d7a` |
| W5-1303 | medium | macOS's screen-capture re-confirmation prompt in copies of `yam-v4v-granted`; it blocks every macOS screen-capture case | vg | open: the owner's prompt |
| W5-1304 | medium | a person's move about 0.1 s before a batch does not pause it (CC-16) | vg | fixed `c82ff021`, `100123e7` (W5-1400); re-verified live (second run) |
| W5-1305 | low | under mutter, a type failed OUTCOME_UNKNOWN "…screenshot… Try again." with retryable false | vg | fixed `73e0afd1` |
| W5-1306 | low | a notification into a terminal took the risk sentence for the action | vg | fixed `5654813f` |
| W5-1307 | medium | a request pending across a new login named "an agent Yam does not know" | vg | fixed `e0252a8f` |
| W5-1308 | low | the contract's small-window case cannot be reached on Ubuntu's image without disabling AppIndicator | vg | fixed `b5b83058` (the contract page) |
| W5-1309 | **high** | on a Mac without the CLT, a Terminal used by hand was not the person; W4-10 was shown only under `script(1)` | vg | fixed `a75fee8d`, `5c7ff112` (W5-1430); re-verified live at `fd3d9c6c` |
| W5-1310 | medium | "Start Yam's service again" adopts a broker a terminal command started, where computer control is refused | vg | open: the owner |
| W5-1311 | medium | on a Mac without the CLT the doctor names `osascript`, and over ssh "macOS did not say which program", for one broker | vg | fixed `8b0e817c`, `1530504f`, `ce276e86`, `f3585ef4`, `65441e7c`; re-verified (second run); W5-1432 the owner, W5-1481 open |
| W5-1312 | medium | the ax doctor raised macOS's Automation prompt and then said only "did not answer within 5000 ms" | vg | fixed `12719e02` |
| W5-1313 | medium | a `surface input` with no session was logged as typing whose outcome is unknown | vg | fixed `77616575` |
| W5-1314 | medium | with serve stopped and the broker killed, the chip still said "Yam is running" | vg | fixed `bdb9327d` |
| W5-1315 | low | "Yam's service stopped" next to a red button labelled only "Stop" | vg | fixed `b0b521e0` |
| W5-1316 | low | a paired agent was named by its MCP clientInfo name | vg | fixed `fe15d359` |
| W5-1317 | medium | on GNOME with no StatusNotifierWatcher, closing Yam left no window, small window or tray mark | vg | fixed `b001fbd4`, `4af0a931` (W5-1411); re-verified live at `fd3d9c6c` |
| W5-1318 | low | the GNOME notification's title, the same root as W5-1306 | vg | fixed `5654813f` |
| W5-1319 | low | Session's card named "an agent Yam does not know", the same root as W5-1307 | vg | fixed `e0252a8f` |
| W5-1320 | low | at 80×24 with a pause, the cockpit's header dropped "no project open" | vg | fixed `968b5b8a` |
| W5-1321 | low | at 80×24 the deny prompt made the frame one line too tall | vg | fixed `d2994560`, `3bb20e8d` |
| W5-1322 | medium | the same as W5-1304, seen again | vg | fixed with W5-1304 |
| W5-1323 | high | the inert rule did not engage with grants on `*` | vg | **withdrawn**: by design (§10.2; `namesYam` skips wildcards); the rig's `front()` was undefined |
| W5-1324 | low | Access said each ask of an access_request twice | vg | fixed `0f1445a7` |
| W5-1325 | low | at 607×275 @2x a tooltip runs off the window's right edge | vg | reopened: `97d11866` fixed the connect choices; Stop's tooltip still runs off (W5-1482) |
| W5-1326 | medium | `--agent <paired name>` was granted and applied to no agent | vg | fixed `c09b5a41` |
| W5-1327 | low | an agent's refusal named it by its clientInfo name, the same root as W5-1316 | vg | fixed `fe15d359` |
| W5-1328 | low | an approve from a Terminal is not given back: the next type was re-planned onto that Terminal (PLAUSIBLE) | vg | open: the owner |
| W5-1329 | low-medium | Ctrl+K, "Access", Return opened Allow's "For how long…" over a request card (PLAUSIBLE) | vg | fixed `86c66d3b`; re-verified live (second run) |
| W5-1340 | medium (security) | W5-1280's residual: a command run under tmux, or daemonised, inside an ssh login (fix continuation 0's note) | fix | open: a design answer |
| W5-1341 | low | when W5-1284's typist is counted, it is shown by id (`a_…`), not by name | fix | fixed `a3695d05`; re-verified live (second run); two agents of one name: the owner (W5-1440) |
| W5-1360 | low | the owner's UAT sheet said its Mac leg runs "Yam built at the final head" from `yam-w5m-ready3` (Yam `62d697cb`), and its GNOME leg cloned `yam-w5l-ready14` (Yam `f6f69fe9`); no base held Yam at this head | close | fixed in the sheet (local, git-local): the GNOME leg is `yam-v5l-final` at `3bb20e8d` (no packaged Yam Test in it yet, HTTP 504); the Mac leg says Yam must be rebuilt there |
| W5-1361 | low | at `3bb20e8d`, the Linux leg's see pass (Debian bookworm's fonts) finds the small window's Deny and More answers overlapping in small-unpaired at 380×254 dark. It passed at `e31a313c` in the same recipe, so a fix or the fonts' layout is the cause (not traced). It is not seen on macOS or Ubuntu | close | fixed `c139805a`, `2af9bc3c`; re-verified (second run) |
| W5-1362 | low | for one caller, `script(1)` inside an ssh login, `yam access status` says "an unnamed program … Yam cannot tell which agent or person this is", while `yam access approve` says "It runs in a remote login over ssh". Both refuse, but in two different answers | close | fixed `c35a768f`, `429b962b` (W5-1433); re-verified live (second run) |
| W5-1363 | low | W5-1262's new wayland-term words rule flags "portal" inside a person's own project name ("customer-portal-acceptance-tests"), so the see pass fails on Ubuntu (session-first-run, 1440×900 dark). A word inside a person's own name is not Yam's vocabulary | close | fixed `fc7564e7`, `ecdbac24`; re-verified (second run) |

## Still open, and whom each waits for

**After the fourth run, at `cfc44557` (PASS WITH FIXES):**
- **Fixable, test only** (they do not fail the wave, as W5-956 and W5-1080 do not): W5-956 and W5-1080. W5-1640 (`consent-link.test.ts`'s W4-99 bound under load) was fixed after the run.
- **Live re-checks still owed:** W5-1547 and W5-1618 (the small window with the service not answering or stopped; on Linux it needs an attended grant to stay), W5-1613 on macOS (the renderer's fix, shown live on GNOME), W5-1441's Playwright state (by the owner's word). They go to the owner's UAT sitting or the next session that holds a grant.
- **The owner:** W5-1600 (the settle bound, now also at no load), W5-1602 (a scroll reported `succeeded` with no wheel, with W5-1490's question), W5-1615 (Access's Requests while the service cannot be read), W5-1619's rest (the stopped state's subtitle, sentence and page Stop, against W2U-24, W5-1185 and W5-1067); and the third run's list below, which stands. W5-1303's answer: "Leave it to my UAT".
- **The tasks:** CA-D05 waits for PA-19 on macOS (a capture, W5-1303) and its absence under mutter; CA-D06 for W4-71 read live by a verifier; CA-D03 and CA-V04 for the owner's Windows and Wayland sittings.
- **Outside this line:** W5-1245 (CI) and W5-1282 (Windows).

**After the third run, at `c440e105`:**
- **Fixable, for the next fix session** (they keep the wave FAIL): W5-1512 (drop.test.ts's W3B-68 case under load; needs Xvfb runs), W5-1513 (the no-copy case's acceptance), W5-1570 (Access's words when the service has not answered), W5-1571 (the palette's "Session" landing on Access; trace first).
- **Live re-checks still owed:** W5-1547 (the small window with the service not answering; it needs an attended grant so the small window stays), W5-1441's Playwright state (by the owner's word, not here).
- **The owner:** W5-1510 (a screen-saver reset after a hand), W5-1511 with W5-1490 (Chromium's late drag loop; may an unreceived click be `succeeded`), W5-1491 (the settle bound under load), W5-1535 (grant advice for a holder Yam refuses), W5-1550 (a test registry outside the state directory); and the second run's list below, which stands. W5-1303's answer: "Leave it to my UAT".
- **Outside this line:** W5-1245 (CI) and W5-1282 (Windows).

**After the second run, at `fd3d9c6c`:**
- **Fixable, for the next fix session** (they keep the wave FAIL):
  - W5-1413: the X11 suite under mutter. Trace whether the bench or the driver fails.
  - W5-1402 and W5-1403: W5-1249's fix and W4-75's case under load.
  - W5-1412: a mutter-aware no-copy case, which reads CLIPBOARD's owner after the helper ends.
  - W5-1415: trace which of Shell.tsx's triggers marks a frozen broker gone.
  - W5-1456: a whole-envelope regression test across MCP, the CLI and raw /op.
  - W5-1480 to W5-1484 (this close).
  - W5-1421's footer.
  - W5-1484 (medium): CI's X11 job fails 3 drag-across-calls cases at `fd3d9c6c`, with no WM and under openbox. Trace `46c4ce8c` (W5-1418) first.
- **Live re-checks still owed** (fixed, shown by unit tests only): W5-1414, W5-1416 (the minimised case), W5-1417 (Chrome's request), W5-1418 on GNOME, W5-1441's Playwright state, and W4-48 and W4-82 under mutter.
- **The owner:**
  - W5-1303: the macOS suite and the macOS screen-capture cases, kept for the UAT ("Leave it to my UAT", 2026-11-08).
  - W5-1432: should Access offer "Open the setting" while osascript holds the broker?
  - W5-1401: may CI's apt line gain xserver-xephyr?
  - W5-1440 = W5-1455: how should two agents of one name be told apart?
  - The first run's questions, which still stand: W5-1310, W5-1267, W5-1270, W5-1247, W5-1248, W5-1251, W5-1328, W5-1340, W5-1281, W5-1027 and W5-1205.
- **Outside this line:** W5-1245 (CI) and W5-1282 (Windows).

The first run's list, as it was at `3bb20e8d`:

- **Fixable, for the next fix session** (they keep the wave FAIL): W5-1361 and W5-1363 (the Linux see pass at `3bb20e8d`), W5-1362, W5-1304/W5-1322, W5-1311, W5-1263's service-gone state, W5-1329, W5-1341, W5-1265, W5-1268, W5-1325, W5-1249, W5-1250, W5-1285 and W5-1286.
  - W5-1304's trace: log the helper's raw-event times (`on_raw`, `PHYSICAL['last']`) against xev's in the Linux guest, to see whether the motion reaches the helper before the batch's first checkpoint. Xvfb has no physical device.
  - W5-1311 needs the macOS guest to confirm before the words change.
- **The owner:**
  - W5-1303: answer or decline macOS's screen-capture prompt in a base made from `yam-v4v-granted` and one from `-granted-clt`. Screenshot: `vg/shots/OWNER-macos-screen-bypass-prompt.png`.
  - W5-1310: should "Start Yam's service again" adopt a broker a terminal command started?
  - W5-1267: must the give-back sentence be in view before Allow at 380×254?
  - W5-1270: "the screen named :99", or "your screen" when it is the session's only display?
  - W5-1247 and W5-1248: the words and the budget for a button let go by another program, and by a dead MCP server with the loop blocked.
  - W5-1251: whether input answers should carry a decision/adapter split.
  - W5-1328: should an approve from a Terminal give the focus back?
  - W5-1340: a design answer on sessions under tmux or daemonised inside a remote login.
  - W5-1281: the contract's codes.
  - W5-1027 and W5-1205: the implementer's calls, kept for the UAT.
- **Outside this line:** W5-1245 (CI) and W5-1282 (Windows).

## CA-X09, CA-X10 and EX-08

CA-X10 (the owner's rounds) and EX-08 fold into the owner's UAT, which is wave 6's CA-V05 (the owner, 2026-10-25). CA-X09's screens below 1100×760 stand as wave 4's verification left them. This run added W5-1264, W5-1268 and W5-1325 at 607×275 @2x, and W5-1267 at 380×254.

## Where it ran (step 11)

The fourth run's table is in [The fourth run](#where-the-fourth-run-ran-contract-step-11), the third run's in [The third run](#where-the-third-run-ran-contract-step-11); the second run's is in its own section. The table below is the first run's.

Each cell is PASS, FAIL or NOT RUN, with the reason. "macOS" is this Mac, where nothing injects. Windows is the Windows guest, arm64 (the owner, 2026-10-30).

| Step | macOS | macOS VM | Linux desktop, Xorg | Linux desktop, Wayland | Linux X11, openbox | Linux X11, no WM | Windows | CI |
|---|---|---|---|---|---|---|---|---|
| 1. Gate and suites | PASS at `e31a313c` and `3bb20e8d`; `package:test` PASS at `e31a313c`, NOT RUN at `3bb20e8d` (HTTP 504) | the build PASS; the suite at 2.0 NOT RUN (W5-1303, budget) | Yam built at `e31a313c` and `3bb20e8d`; the see pass FAILS on Ubuntu (W5-1363); the X11 suite under mutter NOT RUN (budget) | NOT RUN (the owner) | PASS at `e31a313c`; at `3bb20e8d` CI's steps PASS, and the leg FAILS one test (W5-1361) | PASS at `e31a313c`; at `3bb20e8d` CI's steps PASS, and the leg FAILS one test (W5-1361) | NOT RUN (the owner) | NOT RUN (until certified) |
| 2. W4 fixes | views, words, broker, MCP: PASS but W4-22 (fixed); W4-17 and W4-21 inconclusive | NOT RUN (budget) | W4-48 and W4-82 live NOT RUN | NOT RUN | 16 PASS; 19 NOT RUN as reverts | the same | NOT RUN | NOT RUN |
| 3. Owner's decisions | PASS but W4-43 (fixed) and W4-47 (W5-1285) | W4-10 FAIL then fixed `a75fee8d`; live re-check NOT RUN | W5-1027 PASS; W5-1280 fixed | NOT RUN | W4-18, W4-51 and W4-77 PASS (W5-1247, W5-1248); W4-69 NOT RUN | the same | NOT RUN | NOT RUN |
| 4. Real X11 desktop | — | — | server answers, CC-16 inside, L1226-1 and W3A-90 at 50 PASS; CC-16 before **FAIL** (W5-1304); never-stuck, PA-19, W3A-93 and W3B-63 NOT RUN | — | — | — | — | — |
| 5. CA-V04 | — | — | portal refuses in x11 (exit 4) | NOT RUN (the owner) | — | — | — | — |
| 6. CA-D03 | fake and reader tests PASS in the gate | — | — | — | — | — | NOT RUN (the owner) | NOT RUN |
| 7. Budgets | decision overhead PASS (≤ 5 ms) | NOT RUN (W5-1303) | frames PASS at 1 and 50 windows | NOT RUN | PASS where measurable (W5-1251) | the same | NOT RUN | NOT RUN |
| 8. Deferred | PASS (read) | — | — | — | — | — | — | — |
| 9. What wave 5 draws | PASS after fixes; W5-1263's rest, W5-1265, 1268 and 1325 open | PASS but the CLT line (W5-1311); light bar NOT RUN | PASS after fixes (W5-1317 fixed, its live re-check NOT RUN, W5-1320) | NOT RUN | — | — | NOT RUN | — |
| 10. Try to break it | PASS but W5-1284 (fixed), W5-1285 and W5-1286 | PASS; W5-1300 and W5-1310 FAIL | PASS; W5-1280 and W5-1300 FAIL, fixed; W5-1280 re-checked live PASS at `3bb20e8d` | NOT RUN | PASS (W5-1248) | PASS | NOT RUN | NOT RUN |

Also NOT RUN: x86_64 (there is none here) and real Mac and Windows hardware (the owner's own check after wave 6).

- **This Mac:** Apple M3 Ultra, 28 cores, macOS 26.6.2, arm64. Load 2.9 to 25.2 across the gates.
- **The macOS guest:** Lume 0.6.1. Run copies `yam-v5v-run1` to `-run4` were made from `yam-v4v-granted` (no CLT) by vg's restore.sh, which keeps the machine id. 8 GiB, backingScaleFactor 2 by the guest's own report, guest load 1 to 31 at the build and 1 to 9 after.
- **The Linux guest:** Ubuntu 24.04.5 desktop arm64, its checksum checked against the record (vg `iso/`; the gpg signature NOT RUN, as there is no gpg on this Mac). Bases `yam-v5l-installed` (before Yam and any grant), `yam-v5l-base` and `yam-v5l-ready` (Yam at `e31a313c`), and close's `yam-v5l-final` (Yam at `3bb20e8d`). GNOME on Xorg only, never Wayland. Guest load 0.0 to 2.3.
- **The X11 images**, all removed after their runs:
  - vx's: `yam-v5vx-linux` `4d96fa765133`, `-linux-full` `6d21c9a974d6`, `-x11` `78b20ab9a6c1`, `-x11ci` `a47c987dd43d`, `-gnome` `88af5b1019e8`;
  - close's: `yam-v5vc-linux` `d351b637000d`, `-linux-full` `fd33ae120629`, `-x11` `6a61189c3290`, `-x11ci` `63a71984763c`.
- **Windows:** NOT RUN.

## Evidence

Everything is under `.local/reports/2026-11-07-computer-control-wave-5-verification/` (local only), with a REPORT.md, or the report in its return, per part:
- `v0/`: the gate at `e31a313c`, the guard and the package;
- `vx/`: docker/, rig/, legs-*, work-*;
- `vg/`: bin/, guest/, lin/, shots/, run*/;
- `vw/`: revert and mutate results, the sheet at `e31a313c`;
- `vb/`: revert/, break/;
- `fix/`: before and after logs, `c*-final.out`;
- `close/`: the gate at `3bb20e8d`, package-test, chain-docker.log, legs-x11/, work-x11ci/, lin/ (up.sh, cases.sh, runC/, shots/), sheet/.

The fourth run's evidence is under `.local/reports/2026-11-09-computer-control-wave-5-verify-4/` (ux/, ug/, um/, uw/, fix/, close/: the gate, rev/, linux/, lin/ with run/s1 and run/s2, sheet/), the third run's under `…-wave-5-verify-3/`.

The implementer's reports are in `.local/reports/2026-10-30-computer-control-wave-5/`.
