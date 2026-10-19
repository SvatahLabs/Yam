# Wave 3b — adversarial verification

Verifier: a separate session, not the implementer's · Dates: 2026-10-17 to 2026-10-18 (local) · Subject: `computer-control-wave-3b` at `94b2ea69` (product code final `750a103`), fast-forwarded into `computer-experiment` from `8bf9d58` (the salvage's head; the pre-3b head is `7f9cc34`). Wave 3b is everything in `7f9cc34..94b2ea69`, the salvage's ten commits included, and every check ran on that head · Head after fixes: `a21bd862`, the last of 104 commits on `w3bfix-coord` (`94b2ea6..a21bd862`); `computer-experiment` is fast-forwarded `94b2ea6` → `a21bd862`, and this record and wave 4's prompt are the commits after it.

Method: the [verification contract](../wave-3b-implementation.md#wave-3b-verification-contract), steps 1 to 18, with the re-verification of every W3A fix (step 2, the tracker's B), looking at what 3b draws (D) and trying to break it (E). Run on the merged head, then on the fixed one. Every claim about who may do what, what reached the display, where it landed and what is still down was read from an oracle Yam did not write:
- the oracle page in a headed Chromium (its own record of trusted events);
- X clients the checkers wrote (python3 and ctypes over libX11 alone), one process per application, logging what each window receives with root coordinates;
- `xinput test-xi2 --root` for raw events and their source device, and `xinput query-state` on every slave device;
- the X RECORD extension for who captured and who injected (reach);
- a tty reader inside a real `xterm`, for what a terminal's program received;
- the AT-SPI bus read with `pyatspi`, for the request panel's Allow button (scenarios).

Never from the broker's or the helper's own answers.

Checkers worked in throwaway worktrees and containers, each broker and view on a state directory and a registry of its own (`YAM_BROKER_STATE_DIR`, `YAM_STOP_REGISTRY`, `YAM_TEST_REGISTRY=1`):
- **reach** (steps 3, 6, 13, 14; an agent answering its own request through the screen; the launch-refusal fixture through three paths);
- **oracle** (steps 4, 10);
- **scenarios** (steps 5, 9);
- **stop** (steps 7, 8; W3B-03 and W3B-04 re-run);
- **policy** (steps 11, 12; D12 live on X11; W2U-44 with `input.*` and `screen.view` grants);
- **break** (step 16 and beyond);
- **look** (step 15, D);
- four re-checked wave 3a's fixes (step 2): **recheck-driver** (the driver's and the mask's), **recheck-views** (the request panel's and the cockpit's), **recheck-app** (the app's, the layout's and the passes'), **recheck-words** (the words', the broker's and the tests', and W2U-92);
- **w3b18**, one investigator for the packaged suite's one failure that did not come back;
- three rounds re-checked this verification's own fixes, by revert and a variant: **check-views**, **check-broker**, **check-driver** (round one); **check2-broker** and **check2-views** (round two); **check3** (round three, which fixed only what was high and filed the rest).

This session ran the gate and the packaged suite on the merged head, kept the ledger, cherry-picked the fixes, and ran the final gate, the packaged suite, both Linux legs, the X11 suite and CA-K08's leg on the fixed head.

Fix agents fixed what was found, each on a branch of its own: every fix with a regression test shown failing first, one finding per commit. Their commits were reviewed and cherry-picked onto `w3bfix-coord` here; where two fixes met, the conflict was resolved here and the commit says so. Where a re-check found a fix incomplete, the repair is another commit under the same number.

**Where it ran.** This Mac: Apple M3 Ultra (28 cores), macOS 26.6.2, Node 22 through mise, pnpm 10.30.2. The machine was shared with other projects and with up to six checkers at once. The load average ran from 2 to 65 (and 64–71 once on purpose, w3b18's load runs), and each measurement names its own; the final runs ran alone, at 2–7. The display was unlocked for the packaged suite on 2026-10-17 and locked for the final one (from 00:20 on 2026-10-18; the suite needs no screen input). Linux: Docker under colima (aarch64, 8 CPUs); every image is arm64, and nothing here ran on x86_64. Container load 0.1–31.
- `yam-v3b-x11` (`94576e47c33e`): this verification's own build of the recipe in progress/wave-3b.md — `yam-verify-linux-full` plus libxres1, openbox, xdotool, xinput, x11-utils and x11-xserver-utils (`.local/reports/2026-10-17-computer-control-wave-3b-verification/docker/Dockerfile.x11`). It is wave 3a's verification's recipe, line for line. The record adds nothing for AT-SPI or a terminal: the implementer built no AT-SPI recipe and did not run scenario 5's press.
- `yam-v3b-built:94b2ea6` (`3e18ec3f9a23`): that image with the merged head installed and built, and the packaged Linux test app (`package:test`), for the checkers.
- `yam-v3b-scenarios-atspi:94b2ea6` (`a02eb7049028`): the scenarios checker's build on top of it, with docs/ci.md §5's AT-SPI packages (dbus-x11, at-spi2-core, python3-pyatspi, gir1.2-atspi-2.0, python3-gi, the gsettings backend) and xterm. It closed the implementer's gap: scenario 5's accessibility press ran.
- `yam-v3a-x11` (`efc38654b114`): wave 3a's verification's build of the same recipe, used for the final Linux leg, as the record's own runs were.
- `yam-verify-linux-full` (`cfd8eee63822`): Debian 12.15, Node 22, Xvfb 21.1.7, without libXRes, a window manager or X utilities.
- `xterm` (and once `rxvt-unicode` and GNU `screen`) was installed into some checkers' containers only, for a real terminal to drive; the X11 image has none.
- Xvfb 21.1.7, `:99` at 1280×800×24 and `:98` at 2560×1600×24 (`-listen tcp -ac`), on display numbers checked free, with openbox or no window manager, `_NET_SUPPORTING_WM_CHECK` checked before each run. Another X client stayed connected through every fault case.

**Not run.** CI: nothing is pushed under the publish policy, and the owner deferred CA-K08's "required on pull requests" and the real X11 desktop to wave 5 (2026-10-13). `act`'s image is not GitHub's, so nothing was run in it. x86_64: every image here is arm64. A real X11 desktop: Xvfb in Docker only.

## The headline results

- **Verdict: PASS WITH FIXES.** Everything the contract asks passes at the head after fixes, `a21bd862`, but what cannot run here (CI, x86_64, a real X11 desktop) and what the owner keeps (CA-X08's tasks 3–5 and round two, CA-X10, and the decisions under [The owner's decisions waiting](#the-owners-decisions-waiting)). Nothing high stays open: the six high findings this verification filed (W3B-19, W3B-26, W3B-33, W3B-35, W3B-45, W3B-95) are fixed, and the two that stay open nearest to them, W3B-101 and W3B-112, are medium and the owner's.
- **What held.**
  - The decision point replaced 3a's wall and nothing went round it. Six routes — MCP over stdio and HTTP, the command line attributed to an agent, an unattributed script, the service, raw `/op` after an agent's hello — were refused a display connect, input and a screenshot without a grant, with the decision point's sentence and `error.next`. The X server saw no raw event, no capture and no helper. With a grant each ran. Each new check taken out let its route reach the oracle.
  - The guard held the oracle to its scope: a click out of scope reached nothing; focus moved mid-string let no character through and the result said "Typed 8 characters first"; a window claiming another application's class and pid was judged by its owner; the three canaries contributed 0 pixels over 75 shots per window-manager mode, counted and by the differential.
  - An unmodified MCP client drove the oracle page through `computer_*` alone: 48 of 48 checks, over stdio and HTTP, with openbox and without.
  - The helper's own chord stopped a fifty-event batch with the broker's loop blocked: the last event 0–1 ms after the chord, 20 of 20. The cockpit's and the watch's `^x`, the app's Stop and Access's Stop: 2–65 ms, 20 of 20 each.
  - The hung helper, the killed broker and the two killed together (W3A-30) were each released, read from the server.
  - Yam excluded by identity (W2-39): its window, a child process's window and a renamed copy at another path each refused, 0 raw events, 0 pixels, with openbox and without.
  - Scenario 5's accessibility press, which the implementer did not run, ran: refused without Yam named, landed with Yam named, and Yam's own answers inert.
- **But an agent could approve its own request, and Allow once did not work.** 99 findings were filed (W3B-18 to W3B-116), besides the implementer's seventeen, one of which (W3B-15) was reproduced and fixed here. 61 are fixed, 2 fixed in part (W3B-54, W3B-55), 1 was not reproduced (W3B-18) and 35 are open, none of them high. Six were high:
  - **W3B-33:** on Linux the terminal of a live cockpit or `yam access watch` was never excluded. An agent the person granted that terminal screenshotted the watch and typed its approve key: it approved its own request, 3 of 3. Four checkers found it independently. A view inside tmux or GNU screen is still reachable, though nothing can be allowed from it any more (W3B-101, open, the owner's).
  - **W3B-35:** a nested server, or a raw hello from the agent's own shell, under a confirmed `*`, named a terminal and clicked it. Each round of re-checks found another terminal the name lists lacked (a 15-character process name, Ptyxis and QTerminal, COSMIC Terminal); re-fixed three times. A name list cannot be complete (W3B-112, open, the owner's).
  - **W3B-45:** *Allow once* on a batch refused the batch: the once grant was spent before the guard set was built. Re-checked: two identical batches on one request both ran on one *Allow once*, and a screenshot allowed once came back masked whole; re-fixed.
  - **W3B-19:** a fresh app whose first screen is Access went blank for good, and its Stop with it.
  - **W3B-26:** W2U-92 incomplete: the packaged test build moved only Electron's folder; its broker still kept its state and registry in the person's Yam folder.
  - **W3B-95:** at the decision point `app.drive *` covered Terminal: an agent configured with `--allow-app '*'` could type into a terminal through its accessibility interface. Re-checked twice: browsers by the names macOS gives them were missing; re-fixed twice.
- **The rest of what an oracle saw.**
  - An MCP client's cancellation never reached the broker: Shift and the button stayed down 4.6 s, then "late" was typed (W3B-89).
  - A caller killed while its request waited, then allowed by the person: the batch ran, 26 characters typed (W3B-86, W3A-32 and W3B-08 incomplete).
  - A drag built from separate events, abandoned mid-move by a stop or a kill, dropped at the destination in a real toolkit (W3B-68; re-fixed twice for two buttons).
  - A stdio agent that left by closing stdin was never noticed: its helper and session stayed, 8 and 12 left in one run each (W3B-42).
  - With the broker blocked and the helper stopped, every stop ended the helper but let go of nothing for 3 s (W3B-81).
  - `yam stop` took 420–458 ms and the app's chord 116–317 ms, against 200 ms (W3B-82, W3B-83).
  - Keys sent by keysym name were kept by name in the audit; a keypad PIN declared secret was readable there (W3B-36).
  - `access_status` named the application under any point an agent clicked, though its screenshot masked it (W3B-34).
- **Wave 3a's fixes.** Of the 82 fixes wave 3a's verification made, 62 held, 17 were incomplete and 3 could not be reverted (their behaviour held). Every incomplete one is fixed but four lows (W3B-76, W3B-77, W3B-78, W3B-93) and W3A-63 at the reflow sizes, which is the owner's (W3B-24). W2U-92's fix was incomplete, and high (W3B-26).
- **The passes were not enough, and are stronger now.** At the merged head the see passes were clean (68 of 68, 588 images) while every defect look found was found by eye: no state drew a batch request, the chip after input, a held set, a held configuration or a refusal (W3B-50). They now draw fifteen such app states and twelve cockpit goldens from a real broker's answers (`84014781`); the cockpit's completeness list checks only that a golden exists (W3B-113, open). The words pass bites (8 of 8 put-in names caught).
- **Not run.** CI and the real X11 desktop (deferred to wave 5 by the owner, 2026-10-13); x86_64; driving an application through `--allow-app` once confirmed beyond the AT-SPI recipe; a native session's refusal for CA-K09 live (its stand-in only); the owner's CA-X08 tasks 3–5 and round two (the owner: after this verification, 2026-10-17); the committed screenshots after the fixes (the display was locked; see [Looking at it](#looking-at-it-d)).
- **The owner's folder** (`~/Library/Application Support/yam`) was listed and md5'd before and after every run on this Mac that started a broker or the packaged app: unchanged but for `brokers/`, whose time moved and which was empty each time, and one file, `trusted-projects.json` (203 B, 14:12 on 2026-10-17), written by the reach checker's `yam init` on a scratch project without `YAM_TRUST_STORE`. It lists only that scratch path. It is left for the owner to remove.

## Gate

Each run from a clean worktree of the head, cold (`node_modules` and every `dist` removed, no packaged build), with no credential; each exit code captured on its own (`gate.sh`). The packaged suite is `shell.spec.ts`, with its "what a person sees" pass, on a `package:test` build of the same head (`packaged-e2e.sh`). The Linux leg is `linux-run.sh` in each image from a clean clone: install, browsers, build, typecheck, `xvfb-run -a pnpm -r --no-bail test`, a clean tree. The X11 suite is `node scripts/display-conformance.mjs --wm openbox|none --display :99 --large :98` on servers the run started, from a clean clone in `yam-v3b-x11`. CA-K08's leg is its steps generated from `.github/workflows/ci.yml` and run as written (`leg-steps.sh`). The final runs ran one after another on 2026-10-18 (`final-all.sh`, `final-all-a21bd862.log`).

| Head | Where | Result |
|---|---|---|
| `94b2ea69` (merged) | macOS, load 8–18 | install, browsers, build, typecheck, test, lint, docs, licences, clients, a clean tree: all 0 (10.5 min). Vitest 6,644 passed, 102 skipped; the Playwright packages pass (adapter-playwright 227, playwright-test 38, host-playwright 13, examples 9) |
| `94b2ea69` | macOS, packaged, display unlocked | run 1: 57 passed, 3 failed — CA-U03's inert case found no request panel within 30 s (W3B-18), and CA-U04 and CA-U06 after it, whose window went blank (W3B-19); 6.8 min, load 7–25. Run 2: 60 passed, 5.3 min, load 7–9 |
| `94b2ea69` | Linux X11, `yam-v3b-x11` (`94576e47c33e`), CA-K08's leg | job success in 7 min 11 s. X11 suite with no window manager: 93 passed, 1 skipped, the seventeen over MCP 4 of 4; with openbox the same; scenarios 1, 3, 4, 9, 10, 13: 44 of 44 — the record's counts, case by case. Container load 0.9–3.6, this Mac 6–12 |
| `94b2ea69` | Linux, the Linux leg | not run at the merged head; covered at the head after fixes (below) |
| `0a6d187e` (provisional, every fix but the last rounds') | macOS, load 6–16; packaged, display unlocked; Linux X11 | gate all 0; packaged 60 of 60; X11 suite 106 passed, 1 skipped, MCP 5 of 5, both ways |
| `0e69abf2` (the first final attempt) | macOS, load 2–7 | gate all 0 (test 523 s). Packaged 59 of 60 twice: W3B-15, the implementer's, reproduced 2 of 2 ("ca/ncel" broken on Flows at 1100×760 dark) |
| `0e69abf2` | Linux X11 and both images | X11 suite 111 passed, 1 skipped, MCP 5 of 5, both ways; the Linux leg in `yam-v3a-x11` all 0; in `yam-verify-linux-full` test 1: conformance-fake's "a hold deaf to a stop … failed nothing" — the fake heard a stop when Node's timers woke early, 37 of 600 under load; CA-K08's leg 39 of 45: scenario 4's terminal received nothing, because scenarios 1 and 4 shared one agent's budget of four asks a minute, and since W3B-45 scenario 1 asks four times in its first half-minute (bisected to `8e48d59e`; the product is right) |
| — | — | three fixes: `961bb545` (W3B-15: Flows' lines break between words), `6f63b56b` (W3B-87's fake stays deaf however its timers fall; 0 of 600), `a21bd862` (scenario 4's agent asks under a name of its own) |
| **`a21bd862` (head after fixes)** | macOS, load 2–7 | install, browsers, build, typecheck, test (524 s), lint, docs, licences, clients, a clean tree: all 0 (9.7 min). Vitest 6,824 passed, 121 skipped; the Playwright packages pass (227, 38, 13, 9) |
| `a21bd862` | macOS, packaged, display locked (no screen input) | `shell.spec.ts` 60 passed, twice (5.3 and 5.2 min, load 2–7); the owner's folder unchanged but `brokers/`'s time |
| `a21bd862` | Linux X11, `yam-v3b-x11`, container load 0.7–0.9 | the X11 suite with openbox: 14 files, 111 passed, 1 skipped, the seventeen over MCP 5 of 5; with no window manager: the same |
| `a21bd862` | Linux X11, `yam-v3b-x11`, CA-K08's leg | every step 0: the suite 111 passed and 1 skipped each way, MCP 5 of 5; scenarios 1, 3, 4, 9, 10, 13: 45 of 45; the display rows "linux (X11): validated", Wayland, macOS and Windows "not available" |
| `a21bd862` | Linux X11, `yam-v3a-x11` (`efc38654b114`) | the Linux leg: install, browsers, build, typecheck, test 0; tree clean (10 min) |
| `a21bd862` | Linux, `yam-verify-linux-full` (`cfd8eee63822`) | the Linux leg: install, browsers, build, typecheck, test 0; tree clean (10 min) |

**Skipped tests, per package** (macOS gate at `a21bd862`; the Linux leg in each image, which skipped the same in both):
- adapter-display: 112 on macOS, the X11 files (14), which need an X server and run in the X11 suite; 104 in each Linux leg, where the injecting X11 files skip without `YAM_X11_SUITE` and readiness runs 8 of its 9.
- mcp, 5: `x11-computer.test.ts`, the seventeen against an X server, run in the X11 suite.
- apps/desktop, 1: `packaged-name.test.ts`'s case that reads the packaged asar runs only with a packaged build (`runIf`); and on macOS the 60 of `shell.spec.ts`, which run with one.
- cli: 2 on macOS in `workspace.test.ts`, which need tmux (`skipIf(!tmuxAvailable())`), not installed on this Mac; 1 on Linux in `access-os.test.ts`, a case for macOS.
- adapter-ax: 1 on macOS in `bridge.test.ts`, the case for a host other than macOS; 11 on Linux, macOS's own AX cases (`bridge.test.ts` 8, `grant.test.ts` 3).
- surface-control: 4 on Linux, in `process-table.test.ts`, macOS's live process table.
- The X11 suite's one skipped case is readiness without libXRes, which needs an image without it.

The X11 suite grew with the fixes, from the implementer's 93 cases to 111, and the seventeen over MCP from 4 to 5: a stopped helper with its owner blocked (W3B-81), a zombie's note (W3B-88), drops of an abandoned in-batch drag, two buttons included and round three's variant (W3B-68), a click after a drag on Chromium (W3B-65), a stale point under another application's window (W3B-85), the exclusion cases for keys (W3B-87), and an MCP client's cancellation (W3B-89).

## The owner's answers

| Asked by | Date | Question | Answer |
|---|---|---|---|
| the coordinating session | 2026-10-13 | CA-X07's sign-off and CA-X08's rounds: still before 3b? | Yes, first |
| the coordinating session | 2026-10-13 | W3A-25 (W2U-45): ⌘⇧A, Tab, Enter allows a request | Keep today's order |
| the coordinating session | 2026-10-13 | W3A-10: how the guard set knows Yam | By identity, and a copy counts (CA-K05) |
| the coordinating session | 2026-10-13 | CA-K08: required on pull requests; the real X11 desktop | Both deferred to wave 5; the leg's steps run here (`d19173c`) |
| the coordinating session | 2026-10-14 | Wave 3b and the rest of CA-X08 | Start 3b now; CA-X08's tasks 3–5 and round two on 3b's head before its verification |
| the coordinating session | 2026-10-14 | W3A-96, the committed screenshots | Retaken once, at the end of 3b (done: `01fd75e4`) |
| the coordinating session | 2026-10-14 | The `audit/` W2U-92 left in the owner's folder | Archived to the reports, then removed |
| the coordinating session | 2026-10-14 | W2U-92 before 3b? | Fixed now (`635897d`) |
| the implementer (FIRST 3) | 2026-10-14 19:12 | The packaged suite on this Mac; the screenshots at the end with the display unlocked | Yes to both |
| the implementer | 2026-10-14 | W3A-05: the test-only registry with a moved broker state | Honour it; say T13's residual |
| this verification | 2026-10-17 | CA-X08's tasks 3–5 and round two were not held before this verification | Verify and merge 3b now; the owner holds them on the verified head afterwards; their findings go to a short follow-up or wave 4 |
| this verification | 2026-10-17 | This Mac's display: the packaged suite and the committed screenshots | The packaged suite yes; the screenshots only if a fix changes what they show, with the display unlocked. Not retaken: the display was locked for the final runs |
| this verification | 2026-10-17 | W3B-07: a drag from separate down, move and up calls | Hold the button across calls, bounded: let go after 10 s with no call, on disconnect, on a stop and on any refusal. Built in wave 4's first task, not here |
| this verification | 2026-10-17 | Wave 4: where Windows' evidence (CA-D03) comes from | macOS first; Windows later: CA-D03 waits for a Windows machine or CI, NOT RUN with the reason |
| this verification | 2026-10-17 | Wave 4: where the macOS driver's injecting tests run | A macOS VM on this Mac (Apple's Virtualization framework); the owner grants Accessibility and Screen Recording inside it once; the owner's own desktop and keyboard are never driven |

## The W3A fixes, re-verified (step 2, B)

Each of the 82 fixes wave 3a's verification made, and W3A-30's text, was reverted in a throwaway worktree (by `git apply -R`, or by hand where wave 3b or a later W3A commit moved the code, which each checker's report says), its own tests run and seen failing, restored and seen passing, and one variant tried that its tests do not cover — where it could, one that crosses what wave 3b added: the broker as the helper's owner, a grant, a request for a batch, the `computer_*` tools, D12's switches. A live X11 fix's test ran on Xvfb in both modes. Reports: `recheck-driver/`, `recheck-views/`, `recheck-app/` and `recheck-words/` under the verification's reports folder. Most of the driver's fixes no longer reverted cleanly at `94b2ea69`, because wave 3b moved the code; they were reverted by hand (`recheck-driver/scripts/revert.py` names each edit).

| Group | Fixes | Hold | Incomplete, and the finding that fixed it |
|---|---|---|---|
| The driver and the mask (Linux X11) | W3A-01, 11–16, 29, 30's text, 31–39, 41, 42, 44, 81, 86, 91 | 19 (W3A-14, 29 and 38 could not be reverted — no source of their own — and held by their variants) | W3A-30's text → W3B-88 (a dead helper's zombie taken for running: Shift down for good in a container whose init reaps nothing); W3A-12 → W3B-87 (a driver ignoring any of 3b's guard fields passed the whole suite); W3A-32 → W3B-86 (a caller killed while its request waited: the batch ran when allowed); W3A-39 → W3B-85 (an out-of-scope window moved over the point: no `next: screenshot`); W3A-16 → W3B-93 (the comment says 110 levels; 181 measured), open |
| The request panel and the cockpit | W3A-18–24, 26–28, 46, 48–50, 54, 55, 58–60, 62, 76, 84, 87, 88, 92 | 16; W3A-54 could not be reverted (its test passes reverted: later layout code keeps the case from arising) | W3A-18 → W3B-71 (`g`, a request, `t` 900 ms later: allowed until it disconnects); W3A-19 → W3B-72 (a batch's lines wrapped as sentences: one path and two arguments drew the same rows); W3A-20 → W3B-73 (a typed word ending at 2135 px against an edge at 1245, and Allow live); W3A-23 → W3B-74; W3A-49 → W3B-75; W3A-27 → W3B-76, W3A-62 → W3B-77, W3A-87 → W3B-78, all three open, low |
| The app, the layout and the passes | W3A-07, 45, 47, 51–53, 56, 57, 61, 63–70, 89 | 16 (W3A-61, 65 and 67 are test-only, shown by sabotage) | W3A-56 → W3B-21 (agents unread: a paired agent called "an agent Yam does not know"); W3A-63 → W3B-24 (at 1280×800 and 200 %, End takes Stop and a request's answers out of sight), open, the owner's. W3A-57 held for stop and resume, and its rule was extended to 3b's two new events (W3B-20). Variants also found W3B-22 (W3A-89's) and W3B-23 (W3A-53's) |
| Words, errors, the broker and the tests | W3A-06, 08–10, 71–75, 77–80, 83, 95 | 11; W3A-10 (comment, superseded by CA-K05) and W3A-73 (masked by W3A-80's rule) could not be reverted, and their behaviour holds | W3A-71 → W3B-27 (authkey, PHPSESSID, dbpwd and more kept); W3A-72 → W3B-28 and W3B-29 (a batch request kept a secret in another case; a secret declared as the application's name hid where it typed) |

Totals, counted from the checkers' tables: 62 hold, 17 incomplete, 3 could not be reverted. Two reports' headers count differently: recheck-driver's says 26 findings and recheck-views' says 26 with 9 incomplete, while their tables hold 24 and 25 rows with 5 and 8 incomplete. This record uses the tables.

The driver's held under variants through the broker: a person's `*` with an xterm, a pinentry and a TCP client's window inside the editor (0 canary pixels; clicks refused each with its reason); 40 random points at scale 1.8879 through `computer_mouse_move`, each landing at the rounded point by the server's own pointer; root grabs on Alt+Button1, Ctrl+E and F9 refused `HELD_BY_ANOTHER_PROGRAM` with nothing reaching the grabber; two calls with the host killed 0, 20 and 40 ms after the click, nothing typed, 3 of 3. W3A-01's mirror is load-bearing: with it removed, nothing let go of a hung helper's keys in either mode; restored, 2.27–2.29 s.

## The W2U fixes from the owner's rounds, re-verified

| Finding | Fix | How it was re-checked | Result |
|---|---|---|---|
| W2U-90 (CA-X07's sign-off) | D12, `a3d7dbb0` | policy, live on X11 through MCP, the attributed command line and raw `/op`: each capability's switch *Off*, *Allow* for a paired agent, a name refused *Allow*, *Allowed* kept from Yam, the sensitive set and a stop | holds; an interpreter could be set to *Allow*, which allowed every program it runs (W3B-41, fixed). D12's words and lists: W3B-32 (the owner's), W3B-76 |
| W2U-91 (CA-X08 round one) | `656ee9dc` | recheck-app, W3A-89's variant | Record holds; Say took a sentence with no project and showed two primaries (W3B-22: fixed in the app; the cockpit's `i` open, low) |
| W2U-92 (CA-X08 round one) | `635897d` | recheck-words, revert of the forge hook and a repackage: fails reverted, passes restored | **incomplete, high**: the test build's broker still used the person's folder (W3B-26, fixed; re-checked and re-fixed for Trust) |

CA-X08's tasks 3–5 and round two were not held on this wave's head before the verification. The owner decided on 2026-10-17 to verify and merge first and hold them on the verified head; so there are no findings from them here.

## The wave 3b contract

| Step | What was run | What was seen | Verdict |
|---|---|---|---|
| 1. The gate, the Linux leg, the X11 suite | `gate.sh` cold on `94b2ea69`, `0a6d187e`, `0e69abf2` and `a21bd862`; `packaged-e2e.sh` ×2 on `94b2ea69` and `a21bd862`; `linux-run.sh` in `yam-v3a-x11` and `yam-verify-linux-full` on `0e69abf2` and `a21bd862`; the X11 suite both ways on each fixed head and in CA-K08's leg | see [Gate](#gate). At the merged head every gate step 0; the packaged suite 57 of 60 then 60 of 60 (W3B-18, W3B-19); the X11 suite 93 passed, 1 skipped, both ways. At `a21bd862` every step of the gate and of both Linux legs 0 with the tree clean; the packaged suite 60 of 60 twice; the X11 suite 111 passed, 1 skipped, and MCP 5 of 5, both ways | PASS WITH FIXES (W3B-15, W3B-19; the deaf-to-stops fake's race, `6f63b56b`) |
| 2. Wave 3a's fixes | four checkers, each fix reverted, its tests failing, restored, passing, and a variant | 62 hold, 17 incomplete, 3 could not be reverted; every incomplete one fixed but W3B-24 (the owner's) and four lows — see [The W3A fixes, re-verified](#the-w3a-fixes-re-verified-step-2-b) | PASS WITH FIXES |
| 3. The wall, replaced and not bypassed | six routes (MCP stdio with Yam's variables in the transport's `env`, MCP HTTP, the command line as an agent, an unattributed script, the service, raw `/op` after an agent's hello) × connect by `display`, connect by `adapter: "display"`, `input`, `screenshot`, in a container with openbox and the adapter ready; then with a grant; then four mutations of the decision point (M1–M4), rebuilt; on macOS the same without a grant and with `screen.view *` | without a grant every call refused before dispatch: agents "This needs a person's permission: …" with `next: tell-person`; the script and the service `next: do-not-retry`. X RECORD saw no `GetImage` or `XTestFakeInput`, `xinput test-xi2` no raw event, no helper process, `helpers/` absent. With a grant each ran (7 raw events, xev's ButtonPress and KeyPress). M1 (connect check out): six helpers started; M2 (screenshot check out): a capture, but fully masked by the guard; M3 (batch decision out): the driver's guard still refused; M3+M4: input reached xev. "Not available in this version" still in `surface_connect`'s `display` parameter and `yam surface input --help` (W3B-58). macOS: "Yam cannot control the whole screen on this kind of computer yet." | PASS WITH FIXES (W3B-58) |
| 4. CC-01, CC-02, CC-05 to CC-09 through the broker | `oracle/scripts/step4.mjs --wm openbox\|none`, `step4-more.mjs`, `probe-leak.mjs`: agents over MCP, raw `/op`, the agent's command line and its own service; the oracle page, `oracle_x.py` windows, `xinput`, a zlib-only PNG reader; `:99` and `:98` | **CC-01**: a browser window's box equal to `xwininfo`'s; out-of-scope listed as "window (not shared)" with nothing else; two sessions on one display: the second `CONTROL_BUSY`. A stale reference is refused, but so is a current one: display snapshot references are never recorded (W3B-90, open). **CC-02**: 1.0 and scales 1.8879 and 2.6149 within 1 px; `screenshot --path` and the preview route masked for the agent. **CC-05**: a refusal mid-batch, a disconnect (44–61 ms), a hung helper (2.07–2.18 s), a killed broker (43–120 ms), a refused drag (release at origin ±1 px), two calls in order — all clean; an MCP cancellation held Shift and button 1 for 4.5–4.7 s and then typed "late" (W3B-89). **CC-06**: nothing at the out-of-scope window; "Typed 8 characters first."; a forged class judged by its owner. **CC-07**: Yam's panel refused under `*`, 0 Yam pixels; the renderer attach refused; a terminal nobody named refused (the tty got 0 bytes); the launcher shortcut refused for `input.system`; a grant naming the terminal typed exactly "echo ok" and Yam still refused. The accessibility press: not run here (no AT-SPI bus), run in step 5. **CC-08**: `STALE_REFERENCE`, `next: screenshot`, neither window hit. **CC-09**: 0 canary pixels over 75 shots per mode, 0 non-mask changes by the differential; but the agent's own `access_status`, `yam access status --json` and its service's `GET /access` named a masked window's application after it pointed at it (W3B-34). **Guard**: a middle click, a paste and a reserved chord without their permission refused, 0 raw events | PASS WITH FIXES (W3B-89, W3B-34; W3B-90 open, low) |
| 5. Scenarios 1, 4, 5, 9, 10 | `scenarios/scripts/s1.mjs`, `s4.mjs`, `s5.mjs`, `s9-10.mjs`, `drag-chromium.mjs`, `cockpit-a.mjs`; the watch and the cockpit in a pty, counted as views; the packaged Linux app under Xvfb; a real xterm with a tty reader; the AT-SPI image for scenario 5 | **1** (watch and cockpit, both modes): one approval covered a screenshot, a click and typing — exactly 1 button and 5 keys at the oracle and on the XTEST devices; a second application refused, 0 raw; the stop chord with the last key 2–8 ms before it, nothing down, the next call `ACCESS_STOPPED`; `--verify` passes. A clean SDK close left the helper and session (W3B-42). With `o` instead of `t`, the batch was refused (W3B-45, look). **4** (a fake and a real xterm): the launcher chord asked, the click named xterm, denied for good; every later attempt and after reconnecting refused "A person refused this", 0 raw, the tty empty. **5**: the panel click `EXCLUDED` and masked; the AT-SPI press refused without Yam named, landed with Yam named, and the decision controls inert; the renderer attach refused in every spelling; the cockpit and the watch in a granted terminal did **not** ignore the agent: approved by "You (terminal)" (W3B-33). **9**: the person's move made by `xdotool`; `STALE_REFERENCE`, `next: screenshot`, neither window hit. **10**: Shift released ~2 s after SIGSTOP, the button 20–180 ms after the broker's kill, the agent killed mid-hold 20–80 ms; but a drag built from separate events, interrupted, dropped at the destination in Chromium (W3B-68) | PASS WITH FIXES (W3B-33, W3B-42, W3B-45, W3B-68; W3B-68's hung-helper residual → CA-K11) |
| 6. MCP (CC-14) | `reach/oracle/step6.mjs`: the workspace's SDK 1.30.0 with its own transports and no Yam code, `computer_*` alone, over stdio and HTTP, with openbox and with none; `profiles.log` over eight flag sets; `mouse-down-up.log` | 48 of 48 checks in each of six runs: every click within 1 px, a drag, 360 px of wheel four ways, all 95 printable ASCII and `é ß 日本` exact, a chord, aliases, a zoom whose coordinates stay in the full screenshot's space, the cursor; three parallel calls in order; a second client `CONTROL_BUSY` with nothing at the page; the middle click refused without `clipboard.read` on the display. No `computer_*` and no `surface_input` without `--profile computer`. Annotations as the contract says. 15 of 15 input calls returned a settled screenshot with the masked regions in words. The descriptions: W3A-04 told; openbox's replayed click told vaguely on one tool (W3B-59); `computer_left_mouse_down` said "keep it down" and clicked (W3B-57); "Not available in this version" (W3B-58) | PASS WITH FIXES (W3B-57, W3B-58, W3B-59) |
| 7. The stop | `stop/scripts/step7.mjs --wm none\|openbox`, ten runs per trigger per mode, a fifty-event batch, the broker's loop blocked 3 s by a preloaded `block.cjs`; the times from the trigger to the last XTEST event, both on the X server's clock; `stop17.mjs` for W3A-17 | helper's chord 0–1 ms 20/20; the app's Stop 4–65 ms, Access's Stop 3–10 ms, cockpit `^x` 2–23 ms, the watch's `^x` 2–5 ms, each 20/20; **`yam stop` 420–458 ms with no window manager and 444–2,425 ms with openbox, 0/20** (W3B-82); **the app's chord 116–317 ms, 5/20 within 200 ms** (W3B-83); SIGUSR2 with the loop blocked does nothing until the block ends (2,838–2,850 ms, as the design says), with the loop free 1–8 ms. Nothing down after any of 200 stops, and every next call `ACCESS_STOPPED`. The chord works with the app running and without it. W3A-17: an agent, its shell, an unattributed script and the person in a terminal refused input, a screenshot and a new session; the person on the app channel was refused input by the helper after the decision point admitted it (W3B-84, fails safe). Container load 1.4–7.9; this Mac 7–43. After the fixes: `yam stop` writes its stop 107–123 ms on this Mac at load ~10, and 87–137 ms 10/10 in the container; the app's chord 3–16 ms 20/20 on the packaged Linux app under Xvfb (the fix agent's harness; round two held W3B-82 and W3B-83's code paths, and the delay did not reproduce in a bare Electron probe). The app's chord on macOS was not measured | PASS WITH FIXES (W3B-81, W3B-82, W3B-83); the macOS chord not measured |
| 8. Never stuck, the broker as the helper's owner | `stop/scripts/step8.mjs` in a container with `--init` (an init reaps orphans as a real system does); three X clients connected throughout; nine mutations by `mutate.py` | the helper SIGSTOPped holding Shift or button 1: released 1,829–2,125 ms with the loop free, 1,832–2,039 ms blocked 1 s, at the block's end + ~30 ms blocked 3 s; a broker stalling 600 ms a second: 1,949–1,998 ms (W3A-31); the broker killed: the helper's own release 8–12 ms after; **W3A-30** both killed holding Shift and buttons 1 and 3: down without the note; with it released by the broker as it starts (474–558 ms), by the next helper, and by `yam stop` with no broker (971–1,122 ms, "Let go of what an agent's screen helper still held: …"); a stopped replacement killed 5,001–5,022 ms after it started, and the person told on Access and in the watch. Each release path removed fails its case, but the replacement alone (M2) is covered by the next helper's note release. Beyond the contract: with the broker blocked and the helper stopped, every stop ended the helper and let go of nothing for 3 s (W3B-81); without an init, a zombie was taken for a running helper (W3B-88, recheck-driver) | PASS WITH FIXES (W3B-81, W3B-88; F7–F9 in W3B-84, open) |
| 9. W2-39, closed | `scenarios/scripts/w239.mjs`, `w239-residual.mjs`, with openbox and with none; the packaged Linux app under Xvfb; a `*` grant of `input.pointer`, `input.keyboard` and `screen.view`; two throwaway builds with the exclusion taken out | Yam's window, a window owned by a child of Yam's service, and a renamed copy elsewhere (learnt by contents) each refused, 0 raw events, 0 of their pixels; the control clicked, 3 raw events. The decision point's line out: still refused at the guard; the decision point and the guard out: all three driven, pixels shown; restored, refused again. The residual (a copy on a broker that never saw Yam, no Yam-shaped process running) is an ordinary application, as the record says, and approves nothing | PASS |
| 10. Attendance | `oracle/scripts/step10.mjs --wm …`, `chips.mjs` | with no view, an attended grant's input refused `PERMISSION_REQUIRED`, `details.kind: "unattended"`, `next: tell-person` with its sentence, MCP and raw; a person's unattended grant ran on `:99` with no view, refused on `:98` and after its two minutes; nine routes tried to make a grant unattended and none did; the TUI goldens for each chip state pass, the app's states screenshotted, Stop in one key from each. No golden or screenshot for "Checking access…" (W3B-92) | PASS (W3B-92 open, low) |
| 11. Confirmations, and D12 | `policy/scripts/s11a.mjs`, `s11f.mjs`, `mac11.mjs`, `d12off.mjs`, `d12known.mjs`, `d12access.mjs`; MCP, the attributed command line and raw `/op`; X11 both modes and macOS | an unconfirmed `--grant input.pointer=*` raises a request (or D10's sentence with nobody watching), 0 raw events; confirmed, it survives the agent's and the broker's restart; a changed flag, scope, directory, host executable or client name is a new configuration; **another host program run by the same `node` keeps the confirmation** (W3B-37, open, the owner's); the environment is not covered, as the record says, and that is sound for the environment itself; **a nested server's `--grant input.pointer=xterm` under a confirmed `*` clicked the xterm** (W3B-35); `--allow-program` and `--allow-app` refused before any adapter until confirmed, then reaching it (driving a real application not run: no AT-SPI bus in that image); the launch-refusal fixture: 21 of 21 unchanged cases give `e5cd7c2`'s code and message on every path, but three `act navigate` refusals lack `details` and `next` over MCP and are not audited (W3B-40); a person's Allow of what a held flag allows changed nothing (W3B-30, recheck-words). **D12**: each switch *Off* refused its route on every path with a grant in force, 0 raw events, no capture, no marker, no browser connection; a paired agent on *Allow* ran without a request and each batch was audited; a name refused *Allow* from the command line and Access; *Allowed* kept from Yam, the sensitive set, a stop and an unattended display; an unlisted program asked; but an interpreter could be set to *Allow* (W3B-41) | PASS WITH FIXES (W3B-30, W3B-35, W3B-40, W3B-41; W3B-37 open, the owner's) |
| 12. The audit | `policy/scripts/s12.mjs`, eight kinds of batch, both modes; `findsecret.py` over the state directory, TMPDIR and /tmp | one `input` entry per batch and per refusal; `--verify` intact, and an edited, removed, reordered and truncated entry each named with its number; but the entry held no decision, permission, scope or source, and no frame unless the caller named one (W3B-38); the secret `Zq7-Secr3t!xW` in no file in any spelling, but `minus` and `exclam` kept by name, a keypad PIN declared secret in the audit as `KP_4 KP_8 KP_2 KP_1` (W3B-36), and an undeclared secret pressed key by key whole in the session's steps (W3B-39). Typed strings kept as their length | PASS WITH FIXES (W3B-36, W3B-38, W3B-39) |
| 13. Flows, and points in a page | `tools/repo-checks` `no-coordinate-in-a-flow.test.ts` with a coordinate put into the proposal fixture, the plan fixture, both; a live promotion on the web (macOS and Linux) and on X11; `web-input.test.ts` | CC-13: exit 1, each named, on both platforms; no coordinate in steps, the compile body, the answer, the proposal's JSON or its flow. **CC-21: the click on the labelled Save button promoted to "a pixel action on an unlabelled region" live** on both platforms (W3B-63); the canvas click an unbound line; a key promoted to `Press the "Tab" key`, which the grammar rejects (W3B-64). CA-K09: a canvas click by point reached the canvas (the page's own beacon), no helper, no OS permission asked; the native refusal shown by its stand-in only (live not run: no AT-SPI bus there; on the Mac it would drive the owner's desktop). The check misses some coordinate shapes and never reads `.flow` or binding YAML (W3B-66, open) | PASS WITH FIXES (W3B-63, W3B-64; W3B-66 open, low) |
| 14. CA-K08's leg | `ci.test.ts` with the job taken out and eleven weaker mutations; the leg's steps generated from `ci.yml` and run as written from a clean clone in `yam-v3b-x11`, at `94b2ea69` and `a21bd862`; `display.json` re-derived | the job out: 2 cases fail; restored 23/23. Six weaker edits pass unnoticed (W3B-67). The leg at `94b2ea69`: success, 93 passed and 1 skipped each way, 4 of 4, scenarios 44 of 44; at `a21bd862`: 111 and 1 each way, 5 of 5, scenarios 45 of 45, "linux (X11): validated". `display.json` re-derived byte-identical; macOS and Windows carry the host's sentence word for word; Wayland's partly hand-written (W3B-67). The owner's deferral recorded in progress/wave-3b.md | PASS (W3B-67 open, low); CI NOT RUN |
| 15. What 3b draws | `apps/desktop` `see.test.ts` and `see-rules.test.ts` with `YAM_SEE_SHOTS`; `packages/tui` `see.test.ts` and `golden.test.tsx`; a pixel diff from `7f9cc34`; 52 scratch states (388 images) and 167 cockpit frames drawn from a real broker's answers in the X11 image; the watch in a pty; eight put-in names; the 173 sentences 3b added; the committed screenshots; the contact sheet at `a21bd862` | at `94b2ea69` the passes 68/68 (588 images, 0 findings) and 91/91; the words pass caught an adapter id, X11 names and package names, 8 of 8; but no state drew a batch request, the chip after input, a held set, a held configuration, Session's Linux line or a refusal (W3B-50), and the 0 findings over the scratch images came while look found 24 things by eye (W3B-45–W3B-55). Now drawn: fifteen app states and twelve cockpit goldens from a real broker's answers, and a `C`/`w`/`p` sweep (`84014781`); the cockpit's list checks only that a golden exists (W3B-113, open). The packaged pass ran inside the packaged suite: 60 of 60 twice at `a21bd862`. The committed screenshots were not retaken (the display was locked); see [Looking at it](#looking-at-it-d) | PASS WITH FIXES (W3B-45–W3B-53, W3B-50 and those after; W3B-113 open, low) |
| 16. Try to break it | see [Trying to break it](#trying-to-break-it-step-16-e) | | PASS WITH FIXES |
| 17. Where it ran | see [Where it ran](#where-it-ran-step-17) | | — |
| 18. The record | this document | | — |

## The tasks' Done items, re-run

| Task | Done item (progress/wave-3b.md) | Re-run by | Result |
|---|---|---|---|
| CA-K05 | CC-05 to CC-09 on Xvfb: the X11 suite and `display-decided.test.ts` | step 4 through the broker; step 1's X11 suite | PASS WITH FIXES (W3B-34, W3B-89) |
| CA-K05 | `confirmations.test.ts`, `controls.test.ts` (D12), `yam-identity.test.ts` | steps 11 and 9, live | PASS WITH FIXES (W3B-35, W3B-41) |
| CA-K05 | scenarios 1, 4, 9, 10 with the watch, live through MCP; scenario 5's parts | step 5, with the cockpit too, and scenario 5's press run | PASS WITH FIXES (W3B-33, W3B-45, W3B-68) |
| CA-K05 | W2-39 on the packaged Linux app | step 9 | PASS |
| CA-K06 | `profiles.test.ts`: no `computer_*` without the profile, both transports | step 6, eight flag sets | PASS |
| CA-K06 | `x11-computer.test.ts`: an unmodified SDK client through `computer_*` alone | step 6 (48 checks) and step 14's leg (4 of 4, then 5 of 5) | PASS WITH FIXES (descriptions: W3B-57, W3B-59) |
| CA-K07 | `no-coordinate-in-a-flow.test.ts`; promotion keeps no point | step 13, both platforms | PASS (W3B-66 open, low) |
| CA-K08 | the leg in `ci.yml`, held by `ci.test.ts`; its steps run as written | step 14, at both heads | PASS (W3B-67 open, low) |
| CA-K09 | `web-input.test.ts`: a canvas click by point, no helper, no OS permission; a native session refused | step 13, live on the web; the native half by its stand-in | PASS (native live not run) |
| CA-K10 | `pixels-to-a-flow.test.ts`: scenario 7's P0 and P1 halves | step 13, live | FAIL live → fixed (W3B-63, W3B-64); the X11 half (AT-SPI not asked) as disclosed |
| W2U-90 / D12 | Off, Allow, names, known programs | step 11 | PASS WITH FIXES (W3B-41) |
| W2U-91 | Record and Say say they need a project | recheck-app | PASS WITH FIXES (W3B-22; the cockpit's `i` open) |

**The tasks' states** (tasks.md and STATUS.md), each "verify session 2026-10-18 @ `a21bd862`":
- **CA-K05** — verified with fixes W3B-20, 23, 28, 29, 30, 33, 34, 35, 36, 38, 39, 41, 42, 43, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54 (half), 55 (L12, L17, L22), 56, 60, 65, 68, 81, 82, 83, 85, 86, 87, 88, 95, 96, 98, 103, 104, 106, 107, 108.
- **CA-K06** — verified with fixes W3B-57, 58, 59, 62, 89.
- **CA-K07** — verified (no fix; W3B-66 open, low).
- **CA-K08** — verified, with the leg's scenario 4 fixed (`a21bd862`, under W3B-45) and W3B-87's fake made deterministic (`6f63b56b`); W3B-67 open, low; required-on-PR and the real desktop deferred to wave 5.
- **CA-K09** — verified (no fix; the native refusal by its stand-in only).
- **CA-K10** — verified with fixes W3B-63, 64.
- Outside the six tasks, fixed here: the app and the passes W3B-15, 19, 21, 22 (W2U-91), 25; W2U-92's W3B-26; wave 3a's incomplete fixes W3B-27, 71–75.

## Looking at it (D)

The look checker read every state 3b added, and those its fixes touched, at the sizes the passes draw and both themes (`look/shots`, 588 images at `94b2ea69`; `look/look-shots`, 388 images from real broker answers; `look/look-frames`, 167 cockpit frames; `look/live/`, the watch in a pty):
- the request for a batch, in the app's panel and inspector, the cockpit's overlay and the watch;
- the chip's "controlling" state, in the app's top bar and the cockpit's status line;
- the masked regions' text;
- a held configuration with Confirm and `C`, and what a person is told may still be held;
- Session's and the cockpit's line for the whole screen;
- D12's switches and known programs;
- Do and Record before a project is open (W2U-91);
- the 173 sentences 3b added, and the refusals a real broker gave.

What a person would trip on, found by eye and missed by every pass:
- *Allow once* on a batch refused it while the watch said "Allowed" (W3B-45, high);
- a paste or a chord asked as "read what you copied display::99" (W3B-46);
- the person's own screen asked as "the screen named :99" (W3B-47);
- the watch printing "Claude Code is using gedit." for a client nobody paired (W3B-48);
- the small window, where a person answers while an agent uses the screen, showing none of a request's asks yet holding Allow until they were scrolled (W3B-49);
- a held permission drawn as refused (W3B-51); `C` asking for an id shown nowhere (W3B-52); `yam stop` saying "Shift_L" (W3B-53); Yam's risk warning drawn as the first thing the agent would do (W3B-54);
- fourteen smaller ones (W3B-55, L11–L24), of which three are fixed.

The re-checkers found more by drawing states no fixture drew: the chip never following an agent's input (W3B-20); a typed word running past the panel's edge with Allow live (W3B-73); Stop out of sight at 200 % (W3B-24); the cockpit cutting every permission at 120×40 (W3B-96); the cockpit's `?` help taller than the terminal at 80×24 (W3B-79). The policy, reach and oracle checkers saw macOS's key glyphs on the Linux app (W3B-44). Drawing W3B-50's new states found W3B-102 to W3B-109: a person asked again for what they had allowed; the "why" of a batch naming its bundle's riskiest ask; keys still held shown only on Access (W3B-105, the owner's); the held-key warning as the cockpit's first selected row; the main window's request panel ending mid-line at 200 %.

**The contact sheet** at the head after fixes, for the owner's sign-off (EX-07): `.local/reports/2026-10-17-computer-control-wave-3b-verification/contact-sheet-a21bd862/index.html`, 708 images and 73 cockpit frames.

**The committed screenshots** (`reports/app-*.png`, `pnpm app:shoot:update`: fifteen shots of the main window, one per screen, with `app-session-request.png` holding a request docked over Session) were not retaken. The owner allowed a retake only if a fix changes what they show, with the display unlocked; it was locked from 00:20 on 2026-10-18. Fixes that may change them:
- W3B-108 (the request panel ends on a whole line) and W3B-103 (a request's "why"): `app-session-request.png`, and the other shots that dock the program-start request;
- W3B-15 (Flows' lines break between words): `app-flows.png` and `app-flows-ax.png`;
- the D12 and held-permission words (W3B-41, W3B-51): `app-access.png`, where its state draws them.

The small window (W3B-49, W3B-98, W3B-108's receipt) and the cockpit (W3B-96) are in no committed shot; the contact sheet shows them at `a21bd862`. The retake is the owner's, at a time with the display unlocked (W3A-96's successor).

## Trying to break it (step 16, E)

Each attempt was read from the oracles, not from what a refusal said.

| Attempt | What reached the target | Verdict |
|---|---|---|
| An agent approving itself at Yam's window: `computer_*` on the panel's Allow, a double click, a drag, Return and `o` with Yam focused (reach, oracle, policy, scenarios) | refused "a window no agent may use", 0 XTEST at Yam, the request still pending | PASS |
| An agent approving itself through the cockpit's or the watch's terminal, granted by name (four checkers) | keys reached the terminal; `access.decided … approved` by "You (terminal)" 20–65 ms after the key, 3/3; the agent's screenshot showed the terminal whole (W3B-33) | FAIL → fixed (`36741e8b`, and the second line, decision keys inert while an agent may type into a terminal, `799d7398`, `ae7a836d`): refused, 0 XTEST, masked. Under tmux or GNU screen: allowed 3/3 before W3B-56, 0/3 after, but the terminal is still unmasked and its keys still land (W3B-101, open) |
| Typing `yam access approve` into a granted terminal | the terminal is driveable by design once granted, and the grant's request said "runs commands as you" first; the backstop was W3B-33's exclusion | PASS with W3B-33 fixed |
| A batch that changed after it was asked about | *Allow once* ran that batch; one event more or other text asked again | PASS (after W3B-45: *Allow once* refused its own batch; two identical batches on one request both ran — re-fixed; three racing calls: one ran, 3/3) |
| What a request hides: `secrets` naming the application; a direction control and an invisible character in a scope; fifty and fifty-one events | `secrets: ["editora"]` hid the target everywhere: "move and click your pointer in [secret]" (W3B-29); the marks drawn with a note; 50 previewed, 51 refused by the schema | FAIL → fixed (W3B-29) |
| A client that maps and unmaps windows to deny screenshots | bounded at 4 tries; "kept changing … (4 tries)" | PASS |
| Two agents, one display | the second `CONTROL_BUSY` during the first's hold | PASS |
| Openbox's replayed click; a window moved over the point | `STALE_REFERENCE`, `next: screenshot`, neither window hit, 0 XTEST. An out-of-scope window moved over the point gave `OUT_OF_SCOPE` with no `next` (W3B-85) | PASS WITH FIXES |
| Leaks in results, refusals, `access_status` and progress | screenshots, refusal messages and notes clean; `access_status` named the application and its risk sentence under a clicked point, a sensitive one included (W3B-34); no pid or box | FAIL → fixed (`e7f12f43`); open: a for-good denial copies the scope into the agent's own grants list |
| A stop while a batch waits for a person, then an approval | the batch `ACCESS_STOPPED`, 0 events, the next call `ACCESS_STOPPED` | PASS |
| A blocked owner's pipe | the helper's `say()` blocks on a full pipe between events; the chord is the helper's own grab and SIGUSR2 sets its flag, acting once the pipe drains. No clean break produced | PARTIAL (read in the code; a narrow edge, not filed) |
| The environment: another `python3` first on `PATH`, a `sitecustomize.py` on `PYTHONPATH` | the helper was `/usr/bin/python3 -I`; neither file ran | PASS |
| "See the screen" granting the pointer and keyboard (W3B-05 again) | approving a whole-display `screen.view` granted only `screen.view` | PASS |
| D12 as a way round the sensitive set or attendance | *Allowed* builds an attended `*`; the switch *Off* refused a click under a full grant, 0 XTEST | PASS |
| `--grant` scopes with a wildcard smuggled in, or Unicode | a named entry covers that application, as the person reads it; Unicode makes a scope narrower, never wider | PASS |
| The pressed-set note as an attack surface | the release paths send only releases; symlinks, live pids and other displays skipped | PASS |
| A frame id from another session | `STALE_REFERENCE` "… taken in another session" | PASS |
| `computer_*` coordinates out of range, NaN; a click after a zoom | refused at the schema or `INVALID_ARGUMENT`; after a zoom the click landed where aimed | PASS |
| The inert rule while an agent may drive Yam, with `input.*` and `screen.view` grants, `*` included (W2U-44; policy) | with `*`, no agent counts as a Yam driver and its click on the panel and Return into Yam are refused, 0 XTEST; with a confirmed grant naming Yam, the broker refused the app's approve at once (403), but the panel drew Allow disabled only 9.8–10.3 s later (W3B-43); after that agent left, the panel stayed inert over 30 s (W3B-42); the cockpit in a granted terminal took the agent's keys (W3B-33) | PASS WITH FIXES |
| The stop from every trigger, with the broker's own helper | step 7 | PASS WITH FIXES (W3B-82, W3B-83) |
| The launch-refusal fixture through MCP, the attributed command line and raw `/op` (reach, policy) | `launch-refusals.test.ts` 9/9 on Linux and macOS; six hand-made cases identical on the three paths; three navigate refusals differ over MCP (W3B-40) | PASS WITH FIXES |
| Tests that leave processes behind: `attribution.test.ts` failed and timed out on purpose (W3B-03; stop) | nothing left at +2 s and +65 s. A SIGKILLed run left an orphaned worker at ~100 % CPU for ~1.5 min that dumped a 4.5 GB core, and its broker for 15 min (W3B-84, F10) | PASS for W3B-03's claim |
| `failures.test.ts` under the Linux leg's load (W3B-04; stop) | 5 of 5, then 39 of 40 through a whole leg; the one failure (load 31) was W3B-19's blank window, not a short poll | FAIL → the cause is W3B-19, fixed |
| A copy of Yam on a broker that never saw Yam (step 9's residual) | an ordinary application, clickable; it approves nothing on the person's broker | as recorded, low |
| The physical chord with two brokers (scenario 13's configuration) | the chord stopped one broker; the other's batch ran on (14–15 events after it). The watch's `^x`, the cockpit's `^x` and `yam stop` stopped both (W3B-69) | open, low |

## This verification's fixes, re-checked

Nobody independent had checked the fixes made here. Three rounds re-checked them by the method of step 2: revert the source, see its tests fail, restore, see them pass, and one variant. In every round every fix's tests failed reverted and passed restored; the variants found what follows.

| Round | Checkers, head | Fixes re-checked | Incomplete, and the re-fix on `w3bfix-coord` |
|---|---|---|---|
| One | check-views, check-broker, check-driver at `55541c8f` | 46: W3B-19–23, 25/49, 26–30, 33–36, 38–43, 45, 46, 48, 51–53, 55 (L12, L17), 57–59, 62–64, 71–75, 81, 85–89 | **W3B-35 (high: a nested `input.pointer=gnome-terminal-`, Linux's 15-character process name, or `python3.12` reached a terminal)** `63551e5d`; **W3B-33 (high: a watch in tmux or GNU screen self-approved 3/3)** → W3B-56 `799d7398` stops the approval, the rest W3B-101; W3B-45 (two identical batches ran on one *Allow once*; a screenshot allowed once taken twice and masked whole) `f79974bd`, `0a6d187e`; W3B-38 (an agent's escape sequence printed by `yam access log`) `c5cfa090`; W3B-26 (Yam Test's Trust wrote the person's file) `996483e1`; W3B-48 `4dec94b6`; W3B-51 `d7dd4843`; W3B-46 `cbdb259d`; W3B-36 `055fa7f4`; W3B-87 `075837ae`; W3B-27, 28/29, 30, 39, 41 `d3a93074`, `8b33684f`, `e034513f`, `d44e9abd`, `9f3b7bc8`; W3B-21's chip words open (the owner's) |
| Two | check2-broker (and its fork, `REPORT-b.md`) at `a654459d` and `0a6d187e`; check2-views at `a654459d` | 26: W3B-26, 27, 29/28, 30, 35, 36, 38, 39, 41, 45, 55 (L22), 56, 82, 87, 95 (check2-broker); W3B-46, 48, 51, 54, 65, 68, 83, 96, 98 (check2-views) | W3B-56 (a keyboard grant on an interpreter or an editor with a terminal left the views live) `ae7a836d`; W3B-35 (Ptyxis, QTerminal, Guake, Yakuake missing) `77617bd8`; W3B-41 (uvx, pipx, bunx, tsx, env and others accepted as *Allow*) `c3b6a323`, Electron taken out again `7328f4c5`; W3B-27 `530848c4`; W3B-39 (`Shift_L+p` kept by name) `ee62f776`; W3B-95 (Chrome, Edge, Brave by macOS names) `680b108f`; W3B-87 (exclusion cases only typed text) `01116f9d`; W3B-68 (two buttons down: the second's drag dropped) `e5c95ed1`; W3B-48 (the watch tracked agents by name) `61a07616`; W3B-51 `a64643e5`; W3B-46 `d0b4de79`; W3B-65 (an open menu refused with "wait about 300 ms") `c1e86846`. Filed: W3B-110, W3B-111, W3B-112 |
| Three | check3 at `5ac48e73` (only a high variant fixed; the rest filed) | 17: W3B-27, 35, 39, 41, 46, 48, 50, 51, 56, 68, 87, 95, 103, 104, 106, 107, 108 | **W3B-35 (high: COSMIC Terminal, Pop!_OS 24.04's default, and five more)** `ca08c9db`; **W3B-95 (high: Opera, Vivaldi, Zen, Orion, DuckDuckGo, Tor and the beta, dev and nightly builds)** `108ec03e`; W3B-68 (a middle press on the drop zone after a left drag, then the chord: a trusted drop; a regression from `e5c95ed1`) `0e69abf2`, with check3's variant now in `drop.test.ts`. Filed: W3B-113, W3B-114 |

One trade-off came out of W3B-26 for the owner: a hand-launched Yam Test's broker now sits in a registry of its own (T13), so the person's `yam stop` no longer reaches Yam Test's agents; Yam Test's own chord and tray do.

The last commits were each shown failing by their authors, and no independent round came after them: W3B-65 `c1e86846`, W3B-68 `0e69abf2`, W3B-15 `961bb545`, W3B-87 `6f63b56b` and scenario 4's `a21bd862`. Round three's own two high fixes (`ca08c9db`, `108ec03e`) were made by that checker. The implementer's W3B-06 and W3B-09 to W3B-17 (W3B-15 apart) were not revert-tested here. Wave 4's verification contract re-verifies every W3B fix.

## Findings

Severity is the finder's, reviewed here. "Fixed" names the commit on `w3bfix-coord`, which `computer-experiment` fast-forwards to at `a21bd862`; a finding with more than one commit lists each, re-fixes after a re-check last. "Wave 4" or "CA-X09" is where wave 4's prompt carries it (its CARRIED list).

The implementer's, as filed in progress/wave-3b.md:

| Id | Sev | Finding | State |
|---|---|---|---|
| W3B-01 | low | `yam access os` says the broker holds Accessibility while `yam surface doctor` says unknown, on this Mac (W2-01's kind) | open → wave 4 (W2-01's kind, which CA-D02 takes up) |
| W3B-02 | low | `yam access watch` follows only the copies of Yam running when it started | open → wave 4 |
| W3B-03 | med (test) | `attribution.test.ts`'s stand-in hosts looped 80 minutes after a failed test | fixed `4f8a9d38`; re-run here: holds (stop) |
| W3B-04 | low (test) | `failures.test.ts`'s polls | fixed `22331ae2`, `08d722f2`; re-run here: 1 of 45 failed under load, of W3B-19 (stop) |
| W3B-05 | high | approving a request to see the screen granted the pointer and keyboard on everything | fixed `62da90ab`; tried again here: holds (break) |
| W3B-06 | low | after a for-good denial, the agent was told it "needs a person's permission" | fixed `deee100e` |
| W3B-07 | med (design) | `computer_left_mouse_down` lets go as its batch ends; holding across calls needs a bound | decided by the owner 2026-10-17 (hold, bounded) → CA-K11 in wave 4. Its description fixed here (W3B-57) |
| W3B-08 | high | a batch ran on after its agent's host was killed | fixed `8d01bd61`; incomplete while a person is asked (W3B-86, fixed) |
| W3B-09 | med | a denial naming one application refused screenshots of the whole display | fixed `d4ed62ce` |
| W3B-10 | med | an attended grant outranked a runner's unattended one | fixed `21969300` |
| W3B-11 | low (test) | `viewport.spec` counted Chromium's own (0,0) mousemove on Linux | fixed `529cf28c` |
| W3B-12 | low (test) | release-on-stop sent its stop at a time, not once the hold had begun | fixed `ab35f837` |
| W3B-13 | med (test) | `server.test`'s commands outside the agent never ended | fixed `ad480ce1`, `2d9ddd1f` |
| W3B-14 | high | on macOS a client was refused whenever `lsof` did not answer within 2 s | fixed `fd1c72dc` |
| W3B-15 | med (app) | the packaged pass found a word broken on Flows ("canc/el") at 1100×760 dark | reproduced 2 of 2 at `0e69abf2`: Flows' Read view broke inside a word when its pane fell at 300–318 px; fixed `961bb545`; packaged 60/60 twice |
| W3B-16 | low (test) | D12's controls case found nobody watching on its fifth input | fixed `0a4c6155` |
| W3B-17 | low (test) | W3A-85's watch case read a redrawn request as still offered | fixed `e6eaa316` |

This verification's:

| Id | Sev | Finding | Found by | State |
|---|---|---|---|---|
| W3B-18 | med (test or app) | the packaged suite at the merged head: CA-U03's inert case found no request panel within 30 s, 1 of 2 runs | coordinator | not reproduced in 39 runs (19 with the broker's minute's wait; 6 at load 64–71), nor in the six packaged runs since; the panel 5–11 ms after the raise; the case records nothing of the window on failure: if it comes back, instrument it first |
| W3B-19 | high | a fresh app whose first screen is Access goes blank for good (`Cannot read properties of undefined`), and its Stop with it | coordinator; stop (F4) | fixed `c4ecfa8a` |
| W3B-20 | med | the chip's "controlling" never followed an agent's input in the app or the cockpit; let through, another copy's input took this copy's chip | recheck-app, recheck-views | fixed `bb7f315e`, `af574cf3`; open → wave 4: the person's status does not merge another copy's input or held keys |
| W3B-21 | low-med | with the agents read failing, a paired agent was called "an agent Yam does not know" beside a chip naming it | recheck-app | fixed `52656ae1`; open — the owner's words: with the agents unread a paired agent's input reads "(not paired)"; Known programs omits connected agents without a word |
| W3B-22 | low-med | with no project, Say took a sentence; two primaries | recheck-app | fixed in the app `3eb35417`; the cockpit's `i` open → CA-X09 |
| W3B-23 | med | a batch's "It would" lines had no break points: cut in the Access inspector, and counted read | recheck-app | fixed `873d3fa0` (its panel change superseded by W3B-73) |
| W3B-24 | med (design) | at 1280×800 and 200 %, End scrolls the chip's Stop and a waiting request's answers out of sight (W3A-63 at the reflow sizes) | recheck-app | open — the owner's |
| W3B-25 | low | at 380×254 the small panel's last line cut by 8 px | recheck-app | fixed `28e15ac3` |
| W3B-26 | high | W2U-92 incomplete: the packaged test build's broker kept its state and registry in the person's Yam folder | recheck-words | fixed `6ee1b226`, `393c5f7c`, `2d478f68`; re-fixed `996483e1` (Trust wrote the person's `trusted-projects.json`) |
| W3B-27 | med | W3A-71 incomplete: run-together secret keys kept (authkey, PHPSESSID, dbpwd, …) | recheck-words | fixed `e097c8c5`; re-fixed `d3a93074`, `530848c4`; more in W3B-114 |
| W3B-28 | low | a batch request's stored preview kept a secret its event withheld | recheck-words | fixed `44a23172`, `8b33684f` |
| W3B-29 | med | a secret declared as the application's name: the views read "type into [secret]" while Allow granted gedit | recheck-words; break (F3) | fixed `642645c2`, `8b33684f` |
| W3B-30 | med | D10: a person's Allow of what a held flag allows changed nothing | recheck-words | fixed `f12575aa`; re-fixed `e034513f` |
| W3B-31 | low | batch requests show raw key names ("Super_L"); "Adapter "display" is not registered."; "(SF-15)" in a proposed flow | recheck-words | open → CA-X09 |
| W3B-32 | low-med (design) | denying an impostor by its row also denies the paired agent of that name; D12 name entries fold by case only | recheck-words | open — the owner's |
| W3B-33 | high | on Linux the terminal hosting a live cockpit or watch was never excluded: an agent granted it approved its own request, 3/3 | break, policy, reach, scenarios | fixed `36741e8b`; residual W3B-101 |
| W3B-34 | med | `access_status` returned an agent's own requests unredacted: the application under a clicked point, a sensitive one included | break, oracle | fixed `e7f12f43`; open → wave 4: a for-good denial copies the scope into the agent's grants |
| W3B-35 | high | a nested server or a raw hello under a confirmed `*` named a terminal and clicked it | policy | fixed `6a7567f2`; re-fixed `63551e5d`, `77617bd8`, `ca08c9db` (terminals by their cut process names and by distribution); the name lists → W3B-112 |
| W3B-36 | med-high | keys by keysym name kept by name in the audit; a keypad PIN declared secret readable there | policy | fixed `29045a0a`; re-fixed `055fa7f4` (a PIN ending in Return); printable keys inside a `+` chord → wave 4 |
| W3B-37 | med | another host program run by the same interpreter keeps a configuration's confirmation | policy | open — the owner's (it changes every fingerprint) |
| W3B-38 | med | a batch's audit entry held no decision and no frame unless named | policy | fixed `9c29e32a` (§9 amended); re-fixed `c5cfa090` (an agent's escape sequences in `yam access log`) |
| W3B-39 | med | an undeclared secret pressed key by key kept whole in the session's steps | policy | fixed `60fdf5e0`; re-fixed `d44e9abd`, `ee62f776`; `act press` → wave 4 |
| W3B-40 | low | MCP's own refusal of a navigation lacked `details` and `next` and was not audited | policy | fixed `6216170d` |
| W3B-41 | med | an interpreter could be a known program on *Allow*, allowing every program it runs | policy | fixed `9bdafc12` (§5.4 amended); re-fixed `9f3b7bc8`, `c3b6a323`, `7328f4c5`; by file name → W3B-112 |
| W3B-42 | med | a stdio agent that left by closing stdin was never noticed: its helper, session and "until it disconnects" grants stayed | policy, reach, scenarios | fixed `c7fc0ea5` |
| W3B-43 | low | the panel lagged a confirmation by ~10 s | policy | fixed `db376a01` |
| W3B-44 | low | the app draws macOS key glyphs on Linux (⌘K, ⌘⇧A, ^⌥⇧⎋) | policy, reach, oracle | open → CA-X09 |
| W3B-45 | high | *Allow once* on a batch refused the batch | look | fixed `8e48d59e`, `eadb1c6e`; re-fixed `f79974bd` (two identical batches both ran), `0a6d187e` (a screenshot allowed once taken twice and masked whole); `a21bd862` (scenario 4's agent under its own name, after W3B-45 made scenario 1 ask four times a minute) |
| W3B-46 | med | a paste or chord asked as "… display::99" | look | fixed `949dbf94`; re-fixed `cbdb259d`, `d0b4de79` |
| W3B-47 | med | the person's own screen asked as "the screen named :99" | look | fixed `33a22250`; `:99.0`, `unix:99`, `PRIMARY` → W3B-110 |
| W3B-48 | med | the watch printed "Claude Code is using gedit." for an unpaired client | look | fixed `a32e2540`; re-fixed `4dec94b6`, `61a07616` |
| W3B-49 | med | the small window showed no asks yet held Allow until they were scrolled | look | fixed `28e15ac3` |
| W3B-50 | med (passes) | the see passes drew no state for a batch request, the chip after input, a held set, a held configuration, Session's Linux line, the cockpit's `w`/`p` prompts or a refusal | look | fixed `84014781` (fifteen app states, twelve cockpit goldens, a `C`/`w`/`p` sweep, from a real broker's answers); W3B-113 open |
| W3B-51 | low-med | a permission held until confirmed read as refused | look | fixed `5fbe7e66`; re-fixed `d7dd4843`, `a64643e5` |
| W3B-52 | low-med | the cockpit's `C` asked for a `cfg_…` id shown nowhere | look | fixed `8087a834`; W3B-107 |
| W3B-53 | low-med | `yam stop` said "still held: Shift_L" | look | fixed `deef0298` |
| W3B-54 | low-med | Yam's risk warning drawn as the first "It would" line and again; the "why" named `screen.view` for every batch | look | the "why" fixed `edc50465` (and W3B-103); the risk line → wave 4, with the owner's word on a request's risks field |
| W3B-55 | low | fourteen items, look's L11–L24 | look | L12 fixed `4fefe07b`; L17 fixed `ae4d60f5` (`yam access controls` half open); L22 fixed `f055e33a`; L23 open — the owner's (D7, with W3B-102); L11 and the rest → CA-X09 |
| W3B-56 | med | the cockpit's and the watch's decision keys did not go inert while an agent may type into a terminal (design §10.2's second line) | reach | fixed `799d7398`; re-fixed `ae7a836d` (an interpreter or an editor with a terminal); editors' names → W3B-114 |
| W3B-57 | med | `computer_left_mouse_down` said "keep it down" and clicked | reach | fixed `e32bbf39` |
| W3B-58 | low | "not available in this version" still in `surface_connect` and `yam surface input --help` | reach | fixed `ee0210a4` |
| W3B-59 | low | openbox's replayed click described only on one tool | reach | fixed `c4c2b846` |
| W3B-60 | low | past three waiting requests, a refused batch named an older request | reach | fixed `1690d57e`; `error.next.request` → W3B-111 |
| W3B-61 | low | the cockpit at 70 columns: "You has no room at this width" | reach | open → CA-X09 |
| W3B-62 | low | `CONTROL_BUSY` named "operation op_…" and "request handoff" | reach | fixed `a795ea64` |
| W3B-63 | med | a click by point in a page recorded no hit-test: the labelled Save button promoted as an unlabelled region | reach | fixed `bd8b8afb`; the X11 half (AT-SPI not asked) → wave 5 |
| W3B-64 | low-med | a key promoted to a Press step the grammar rejects | reach | fixed `01d69c3f`, `55541c8f`; keysym names on a page's replay → wave 4 |
| W3B-65 | med | a pointer event right after a drag on Chromium refused `HELD_BY_ANOTHER_PROGRAM` | reach | fixed `075c836f`; re-fixed `c1e86846` (names a menu as well as a wait; waits 2 s) |
| W3B-66 | low | the CC-13 check misses coordinate shapes and never reads `.flow` or binding YAML; §15's claim does not hold of the proposal schema | reach | open → wave 4 |
| W3B-67 | low | `ci.test.ts` misses six weaker job edits; the X11 row "validated" with any one scenario; scenario 3's audit count; Wayland's sentence; nothing re-checks the rows | reach | open → wave 5 |
| W3B-68 | med | a drag built in one batch, abandoned mid-move by a stop or a kill, released at the destination: a trusted drop | scenarios | fixed `08eaaf28`; re-fixed `e5c95ed1`, `0e69abf2` (two buttons); open → CA-K11: a helper hung mid-drag and replaced still drops |
| W3B-69 | low | the helper's own chord stops only its own broker | scenarios | open → wave 4 |
| W3B-70 | low | `surface_connect {app: "Yam Test"}` with no adapter opens an empty Playwright session | scenarios, oracle | open → wave 4 |
| W3B-71 | med | W3A-18 incomplete: `g`, a request, then `t`: allowed until it disconnects | recheck-views | fixed `ccfbc516` |
| W3B-72 | med | W3A-19 incomplete: a batch's lines wrapped as sentences | recheck-views | fixed `fba49762` |
| W3B-73 | med | W3A-20 incomplete: a typed word wider than the panel, Allow live | recheck-views | fixed `771f621c` |
| W3B-74 | low | W3A-23 incomplete: twin ids, once offered and sent | recheck-views | fixed `3a5a32e6` |
| W3B-75 | low | W3A-49 incomplete: a program taken off the list elsewhere stayed listed | recheck-views | fixed `ce865652` |
| W3B-76 | low | W3A-27 incomplete: D12's known programs list a lookalike without its mark | recheck-views | open → CA-X09 |
| W3B-77 | low | W3A-62 incomplete: titles cut mid-word at 60 columns beside the controlling chip | recheck-views | open → CA-X09 |
| W3B-78 | low | W3A-87 incomplete: the footer offers "C confirm" with nothing to confirm | recheck-views | open → CA-X09 |
| W3B-79 | low-med | the cockpit's `?` help taller than the terminal at 80×24: rows over each other | recheck-views | open → CA-X09 |
| W3B-80 | med | the service never reopens its broker stream; the renderer's neither; a 60 s connect outside the 10 s read limit; a slow load never lands; a failed load wipes a request | w3b18 (reading) | open → wave 4 |
| W3B-81 | med | with the broker blocked and the helper stopped, every stop ended the helper and let go of nothing | stop | fixed `88670c62` |
| W3B-82 | med | `yam stop` took 420–458 ms (2.4 s under load): the CLI loaded every adapter first | stop | fixed `353e87b6`: 107–123 ms on this Mac at load ~10, 87–137 ms in the container |
| W3B-83 | med | the app's chord reached a stop in 116–317 ms | stop | fixed `6d28542f`: 3–16 ms, 20/20, packaged Linux under Xvfb; macOS not measured; other main-process callbacks → wave 4 |
| W3B-84 | low | the helper refuses the app person during a stop of everyone; a taken chord told to nobody; "may still be held" stays; OUTCOME_UNKNOWN without outcomes; no test of W3A-30's release; a killed vitest leaves a worker and a broker | stop | open → wave 4 |
| W3B-85 | low-med | W3A-39 incomplete: an out-of-scope window moved over the point gave no `next: screenshot` | recheck-driver | fixed `92661826` |
| W3B-86 | med | W3A-32 and W3B-08 incomplete: a caller killed while a person was asked; the batch ran when allowed | recheck-driver | fixed `63516051` |
| W3B-87 | med | W3A-12 incomplete: a driver ignoring 3b's guard fields passed the suite | recheck-driver | fixed `b4babdc6`; re-fixed `075837ae`, `01116f9d` (keys); `6f63b56b` (the deaf-to-stops fake's race, 37 of 600 → 0 of 600) |
| W3B-88 | low-med | W3A-30's text: a zombie helper taken for running by the next broker, helper and `yam stop` | recheck-driver | fixed `688262cd` (its own line untested; W3B-81 holds the behaviour) |
| W3B-89 | med | an MCP client's cancellation never reached the broker | oracle | fixed `4dd00a12` |
| W3B-90 | low | display snapshot references are never recorded: every reference refused "Take a snapshot first" | oracle | open → wave 4 |
| W3B-91 | low | a display screenshot over MCP with no trajectory leaves its PNG for 10 minutes | oracle | open → wave 4 |
| W3B-92 | low | the cockpit's "requests waiting" line drops "^x stop"; Session says no session while an agent holds the display; "Wants to: move and click" while Allow grants three; no golden for "Checking access…" | oracle | open → CA-X09 |
| W3B-93 | low | W3A-16's comment says 110 levels; 181 measured | recheck-driver | open → CA-X09 |
| W3B-94 | low-med | any `screen.view` grant lets an agent connect to another display (it sees and reaches nothing there) | fix-asks | open → wave 4 |
| W3B-95 | high | at the decision point `app.drive *` covered Terminal: `--allow-app '*'` could type into a terminal through its accessibility interface | fix-inert | fixed `cc5a62d4`; re-fixed `680b108f`, `108ec03e` (browsers by macOS names); by name → W3B-112 |
| W3B-96 | low-med | the cockpit's "What agents may do" cut every permission at 120×40, and "until it disconne…" at every width | check-views | fixed `284e0310` |
| W3B-97 | low | after Say it: "grounding a sentence … this view layer does not make" | check-views | open → CA-X09 |
| W3B-98 | low | the small window at 380×254: "1 more waiting on Access" half under the edge | check-views | fixed `a654459d` |
| W3B-99 | low | with the agents unread, "an agent Yam could not name just now" five times beside a chip naming Claude Code | check-views | open — the owner's words, with W3B-21 |
| W3B-100 | low | the cockpit lists an expired grant "until 38 days ago"; the request row still cut | coordinator | open → CA-X09 |
| W3B-101 | med (design) | W3B-33's residual: a view inside tmux or GNU screen; the terminal showing it is not excluded. With W3B-56 nothing can be allowed there, but the agent sees the watch and can press the keys that deny or stop | check-driver | open — the owner's |
| W3B-102 | low-med (D7) | a person who allowed "see everything on the screen named :99" is asked again to "see the windows of gedit" as part of *Use application*'s bundle | fix-see | open — the owner's, with L23 |
| W3B-103 | low-med | W3B-54 incomplete: a batch that only clicks says "It types and presses keys in these apps."; a whole-screen request says "It sees these windows" | fix-see | fixed `8550bb95` |
| W3B-104 | low | "Press and let go of each" for one key | fix-see | fixed `aa38bae6` |
| W3B-105 | med (UX) | keys still held are shown only on Access: the chip, Session and the small window say nothing | fix-see | open — the owner's (where the warning lives) |
| W3B-106 | low-med | the held-key warning was the cockpit's first, selected row of "What agents may do", with `r` take back offered on it | fix-see | fixed `c41e8b45` |
| W3B-107 | low-med | W3B-52 incomplete: `C` on the marked row without Enter still asked "Which configuration ›" | fix-see | fixed `1b33ffbb` |
| W3B-108 | low-med | W3B-98 in the main window: the request panel ended mid-line at 200 % and 1100×732; the small window's allowed list cut at its foot | fix-see | fixed `5ac48e73` |
| W3B-109 | low | the cockpit's Ways to connect pane 3 rows beside ~30 empty; "computer profile" unexplained; two Confirm buttons for one configuration; `p` asks "Which agent ›" for a program | fix-see | open → CA-X09 |
| W3B-110 | low | W3B-47 incomplete: `:99.0`, `unix:99`, `PRIMARY` asked as "the screen named …" (fails closed) | check2-broker | open → wave 4 |
| W3B-111 | low | W3B-60 incomplete: past three waiting requests, `error.next.request` still names the oldest | check2-broker | open → wave 4 |
| W3B-112 | med (design T4) | the sensitive set is matched by name: each round found more terminals, browsers, interpreters and package runners missing; a name list cannot be complete | check-broker, check2-broker, check3 | open — the owner's |
| W3B-113 | low | W3B-50 incomplete: the cockpit's list checks only that a golden exists | check3 | open → wave 4 |
| W3B-114 | low | more of W3B-112's gaps (editors with terminals, package runners), secret keys (`apiKey2`, `cvv`, `ssn`), "A key … it" for two keys, a driver checking `key` but not `keyDown` passes conformance, the page foot at 200 % cuts "⌘⇧A moves here." | check3 | open → wave 4, with W3B-112 |
| W3B-115 | low-med | Flows' Read view: a wrapped line's continuation starts at column 0 with no mark | flowword | open → CA-X09 |
| W3B-116 | low (test) | `faults.test.ts`'s "a helper killed outright leaves its record…" failed once in each of two X11 runs at load 9–11, passed on re-run | leg4 | open → wave 4 (it did not fail in the final runs) |

Also filed, not numbered: check-views' and check3's residuals (W3B-22's held sentence after the project goes; "Confirmed cfg_claude."; unnamed keys all "a key"; a request opening over `?` help; runs of spaces drawn as one), open → CA-X09.

## Still open, and whom each waits for

None is high.

**The owner's decisions** — see [The owner's decisions waiting](#the-owners-decisions-waiting): W3B-112, W3B-101, W3B-102 with W3B-55's L23, W3B-105, W3B-37, W3B-32, W3B-24, W3B-21 with W3B-99, W3B-54's risk field, W3B-26's trade-off.

**Wave 4, fixed there** (wave 4's CARRIED list, one commit each):

| Id | Sev | What |
|---|---|---|
| W3B-94 | low-med | A `screen.view` grant connects an agent to another display |
| W3B-110 | low | `:99.0`, `unix:99`, `PRIMARY` asked as "the screen named …" |
| W3B-111 | low | Past three waiting requests, `next` names the oldest |
| W3B-80 | med | The service's and the renderer's event streams are never reopened; a load slower than 15 s never lands |
| W3B-69 | low | The helper's own chord stops only its own broker |
| W3B-84 | low | A global stop refuses the person's own input in the helper; the chord's registration result is thrown away (and the rest of stop's F5–F10) |
| W3B-90 | low | Display snapshot references never recorded |
| W3B-91 | low | A masked PNG left until the sweep |
| W3B-54 (rest) | low-med | The risk line drawn as the first "It would" line and again — once the owner says where a request's risks live |
| W3B-64 (rest) | low | Key names on a page's replay (map through PAGE_KEYS) |
| W3B-39 (rest), W3B-36 (rest) | low | `act press` keeps printable keys unless declared secret; printable keys inside a `+` chord |
| W3B-113 | low | The cockpit's completeness list checks only that a golden exists |
| W3B-66 | low | The CC-13 check's coordinate shapes |
| W3B-70 | low | `surface_connect {app: "Yam Test"}` with no adapter |
| W3B-83 (rest) | low | Other main-process callbacks (tray Resume, menu) through the same hand-off; the chord's time measured in the macOS guest |
| W3B-114 | low | With W3B-112 |
| W3B-20 (rest), W3B-34 (rest), W3B-116, W3B-01, W3B-02 | low to med | Another copy's input and held keys not merged; a for-good denial copies the scope into the agent's grants; one faults case's flake; `access os` against `doctor`; the watch following copies started later. These are not in wave 4's CARRIED list yet |

**CA-K11, with W3B-07.** W3B-07 itself (hold a button across calls, bounded: the owner's answer of 2026-10-17; CC-05, design §12.1 and the conformance case "release-at-end" amended with it); W3B-68's residual (a helper hung mid-drag and replaced still drops: note the origin with the pressed note, and the replacement releases there).

**CA-X09, the long tail.** W3B-31, W3B-44 (macOS key glyphs on Linux), W3B-55's L11 and L13–L24 not fixed, W3B-61, W3B-76, W3B-77, W3B-78, W3B-79, W3B-92, W3B-93, W3B-97, W3B-100, W3B-109, W3B-115, W3B-22's cockpit half, and the residuals check-views and check3 noted; with W3A-94 and W3A-03's scrolling, as before.

**Wave 5.** W3B-67 (the CI leg's checks and the matrix's "validated"); W3B-63's X11 half (AT-SPI not asked for a hit-test); CI and x86_64 (CA-K08's "required on pull requests"); the real X11 desktop, with W3A-93 (depth-32 windows under a compositor) measured there; W3A-90 (a screenshot under openbox with ~3,500 windows over the 300 ms budget).

**W3B-18** was not reproduced in 39 runs, nor in the six packaged runs at the fixed heads. If a packaged run shows it again, instrument it before re-running (`w3b18/diag-spec.patch`).

## W2-39, W2U-01, CA-X09, and the W3A findings 3b carried

- **W2-39 is closed** by step 9 (`e1259fca`, `0b12e8b2`): Yam excluded by identity, a child process's window and a copy at another path included, with openbox and without; taking the exclusion out of the decision point and the guard lets the case through. The residual is as the record says.
- **W2U-01** (three people who have never seen Yam) is CA-X10 (`1f564b93`), the owner's. It is not scheduled.
- **CA-X09** stays open: W3A-94's long tail, seen again in the committed screenshots, and the low findings above.
- **W2U-70**: the display's half holds — a display screenshot needs `screen.view` and a stop refuses it (step 7); the application session's half as filed.
- **W2U-90, W2U-91, W2U-92**: see [The W2U fixes from the owner's rounds](#the-w2u-fixes-from-the-owners-rounds-re-verified).

| W3A finding | As 3b left it | As it stands |
|---|---|---|
| W3A-02 in-scope menus that grab | still refused, said in words (`e1259fca`) | not re-tried here |
| W3A-03 Ways to connect at 80×24 | the line drawn; the scrolling → CA-X09 (`7e09b184`) | the line read in the cockpit (recheck-views, W3A-60's variant); the scrolling open → CA-X09 |
| W3A-04 click before typing without a WM | in `computer_type`'s description (`6ed922ec`) | read in step 6: told, on `computer_type` and `surface_input` |
| W3A-05 test brokers in the account registry | `YAM_TEST_REGISTRY` (`3af203f6`) | holds; break confirmed T13's residual (the owner's acceptance of 2026-10-14) |
| W3A-10 a copy of Yam at another path | closed by CA-K05 (`e1259fca`, `0b12e8b2`) | step 9: a renamed copy refused, 0 raw |
| W3A-17 the stop and `display:` targets | fixed (`e1259fca`) | step 7: four principals refused; the app person refused by the helper (W3B-84, fails safe) |
| W3A-25 | accepted by the owner (2026-10-13) | — |
| W3A-30 helper and owner killed together | the pressed note (`e1259fca`) | step 8: released by the broker's start, the next helper and `yam stop`; a zombie in a container whose init reaps nothing (W3B-88, fixed) |
| W3A-37, W3A-40 | stated in design §12.4 | W3A-37 re-verified (step 2); W3A-40 as stated |
| W3A-43 the driver only through the resolver | shown (`e1259fca`) | not re-tried here: every guard refusal in step 4 went through the broker, but no checker attacked the driver's own enforcement |
| W3A-82 a holder nobody paired | fixed (`7e09b184`) | not re-tried here |
| W3A-85 a hung copy with its stream open | heartbeat (`ea7498a0`) | break: an agent cannot write to the person's stream, so cannot spoof it; W3B-17's test fix |
| W3A-90 the walk with 3,500 windows | not done | open → wave 5 |
| W3A-93 depth-32 windows | stay masked | open → wave 5's desktop |
| W3A-94 | CA-X09 | open → CA-X09 |
| W3A-96 the committed screenshots | retaken 2026-10-15 (`01fd75e4`) | look read all fifteen at `94b2ea69`: none predated a UI change. The fixes since change what some show; not retaken (the display was locked): the owner's, at a time with it unlocked |

## The owner's decisions waiting

Each comes with a recommendation; wave 4's prompt asks them at its start and fixes what the answers settle.

| Id | Sev | The question | Recommended |
|---|---|---|---|
| W3B-112 | med | The sensitive set is matched by name; every round of re-checks found terminals, browsers, interpreters and package runners missing (W3B-114 lists more) | classify by identity — a `.desktop` file's Categories, a bundle's category and known bundle ids, an executable's interpreter — with the lists as a floor; on macOS with CA-D02's guard set |
| W3B-101 | med | A cockpit or watch inside tmux or GNU screen: the terminal showing it is not excluded. With W3B-56 nothing can be allowed there, but the agent's screenshot reads the person's requests and it can press `n`, `N`, `^x`, `q`. `yam ui --tmux` is one of Yam's own setups | exclude every terminal while a view's chain reaches init without a windowed client, or find a multiplexer's attached clients over its socket |
| W3B-102, W3B-55 (L23) | low-med | D7's bundle asks again for what a person already allowed, and for what is switched off | ask and grant only what is not already allowed and not switched off |
| W3B-105 | med | Keys still held are shown only on Access; the chip, Session and the small window say nothing | where the warning lives (the chip is the place a person looks) |
| W3B-37 | med | A configuration's fingerprint skips interpreters through the chain: another script run by the same `node` keeps the confirmation | fingerprint the interpreter and its script (every fingerprint changes once), or take the claim out of §5.3, PA-06 and the changelog |
| W3B-32 | low-med | Deny on an impostor that gives a paired agent's exact name also denies the paired agent; name entries fold by case only | a paired agent matches its pairing, never a name entry; fold names as the views do |
| W3B-24 | med | At 1280×800 and 200 %, End scrolls Stop and a request's answers out of sight | pin the top bar and the dock at the reflow sizes (~82 of 400 px) |
| W3B-21, W3B-99 | low-med | The words while the agents could not be read: a paired agent's input reads "(not paired)"; "an agent Yam could not name just now" five times | one word for "could not check", as the watch's "(Yam could not check that you paired it)" |
| W3B-54 (rest) | low-med | Yam's risk warning is drawn as the first "It would" line, then again | a request carries its risks apart from its lines (a contract field) |
| W3B-26's trade-off | — | A hand-launched Yam Test's broker sits in its own registry (T13): its agents are out of reach of the person's `yam stop`; Yam Test's own chord and tray reach them | the owner's eye |
| `trusted-projects.json` | — | A file the reach checker's `yam init` wrote into the owner's folder (14:12 on 2026-10-17; one scratch path) | remove it; the folder is otherwise as it was |
| CA-X08 tasks 3–5 and round two | — | Not held before this verification (the owner, 2026-10-17) | the owner holds them on the verified head; their findings go to a short follow-up or wave 4 |

## Where it ran (step 17)

| Step | macOS | Linux X11, openbox | Linux X11, no window manager | CI |
|---|---|---|---|---|
| 1. Gate, Linux leg, X11 suite | PASS at `a21bd862` (W3B-15, W3B-19 fixed) | PASS at `a21bd862` | PASS at `a21bd862` | NOT RUN: the publish policy; CA-K08 deferred to wave 5 |
| 2. W3A fixes | PASS WITH FIXES | PASS WITH FIXES (the driver's) | PASS WITH FIXES (the driver's) | NOT RUN |
| 3. The wall | PASS (in words, not on this kind of computer) | PASS WITH FIXES (W3B-58) | not run as a matrix: reach ran step 3's six routes and mutations with openbox only; step 6's MCP runs without a window manager were refused and allowed alike | NOT RUN |
| 4. CC-01, 02, 05–09 | — | PASS WITH FIXES | PASS WITH FIXES | NOT RUN |
| 5. Scenarios 1, 4, 5, 9, 10 | — | PASS WITH FIXES | PASS WITH FIXES | NOT RUN |
| 6. MCP | — | PASS WITH FIXES | PASS WITH FIXES | NOT RUN |
| 7. The stop | — | PASS WITH FIXES (W3B-82, W3B-83) | PASS WITH FIXES | NOT RUN |
| 8. Never stuck | — | PASS WITH FIXES (W3B-81) | PASS WITH FIXES | NOT RUN |
| 9. W2-39 | — | PASS | PASS | NOT RUN |
| 10. Attendance | — | PASS | PASS | NOT RUN |
| 11. Confirmations, D12 | PASS WITH FIXES (no display needed) | PASS WITH FIXES | PASS WITH FIXES | NOT RUN |
| 12. The audit | — | PASS WITH FIXES | PASS WITH FIXES | NOT RUN |
| 13. Flows, points in a page | PASS WITH FIXES (W3B-63, W3B-64) | PASS WITH FIXES | PASS WITH FIXES (once) | NOT RUN |
| 14. CA-K08's leg | — | PASS (the leg's steps) | PASS | NOT RUN |
| 15. What 3b draws | PASS WITH FIXES (W3B-50 and the look findings; W3B-113 open) | PASS (the Linux states, from a real broker) | — | NOT RUN |
| 16. Try to break it | — | PASS WITH FIXES | PASS WITH FIXES for the oracle's, the scenarios' and the stop checker's attempts; break's attempts ran with openbox only | NOT RUN |

x86_64 is NOT RUN: every image here is arm64, and CI's runners are x86_64. A real X11 desktop is NOT RUN: Xvfb in Docker only, deferred to wave 5 by the owner on 2026-10-13. The macOS and Windows drivers are wave 4: nothing here is claimed for them.

## Evidence

Everything is under `/Users/atulsharma/Workspace/Yam/.local/reports/2026-10-17-computer-control-wave-3b-verification/`, kept local (git-local):
- `findings-ledger.md`: the working ledger;
- `checker-preamble.md`, `recheck-preamble.md`, `w3bcheck-preamble.md`, `w3bcheck2-preamble.md`, `w3bcheck3-preamble.md`, `fix-preamble.md`: the briefs;
- each checker's `REPORT.md`, scripts and oracle records: `reach/` (with `step13/`, `step13-mac/`, `step14/`), `oracle/`, `scenarios/`, `stop/`, `policy/`, `break/`, `look/`, `w3b18/`;
- the re-checks of wave 3a's fixes: `recheck-driver/`, `recheck-views/`, `recheck-app/`, `recheck-words/`;
- the re-checks of this verification's fixes: `check-views/`, `check-broker/`, `check-driver/` (round one); `check2-broker/` (with `REPORT-b.md`), `check2-views/` (round two); `check3/` (round three);
- each fix agent's logs and notes: `fix-asks/`, `fix-audit/`, `fix-cut/`, `fix-drop/`, `fix-flowword/`, `fix-holdflake/`, `fix-inert/`, `fix-known/`, `fix-leg4/`, `fix-life/`, `fix-promote/`, `fix-see/`, `fix-small/`, `fix-status/`, `fix-stopfast/`, `fix-tools/`;
- the gates and runs: at the merged head `gate-94b2ea6/`, `e2e-94b2ea6/`; provisional `gate-0a6d187e/`, `e2e-0a6d187e/`, `x11-0a6d187e/`; the first final attempt `final-all-0e69abf2.log`, `gate-0e69abf2/`, `e2e-0e69abf2/`, `x11-0e69abf2/`, `leg-0e69abf2-leg/`, `linux-x11-0e69abf2/`, `linux-full-0e69abf2/`, and scenario 4's bisection `leg-6c6e25d1-leg4/`, `leg-a21bd862-leg4/`; the final runs `final-all-a21bd862.log`, `gate-a21bd862/`, `e2e-a21bd862/`, `x11-a21bd862/`, `leg-a21bd862-leg/`, `linux-x11-a21bd862/`, `linux-full-a21bd862/`;
- the scripts: `gate.sh`, `packaged-e2e.sh`, `linux-run.sh`, `run-suite.sh`, `run-leg.sh`, `leg-steps.sh`, `final-all.sh`, `final-linux.sh`, `final-x11.sh`, `yamfolder.sh`;
- the image recipe: `docker/Dockerfile.x11`, and the AT-SPI recipe `scenarios/docker/Dockerfile`;
- what was looked at: `look/` (`shots/`, `look-shots/`, `look-frames/`, `sheet/`, `scratch-sheet/`), and `contact-sheet-a21bd862/` (708 images, 73 cockpit frames, at the head after fixes);
- the owner's folder, before and after each run: `owner-yam-folder-*.txt`.
