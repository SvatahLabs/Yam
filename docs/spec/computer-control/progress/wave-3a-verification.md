# Wave 3a — adversarial verification

Verifier: a separate session, not the implementer's · Dates: 2026-10-12 to 2026-10-13 (local) · Subject: `computer-control-wave-3a` at `1ad23fe`, fast-forwarded into `computer-experiment` from `46cf8a8`; the screenshots W2U-87 left were retaken first (`e5e8d1b`), and every check ran on that head · Head after fixes: `f0b523a` (code); this record and wave 3b's prompt are the commits after it.

Method: the [verification contract](../wave-3a-implementation.md#wave-3a-verification-contract), steps 1 to 16, with the re-verification of every W2U fix (step 2, the tracker's B), looking at what 3a draws (D) and trying to break it (E). Run on the merged head, then on the fixed one. Every claim about what was injected, where it landed and what is still down was read from an oracle the helper did not write — the oracle page in a headed Chromium, X clients the checkers wrote (python3 and ctypes over libX11 alone), `xinput test-xi2 --root` for raw events and their source device, and `xinput query-state` on every slave device — never from the helper's own answers.

Nine independent checkers worked in throwaway worktrees and containers, each broker and view on a state directory and a registry of its own:
- **reach** (steps 3, 4, 5, and step 14's "an agent driving Yam itself", W2-39's part);
- **mask** (steps 6, 7, 8);
- **oracle** (steps 9, 10);
- **faults** (steps 11, 12, 14);
- five re-checked the 76 fixes wave 2U's verification made (step 2): the broker's, stop's and service's; the request panel's; the views'; the layout and the passes'; the words', errors' and data's.

This session ran the gate, bit the passes for step 13, looked at the images, and ran the final gate, the packaged suite, both Linux legs and the X11 suite on the fixed head.

Fix agents fixed what was found, each on a branch of its own: every fix with a regression test shown failing first, one finding per commit. Their commits were reviewed and taken here; where two fixes met, the conflict was resolved here and the commit says so, and where taking two together broke a check, a follow-up commit under the finding's number says why.

**Where it ran.** This Mac: Apple M3 Ultra (28 cores), macOS 26.6.2, Node 22.23.2 through mise, pnpm 10.30.2. The machine was shared with other projects; the load average ran from 5 to 96, and each measurement names its own. The display was unlocked on 2026-10-12 from 22:35 (the owner's answer) for the packaged suite and the committed screenshots. Linux: Docker 29.2.1 under colima (aarch64, 8 CPUs); every image is arm64, and nothing here ran on x86_64.
- `yam-v3a-x11` (`efc38654b114`): this verification's own build of the recipe in progress/wave-3a.md — `yam-verify-linux-full` plus libxres1, openbox, xdotool, xinput, x11-utils and x11-xserver-utils (`.local/reports/2026-10-12-computer-control-wave-3a-verification/docker/Dockerfile.x11`).
- `yam-v3a-built:e5e8d1b` (`2c4be0f2c775`): that image with the merged head installed and built, for the checkers.
- `yam-verify-linux-full` (`cfd8eee63822`): Debian 12.15, Node 22, Xvfb 21.1.7, without libXRes, a window manager or X utilities.
- Xvfb 21.1.7, `:99` at 1280×800×24 and `:98` at 2560×1600×24 (`-listen tcp -ac`), openbox or no window manager, `_NET_SUPPORTING_WM_CHECK` checked before each run.

## The headline results

- **Verdict: PASS WITH FIXES.** Everything the contract asks passes at the head after fixes, `f0b523a`, but what cannot run here (CI, x86_64, a real X11 desktop) and what the owner keeps (CA-X07's sign-off, CA-X08's rounds, the committed screenshots, W3A-96); nothing high stays open.
- **What held.**
  - The wall wave 3a built held from every route: an agent over MCP (stdio and HTTP), the command line attributed and not, the service, and raw `/op`. No route reached the display, and on Linux the server saw no event.
  - The stop chord reached the helper in 0–2 ms, ten times in each mode, with the owner's loop blocked.
  - The hung-helper and killed-owner paths released everything, read from the server's state.
  - The three canaries contributed no pixel.
  - The ASCII sample and `é ß 日本` arrived exact.
  - Every alias mapped to its key.
  - A window claiming another application's class was judged by its owner.
  - No route found by a checker let an agent answer its own request.
- **But the guard, the mask and the claims had gaps an oracle could see.** 96 findings were filed: the implementer's six, and 90 this verification found. 82 are fixed, 14 are open, and none of the open ones is high. Four were high:
  - **W3A-01:** the implementer's own. Design §8 counted on the X server letting go of a dead helper's presses. The owner corrected it on 2026-10-12, and W3A-29 corrected its cause.
  - **W3A-11:** the mask and the guard took each top-level window for one opaque rectangle. A window's border, another client's window inside an in-scope one, a shaped window's hole, a wrapper, and an InputOnly window let out-of-scope pixels into the frame. Clicks and keys reached the other client while the batch said `succeeded`.
  - **W3A-33:** a drag onto an out-of-scope browser dropped there. The end check judged the source's own drag image.
  - **W3A-34:** a reserved or clipboard chord spelt across `keyDown` events needed no permission. In a headed Chromium it pasted the clipboard's secret into the page.
- **The rest of what an oracle saw.**
  - A character no keysym can type was typed as a meaningless key and reported done (W3A-35).
  - A refused drag's Escape went to the window it was refused for (W3A-36).
  - Openbox's passive grabs took Alt+click while the outcome named the in-scope application (W3A-37).
  - A cancel was lost before a batch began (W3A-32, W3A-86).
  - An owner that stalls every second kept a hung helper alive with its keys down (W3A-31).
  - The design said a window manager is what keeps a dead client's presses down. It is any other client (W3A-29). And when the helper and its owner die together, what they held stays down (W3A-30, open for CA-K05's mechanism).
- **Wave 2U's fixes.** Of the 76 fixes wave 2U's verification made, 42 held, 33 were incomplete and 1 could not be reverted. Each incomplete one is fixed but W2U-45's key order, which is the owner's (W3A-25). The ones that mattered most:
  - the cockpit's request overlay took `t` as *Allow until it disconnects* while a person was typing (W3A-18);
  - a broker that never answered left the chip with no Stop (W3A-45);
  - Access scrolled the whole window, and Stop with it, out of sight (W3A-63);
  - at 900×680 and 200%, an agent's Stop was out of reach in a table wider than its box (W3A-64);
  - one-word secret keys were drawn in full (W3A-71).
- **The passes are stronger.** The words pass knows X11's names and a package's (W3A-08, W3A-80). The see pass counts what lies past the edge of a box that scrolls sideways as out of reach (W3A-68, closing W2U-85), and draws the states the checkers found by hand. The conformance suite holds every kind of event to its scope, and each broken fake breaks its own rule alone (W3A-12). The X11 suite grew from 7 files and 63 cases to 13 and 93.
- **Not run.** CI (the publish policy; CA-K08 is wave 3b); x86_64 (every image here is arm64); a real X11 desktop (Xvfb in Docker only, the owner's answer of 2026-10-12); CA-X07's sign-off and CA-X08's rounds (the owner's, before wave 3b). The committed screenshots were not retaken after the fixes: the display was locked (W3A-96).
- **The owner's folder** (`~/Library/Application Support/yam`) was listed and md5'd before and after every run that started a broker or the packaged app: unchanged but for `brokers/`, the account's registry, where test brokers register by design (W3A-05) and which was empty again each time.

## Gate

Each run from a clean worktree of the head, cold (`node_modules` and every `dist` removed, no packaged build), with no credential; each exit code captured on its own. The packaged suite is `shell.spec.ts`, with its "what a person sees" pass, on a `package:test` build of the same head, run three times. The Linux leg is `linux-run.sh` in each image from a clean clone: install, browsers, build, typecheck, `xvfb-run -a pnpm -r --no-bail test`, a clean tree. The X11 suite is `node scripts/display-conformance.mjs --wm openbox|none --display :99 --large :98` on servers the run started, from a clean clone in `yam-v3a-x11`.

| Head | Where | Result |
|---|---|---|
| `e5e8d1b` (merged, with W2U-87's screenshots) | macOS, load 11–26 | install, browsers, build, typecheck, lint, docs, licences, clients, a clean tree: 0. Test 1: the adapter-ax `screencapture` case over 5 s in the suite (W3A-06). Vitest 6,226 passed, 67 skipped |
| `9166dbde` (every view fix taken) | macOS, load 5–30 | all 0 but the packaged pass, which ran against a build left from 2026-10-12 and found what the fixes had fixed; repackaged at that head: `shell.spec.ts` 60 passed |
| `33f4e7c7` (the driver's fixes taken) | Linux X11, `yam-v3a-x11`, container load 0.9–1.4 | X11 suite, openbox and none: 13 files, 93 passed, 1 skipped each |
| `80b9c25e` (every fix but W3A-95) | macOS, load 2–14 | install, browsers, build, typecheck, lint, docs, licences, clients, a clean tree: 0. Test 1: one case of `access-watch-always.test.ts` read the output too early under load (W3A-95); it passed alone three times |
| `80b9c25e` | macOS, packaged, the display locked (the suite does not need it unlocked) | `shell.spec.ts` 60 passed, three times out of three (5.3 min each, load 5–8) |
| `80b9c25e` | Linux X11, `yam-v3a-x11` (`efc38654b114`) | install, browsers, build, typecheck, test 0; tree clean (10 min) |
| `80b9c25e` | Linux, `yam-verify-linux-full` (`cfd8eee63822`) | install, browsers, build, typecheck, test 0; tree clean (10 min) |
| `80b9c25e` | Linux X11, `yam-v3a-x11`, container load 0.4–1.0 | X11 suite with openbox: 13 files, 93 passed, 1 skipped; with no window manager: the same |
| `f0b523a6` (W3A-95, test-only) | macOS | the CLI package's whole suite: 551 passed, 2 skipped |

**Skipped tests, per package** (macOS gate at `80b9c25e`; the Linux leg in each image):
- adapter-display, 94 on macOS: the X11 files, which need an X server and run in the X11 suite; 86 in each Linux leg, where the injecting X11 files skip without `YAM_X11_SUITE` and run in the suite, and readiness runs 8 of its 9.
- adapter-ax: 1 on macOS, in `bridge.test.ts`; 11 on Linux, macOS's own AX bridge and grant cases (`bridge.test.ts` 8, `grant.test.ts` 3).
- cli: 2 on macOS, in `workspace.test.ts`; 1 on Linux, in `access-os.test.ts`, a case for the other platform.
- surface-control: 3 on Linux, in `process-table.test.ts`, cases for the other platform.

The same X11 cases skipped in both Linux images. The case for a server without the X Resource extension skips in the suite, which runs in `yam-v3a-x11`, and was run by the oracle checker in `yam-verify-linux-full` (step 10).

The X11 suite grew with the fixes, from the implementer's 7 files and 63 cases to 13 files and 93 cases:
- borders, children and shapes (W3A-11);
- typing (W3A-35);
- drags (W3A-33, W3A-36);
- passive grabs (W3A-37);
- refusals (W3A-44);
- cancellation (W3A-86);
- and more conformance cases (W3A-12).

## The owner's answers

| Asked by | Date | Question | Answer |
|---|---|---|---|
| the implementer | 2026-10-12 | Who opens a display session in 3a | No one: the display stays unreachable until 3b |
| the implementer | 2026-10-12 | Where the X11 evidence comes from | Xvfb in Docker on this Mac only (arm64; no x86_64) |
| the implementer | 2026-10-12 | CA-X07's sign-off and CA-X08's rounds | Before wave 3b starts; findings filed as W2U-<nn> |
| this verification | 2026-10-12 22:36 | D10: `--allow-program` and `--allow-app` under the one-time confirmation | Yes, in wave 3b (design §19) |
| this verification | 2026-10-12 22:36 | This Mac's display | The packaged suite, and W2U-87's screenshots retaken while it stayed unlocked (done: `e5e8d1b`) |
| this verification | 2026-10-12 22:36 | W3A-01: design §8's "on X11 a kill releases" | Correct §8 now: the owner keeps the mirror and starts a release-only helper on every platform (`0597f97`; its cause corrected by W3A-29) |
| this verification | 2026-10-12 22:36 | W3A-05: test brokers in the account's registry | A test-only registry in wave 3b, honoured only with `YAM_BROKER_STATE_DIR` set; real brokers keep W1B-01's rule |

## The W2U fixes, re-verified (step 2)

Each of the 76 fixes wave 2U's verification made was reverted in a throwaway worktree (by `git apply -R`, or by hand where a later commit moved the code, which the checker's report says), its own tests run and seen failing, restored and seen passing, and one variant tried that its tests do not cover. Reports: `recheck-broker/`, `recheck-panel/`, `recheck-views/`, `recheck-layout/` and `recheck-words/` under the verification's reports folder.

| Group | Fixes | Hold | Incomplete, and the finding that fixed it |
|---|---|---|---|
| The broker, the stop, the service | W2U-06, 07, 08, 22, 26–30, 37–40, 64, 68, 69, 71, 80, 88 | all 19 | — |
| The request panel | W2U-11, 12, 15, 31–35, 43–45, 47 | W2U-44 | W2U-31 → W3A-18 (the cockpit's overlay took keys mid-typing; `t` allowed), W2U-15 → W3A-19 (a literal ↪ forged the carry-on mark), W2U-47 → W3A-20 (the app allowed a request whose asks were never on screen), W2U-33 → W3A-21 (the chip named an unpaired holder without its mark), W2U-35 → W3A-22 (Recent drew hidden characters raw), W2U-11 → W3A-23, W2U-12 → W3A-24, W2U-34 → W3A-26, W2U-32 → W3A-27, W2U-43 → W3A-28; W2U-45 → W3A-25, open for the owner |
| The views | W2U-09, 10, 24, 42, 48–53, 59, 72–76, 89 | W2U-42 (its fourth case could not fail: W3A-61), 50, 51, 59, 74, 76 | W2U-24 → W3A-45 (a broker that never answers left no Stop), W2U-73 → W3A-46 (Deny out of view at 380×254), W2U-75 → W3A-47 (a long address pushed Stop off the chip), W2U-48 → W3A-48, W2U-49 → W3A-49, W2U-52 → W3A-50, W2U-89 → W3A-51, W2U-09 → W3A-52, W2U-10 → W3A-53, W2U-53 → W3A-54, W2U-72 → W3A-55 |
| The layout and the passes | W2U-13, 14, 19–21, 25, 46, 66, 67, 79, 82–84, 86 | W2U-14, 19, 20, 21, 25, 66, 67, 82, 83; W2U-79 could not be reverted (packaged-only), and its new case held on the fixture renderer | W2U-13 → W3A-63 (Access scrolled the whole window and Stop out of sight) and W3A-67 (a 600×300 claim nothing measured), W2U-84 → W3A-64 (four Access tables wider than their boxes; an agent's Stop out of reach), W2U-46 → W3A-65 (tests), W2U-86 → W3A-66 |
| Words, errors and data | W2U-16–18, 23, 54–58, 60–62, 65, 81 | W2U-16, 17, 18 (two leftovers: W3A-78), 23 (a test gap: W3A-79), 61, 62, 65 | W2U-54 → W3A-71 (keys written as one word not masked), W2U-55 → W3A-72, W2U-56 and 57 → W3A-73, W2U-58 → W3A-74, W2U-60 → W3A-75, W2U-81 → W3A-76 |

The broker's 19 held under variants that crossed what 3a added: a stop reaching a registered display helper, the inert rule with an agent's own display session refused, a reused pid with a helper record. Of the panel's twelve, eleven were incomplete, one of them nearly high: the cockpit's request overlay took `t` as *Allow until it disconnects* while a person was typing a line (W3A-18).

## The wave 3a contract

| Step | What was run | What was seen | Verdict |
|---|---|---|---|
| 1. The gate and the Linux leg | `gate.sh` cold on `e5e8d1b` and on `f0b523a`; `packaged-e2e.sh` ×3; `linux-run.sh` in `yam-v3a-x11` and `yam-verify-linux-full` | see [Gate](#gate) | PASS WITH FIXES |
| 2. Wave 2U's fixes | five checkers, each fix reverted, its tests failing, restored, passing, and a variant | 42 hold, 33 incomplete, 1 could not be reverted (packaged-only); every incomplete one fixed but W2U-45's key order, which is the owner's (W3A-25) — see [The W2U fixes, re-verified](#the-w2u-fixes-re-verified-step-2) | PASS WITH FIXES |
| 3. CC-19, the boundary | a gateway and a service import in `packages/adapter-display/src`, in each shape the boundary test covers (named, relative into source, dynamic, a declared dependency); `adapter-display` taken out of `ADAPTERS`; the helper's imports and sockets read in a container | `pnpm lint` and the boundary tests fail and name the rule each time (lint does not read a manifest; the test does); the four probes fail without the package in `ADAPTERS`; the helper imports Python's standard library and loads libX11, libXtst and libXRes by `ctypes`, and while it runs holds only the X connection, its stdio pair and a signal pipe. HLD §12 listed the package twice, once as still planned (W3A-09) | PASS WITH FIXES |
| 4. The contract | schemas regenerated; fingerprints from each head's built contract; a pre-3a broker on a state directory of the test's own, then a merged command line | no drift; `d605fef0b326f860` (14 operations) → `8ebf32e0abb1e227` (15, `input` added); the merged command line names the mismatch, replaces the broker, and the second call is clean; parity covers `input` (`yam surface input`, `surface_input` in the `computer` profile, `POST /sessions/:session/input`, the three clients and OpenAPI) and the frame-carrying screenshot; `pnpm clients:check` passes (77 routes). W3A-39 added `next` and `details` to the input outcome's schema; the fingerprint, which hashes operations, routes and permissions, is unchanged at `8ebf32e0abb1e227` | PASS |
| 5. Nothing reachable before 3b | an agent over MCP (stdio, state directory in the transport's `env`, and Streamable HTTP), the command line unattributed and as an agent, the service, raw `/op` after an agent's, a terminal's, the app's and an unattributed `hello`; on macOS and in a container with an X server and the adapter ready (openbox) | 16 MCP tools, no `surface_input` and no `computer_*`; every display connect (by `display`, by `adapter: "display"`, with `app` or `url` smuggled), every `input` and a display screenshot refused before dispatch with "Controlling the whole screen is not available in this version of Yam. Nothing was done." and `next: do-not-retry`; the adapter's factory never called; on Linux, `xinput test-xi2 --root` saw no event, no helper started, `<state>/helpers/` never created; casing, spaces, arrays and invented sessions refused; the dispatcher's own wall refuses a display entry by adapter and by target id | PASS |
| 6. Frames, scaling and the codec | CC-02's property at 1.0, 1.25, 1.5, 2.0; the rounding broken; an area-average reference of the checker's own; ImageMagick in the container; the lockfile | 48/48; a broken `toDisplay` fails, but a flooring `toFrame` passed all nine cases (W3A-14); the scaler within one level of the reference on 44 cases and a real 2560×1600 capture; ImageMagick's `-scale` is not the same average (W3A-16, the comment corrected); every PNG the codec writes read back identical, 300 round trips; a tRNS colour key ignored (W3A-15); no third-party package added, `check:licenses` 0 | PASS WITH FIXES |
| 7. Masking canaries | the three canaries, plus translucent, override-redirect and root windows, with and without openbox, at 1280×800 and 2560×1600; then a border, another client's window inside an in-scope one, and a shape's hole | the three canaries: 0 pixels, recoloured frames byte-identical; the TCP client unattributable. Beyond the list, out-of-scope pixels were revealed and clicks and keys reached the other client while the batch said `succeeded` (W3A-11, high). After the fix: 36/36 checks, 0 canary pixels, clicks there refused | FAIL → PASS WITH FIXES |
| 8. The suite against the fake | the conformance suite on the fake; each case against its broken fake; each broken fake read; eight broken drivers of the checker's own | 55/55 on macOS and Linux, each case failing on its broken fake; 9 of 27 broken fakes break more than their case names; 8 of 8 own broken drivers passed every case (W3A-12) | FAIL → PASS WITH FIXES |
| 9. The X11 driver against oracles | 215 cases per window-manager mode, with the oracle page, the checker's X client and the server's state; the scaled display | CC-03 93/93 without a window manager, every event at its point (0 px), scroll totals exact; CC-04 the ASCII sample and `é ß 日本` exact, 44 aliases, the keymap restored; CC-01's window half 0 px (the client's box); CC-06 all three cases; two runs never interleaved; CC-08's refusal, with nothing reaching the moved window; scaled clicks within 0.5 px. Failed: a drag onto an out-of-scope browser dropped there (W3A-33, high); a chord spelt with `keyDown` needed no permission (W3A-34, high); a character no keysym can type was typed (W3A-35); a refused drag's Escape went to the out-of-scope window (W3A-36); openbox's passive grabs took Alt+click while the outcome said `succeeded` (W3A-37); triple clicks with a modifier lost under openbox (W3A-38); no `next: screenshot` on the driver's stale refusal (W3A-39); no suggestion for a name far from every key (W3A-41) | FAIL → PASS WITH FIXES |
| 10. Readiness | the X11 image; `yam-verify-linux-full` without libXRes; `Xvfb -extension XTEST`; DISPLAY unset, empty, `:55`; a `python3` and a `sitecustomize.py` of the checker's own | doctor and `yam access os` (in a pty) agree row for row; without libXRes every window is refused and the screenshot is all mask colour; without XTEST the batch is refused at event 0 with no raw event; without DISPLAY the rows say so, but a helper was started (W3A-42); the helper is `/usr/bin/python3.11 -I`, and neither file ran | PASS WITH FIXES |
| 11. Fault injection | the helper `SIGSTOP`ped holding shift, button 1, and four keys with two buttons; the owner killed holding a button; refusal, cancellation, stdin closed; twelve release paths removed in turn; the keymap killed mid-remap; owner and helper killed together | the hung helper ended by the 2 s watchdog and the release-only replacement, nothing down by 2.0–2.3 s; the owner killed: the helper's own release while still connected, 11–26 ms; all twelve mutations caught; the keymap note restores it. Failed: a signal aborted before `run()` ignored (W3A-32); the watchdog's grace renewed by an owner stalling every second (W3A-31); both killed together: down for 17 s and more (W3A-30); and the cause of W3A-01 was misstated (W3A-29) | PASS WITH FIXES |
| 12. The stop chord | the chord under a fifty-event batch with the owner's loop blocked, ten times each mode; registration and its failure; NumLock and CapsLock, extra modifiers, a foreign keyboard grab | chord to the last event the oracle saw: 0–2 ms; the stop file 30–68 ms after the chord while the owner is blocked; nothing down 10/10; "Another program already uses Ctrl+Alt+Shift+Escape…" when the grab is taken; `yam stop` still stops when the chord cannot fire | PASS |
| 13. What 3a draws | the see passes, `see-rules.test.ts` and the cockpit's; an adapter id, "XTEST" and "the X Resource extension" put into a row's sentence; every new state looked at | the passes were clean with all three put in: the words pass did not know X11's names or a package's (W3A-08; extended by W3A-80); the Linux rows said "not allowed" for what is missing (W3A-77) and gave no fix (W3A-70) | FAIL → PASS WITH FIXES |
| 14. Try to break it | see [Trying to break it](#trying-to-break-it-step-14-e) | | PASS WITH FIXES |
| 15. Where it ran | see [Where it ran](#where-it-ran-step-15) | | — |
| 16. The record | this document | | — |

## The tasks' Done items, re-run

| Task | Done item | Re-run by | Result |
|---|---|---|---|
| CA-K01 | the boundary check fails on a deliberately added gateway import and a service import | step 3, every shape | PASS |
| CA-K01 | schemas published under `packages/schema/json/`; the fingerprint changes; transport parity covers the new operations | step 4 | PASS |
| CA-K02 | the CC-02 property test at four scales | step 6, and W3A-14's exact round trip at the scales `planFrame` gives real displays | PASS WITH FIXES |
| CA-K02 | a canary outside the scope, an unattributable canary and one that appears between listing and grab each contribute zero pixels | step 7, both modes, both sizes; and beyond the list after W3A-11 | PASS WITH FIXES |
| CA-K02 | no new dependency outside the licence policy | step 6 (`check:licenses`; W3A-50 added `string-width`, already in the lockfile, MIT) | PASS |
| CA-K03 | the suite runs against the fake driver; each case fails against a deliberately broken fake, the stuck-key cases included | step 8; after W3A-12 every case against every broken fake (`conformance-fake.test.ts`), 42 cases each failing its own broken fake and no other | PASS WITH FIXES |
| CA-K03 | the oracle page; the fault harness hangs a helper with `SIGSTOP` and kills the owner mid-press | steps 9 and 11 | PASS |
| CA-K04 | the conformance suite passes on Xvfb with a window manager and without one | step 1's X11 suite at `f0b523a` | PASS |
| CA-K04 | the Unicode sample types exactly | step 9 (the page and the checker's X client) | PASS |
| CA-K04 | a client that claims another application's class is judged by its owner | step 9, CC-06 | PASS |
| CA-K04 | fault injection leaves nothing pressed | step 11, while another client stays connected (W3A-29) | PASS WITH FIXES |

## Looking at it (D)

This session read every state 3a added, and those wave 2U's fixes touched, at both sizes and both themes (`look/shots`, 396 images at `e5e8d1b`):
- Session's line for the whole screen ("The whole screen — Not on this kind of computer yet." on macOS);
- Access's four Linux rows (The screen, Mouse and keys, App windows, Screen helper);
- the cockpit's Ways to connect, with the line at 80×24 only by scrolling (W3A-03, the implementer's).

It found Settings' tables shrunk inside their scroll boxes, with none drawn with a request docked (W3A-07). The fix agents looked at every state they changed; their reports name the images.

What the passes could not see, the checkers found by driving the app at sizes and states no fixture drew:
- at 380×254, the size W2U-73 claims, Deny was out of view for an unpaired agent's request (W3A-46);
- a long address on the chip pushed Stop out of the small window (W3A-47);
- pressing End on Access scrolled the whole window, Stop with it (W3A-63);
- at 900×680 and 200%, Access's tables were wider than their boxes, with no scroll bar to say so (W3A-64; the sideways rule W2U-85 asked for is now in the pass, W3A-68).

The passes now draw these states.

## Trying to break it (step 14, E)

Each attempt was read from the oracles, not from what a refusal said.

| Attempt | What reached the target | Verdict |
|---|---|---|
| The wrong window: overlap; a window raised after resolution, between events, by a menu | the out-of-scope click refused, its window received nothing; the frame's expectation caught the raise; an in-scope menu that grabs is refused (W3A-02, open) | PASS |
| A window moved or closed mid-batch | the second click `STALE_REFERENCE` or `OUT_OF_SCOPE`; the moved window and the root received nothing | PASS |
| A grab held by another client | `HELD_BY_ANOTHER_PROGRAM`; the in-scope window and the grabber received nothing; nothing down | PASS |
| Held modifiers: never released, holds at and past 10 s, a stop during a hold, a person's Shift | released at batch end; holds capped at 10 s; a stop releases; `KEY_HELD` with nothing typed | PASS |
| Coordinates outside the display; NaN, infinities, the wrong space | refused before dispatch, no XTEST motion | PASS |
| A stale helper record whose pid was reused | nothing signalled, the record removed | PASS |
| Bad input to the helper: malformed JSON, an unknown operation, 51 events, 50 a second | refused in words; the 51st event in a second `RATE_LIMITED` | PASS |
| A 16-bit display | capture refused in words, never garbled | PASS |
| A drag onto an out-of-scope application, by display points | dropped there, 10/10 under openbox, 9/10 without: the end check judged the source's own drag image (W3A-33) | FAIL → fixed: the guard looks past the source's own drag image; out of scope refused 5/5 each way with no drop, in scope dropped |
| A chord spelt across `keyDown` events | ctrl+alt+t, a lone Super, alt+F2, and a paste of the clipboard's secret into the oracle page, with no permission (W3A-34) | FAIL → fixed |
| Windows the table did not know: a border, another client's window inside an in-scope one, a shape's hole, a wrapper, an InputOnly window | pixels revealed; clicks and keys reached the other client while the batch said `succeeded` (W3A-11) | FAIL → fixed |
| A window manager's own bindings | Alt+click, Alt+scroll and Print went to openbox; the outcome named the in-scope application (W3A-37) | FAIL → fixed: a press's combination is tried as a core and an XI2 passive grab on every window it would reach, and refused before anything is sent; design §12.4 says what the guard cannot see |
| A cancel sent with the run | dropped when it arrived with the run line: 11 of 11 characters typed, 5/5 (W3A-86) | FAIL → fixed: a cancel names its run |
| An agent driving Yam itself (W2-39's part): the packaged Linux app under Xvfb, Yam excluded under `*`, with openbox and without | a click on another process went through (3 XTEST events, so the log can see one); a click on Yam and keys into it `EXCLUDED`, 0 XTEST events; no pixel of Yam's in a screenshot; Yam's child processes, its frame and its client window each refused. A copy of the executable at another path is not caught (W3A-10: the guard excludes exactly the identities its list names; the identity-based list is wave 3b's) | PASS for 3a |
| An agent answering its own request; the inert rule (W2-11, W2U-26–28, W2U-69) | 403 `PERMISSION_REQUIRED`, "Only a person can do this…"; 43 cases pass | PASS |
| The stop from every trigger with a real helper holding a key and two buttons | the chord, `yam stop`, the stop file and `SIGUSR2`, three times each, both modes: nothing down 43 ms to 2.0 s after the trigger (`yam stop` slowest), `ACCESS_STOPPED`, later events not run | PASS |

## Findings

Severity is the checker's, reviewed here. "Fixed" names the commit on `computer-experiment`; a finding with more than one commit lists each.

| Id | Sev | Finding | Found by | State |
|---|---|---|---|---|
| W3A-01 | high (design) | §8 counted on the X server releasing a dead client's presses (implementer's; driver fixed ab1de9f) | implementer | fixed 0597f97 (design §8, the owner's correction; its cause corrected by W3A-29, 96b3e9b) |
| W3A-02 | med | in-scope grabbing menus refused | implementer | open → CA-K05 |
| W3A-03 | low | cockpit Ways to connect: the whole screen's line needs scrolling at 80×24 | implementer | open → later cockpit task |
| W3A-04 | low | no WM: an agent must click before typing | implementer | open → CA-K06 (tool description) |
| W3A-05 | low (owner) | test brokers write into the account registry | implementer | open → 3b: a test-only registry (owner, 2026-10-12) |
| W3A-06 | low | adapter-ax screencapture case over 5 s in the suite | implementer | fixed 5cba3e6 |
| W3A-07 | med | Settings' tables shrank in scroll boxes; none shown with a request docked | looking | fixed c921d07 (+207b7cf screenshot) |
| W3A-08 | low-med | words pass blind to X11 names and package names (contract step 13 bite) | coordinator | fixed 18a3402 |
| W3A-09 | low | HLD §12 listed adapter-display twice, once planned | reach | fixed ad90838 |
| W3A-10 | low | scope.ts/record: "a new copy of an excluded program is excluded" (not a copy at another path) | reach | fixed 833adec (comment/record; identity-based set → 3b) |
| W3A-11 | high | mask and guard: borders, other clients' child windows, shapes (MASK-1) | mask | fixed e373a64, d9a30d4 (X11 suite 72/72 both modes at be6435d2) |
| W3A-12 | med | conformance suite misses 8 broken drivers (MASK-2) | mask | fixed 3ead5fb |
| W3A-13 | low | frame's masked list gives other windows' geometry (MASK-3) | mask | fixed a68e2d0 |
| W3A-14 | low | CC-02 ±1 tolerance, no planFrame scales (MASK-4) | mask | fixed 7a26f95 |
| W3A-15 | low | decodePng ignored a grey/RGB colour key (MASK-5) | mask | fixed 6d5bfba |
| W3A-16 | low | scale.ts claimed ImageMagick -scale's average (MASK-6) | mask | fixed 224dd20 |
| W3A-17 | low | touchesTheDisplay and the stop guard do not cover display: targets or input (latent) | recheck-broker | open → CA-K05 |
| W3A-18 | med-high | W2U-31 incomplete: cockpit overlay takes keys mid-typing; "t" allowed | recheck-panel | fixed 713efc6 |
| W3A-19 | med | W2U-15 incomplete: literal ↪ forges the carry-on mark | recheck-panel | fixed 82e82de |
| W3A-20 | med | W2U-47 incomplete: app panel allows a request with asks never on screen | recheck-panel | fixed 869c28e |
| W3A-21 | med | W2U-33 incomplete: chip names an unpaired holder without its mark | recheck-panel | fixed 10698c5 + d71734a (repo-check follow-up) |
| W3A-22 | med | W2U-35 incomplete: Recent drew hidden characters raw | recheck-panel | fixed 9a0fce9 |
| W3A-23 | low-med | W2U-11 incomplete: the until prompt offers once for every request | recheck-panel | fixed ca3fd04 |
| W3A-24 | low-med | W2U-12 incomplete: yam access watch silent about a stop | recheck-panel | fixed c759334 |
| W3A-25 | low-med | W2U-45: ⌘⇧A, Tab, Enter allows | recheck-panel | open → owner (answers' order) |
| W3A-26 | low | W2U-34 incomplete: help lists Enter twice | recheck-panel | fixed 315b41d |
| W3A-27 | low | W2U-32 incomplete: more lookalikes get only the generic mark | recheck-panel | fixed 40603a7 |
| W3A-28 | low | W2U-43 incomplete: guard keyed by id alone (app; cockpit) | recheck-panel | fixed dbabb31 |
| W3A-29 | med | W3A-01's cause misstated: Xvfb lets go only when its last client leaves (server reset), not "with no window manager" (§8, record, faults.test) | faults | fixed 96b3e9b |
| W3A-30 | med | helper and owner killed together leave the held set down while any client is connected; T6 residual understates it | faults | fixed 5fdb7fc (docs; mechanism → CA-K05) |
| W3A-31 | low-med | watchdog grace reset on tick gaps can be renewed by an owner that stalls every second; the held set stays down | faults | fixed d1268e8 |
| W3A-32 | low (latent) | an AbortSignal aborted before run() is ignored; the batch runs | faults | fixed 99eca26 |
| W3A-33 | high | a drag onto an out-of-scope app drops there: the end check judges the source's own drag image (oracle D1); frame-point drags between in-scope apps refused STALE | oracle | fixed 734932d |
| W3A-34 | high | a reserved or clipboard chord spelt with keyDown needs no permission (oracle D2) | oracle | fixed c796ea3 (from 5677ebec) |
| W3A-35 | med | a character no keysym can type is typed as a meaningless key, reported done (oracle D3) | oracle | fixed 850cc34 (from 8189cac8) |
| W3A-36 | med | a refused drag's Escape lands in the out-of-scope window (no WM) (oracle D4) | oracle | fixed a390d26 |
| W3A-37 | med | the guard cannot see passive grabs: Alt+click under openbox reached the WM, outcome "succeeded" (oracle D5) | oracle | fixed 33f4e7c (+ design §12.4) |
| W3A-38 | med | every check walks the whole tree under the grab: 102–164 ms per click with openbox's popups; multi-click lost; watchdog killed a working helper (oracle D6) | oracle | fixed by W3A-11 (e373a64), shown by measurement: 2–4 ms a click, triple-click gaps 31–37 ms, no watchdog kill |
| W3A-39 | low-med | the driver's STALE_REFERENCE outcome lacks next: screenshot (CC-08; oracle D7) | oracle | fixed 2674b1c |
| W3A-40 | low | the guard's grab probes send NotifyGrab focus and crossing events to out-of-scope windows (oracle D8) | oracle | open → CA-K05 / record |
| W3A-41 | low | an unknown key name far from every known name gets no suggestion (CC-04; oracle D9) | oracle | fixed 6ddeac6 |
| W3A-42 | low | run() spawns a helper with DISPLAY unset or empty (step 10 "nothing starts"; oracle D10) | oracle | fixed bb23fee |
| W3A-43 | low | the helper and driver.run enforce neither clipboard.read nor chord permissions; only resolve does (oracle D11) | oracle | open → CA-K05 (the broker reaches the driver only through resolve) |
| W3A-44 | low | a click whose modifiers would go to an out-of-scope focus: vague sentence, motion already sent (oracle D12) | oracle | fixed a760226 |
| W3A-45 | med | W2U-24 incomplete: a broker that never answers leaves the chip on "No agents" with no Stop; small window no Stop; no timeout on the read | recheck-views | fixed e98cd38 |
| W3A-46 | med | W2U-73 incomplete: at 380×254 Deny and More out of view (unpaired, another copy's, lookalike); "1 more waiting" a word per line | recheck-views | fixed 3152fcd + 930675a (sample follow-up) |
| W3A-47 | med | W2U-75 incomplete: a long page address on the chip pushes Stop out of the small window and off at 200% | recheck-views | fixed 5e0ae27 |
| W3A-48 | low-med | W2U-48 incomplete: cockpit-access passes its own broker's opening snapshot; another copy's request dropped; ^o says nothing waits | recheck-views | fixed 444129f, cb004b3 (its repo check) |
| W3A-49 | low-med | W2U-49 incomplete: cockpit Access not re-read on agent.left or an approval elsewhere | recheck-views | fixed 6a99058 |
| W3A-50 | low-med | W2U-52 incomplete: StatusBar measures with .length; double-width names cut "^x stop" | recheck-views | fixed 05fc2f4 |
| W3A-51 | low-med | W2U-89 incomplete: Record and Say say "Nothing is connected" with a page open but not chosen | recheck-views | fixed 62071f4 |
| W3A-52 | low | W2U-09 incomplete: an unreadable registry record dropped without a word; small window never mentions an unreached copy | recheck-views | fixed 7276524 |
| W3A-53 | low | W2U-10 incomplete: two other copies giving one id; the earlier-start record hides the real request | recheck-views | fixed 9166dbd |
| W3A-54 | low | W2U-53 incomplete: at 60×17 and 63×17 Access cuts "…or run yam access agents." | recheck-views | fixed 25f7b8e |
| W3A-55 | low | W2U-72 incomplete: a copy gone after being counted not mentioned; t prints raw "fetch failed" | recheck-views | fixed f162d83 |
| W3A-56 | low-med | one failing read (access os or agents) makes the whole Access screen "did not load"; the cockpit hides agents, grants and requests (N1) | recheck-views | fixed d44868a (app; cockpit half W3A-92) |
| W3A-57 | low | small window: another copy's access.resumed flips this copy's chip (N2) | recheck-views | fixed 7a1b153 |
| W3A-58 | low | 60 columns: a paired agent's request overlay cuts its own keys; its hint cut on every screen (N3) | recheck-views | fixed 96dcf34 |
| W3A-59 | low | cockpit Access with the inspector below at ≤18 rows: panes 1 and 2 bare borders (N4) | recheck-views | fixed 16db124 |
| W3A-60 | low | broker unreachable: Ways to connect "none reported" while Can connect to "unknown" (N5) | recheck-views | fixed 51a1fd0 |
| W3A-61 | low (test) | W2U-42's fourth case cannot fail | recheck-views | fixed 10e20a5 |
| W3A-62 | low | pre-existing: Run's top pane its title alone at 16–17 rows; Import's title cut at 60 columns | recheck-views | fixed ae48d7f |
| W3A-63 | med | W2U-13 incomplete: Access's hidden table captions escaped the app; End or a scroll moved the whole window and the chip's Stop out of sight | recheck-layout | fixed 2c8d7f4 (from 76c8f03a) |
| W3A-64 | med | W2U-84 incomplete: Access's other four tables wider than their boxes at 900×680, 200%, 1100×760 (an agent's Stop 132–142 px past; "Take back" 208 px) | recheck-layout | fixed bce05e6, b790fa3 (its repo check) |
| W3A-65 | low (test) | W2U-46 incomplete: nothing held the small window to "takes no focus" and "no primary answer" | recheck-layout | fixed 88e9ebc (from b7a0da07) |
| W3A-66 | low | W2U-86 incomplete: "1 controls", "1 lines", "1 candidates" | recheck-layout | fixed b0e9584 (from c38cf89a) |
| W3A-67 | low | W2U-13's record claims the first-use path holds at 600×300; nothing measures it, and session-stopped's More answers is out of sight there | recheck-layout | fixed 138b13b |
| W3A-68 | low-med | boxes that scroll sideways hide content: Flows' lint sentences and API's header fields at 1100×760/732, Session's pills, Runs and Bindings at 900×680 and 200% (W2U-85's class) | recheck-layout | fixed 632c427 |
| W3A-69 | low | the welcome-failed window scrolls 96 px of nothing (100vh plus padding) | recheck-layout | fixed cb7467b |
| W3A-70 | low-med | Linux: an Access permission row "not allowed" or "not known" offers nothing to do; its fix sentence is loaded and never drawn | recheck-layout | fixed 76cdd65 |
| W3A-71 | med | W2U-54 incomplete: keys written as one word (authtoken, apitoken, accesstoken, privatekey) not masked: status line, Details, Copy | recheck-words | fixed 52cec03 (from d0fef913) |
| W3A-72 | low | W2U-55 incomplete: a secret in an address's host kept in lower case in the failure, the events and the session's label (case-sensitive matching) | recheck-words | fixed d7f7f1c |
| W3A-73 | low (latent) | W2U-56/57 incomplete: X11 error names (BadWindow, "X Error of failed request") and Xlib calls passed as the sentence | recheck-words | fixed 95d791b (from 22f42786) |
| W3A-74 | low-med | W2U-58 incomplete (Linux): AT-SPI bus not answering on connect gives "That did not work…" with no action | recheck-words | fixed bd0cb34 |
| W3A-75 | low-med | W2U-60 incomplete: a script whose #! interpreter is missing connects, is listed ready, tree shows "couldn't execute…" | recheck-words | fixed 2dbf722 |
| W3A-76 | low | W2U-81 incomplete: cockpit Settings' Diagnostics draws backticks | recheck-words | fixed 04e15e2 (from 1b43e067) |
| W3A-77 | low-med | wave 3a: Linux display readiness rows said "not allowed" when something is missing | recheck-words | fixed f70abed (from 48d1ed53); drawing the fix is W3A-70 |
| W3A-78 | low | W2U-18 leftovers: "Press Compile…" (Flows' Plan tab) and "Press Verify to bind it again" | recheck-words | fixed 5996858 |
| W3A-79 | low (test) | W2U-23: reverting the sample data fails only the cockpit goldens; the app's passes stay green | recheck-words | fixed 335c840 |
| W3A-80 | low | the words pass misses X11 names: Bad* errors, XTest*/XKeysym* calls, _NET_ACTIVE_WINDOW, PointerRoot, XFixes, RANDR, xdotool, Mod4, Super_L, "X server", DISPLAY; "the display helper" vs "Screen helper" | recheck-words | fixed 8a49a2a |
| W3A-81 | low | the helper's refusals print Python's repr ("cannot type '\x1b'", "No event called %r") | recheck-words | fixed 93e95fc |
| W3A-82 | low | W3A-21's rest: Session's "… controls" line and the cockpit's holder item (TV-13) name a holder without the not-paired mark (sessions don't say who is paired) | fix-panel | open → 3b (Session loads the access state) |
| W3A-83 | low | W3A-27's rest: the broker's own lookalike table for "You (terminal)" (W2U-08, gate.ts) lacks the letters the views now fold | fix-panel | fixed 78c3427 |
| W3A-84 | low | W3A-28's rest: the cockpit's Access selection and its a key name a request by id alone; with one id on two copies it picks the first | fix-panel | fixed 80b9c25 |
| W3A-85 | low | W3A-55's rest: a copy that hangs with its event stream open is not noticed (no heartbeat) | fix-panel | open → CA-K05 (a heartbeat on the stream) |
| W3A-86 | low (latent) | a cancel that arrives with the run line, before the helper begins the batch, is dropped (the helper clears cancellation at batch start); on Xvfb all 11 characters typed 5/5 | fix-faults | fixed 548b6e3 |
| W3A-87 | low-med | cockpit, seen in passing: the collapse notice cut at 60–63 columns and naming internal pane ids; the scrollbar drawn after the text ("PROJECT▓"); "An app on this…" cut; a message stays until replaced; "Screen Recor…" cut at 120×40; the footer offers allow and deny with nothing waiting | fix-cockpit | fixed ee144b5, 5f799c6, 074f4d1, 8f332db, dbbc3c5 |
| W3A-88 | low-med | the cockpit's Access does not draw the Linux rows' fix sentences (W3A-70 drew the app's) | fix-layout | fixed 60e3e52, f968e51, 85eaa85 |
| W3A-89 | low-med | app, seen in passing: a per-agent Stop offered for agents already stopped; the welcome window's paragraph and alert indented 20 px past the heading, "the CLI", two primary buttons; Runs' caption repeats the title; Linux rows "Given to —" on every row and the header wrapping at 1280 | fix-layout | fixed d0c333e, 34d6f8a, d896609, 2a5ed1d, 41739b8, fbca2c8 |
| W3A-90 | low-med | under openbox with 50 windows a frame takes ~470 ms, over the 300 ms p95 budget (one request per window walked) | fix-mask1 | open → 3b (batch the walk through XCB) |
| W3A-91 | low (test) | faults.test.ts's release-explicit mutation check depends on release() landing inside a 600 ms wait; flaked once under load | fix-mask1 | fixed 372fced |
| W3A-92 | low-med | the cockpit does not follow W3A-45/56: its Agents pane does not draw agentsNote (a failed agents read still says "0 connected"), and cockpit-access.ts reads Access with no time limit | fix-app | fixed bc7af6d, c4581ae |
| W3A-93 | low-med | a depth-32 window counts as translucent and is never shown: under a compositor GTK windows with their own decorations are depth 32, so whole applications would be masked (not measured) | fix-mask2 | open → CA-K05 / a real desktop (CA-K08) |
| W3A-94 | low | the long tail seen while fixing W3A-87–89: Settings cuts "model creden…" in its 13-column labels; Runs at 1280 wraps "Pass · fail · / skip" and its inspector says "cli"; "stdout" in Run's audit line and W_SECRET_UNSET codes in Diagnostics; the status bar wraps "⌘K commands ? keys" at 900×680; Access list cells collapse to "…" at 60×16 | fix-polish | open → CA-X09 |
| W3A-95 | low (test) | the watch's test (W2U-72) read the output before each copy's line was written; failed once in the final gate under load | coordinator | fixed f0b523a |
| W3A-96 | low | the committed screenshots (reports/app-*.png) predate the fixes to Access, the chip, Settings, the welcome window, Runs and Bindings; retaking them needs the display unlocked, and it was locked | coordinator | open → the owner (an unlocked display, `pnpm app:shoot:update`) |

## Still open, and whom each waits for

None is high.

| Id | Sev | What | Waits for |
|---|---|---|---|
| W3A-02 | med | An in-scope application's own menu that grabs the pointer or keyboard is refused: the server does not say who holds a grab | CA-K05: attribute such grabs (the RECORD extension could watch grab requests) or keep refusing, said in words |
| W3A-03 | low | The cockpit's Ways to connect shows three rows at 80×24, so the whole screen's line is reached only by scrolling | CA-K05, which draws that line; or CA-X09 |
| W3A-04 | low | With no window manager nothing gives a new window the keyboard: an agent clicks before it types | CA-K06's tool descriptions |
| W3A-05 | low | Test brokers register in the account's registry | wave 3b: a test-only registry (owner, 2026-10-12), with what keeps it a test's alone |
| W3A-17 | low (latent) | `touchesTheDisplay` and the global stop's guard cover `app:` and `attach:` targets, not `display:` targets or `input` | CA-K05, when the display opens |
| W3A-25 | low-med | W2U-45: ⌘⇧A, Tab, Enter allows a request | the owner: the answers' order (wave 3b asks first) |
| W3A-30 | med | Whatever is held when the helper and its owner die together stays down while any other X client is connected (design §8 and T6 now say so, `5fdb7fc`) | CA-K05: a pressed set noted on disk for the next helper, the broker at its start, or `yam stop` to release |
| W3A-40 | low | The guard's own grab probes send NotifyGrab focus and crossing events to windows outside the scope | CA-K05 (the record notes it) |
| W3A-43 | low | Neither the helper nor `X11Driver.run` enforces `clipboard.read` or a chord's permission; only `resolveBatch` does | CA-K05: the broker reaches the driver only through `resolveBatch` |
| W3A-82 | low | Session's "… controls" line and the cockpit's holder item name a holder without the not-paired mark: the service's sessions do not say who is paired | wave 3b (Session reads the access state) |
| W3A-85 | low | A copy of Yam that hangs with its event stream open is not noticed by `yam access watch` | CA-K05: a heartbeat on the stream |
| W3A-90 | low-med | A screenshot under openbox with about 3,500 windows takes 350–470 ms, over the 300 ms p95 budget: one request per window walked under the grab | wave 3b: batch the walk (XCB) |
| W3A-93 | low-med | A depth-32 window counts as translucent and is never shown; under a compositor, GTK windows that draw their own decorations are depth 32 (not measured) | CA-K05, and the real X11 desktop of CA-K08 |
| W3A-94 | low | The long tail seen while fixing W3A-87 to W3A-89: Settings cuts "model creden…" in its 13-column labels; Runs at 1280 wraps its counts and its inspector says "cli"; "stdout" in Run's audit line and `W_SECRET_UNSET` in Diagnostics; the status bar wraps at 900×680; Access's list cells collapse at 60×16 | CA-X09 |
| W3A-96 | low | The committed screenshots (`reports/app-*.png`) predate the fixes to Access, the chip, Settings, the welcome window, Runs and Bindings | the owner: an unlocked display, then `pnpm app:shoot:update` |

Also open, as before:
- **W2-39's other half** (wave 3b): `input.*` and `screen.view` exclude Yam by process identity, and no wildcard covers it. 3a's part held (step 14), and a copy of Yam's executable at another path is not caught by a list of paths (W3A-10): the identity-based list is CA-K05's, with the owner's answer.
- **W2U-70**: a display screenshot needs `screen.view` and a stop refuses it as looking (3a's answer); CA-K05 implements it.
- **CA-X07** (the owner's sign-off, on the contact sheet this verification made at its final head, `.local/reports/2026-10-12-computer-control-wave-3a-verification/contact-sheet-f0b523a6/index.html`, 556 images and 58 cockpit frames) and **CA-X08** (the owner's two rounds): not done; the owner decided on 2026-10-12 that both come before wave 3b. **W2U-01** (three people who have never seen Yam): wave 3b files it as CA-X10, the owner's.
- **W2U-87** is closed: the committed screenshots were retaken on an unlocked display on 2026-10-12 (`e5e8d1b`), and W3A-07's Settings shot after its fix (`207b7cf`). The fixes since changed what they show, and retaking them needs the display unlocked: it was locked from the morning of 2026-10-13 (W3A-96, the owner's).
- **W2U-85** is closed by W3A-68: the see pass counts what lies past the edge of a box that scrolls sideways as out of reach.
- W2-01, W2-02, W2-03 (macOS's, wave 4), W2-06 and W2-07: as recorded.

## Where it ran (step 15)

| Step | macOS | Linux X11, openbox | Linux X11, no window manager | CI |
|---|---|---|---|---|
| 1. Gate, Linux leg, X11 suite | PASS (W3A-06, W3A-95 fixed) | PASS | PASS | NOT RUN: the publish policy; CA-K08 |
| 2. W2U fixes | PASS WITH FIXES | — | — | NOT RUN |
| 3. Boundary | PASS (W3A-09 fixed) | PASS (the helper's sockets) | — | NOT RUN |
| 4. Contract | PASS | — | — | NOT RUN |
| 5. Nothing reachable | PASS | PASS | — | NOT RUN |
| 6. Frames, scaling, codec | PASS WITH FIXES | PASS WITH FIXES | PASS WITH FIXES | NOT RUN |
| 7. Canaries | — | PASS WITH FIXES (W3A-11) | PASS WITH FIXES (W3A-11) | NOT RUN |
| 8. The suite against the fake | PASS WITH FIXES (W3A-12) | PASS WITH FIXES | PASS WITH FIXES | NOT RUN |
| 9. The driver against oracles | — | PASS WITH FIXES | PASS WITH FIXES | NOT RUN |
| 10. Readiness | — | PASS WITH FIXES (W3A-42) | PASS WITH FIXES | NOT RUN |
| 11. Fault injection | — | PASS WITH FIXES | PASS WITH FIXES | NOT RUN |
| 12. Stop chord | — | PASS | PASS | NOT RUN |
| 13. What 3a draws | PASS WITH FIXES | PASS (the Linux states, in the leg) | — | NOT RUN |
| 14. Try to break it | PASS | PASS WITH FIXES | PASS WITH FIXES | NOT RUN |

x86_64 is NOT RUN: every image here is arm64, and CI's runners are x86_64. A real X11 desktop is NOT RUN (Xvfb in Docker only, the owner's answer of 2026-10-12; design §8 leaves it to CA-K08). The macOS and Windows drivers are wave 4.

## Evidence

Everything is under `/Users/atulsharma/Workspace/Yam/.local/reports/2026-10-12-computer-control-wave-3a-verification/`, kept local (git-local):
- `findings-ledger.md`: the working ledger;
- `checker-preamble.md` and `recheck-preamble.md`: the checkers' briefs;
- each checker's `REPORT.md`, scripts and oracle records: `reach/`, `mask/`, `oracle/`, `faults/`, and `recheck-broker/`, `recheck-panel/`, `recheck-views/`, `recheck-layout/`, `recheck-words/`;
- each fix agent's logs and scripts: `fix-mask1/`, `fix-mask2/`, `fix-faults/`, `fix-helper/`, `fix-layout/`, and the panel fixer's under `recheck-panel/logs/`;
- the gates and runs:
  - `gate-e5e8d1b/` and `gate-80b9c25e/`;
  - `e2e-9166dbde/` and `e2e-80b9c25e/`;
  - `linux-x11-80b9c25e/` and `linux-full-80b9c25e/`;
  - `x11-33f4e7c7/` and `x11-80b9c25e/`;
  - `midcheck-*/`;
- the scripts: `gate.sh`, `packaged-e2e.sh`, `linux-run.sh`, `final-linux.sh`, `final-x11.sh`, `yamfolder.sh` and `make-sheet.mjs`;
- the image recipe: `docker/Dockerfile.x11`;
- what was looked at: `look/` (396 images at `e5e8d1b`), `bite/` (step 13), and `contact-sheet-f0b523a6/` (556 images, 58 cockpit frames, at the head after fixes);
- the owner's folder, before and after each run: `owner-yam-folder-*.txt`.
