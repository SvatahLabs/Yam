# Wave 5 — progress record

The evidence the [wave 5 prompt](../wave-5-implementation.md) asks for (its EVIDENCE YOU MUST LEAVE), in [wave 4's](wave-4.md) format: per scope item, its status and commits, the commands that demonstrate each Done item, what they showed, how "shown failing" was done, deviations and known gaps, and the owner's answers.

**Where it is done.** Branch `computer-control-wave-5`, cut from local `main` at `3e1d6598` ("Prompt wave 5") on 2026-10-30, in the worktree `.claude/worktrees/computer-control-wave-5`. Local only: nothing pushed, merged, tagged or published (the publish policy, 2026-10-19). This Mac: an Apple M3 Ultra (Mac15,14; 28 cores, 96 GB), macOS 26.6.2, Node 22 through mise (v22.23.2), pnpm 10.30.2. The machine is shared, so each measurement says its own load. Nothing injects on this Mac's own desktop: on macOS only in a macOS guest, on Linux only in a container or the Linux guest, on Windows only in the Windows guest. One virtual machine at a time — the macOS guest, the Linux guest, the Windows guest or colima — each at 8 GiB or less.

**How it is done.** As a workflow of parts, launched on 2026-10-30 by wave 4's verify session as its coordinator, at the owner's word: "Start the workflow execution to get Computer control end to end ready." Each part adds its section below, in this format, with its commits; the parts' log, briefs and records are in `.local/reports/2026-10-30-computer-control-wave-5/` (local, versioned by git-local). The parts:
- spec: the specification's changes (FIRST 3), this record's head (FIRST 4), and the map of CARRIED to the parts (FIRST 5);
- the code lane, each committing here: c1, c2 (X11 code with fakes), c3a and c3b; then c4 (CA-D03's spike and driver);
- the guest lane, which makes no commits: g1 (the Linux guest) and g2 (the Windows guest);
- the proving parts: p1 (X11 in Docker), p2 (the macOS guest), p3 (the Linux desktop, Xorg), p4 (Windows conformance at 150 %), and Wayland (CA-V04);
- the coordinator: the gate, once per tree state, and the final head's runs.

**The specification's changes (FIRST 3).** `b4dd1cb3` "Wave 5's tasks: Windows, the X11 desktop and Wayland; wave 6 proves them", alone: tasks.md's wave 5 is "Desktops: a real X11 desktop, Wayland and Windows", holding CA-D03 (moved from wave 4, unticked) and CA-V04, with a "Requirements in scope" line and a gate line as drafts for the owner to correct; wave 6, "Prove it, then say so", holds CA-V01, CA-V02, CA-V03 and CA-V05, each over Linux, macOS and Windows; CA-V05, scenario 11, CA-X10 and EX-08 become the owner's UAT; CA-V01's review is a fresh agent session, not an external review; CA-D05 and CA-D06 say what each waits for; the owner's check on real hardware follows wave 6, on a line of its own. `pnpm docs:check` and `pnpm --filter ./tools/repo-checks test` (57 files, 1406 tests) passed after it (this Mac's load 7.5–12.8).

## The owner's answers

Wave 5 asked nothing at its start. FIRST 4's questions were put with a recommendation each, and the owner answered on 2026-10-30: **"Accept all (Recommended)"**. Each answer, as read:

| | Question | Answer (date) |
|---|---|---|
| a | W4-77: a button held by an MCP server killed with SIGKILL stays down for the 10 s idle bound, not "when the connection ends" (design §12.1), because the broker learns that a killed server is gone only from /goodbye or its 30 s sweep. (a) a socket's close prompts the §3.4 liveness check of the agent it served, the keep-alive kept open past the bound while a button is held, a zombie counted as gone; (b) poll the holder's pid while a button is held; (c) the MCP server keeps a request open while it holds a button; (d) keep it, and amend §12.1 | **(a)** — "Accept all (Recommended)" (2026-10-30) |
| b | The Linux guest: its distribution and image, the download's size and digest, the guest's disk, CPUs and memory, this Mac's free disk | **Ubuntu 24.04 LTS desktop for arm64**: its GNOME 46 offers both a session on Xorg, with mutter as a compositing, reparenting window manager, and a Wayland session with the RemoteDesktop and ScreenCast portals, in one guest. Lume, already installed, makes it; nothing new is installed on this Mac for it — "Accept all (Recommended)" (2026-10-30). This Mac had 142 GiB free at the start (`df -g /Users`, 2026-10-30 13:35). The image's size and digest, and the guest's disk, CPUs and memory: g1's section |
| c | What wave 4 left to the owner without a question: W4-66's row names; W4-61's layout at 380×254; W4-84's run from source | **W4-66**: "Computer control" and "Typing", the names wave 4's fixer proposed. **W4-61**: measured first in GNOME's own small window in the Linux guest, then a layout put to the owner with its screenshots. **W4-84**: the single-instance lock stays in the packaged app only — "Accept all (Recommended)" (2026-10-30) |
| d | When the owner can sit at a guest's window | **The Linux guest's first login and the portal's dialog, once, early**; in wave 6, **the UAT on each guest**, with the macOS steps a person fires in the same sitting; and **CA-X08's tasks 3 to 5, round two and the contact sheet's sign-off held then too: yes** — "Accept all (Recommended)" (2026-10-30) |
| e | (wave 6) CA-V05: when the key comes and how it reaches the machine; the spend cap, set before a dry run; the dry run's size; the agent the UAT connects | **The key at the UAT sitting, the cap $20** — "At the UAT sitting, $20 cap (Recommended)" (2026-10-30). The owner types the key into that machine's environment, or into a file inside it that no share reaches; the dry run is one scenario, once; the UAT connects Claude Code inside each guest, with the same key and cap |

Recorded before this wave and not asked again:
- 2026-10-25, on wave 5's questions 1 to 18, through wave 4's verify session: "2b, 5b rest go with recommended. Drop/reduce people review requirement to just my UAT." Read out in the prompt's DECISIONS ALREADY MADE: a Linux desktop guest now and CI when the owner certifies (1); a real Mac, the guest only (2b); Wayland in that guest's GNOME session (3); CA-V01's review by a fresh agent session (5b); CA-V05's people reduced to the owner's UAT (6); the evaluation with Claude Code, the owner's key and a cap (7); W4-33, W4-35, W4-43, W4-47, W4-50, W4-51, W4-69, W4-71 (both answers), W4-76, W4-18 and W4-10 as recommended (8 to 18). And the guest grants: "Done".
- 2026-10-30: "Build Windows, then prove all (Recommended)" (CA-D03 in this wave, in a Windows 11 on Arm guest; wave 6 proves Linux, macOS and Windows); "One VM at a time, 8 GiB (Recommended)"; "Once it is ready I will test in on real Mac and Windows hardware." (after wave 6, a line of its own).
- D9 (2026-10-18: JXA now, a signed Swift helper later and unscheduled); W3B-07's bounds (2026-10-17); D6, D8, D10 and D12 as wave 3b built them; W3A-10; nothing injects on this Mac and the owner answers every system prompt in a guest (2026-10-17); the publish policy (2026-10-19).

Still the owner's, asked only when they come up: the Linux guest's sitting (its first login if the installer cannot make it, both sessions at the login screen, and the portal's dialog); anything CA-V04 needs that the portal's one answer does not cover; any system prompt in a guest; W4-147's masking (D4), at the next sitting; W4-133's cookie encryption (W5-01).

## W4 — the owner's decisions on wave 4's findings, and the rest wave 4 left open

**Status.** Not started. Each decision lands with its regression test shown failing on the head first, one commit each, its design or requirements change in the same commit. Live cases go to the proving parts.

| Finding | What is built (the owner's decision, or what the prompt asks) | Code | Live | State |
|---|---|---|---|---|
| W4-10 | a terminal's facts read without python3 (Q18, 2026-10-25) | c1 `02beb5a9`: `ps` and `lsof` give the terminal, its foreground group, the session (its leader on the terminal), the executable and where input and output point; fails closed where they cannot; recorded output and a live script(1) pty equal to the helper's facts | p2 (without and with the Command Line Tools) | built; live → p2 |
| W4-33 | the sigil scanner ignores quoted key chords (Q8) | c1 `a633f4aa`: a quoted `key+key` chord is a value; a real sigil beside one is still refused; a three-key chord compiles to a Press step | — | done |
| W4-43 | a paste with the pointer into a terminal counts as typing into it (Q10) | c1 `161f5911`: `input.pointer` naming a terminal counts while any agent has `clipboard.write` or `clipboard.read`; design §10.2. The pointer alone and a drag of text: W5-10 | p1 | built; live → p1 |
| W4-47 | "ask them to hand it over" amended in the launch-refusal oracle, with a CHANGELOG line (Q11) | c1 `b9a4f01d`: the extractor lists the amendment (was, now, decision, changelog line); MCP, raw `/op` and the command line say the new sentence | — | done |
| W4-50 | `NOT_HELD`, `BUTTON_HELD` and `OUT_OF_SCOPE` become contract error codes (Q12) | c1 `27669943`: 19 codes; both envelopes pass them through, `details.outcome` kept; exit 1, 1, 22; EXCLUDED and UNATTRIBUTABLE stay PERMISSION_REQUIRED | — | done |
| W4-76 | a window change or clipboard write that does not take fails `CHECK_FAILED`, `details.outcome` `NOT_TAKEN`; CC-11 reworded (Q16) | c1 `015cfe21`: the adapter and the broker fail any NOT_TAKEN, read-back in details; NO_WINDOW_MANAGER still refused; exit tables 20 | — | done (the X11 case of a fixed-size window is live) |
| W4-147 | a person's and an unattributed client's screenshot of an application: the stop's and the Screen switch's half (design §8 step 1). Masking the image is the owner's (D4), at the next sitting | c1 `e1443a1c`: a screenshot of an ax or uia session, as the operation or `act screenshot`, by anyone but the app's person, is refused by a stop of everyone (ACCESS_STOPPED), and a script's by the Screen switch Off with the display's sentence; a person is held to no switch; the image is otherwise unchanged (D4). An agent's screenshot of a session naming no application is refused. Design §8 step 1, §5.4; CHANGELOG | p2 (a terminal's and a script's `yam surface screenshot` of TextEdit under `yam stop`, and with the screen switched Off) | built; masking → the owner (D4); live → p2 |
| W4-35 | the frame's table and the hit-test look through input-transparent windows, still masked (Q9) | c2 `f05c50ff`: the X11 helper reads each window's SHAPE input region (`inputShape` on the row, where it takes input over less than its box); `windowAt` and the fake's hit chain look through where it takes none; its pixels stay masked; conformance case "click-through" (the X11 bench's override-redirect window with an empty input shape; the macOS bench cannot make one, W5-20); design §11.3, §11.4, §12.4 | p1 (openbox and none, xcompmgr and none); p3 | built; live → p1 |
| W4-51 | another program's XTEST input pauses an agent, told apart by X RECORD, named "another program" (Q13) | not reached: c2 stopped at its tool budget; the plan is in the c2 report. X RECORD's client side is libXtst.so.6, which the X11 image has only through xdotool's libxdo3: the recipe names libxtst6 itself (c2 folder, `x11-record.Dockerfile.patch`) | p1; p3 | open → c2's continuation |
| W4-69 | the mark on the display being driven (Q14) | not reached: c2 stopped at its tool budget. The mark is the app's (`apps/desktop/src/main/index.ts`, `screen.getPrimaryDisplay()`); `input.starting` is broadcast before the plan is placed, so it carries no point: the plan in the c2 report | p1 (two RandR monitors, a compositing manager); p3 | open → c2's continuation |
| W4-71 | a point answers both the label and its nearest actionable ancestor (Q15), on X11 and in AX | c2 `17b548c9`: the point result gains `actionable`, the nearest element at or above the deepest whose role a click acts on (the element itself where it is one, absent where none is); X11 reads AT-SPI's descent path back from the deepest (`ATSPI_ACTIONABLE`); macOS walks `AXParent` (`axActionable`, never past the window, 12 steps); MCP, catalogue and CLI descriptions, docs regenerated, clients checked; design §15. Closes CA-D06's last part once p1 and p2 show it | p1 (Chromium over AT-SPI); p2 (AX) | built; live → p1, p2 |
| W4-18 | the SIGUSR2 trigger off the broker's loop; the security page says what is true (Q17) | not reached: c2 stopped at its tool budget. Node delivers a signal only to the main thread's loop (a worker thread's handler never runs; shown on this Mac), so "off the loop" means the broker's work in a worker thread, or the helper's own SIGUSR2 (X11 has it; the macOS helper ignores it): the plan in the c2 report | p1 (×10); p2 (×10) | open → c2's continuation |
| W4-77 | option (a), FIRST 4a | c3a | p1; p2 | to fill |
| W4-27's rest, W4-100 | a denial by pattern, and a `clipboard.*` grant for one application, refused or reworded when given; `app.drive` under such a denial | c3a | — | to fill |
| W4-80's residual | the test files with no broker that leave Vitest's orphaned worker about 75 s | c3a | — | to fill |
| W4-99 | the approval link offered as the request is raised | c3a | — | to fill |
| W4-101 | a process under a host with several live agents placed under none (design §3.4) | c3a | — | to fill |
| W4-103 | a press's element looked up once the pointer is at its point | c3a | p2 | to fill |
| W4-148 | `access-watch-copy-gone.test.ts` counts output from before the watch can know | c3a | — | to fill |
| W4-11 (with W4-104), W4-12, W4-14 with W4-91, W4-19, W4-102 | the macOS holder's one name; §13.6 or the naming; which side lost an event; the exclusion case that tells; the routing residual said | c3b (with fakes) | p2 | to fill |
| W4-66's names, W4-84, W4-108, W4-107, W4-133, W4-141, W4-144, W4-145, W4-90's residual | as FIRST 4c answers; one wording for an unattributed client; a mark any Yam app draws; Access's wait said; the API reference's summaries; the packaged Linux test build's switch; the screenshot script; a `screencapture` that ignores SIGTERM | c3b | p2 (W4-107, W4-108, W4-133, W4-145) | to fill |
| W4-61 | the code; its layout measured at GNOME's real size, then put to the owner with screenshots | c3b | p3 | to fill |
| W4-146's guest case | an agent's screenshot of TextEdit under `app.drive`, `act screenshot` refused | — (fixed in wave 4) | p2 | to fill |
| W4-52, W4-68 | notes, no fix: a drag across calls can end on the other display (CA-D07); the mark's label covers the screen's top centre (PA-19) | — | — | notes, as filed |

**c1, 2026-10-30, on the Mac (no Docker, no VM).** Each finding's regression test was shown failing on the head first, then passing, one commit each, with its design or requirements change: W4-33 `a633f4aa`, W4-47 `b9a4f01d`, W4-50 `27669943`, W4-76 `015cfe21`, W4-43 `161f5911`, W4-10 `02beb5a9`. The packages each touched, after: compiler 351, trajectory 41, repo-checks' golden 453 (W4-33); mcp launch-refusals 11 of 11 (W4-47); surface-control 60 files, 723 to 734 passed; cli 86 files, 622 then 624; mcp 163; adapter-display 592 (236 live skipped); screens 368 (W4-50, W4-76, W4-43, W4-10); typecheck, ESLint, docs:check and clients:check clean; load 5 to 18 (logs in the c1 report folder). Live cases go to p1 (W4-43, the cockpit's terminal and GNOME Terminal), p2 (W4-10, the macOS guest without and with the Command Line Tools) and the X11 leg (W4-76's fixed-size window). W4-147 was not reached: c1 stopped at its tool budget. W5-10 is new (the owner's).

**c1 continuation, 2026-10-30, on the Mac (no Docker, no VM).** W4-147 `e1443a1c`: three cases in surface-control's app-screenshot.test.ts shown failing on `6d9e9b04` (each screenshot succeeded), then passing; surface-control 60 files, 737 passed; typecheck, ESLint and docs:check clean; load 6 to 8. The masking question (D4) is the owner's, at the next sitting: a terminal person's and a script's screenshot of an application is still the adapter's whole screen, unmasked, outside a stop and, for a script, the Screen switch. Not changed: Apps Off and a script's screenshot (Apps Off refuses its acting there, not its looking).

**c2, 2026-10-30, on the Mac (no Docker, no VM).** Each finding's regression test was shown failing on the head first, then passing, one commit each: W4-35 `f05c50ff` (a click on a fresh frame through another program's click-through window was planned at python3's and refused STALE; the helper had no input shape), W4-71 `17b548c9` (a point on a button's label answered the label alone, through the fake, a stand-in gdbus and the macOS driver). adapter-display 33 files, 604 then 605 passed, 238 live skipped (load 6 to 9; five driver-x11 cases of a silent fake helper failed once in the full parallel run at load 8.6 and pass alone, 13 of 13); schema 147, contract 28, mcp 163, cli help 102; tsc for the five packages and ESLint clean; docs regenerated, clients checked (logs in the c2 report folder). W4-71 closes CA-D06's last part once p1 (Chromium over AT-SPI on Xvfb) and p2 (AX in the macOS guest) show it. W4-69 bears on CA-D07 (a drag that ends on the other display, W4-52) and CA-D05 (the mark kept out of the agent's screenshot, under a compositor): the mark must follow the display being driven and stay out of every frame. W4-51, W4-69 and W4-18 were not reached: c2 stopped at its tool budget; their plans are in the c2 report. W5-20 is new.

## DESKTOP — the Linux desktop guest, and design §8's real X11 desktop

**Status.** Not started. The guest is g1's (Ubuntu 24.04 LTS desktop arm64 under Lume; bases `yam-w5l-installed` and `yam-w5l-ready`, the owner's sitting giving `yam-w5l-portal`); the runs are p3's, in its Xorg session after the sitting.

- The guest, by the server's own answers (`_NET_SUPPORTING_WM_CHECK` and mutter's name, `_NET_WM_CM_S0`, `xwininfo -tree`, the AT-SPI bus): to fill (g1, p3).
- The X11 suite with `--wm mutter`, and each case that differs from Docker: to fill (p3).
- Never stuck on a desktop; a reparenting frame and scenario 9: to fill (p3).
- W3A-93 (depth-32 windows masked whole) and W3A-90 (a frame's time at 1, 50 and up to 3,500 windows): to fill (p3).
- The mark under a real compositor (PA-19, CA-D05) and on the display being driven (W4-69): to fill (p3).
- A person's hand through the guest's devices (CC-16), beside W4-51's "another program": to fill (p3).
- GNOME's small window at its real size (W4-61) and residency: to fill (p3).
- W3B-63's X11 half: to fill (p3).

## CA-V04 — Wayland through the portals (P2)

**Status.** Not started. Last in the wave, in the Linux guest's GNOME Wayland session, after the owner's sitting answers the portal's dialog. The spike under `spikes/`, in x11-xtest.md's form, then the driver; if it runs long, the spike's record is committed and the wave goes on. To fill (Wayland).

## CA-D03 — Windows

**Status.** Not started. The Windows 11 on Arm guest is g2's (QEMU and swtpm, 8 GiB; bases `yam-w5w-installed` and `yam-w5w-ready`). The spike (`spikes/windows-helper.md`, in macos-helper.md's form) and the driver against the fake and `DRIVER_CASES` are c4's; the conformance suite live in the guest at 150 % is p4's. To fill (g2, c4, p4).

## Carried findings (W1B, W2U, W3A, W3B)

To fill (c3b for the W2U and W3B items; p3 for W3B-63's X11 half and W3A-90, W3A-93). W1B-15, W1B-29 and W1B-30 are CA-V01's, in wave 6; W3B-67 is CA-V03's, in wave 6.

## Wave 6's, not built here

CA-V01, CA-V02, CA-V03 and CA-V05 with the owner's UAT, over Linux, macOS and Windows (the owner, 2026-10-30). Nothing is built for them here beyond what a decision or a finding needs.

## Findings

| Id | Sev | Where | Finding | Found by | State |
|---|---|---|---|---|---|
| W5-01 | low | the wave 5 prompt (W4-133) | The prompt lists W4-133 as "an owner decision, FIRST" (whether the app needs cookie encryption at all), but FIRST 4 asks no such question and no answer is recorded; only its bounded wait that says why can be built without the owner | spec | open — the owner's, at the next sitting |
| W5-10 | med | design §10.2 / W4-43 / W3B-56 | With `input.pointer` on a terminal and on another window that holds text it chose (or can put there), an agent may drag that text into the terminal: GNOME Terminal and macOS Terminal take dropped text as typed. W4-43 counts the pointer only with a clipboard grant, as the owner decided, so the cockpit's and the watch's keys stay live then. Not shown live | c1 (reading W4-43) | open — the owner's: count the pointer on a terminal alone as typing, or a residual under §17 T1 |
| W5-20 | low | design §11.4, §12.4 (W4-35's macOS half) | A macOS window that ignores the mouse (an overlay with `ignoresMouseEvents`, a key-cast) is in the frame's table as any other: the helper's table has no input shape to read, so a click on a granted application under one is planned at the overlay's owner and refused, as W4-35 was on X11. Inferred from the table's source (`macos-helper.ts`'s `table`), not shown: the macOS bench cannot make such a window (`BenchCannot`, test/macos/bench.ts) | c2 | open — p2 to show it in the macOS guest; whether AX's `under` answers the application below such a window, as the window server's own hit-test does, is to be shown there too |

## NOT RUN

- CI: nothing is pushed; CA-K08's "required on pull requests" waits for the owner to certify and push.
- x86_64: Apple's Virtualization framework runs only arm64 guests, the Windows guest is Windows 11 on Arm, and CI is not used.
- Windows hardware and a real Mac's hardware: the owner's own check after wave 6 ("Once it is ready I will test in on real Mac and Windows hardware.", 2026-10-30). What only hardware shows — physical input from a person's own keyboard and pointer, two displays, scale 1.0, Secure Event Input from a real password field, whether the capture prompt comes back, a Developer ID update's grant, an Apple Account or MDM, layouts other than US — is never claimed.
- Anything the owner leaves undone: to fill at the end.
