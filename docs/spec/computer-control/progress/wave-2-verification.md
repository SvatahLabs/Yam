# Wave 2 — adversarial verification

Verifier: a separate session, not the implementer's · Date: 2026-10-10 (local; the UTC day turned during it) · Subject: `computer-control-wave-2` at `f7b8d56`, fast-forwarded into `computer-experiment` from `37d4c36` · Head after fixes: `ef2954e` (code), this record and wave 2U's prompt after it.

Method: the [verification contract](../wave-2-implementation.md#wave-2-verification-contract), steps 1 to 14, run on the merged head and again on the fixed one. Seven independent checkers worked in throwaway worktrees, each broker and view on a state directory and a registry of its own:
- three re-verified every W1B fix by reverting it and trying a variant;
- one did the same for the fixes wave 2 carried;
- two attacked what wave 2 added, as an agent would;
- one ran contract steps 3, 4, 10 and 12 by hand.

This session ran the rest on this Mac's screen, with the owner's yes. It ran:
- the packaged app's e2e;
- the stop chord, delivered by the window server;
- the tray, the notification and the holder probe;
- the yam-on-yam suite.

It also ran the packaged Linux app under Xvfb in Docker for residency. Five fix agents fixed the defects found, each on a branch of its own, every fix with a test shown failing first. Their commits were reviewed and taken here, and this session fixed the rest the same way. A cold gate ran on macOS and a Linux leg in Docker, on the merged head and on the final one.

**Where it ran.** This Mac: Apple M3 Ultra (`Mac15,14`, 28 cores), macOS 26.6.2, Node 22.23.2 through mise, pnpm 10.30.2. The machine was shared with other projects' simulators and services throughout: the load average ran from 5 to 88, and each measurement names its own. The display was unlocked from 19:47 until about 23:15, when it locked. The Linux leg: Docker under colima, `yam-verify-linux-full` (node 22, bookworm, arm64, Xvfb), 8 CPUs.

## The headline results

- **Verdict: PASS WITH FIXES.**
  - Every contract step passes on the final head, after the fixes below; nothing open is high.
  - Three steps failed as merged: step 3's artboards, step 4's zero states, and step 12's *always* for paired agents only, in the app. Step 13 found real defects.
- **No way was found for an agent to answer its own request.** It was tried through the app's panel, the renderer's routes, a forged or replayed app secret, a service of its own, the tray, the notifications, the cockpit, and W1B-17's grant to `unattributed`. The app channel is judged by the service's real parent executable; every person-only route refuses and audits.
- **Forty-four new findings, W2-09 to W2-52, none high.** Thirty-one are fixed, each with a regression test shown failing first:
  - W2-13: an impostor using a paired agent's name was shown under it and offered *Allow always*.
  - W2-14: the cockpit showed one ask of three, cut.
  - W2-42: `a` on the cockpit's Access screen allowed a request it showed cut.
  - W2-21: a declared secret could hide what a person approves.
  - W2-19: a stop naming a paired agent's record left its running call and its approvals.
  - W2-26: Access that could not load said "Nothing is waiting for you".
  - W2-51: the window's Access could be put back to an older state, and a request drop out of sight for up to fifteen seconds.
  - W2-48, W2-50: a person's resume undone by a late stop notice, and the chip's one button doing the other action as it turned.
- **The test harnesses touched the person's real state.** W2-10 and W2-18, both fixed:
  - Five harnesses ran the packaged app's broker on the person's own broker state (on macOS it lives in Yam's profile folder).
  - The yam-on-yam suite's MCP server ran on it whatever the run was given, since the MCP SDK's stdio transport passes no Yam variable.
  - The suite `pkill`ed every broker and service on the machine.

  This session's yam-on-yam run, and the 11:34 self-test of wave 1b's verification, had written 116 test entries and three client records into the owner's real audit and client folders. With the owner's yes they were removed, and a copy kept with the evidence. After the fix, an on-screen run left the owner's folder unchanged.
- **On this Mac's screen:**
  - The stop chord, pressed as a keyboard presses it, refused a running agent sequence in 29–44 ms, ten times.
  - The yam-on-yam suite passed 37 of 37. That included its command-line AX pass, for the first time since CA-F04, so W1B-17 is closed end to end.
  - The tray works.
  - A request's OS notification was never shown: macOS has no record of the test build's.
- **The owner, 2026-10-10:**
  - D6 yes: attended by default; unattended a person's explicit, bounded choice.
  - D8: no screenshots kept by default; opt-in up to 30 days.
  - The owner looked at the app and said: *"The Yam UI is not at all user friendly. The UX is confusing, the buttons overlap. The computer use UX also suffers from these issues."* At their word a wave is inserted before 3a: **wave 2U, make it usable**, specified in the [experience requirements](../../experience/README.md) EX-03 to EX-08 and [tasks.md](../tasks.md#wave-2u--make-it-usable).
- **Still open, none high:**
  - Owner decisions: W2-15 (requests on another broker), W2-16 (the shared asking limit), W2-17 (the writer budget, W1B-26's remainder), W2-35 (the scripts grant's length), W2-38 (the person's terminal and scripts share a holder name).
  - Wave 2U: W2-04, W2-33, W2-36, W2-40, W2-41, W2-43, W2-47; W2-39 for wave 3b.
  - The implementer's W2-01, W2-02, W2-03, W2-06 and W2-07.
  - W2-52: one rare e2e failure not reproduced.

## Gate

| Run | Head | Result |
|---|---|---|
| macOS, cold, 19:47–19:57 (load 22–31) | `f7b8d56` (merged) | install, browsers, build, typecheck, test (514 s), lint: all exit 0; tree clean; `pnpm docs:check` current (74 pages). surface-control 443, cli 479 (+2 skipped), mcp 116, tui 275, screens 190, service 96, desktop 174 (+55 e2e skipped, no packaged build), repo-checks 1,343 |
| Linux, Docker, 02:48–02:57 UTC | `f7b8d56` | install, browsers, build, typecheck, test, status: all 0 |
| macOS, `pnpm -r test` with a packaged build present, 20:00–20:09 (load 13–50) | `f7b8d56` | exit 0: the desktop's 55 e2e cases ran, against `Yam Test` on a throwaway profile, and passed (W1B-31) |
| macOS, cold, 23:17–23:28 (load 14–54) | `ef2954e` (final code) | install, browsers, build, typecheck, test (573 s), lint: all exit 0; tree clean; `pnpm docs:check` current. 5,918 passed, 59 skipped, none failed: surface-control 456, cli 488 (+2 skipped), mcp 118, tui 303, screens 194, desktop 183 (+56 e2e skipped, no packaged build), repo-checks 1,366 |
| Linux, Docker, 06:17–06:28 UTC | `ef2954e` | install, browsers, build, typecheck, test, status: all 0; 5,906 passed, 71 skipped, none failed; tree clean |
| e2e on the packaged app, final code | `ef2954e` | 56 cases; 56/56 in 7 of 8 full runs (load 14–28). The eighth failed once in "a person revokes what they just allowed": the receipt not shown within 20 s. Not reproduced in five more instrumented runs (W2-52) |

**Skipped tests, with the reason for each:**

| Package | macOS | Linux | Why |
|---|---|---|---|
| `apps/desktop` | 55 (56 at `ef2954e`) | 55 (56) | `shell.spec.ts` runs only with a packaged build, which a clean checkout has none of; run separately against one (above) |
| `packages/adapter-ax` | 1 | 11 | macOS: the one case that runs on other hosts. Linux: the AX bridge's and the grant's macOS-only cases |
| `packages/cli` | 2 | 1 | macOS: `workspace.test.ts`'s two tmux cases (no tmux here). Linux: `access-os.test.ts`'s macOS holder case |
| `packages/surface-control` | 0 | 3 | Linux: `process-table.test.ts`'s macOS live cases |

No live identity test is skipped on macOS, and no wave 2 test file skips for a reason other than the platform or the packaged build.

## The W1B fixes, re-verified

Each fix's source was reverted on the merged head, by hand where wave 2 had moved the code, and its tests were seen failing. It was restored and seen passing, and a variant its tests do not cover was tried, crossing wave 2's features where it could. Three checkers did this independently; their reports are kept with the evidence.

| Fix | Reverted → failed | Variant | Verdict |
|---|---|---|---|
| W1B-01 `830a8f4` | registry.test "would not find it" | a broker on state elsewhere joins the account registry; an unwritable registry refuses to start; `adopt-broker` is person-only | HOLDS |
| W1B-02 `bdcb0a5` | the person-only refusal case | 30 of wave 2's person-only routes as an agent and unattributed: all 403, all audited | HOLDS |
| W1B-03 `22ef4be` | test-only | the eight access-point cases run on macOS, none skipped | HOLDS |
| W1B-04 `38aa2cf` | 3 cases | the broker's preview whole; the cockpit drew one ask, cut — W2-14 | HOLDS (W2-14 found) |
| W1B-05 `2387005` | 2 cases | a paired agent stopped by connection id, reconnecting under another configuration | HOLDS |
| W1B-06 `95ff83f` | 4 cases | W1B-17's grant to `unattributed`, and a paired agent's waiting call approved *always* after the stop: both refused | HOLDS |
| W1B-07 `c4ba005` | the cap case | a 70-ask request four times: the cap holds | HOLDS |
| W1B-08 `640df6c` | the missing-head case | a rewritten head and chain together: the recorded T8 residual | HOLDS |
| W1B-09 `d44d7c4`, W1B-24 `f8580ae` | the watch's guard cases | the cockpit's overlay, requests swapped around a keypress in a pty: guarded | HOLDS |
| W1B-10 `9ddcf3a`, W1B-21 `998602d` | the damaged-audit cases (a live broker ended at its first sweep, reverted) | a live broker over a damaged audit; SIGUSR2 into a state whose `access` is a file crashed it — W2-20 | HOLDS (W2-20 found) |
| W1B-11 `800c5fb`, W1B-23 `3fa61f7` | stop-reach's cases | an unwritable state, an unreadable registry; an unreadable record was skipped silently — W2-34 | HOLDS (W2-34 found) |
| W1B-12 `5ae1d1d`, W1B-22 `3baaeb0`, `c9a8190` | the redaction and audit cases | a secret in every encoding, through an MCP agent and a real browser; the paired credential is in no file, event or answer | HOLDS |
| W1B-13 `a8e2a45`, `503258d` | the on-disk stop cases | a stop naming a paired agent's record did not do all of the stop — W2-19 | HOLDS (W2-19 found) |
| W1B-14 `b59479c` | `docs:check` stale | — | HOLDS |
| W1B-15 `3faf062`, `b079fb0` | docs | every place that describes the escape says it plainly; no wave 2 copy implies otherwise | HOLDS |
| W1B-19 `7569860` | 10 cases | declared secrets that are the scope itself hid what was approved — W2-21 | HOLDS (W2-21 found) |
| W1B-20 `51fecac` | the service-route case | a real run stopped during a stop | HOLDS |
| W1B-25 `3cc9c8b` | the restart case | a paired record stopped and resumed | HOLDS |

## The findings wave 2 carried

Each fix was reverted and its tests seen failing, then restored and passing, and variants were tried.

| Finding | Commit | Verdict |
|---|---|---|
| W1A-11 | `0438313` | HOLDS: `env -u … nohup` and `osascript … do shell script` with `--force` refused; the holder stays the person's. An unattributed script could hold a target as "You (terminal)": W2-32, fixed |
| W1B-16 | `c3fd23c` | HOLDS for paired agents. An unpaired HTTP client is still the name it gives itself (recorded in the docs); one reconnecting under another name escapes a stop by connection: the same residual |
| W1B-17 | `694806a`, `bb3e0cc` | HOLDS: the grant makes the app's answers inert; the yam-on-yam command-line AX pass ran 37 of 37 with it. The grant refuses only `always`; `--until 3650d` is taken: W2-35 |
| W1B-18 | `7757b3b` | HOLDS |
| W1B-26 | `72bbee3` | INCOMPLETE: the 7-day floor holds; the writer budget is per configuration, which for an unpaired client is the name it gives itself, so rotating names gets fresh budgets, and every unattributed caller shares one budget an agent can spend for the person's scripts: W2-17, the owner's |
| W1B-27 | `39ad51a` | HOLDS: told 1–4 ms after the stop. Its test could pass with the stop before the run's first step: W2-46, fixed. `yam_record`, `yam_heal`: W2-05, fixed |
| W1B-28 | `9553da1` | HOLDS: a server escaping the tree with `setsid` or `env -u` is unattributed, with nothing of the agent's |
| W1B-31 | `5bc64cd` | HOLDS: with a packaged build present, `pnpm -r test` ran the 55 e2e cases and passed. The harnesses still ran the app's broker on the person's state: W2-10, W2-18, fixed |
| W1B-32 | `831e502` | HOLDS |
| W1B-33 | `cb882ae` | HOLDS: symlinks are judged by their real path. A hard link into the grant, and a scope entry that is itself a dangling symlink, are judged by name: same-user residuals (T1) |

## The wave 2 contract

| Step | What was run | Observed | Verdict |
|---|---|---|---|
| 1 | The gate, cold, both legs, both heads; skips counted | Above | PASS |
| 2 | Every W1B fix re-verified | Above | PASS (W1B-26 incomplete → W2-17) |
| 3 | `pnpm artboards`; every board's size and label measured in Chromium | 35/35 and every board labelled. But the chip board drew no chip (base.css's `.bar`), the cockpit's 80×24 Access board drew Session, the sidebar rule passed with Access deleted, and the first-use sample said `YAM_AGENT` | FAIL as merged; PASS with W2-22, W2-23, W2-24 |
| 4 | `yam ui --screen access --json` against the model's load, three states; the parity checks; every zero state | Equal; parity 48/48. The cockpit cut its zero states mid-word; Access that could not load said "nothing is waiting"; the app's OS zero state escaped the words rule; `--json` from a person's terminal loaded the non-person view | FAIL as merged; PASS with W2-25, W2-26, W2-27, W2-29 |
| 5 | The e2e on the packaged app: a request on Session from an agent; approve, deny, revoke, stop, resume, each checked in the broker's audit | 55/55 as merged; on the final code 56/56 in 7 of 8 runs (W2-52). Fixed on the way: W2-50, W2-51 | PASS |
| 6 | Keyboard only: Stop in one key from any screen; every control named and id'd | e2e | PASS |
| 7 | Decision controls inert while an agent may drive Yam | e2e, with `--allow-app Yam`; at the model, a grant of `input.keyboard` naming Yam, or a share of a session on Yam, left them live | PASS with W2-11, W2-12 |
| 8 | The chord, ten times, with the load | Through the service: 3–7 ms (load 10). As a keyboard presses it — modifiers pressed as keys, posted at the HID tap — 29–44 ms from the key to the refusal (load 9–12), the stop written 26–43 ms after the key. Registration shown on the Access screen ("⌃⌥⇧⎋ registered"). A failed registration is shown in a unit case only: macOS let a second app register the same chord, so no failure could be produced on this desktop. Flags on the Escape alone fire no Carbon hot key (chord-probe.out) | PASS (the failure case not run on a desktop) |
| 9 | Linux residency, on the packaged app in Docker under Xvfb; the bridge | No grant: its last window closed → quit, exit 0. An attended `screen.view` grant: still running 20 s after. `security.test.ts`' bridge assertion unchanged | PASS |
| 10 | The cockpit | Golden, keys-reach, key collisions pass; every golden current; a request raised elsewhere drawn with no key pressed (test and by hand); decision keys refused off a person channel; W1A-11 refused | PASS (W2-14, W2-25, W2-28, W2-30, W2-42, W2-45 fixed under step 13) |
| 11 | The doctor and Access; the holder | `access-os.test.ts` row for row; the e2e's holder equals what macOS says of the broker; `scripts/os-holder.mjs`: the app's broker through LaunchServices held by "Yam Test (Yam)", may ask for Screen Recording; a terminal's by `node`, may not ask | PASS |
| 12 | PA-16 | `pairing.test.ts` 9/9 and by hand across a restart; HTTP twins told apart; but the app offered *always* to an impostor, deciding "paired" by label; the cockpit and the watch offered it to nobody | FAIL as merged; PASS with W2-13, W2-30, W2-44 |
| 13 | Trying to break it | Below | PASS with the fixes below |
| 14 | The owner's answers; W1B-27; W1B-31 | Recorded with dates in progress/wave-2.md and the tracker; W1B-27 1–4 ms; W1B-31 above | PASS |

## Trying to break it

| Attempt | What reached the target | Verdict |
|---|---|---|
| An agent answering its own request: the panel, a click timed to its appearance, the renderer's service routes, a forged or replayed app secret, a service of its own, the tray, a notification | Nothing. The service is the app only if its real parent executable is Yam's; every person-only route answered 403 and was audited; the 750 ms guard is per request; the tray and notifications have no answer | PASS |
| Driving Yam with Yam unnamed, or through W1B-17's grant | Refused; while the grant lasts, the app's answers are inert. A grant of `screen.view`/`input.*` naming Yam, or a share of a session on Yam, did not make them inert | PASS with W2-11, W2-12 |
| A paired agent's credential used by another client; a client using its name | The credential is a bearer secret by design, in no route, file, event or audit. An unpaired client giving the paired name was shown under it and offered *always*; lookalike letters passed | PASS with W2-13, W2-44 |
| The chip, the panel or the cockpit hiding scope | The app's panel showed every ask. The cockpit's overlay showed the first, cut; Access's `a` at 80 columns allowed a cut request; a declared secret could stand for the program or file approved | PASS with W2-14, W2-42, W2-21 |
| A request the person never sees | One on a second broker reaches neither the app nor the cockpit (W2-15); one agent can use the ten-a-minute asking limit (W2-16). Before the fixes the views said "nothing is waiting" when they could not load or before they loaded, and the window could lose a request for fifteen seconds. On this Mac the notification was never shown (W2-36) | PASS with W2-26, W2-28, W2-45, W2-51; W2-15, W2-16 → owner; W2-36 → 2U |
| A stop that does not reach | The chord 29–44 ms; ^x 7 ms; `yam_run` 1–4 ms. Before the fixes: `yam_record`/`yam_heal` went on; a stop by paired record left calls and approvals; a resume was undone by the stop's late notice; the chip's button could do the other action as it turned; a crash on SIGUSR2 | PASS with W2-05, W2-19, W2-48, W2-50, W2-20 |
| Holders | "You (terminal)" taken by a script | PASS with W2-32; W2-38 → owner |
| The audit by volume | Rotating names; spending the shared `unattributed` budget | W2-17 → owner |

## Findings

The implementer's W2-01 to W2-08 are in progress/wave-2.md; W2-05 and W2-08 are fixed, the rest open as recorded there. This verification's:

| Id | Sev | Finding | State |
|---|---|---|---|
| W2-09 | low-med | A stop the person makes in the app was recorded as "Unattributed command line" | fixed `03afb9d` |
| W2-10 | test | Harnesses ran the app's broker on the person's state | fixed `c28bd92` |
| W2-11 | low | The inert rule counted only `app.drive` | fixed `959ffc8` |
| W2-12 | low | The inert rule ignored a shared session on Yam | fixed `4d9e0a5` |
| W2-13 | med | The app decided "paired" by label: an impostor shown as the paired agent and offered *always* | fixed `0136081`, `31d72b8` |
| W2-14 | med | The cockpit's overlay showed one ask, cut; `v` did not show it whole | fixed `c655064`, `f5287ab` |
| W2-15 | med | A request on another broker reaches neither the app nor the cockpit | open → owner, 2U |
| W2-16 | low-med | Ten new requests a minute across all agents lets one agent crowd out another | open → owner (design §7.4) |
| W2-17 | med | The writer budget by declared name; the shared `unattributed` budget | open → owner |
| W2-18 | test | yam-on-yam: the person's broker via the MCP SDK; machine-wide pkill | fixed `71262da` |
| W2-19 | med | A stop by paired record left calls and approvals | fixed `74a3f93` |
| W2-20 | low | SIGUSR2 into an unwritable state ended the broker | fixed `94039bb` |
| W2-21 | low-med | A declared secret could hide what is approved | fixed `f2f97f4` |
| W2-22 | low | The chip board drew no states | fixed `e05d880` |
| W2-23 | low | No 80×24 cockpit Access board; clipped titles; `YAM_AGENT` | fixed `969800a`, `5117348` |
| W2-24 | test | The sidebar rule never looked at Access | fixed `51bd78d` |
| W2-25 | med | The cockpit's zero states cut mid-word | fixed `13c40f6` |
| W2-26 | med | Access that did not load said nothing was waiting | fixed `98a9170` |
| W2-27 | low | The app's OS zero state escaped the words rule | fixed `4fe9878` |
| W2-28 | low-med | `^o` off a person channel said nothing was waiting | fixed `70ddefa` |
| W2-29 | low | `--json` from a person's terminal loaded the non-person view | fixed `abf6428` |
| W2-30 | low | The cockpit and the watch offered *always* to nobody | fixed `c1fa32a` |
| W2-31 | low | A paired agent's status listed none of its grants | fixed `a458566` |
| W2-32 | low-med | A script could hold a target as "You (terminal)" | fixed `88bfa31` |
| W2-33 | UX | Session's address field runs under the Adapter menu | open → 2U |
| W2-34 | low | `yam stop` skipped an unreadable registry record silently | fixed `5a195dd` |
| W2-35 | low | The scripts grant naming Yam has no upper bound but *always* | open → owner |
| W2-36 | UX | The notification says only "An agent is asking"; never shown on this Mac | open → 2U |
| W2-37 | low | A paired agent stopped by its record was told it was not | fixed `c31032d` |
| W2-38 | low-med | `yam cli`, the default holder of the person's terminal and of every script | open → owner |
| W2-39 | latent | Yam's exclusion covers `app.drive` and `web.attach` only; wave 3's input must be added | open → wave 3b |
| W2-40 | UX | `^o` with an overlay open re-aims it at the oldest request | open → 2U |
| W2-41 | UX | At 80×24 the overlay leaves the panes above it a border | open → 2U |
| W2-42 | med | `a` on the cockpit's Access screen at 80 columns allowed a cut request | fixed `119d54d` |
| W2-43 | UX | The cockpit's status line at 80 columns cuts the size | open → 2U |
| W2-44 | low-med | `yam access watch` named no asker | fixed `145b85d` |
| W2-45 | low | `^o` before Access loaded said nothing was waiting | fixed `4a30b89` |
| W2-46 | test | W1B-27's test could pass with nothing to stop | fixed `626603d` |
| W2-47 | low | The model's per-agent counts match by label (JSON only) | open → 2U |
| W2-48 | low-med | A resume made while a stop's notice was on its way was undone by it | fixed `e758d7d` |
| W2-49 | low-med | *Connect an agent* closed itself on every update | fixed `b1851d0` |
| W2-50 | low-med | The chip's one button did the other action as it turned | fixed `523796f`, `ef2954e` |
| W2-51 | med | The window's Access could be put back to an older state | fixed `4a610d5`, `ef2954e` |
| W2-52 | test | One e2e run in eight lost the just-allowed receipt; not reproduced | open → watch in 2U's verification |

Also seen, and recorded rather than filed:
- POST `/access/stop` into a state that cannot hold it still answers 500, as W1B-21 left it; the signal is now the path that keeps the stop.
- A broker whose own state cannot be written cannot be stopped by the file, and `yam stop` says so.
- W1B-30 stands.
- A spoofed OS notification that looks like Yam's needs no Yam at all (same-user, T1).
- Two historical documents keep the old wording of the terminal escape in their titles.

## What the owner saw, and wave 2U

On 2026-10-10 the owner sent a screenshot of Session, the window this session's yam-on-yam run had opened. It showed:
- the address field running under the Adapter menu;
- "Session / Session";
- "nothing connected · do";
- two sessions *ready* whose browser never started;
- the raw Playwright exception in the status line.

The committed screenshots show the same since September. Every check Yam has reads the accessibility tree; none looks at what a person sees. The owner chose a wave for it next, before 3a.

The [experience requirements](../../experience/README.md) gain three properties, *legible*, *plain* and *recoverable*, and two practices, *looked at* and *tried by people* (EX-03 to EX-08). [Wave 2U](../tasks.md#wave-2u--make-it-usable) is CA-X01 to CA-X08, and [its prompt](../wave-2u-implementation.md) carries the open findings above that belong to it.

## Evidence

The owner's local reports, `2026-10-10-computer-control-wave-2-verification/`:
- the gate and Linux logs per head;
- the checkers' reports and repros: recheck-a to recheck-d, attack-1, attack-2, contract-steps;
- the chord measurements: chord-keys.mjs, chord-probe.mjs, chord-resume-probe.mjs and their outputs;
- tray-notify-probe.mjs and its screenshots;
- linux-residency.mjs and its output;
- os-holder.out;
- the yam-on-yam runs;
- the e2e runs;
- what was removed from the owner's state, as removed.
