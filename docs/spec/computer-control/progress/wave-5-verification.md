# Wave 5 — adversarial verification

Verifier: separate sessions, not the implementer's, run as one workflow by the coordinating session · Dates: 2026-11-07 to 2026-11-08 (local) · Subject: `computer-control-wave-5` at `e31a313c` (code `b497d98e`, plus `c4d9ff41`, one test's expected sentence; the rest above `b497d98e` is the record). Local `main` went from `3e1d6598` (the pre-5 head) to `e31a313c` by a fast-forward, and then to `3bb20e8d` with this verification's fixes (34 commits, `e31a313c..3bb20e8d`). Nothing was pushed: `origin` is unchanged.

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
| W5-1249 | low | drop.test.ts (4 of 25 once) and W4-75's clipboard retake (once) failed under concurrent load | vx | open: fixable, not reached |
| W5-1250 | low | after openbox exits, the WM cases still run and fail on that X server (a stale `_NET_SUPPORTING_WM_CHECK`, inferred) | vx | open: fixable, not reached |
| W5-1251 | low | input answers carry no decision/adapter split, so the decision budget under load is unshown | vx | open: the owner |
| W5-1260 | medium | the getting-started page said Windows and Wayland sentences no code says | vw | fixed `4a30c7f5` |
| W5-1261 | low | the support matrix's Wayland and Windows rows put words in Yam's mouth | vw | fixed `201137f4` |
| W5-1262 | medium | the words check flagged none of Wayland's internal names | vw | fixed `f96ba554` |
| W5-1263 | medium | the see pass drew neither the "another program" pause nor the give-back request; the service-gone state is only in its own test | vw | fixed in part `a4426444`; the service-gone state open, fixable |
| W5-1264 | low | at 1214×550 the chip for another program's pause said only "Paused" | vw | fixed `cc1929f7`, `20f75e95` |
| W5-1265 | low | Agents and tools speaks in developer words; the cockpit's Tools list cuts names at 120×40 | vw | open: fixable, not reached |
| W5-1266 | low | "Allow for an hour" paired with `--until 2h`; the app sends 1h | vw | fixed `b73dd084` |
| W5-1267 | low | at 380×254 the give-back sentence sits below the fold while Allow is live | vw | open: the owner |
| W5-1268 | low | at 607×275 @2x Session's chip cuts a short app name | vw | open: fixable, not reached |
| W5-1269 | low | the fixture's "You (cockpit)" is a value no code writes | vw | fixed `58be9ade` |
| W5-1270 | low | a person is shown an X display's name (":99") | vw | open: the owner |
| W5-1271 | low | "these apps" for a request on one app | vw | fixed `588bf315`, `301bceae` |
| W5-1272 | low | W4-22's fix was no longer guarded | vw | fixed `3f94deea` |
| W5-1280 | medium (security) | on Linux, `script(1)` inside an ssh login passed as the person and approved | vb | fixed `7527e8d2` |
| W5-1281 | low | the agent's own held modifier is enveloped PERMISSION_REQUIRED | vb | open: a decision on the contract's codes |
| W5-1282 | medium (Windows) | Windows terminals by executable are neither terminals nor sensitive by name | vb | open: Windows (the owner) |
| W5-1283 | low | a clipboard write naming no session crashed with a TypeError | vb | fixed `5fdd9cd4` |
| W5-1284 | medium (security) | W4-43's paste rule skipped the clipboard a known program gets on Allow | vb | fixed `aa5f42e0` |
| W5-1285 | low | 1 of 18 refusal fixtures differs over the real stdio binary | vb | open: fixable, not reached |
| W5-1286 | low (test words) | a killed run's worker went on for 3 s or more; "at once" says more than the run shows | vb | open: fixable, not reached |
| W5-1300 | medium | a frozen broker: Access says "Yam is running" with old counts, and `yam access status` blocks without words (macOS and GNOME) | vg | fixed `649e6573` |
| W5-1301 | low | the record's "broker killed with serve up" case cannot reach "service gone": serve restarts it | vg | fixed `8621ccc1` (the record page) |
| W5-1302 | low | the You panel named a Stop on the chip that was not there | vg | fixed `17ee5d7a` |
| W5-1303 | medium | macOS's screen-capture re-confirmation prompt in copies of `yam-v4v-granted`; it blocks every macOS screen-capture case | vg | open: the owner's prompt |
| W5-1304 | medium | a person's move about 0.1 s before a batch does not pause it (CC-16) | vg | **open: fixable, not reached** |
| W5-1305 | low | under mutter, a type failed OUTCOME_UNKNOWN "…screenshot… Try again." with retryable false | vg | fixed `73e0afd1` |
| W5-1306 | low | a notification into a terminal took the risk sentence for the action | vg | fixed `5654813f` |
| W5-1307 | medium | a request pending across a new login named "an agent Yam does not know" | vg | fixed `e0252a8f` |
| W5-1308 | low | the contract's small-window case cannot be reached on Ubuntu's image without disabling AppIndicator | vg | fixed `b5b83058` (the contract page) |
| W5-1309 | **high** | on a Mac without the CLT, a Terminal used by hand was not the person; W4-10 was shown only under `script(1)` | vg | fixed `a75fee8d` |
| W5-1310 | medium | "Start Yam's service again" adopts a broker a terminal command started, where computer control is refused | vg | open: the owner |
| W5-1311 | medium | on a Mac without the CLT the doctor names `osascript`, and over ssh "macOS did not say which program", for one broker | vg | **open: fixable, not reached** |
| W5-1312 | medium | the ax doctor raised macOS's Automation prompt and then said only "did not answer within 5000 ms" | vg | fixed `12719e02` |
| W5-1313 | medium | a `surface input` with no session was logged as typing whose outcome is unknown | vg | fixed `77616575` |
| W5-1314 | medium | with serve stopped and the broker killed, the chip still said "Yam is running" | vg | fixed `bdb9327d` |
| W5-1315 | low | "Yam's service stopped" next to a red button labelled only "Stop" | vg | fixed `b0b521e0` |
| W5-1316 | low | a paired agent was named by its MCP clientInfo name | vg | fixed `fe15d359` |
| W5-1317 | medium | on GNOME with no StatusNotifierWatcher, closing Yam left no window, small window or tray mark | vg | fixed `b001fbd4` |
| W5-1318 | low | the GNOME notification's title, the same root as W5-1306 | vg | fixed `5654813f` |
| W5-1319 | low | Session's card named "an agent Yam does not know", the same root as W5-1307 | vg | fixed `e0252a8f` |
| W5-1320 | low | at 80×24 with a pause, the cockpit's header dropped "no project open" | vg | fixed `968b5b8a` |
| W5-1321 | low | at 80×24 the deny prompt made the frame one line too tall | vg | fixed `d2994560`, `3bb20e8d` |
| W5-1322 | medium | the same as W5-1304, seen again | vg | open, with W5-1304 |
| W5-1323 | high | the inert rule did not engage with grants on `*` | vg | **withdrawn**: by design (§10.2; `namesYam` skips wildcards); the rig's `front()` was undefined |
| W5-1324 | low | Access said each ask of an access_request twice | vg | fixed `0f1445a7` |
| W5-1325 | low | at 607×275 @2x a tooltip runs off the window's right edge | vg | open: fixable, not reached |
| W5-1326 | medium | `--agent <paired name>` was granted and applied to no agent | vg | fixed `c09b5a41` |
| W5-1327 | low | an agent's refusal named it by its clientInfo name, the same root as W5-1316 | vg | fixed `fe15d359` |
| W5-1328 | low | an approve from a Terminal is not given back: the next type was re-planned onto that Terminal (PLAUSIBLE) | vg | open: the owner |
| W5-1329 | low-medium | Ctrl+K, "Access", Return opened Allow's "For how long…" over a request card (PLAUSIBLE) | vg | **open: fixable, not reached** |
| W5-1340 | medium (security) | W5-1280's residual: a command run under tmux, or daemonised, inside an ssh login (fix continuation 0's note) | fix | open: a design answer |
| W5-1341 | low | when W5-1284's typist is counted, it is shown by id (`a_…`), not by name | fix | **open: fixable, not reached** |
| W5-1360 | low | the owner's UAT sheet said its Mac leg runs "Yam built at the final head" from `yam-w5m-ready3` (Yam `62d697cb`), and its GNOME leg cloned `yam-w5l-ready14` (Yam `f6f69fe9`); no base held Yam at this head | close | fixed in the sheet (local, git-local): the GNOME leg is `yam-v5l-final` at `3bb20e8d` (no packaged Yam Test in it yet, HTTP 504); the Mac leg says Yam must be rebuilt there |
| W5-1361 | low | at `3bb20e8d`, the Linux leg's see pass (Debian bookworm's fonts) finds the small window's Deny and More answers overlapping in small-unpaired at 380×254 dark. It passed at `e31a313c` in the same recipe, so a fix or the fonts' layout is the cause (not traced). It is not seen on macOS or Ubuntu | close | **open: fixable** (`close/legs-x11/test.log`) |
| W5-1362 | low | for one caller, `script(1)` inside an ssh login, `yam access status` says "an unnamed program … Yam cannot tell which agent or person this is", while `yam access approve` says "It runs in a remote login over ssh". Both refuse, but in two different answers | close | **open: fixable** (`close/lin/runC/1280-status-ssh-script.txt`) |
| W5-1363 | low | W5-1262's new wayland-term words rule flags "portal" inside a person's own project name ("customer-portal-acceptance-tests"), so the see pass fails on Ubuntu (session-first-run, 1440×900 dark). A word inside a person's own name is not Yam's vocabulary | close | **open: fixable** (`close/lin/runC/1361-see-ubuntu.txt`) |

## Still open, and whom each waits for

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

The implementer's reports are in `.local/reports/2026-10-30-computer-control-wave-5/`.
