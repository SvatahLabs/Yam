# Wave 3b — progress record

The evidence the [wave 3b prompt](../wave-3b-implementation.md) asks for, in [wave 3a's](wave-3a.md) format: per task, its status and commit, the commands that demonstrate each Done item, what they showed, how "shown failing" was done, deviations and known gaps, and the owner's answers.

**Where it was done.** This Mac: an Apple M3 Ultra (28 cores, 96 GB), macOS 26.6.2, Node 22 through mise, pnpm 10.30.2. The load ran 2–51 through the session (each measurement says its own). Every live X11 run was in Docker under colima (macOS Virtualization.Framework, aarch64, 8 CPUs, 16 GiB) — **arm64; GitHub's runners are x86_64, and nothing here ran on x86_64**. Branch `computer-control-wave-3b`, cut from `computer-experiment` at `7f9cc34` on 2026-10-14 (its head matched the tracker's branch row). Local only: nothing pushed, merged, tagged or published. The Mac restarted at 23:24 on 2026-10-14 (a keyboard outage not of this wave's making); the coordinating session then fast-forwarded `computer-experiment` to this branch's `8bf9d58d` on the owner's request and ran a cold gate, the X11 suite and a Linux leg there (`.local/reports/2026-10-14-computer-control-wave-3b-salvage/`); this branch still descends from it.

**The X11 image.** `yam-v3a-x11`, id `efc38654b114`, built by wave 3a's verification from this Dockerfile (copied to this wave's reports, `docker/Dockerfile.x11`), on `yam-verify-linux-full` (`cfd8eee63822`: Debian 12.15, aarch64, Node 22, pnpm 10.30.2, Python 3.11.2, Xvfb 21.1.7):

```dockerfile
FROM yam-verify-linux-full:latest
USER root
RUN apt-get update \
 && apt-get install -y --no-install-recommends libxres1 openbox xdotool xinput x11-utils x11-xserver-utils \
 && rm -rf /var/lib/apt/lists/*
USER yam
```

Checked before use: libXRes.so.1, openbox, xdotool, xinput, xev, xwininfo, xmodmap, xdpyinfo present. No AT-SPI recipe was built: scenario 5's accessibility press is not run (Known gaps).

**Every live X11 run** used Xvfb `:99` at **1280×800×24** and, for the suite's scaled cases, `:98` at **2560×1600×24** (both `-listen tcp -ac`), with **openbox** (its `_NET_SUPPORTING_WM_CHECK` set) and with **no window manager** (unset), on display numbers checked free. The oracles' records — the suite's TSV reports, the scenarios' TSV, the raw-event counts and the oracle clients' logs — are in `.local/reports/2026-10-14-computer-control-wave-3b/` (`k08/leg-*/reports/`, `w2-39/run-*/`, `dev/*/`), each with the container's `/proc/loadavg`.

## The owner's answers

| Question | Recommended | Answer (date) |
|---|---|---|
| The packaged-app suite on this Mac (Yam Test windows over CDP, throwaway profile), and retaking the committed screenshots (W3A-96) once at the end with the display unlocked | Yes to both, at a time the owner chooses | **Yes to both** (2026-10-14 19:12); the owner unlocked the display at the end (2026-10-15, "I'll unlock it now"), and the screenshots were retaken (`01fd75e4`) |
| W3A-05: the test-only registry is honoured only with a moved broker state, so an agent configuration that sets both gets a broker the person does not see | Honour it; say T13's residual | **Honour it; say T13's residual** (2026-10-14) |

Recorded before this session and not asked again: D6 (2026-10-10), D10 (2026-10-12 22:36), D12 (2026-10-14), W3A-25 keep today's order, W3A-10 Yam by identity, CA-K08's pull-request requirement and the real X11 desktop deferred to wave 5 (2026-10-13).

## The wave 3b tasks

### W2U-01 → CA-X10 — `1f564b93`

CA-X10 in tasks.md: three people who have never seen Yam, owner-run, the first-use path and core tasks on the packaged app at this wave's head or later. The owner holds it.

### CA-K05 — the display adapter in the broker — `e1259fca`, `7e09b184`, `b33cf45d`, `750a1038`

**What each call needs, and the guard set** (`e1259fca`; its body says each): a display connect and a display screenshot need `screen.view` on the display (`display:<id>`); `input` is resolved by the session (`planBatch`) and decided as one batch — each application's `input.pointer`/`input.keyboard`, a reserved chord's `input.system`, a paste's `clipboard.read`, a copy's `clipboard.write` — one request naming every application and every character, *Allow once* bound to the batch's hash; then the guard set from the principal's live grants, the sensitive set outside every wildcard, the hard exclusions whatever the grants say.

**Yam by identity** (W2-39, W3A-10): an executable's fingerprint (sha256 of its size and its first and last MiB), learnt from the app's own channel and Yam-shaped paths, kept in `<state>/access/yam-executables.json`; processes Yam runs as itself and their descendants unless started for a session. After the live run below, also learnt from running Yam-shaped processes before an application is judged (`0b12e8b2`).

**Attendance** (D6) in `grantLive`; **confirmations** (D10) with `--grant`; **the stop** reaching `display:` targets and input (W3A-17); **never stuck** (W3A-30: the pressed note, released by the next helper, the broker as it starts, and `yam stop`; a release-only replacement itself stopped is killed after 5 s and the person told what may be held); the audit (one entry per batch, typed text as its length), `input.dispatched`; W3A-02 (grabs still refused, said in words), W3A-40 (stated), W3A-43 (the driver only through the resolver), W3A-93 (depth-32 stays masked).

**What a person sees** (`7e09b184`, `b33cf45d`): a batch's lines kept exactly and drawn under "it would" in every view, read before Allow; the chip's "controlling" for ten seconds after input; what may still be held on Access and in `yam access watch`; Confirm for a held configuration (`C` in the cockpit); Session marks a holder nobody paired (W3A-82); the whole screen "for agents" in Session (W3A-03's scrolling left to CA-X09); a screen request says "see everything on the screen named :99", not "display::99".

**Done items.**

- CC-05–CC-09's acceptance on Xvfb: the X11 suite (below) and `packages/surface-control/test/display-decided.test.ts` (17 cases, through the broker, with a fake display that records what reached it); `confirmations.test.ts` (5); `controls.test.ts` (D12, 22); `yam-identity.test.ts` (3).
- Requirements scenarios 1, 4, 9 and 10 with `yam access watch` as the person's view, live in the X11 image through MCP (`scripts/display-scenarios.mjs`, under CA-K08 below): 44 of 44 checks with 3 and 13. Scenario 5's parts: Yam's windows under `*` refused and masked with the packaged Linux app (W2-39 below); the accessibility press and the renderer attach are not run live here (Known gaps).
- W2-39 on the packaged Linux app (below).

**Shown failing** (`.local/reports/…/k05/`): the batch admitted without deciding (5 cases fail), the sensitive filter, the fingerprint, the unattended display, both stop guards, the D10 hold, `--grant` in the fingerprint, the batch's lines in the views, a batch's lines cleaned, the watch's silence (W3A-85) — each taken out fails its test and passes restored.

### CA-K06 — profiles, the generic tools and the seventeen — `6ed922ec`

Tools by profile over stdio and HTTP; the seventeen from `COMPUTER_TOOLS`, one display session per connection, the last full screenshot the coordinate space, a coordinate before any screenshot refused, the settled screenshot returned, masked regions in words; one agent, one queue (`waitTurn`, within the running call's deadline).

- `packages/mcp/test/profiles.test.ts` (7): no `computer_*` without the profile, over both transports.
- `packages/mcp/test/x11-computer.test.ts` (4), run by `display-conformance.mjs` in the X11 image: an unmodified SDK client drives the oracle client through `computer_*` alone over stdio and over Streamable HTTP — clicks, a drag, scrolling four ways, "Hello, Yam! 42" and "é ß 日本", a chord and an alias, the cursor; a click at the root refused and nothing reaching; two parallel calls arriving in order. 4 of 4 with openbox and without, at every run.
- Shown failing: x and y swapped in `computer.ts` — the oracle logged the press at (180, 200), aimed at (200, 180) (`k06/x11-e2e.md`); the queue taken out (`k06/queue-mutation.txt`).

### CA-K07 — no coordinate in a flow — `703aa43c`

`coordinatesIn` (packages/schema) and `tools/repo-checks/test/no-coordinate-in-a-flow.test.ts` over every committed plan, story, proposal and compiler golden, and the proposal compiled from every committed trajectory; promotion of a session of input steps keeps no point. Shown failing: a coordinate put into `packages/host-playwright/test/project/plan.json` and into the schema fixtures' proposal — the check exits 1 naming each; `inputStep` copying the event — all 3 promotion cases fail.

### CA-K08 — the X11 leg — `d9f28982`, `8e3e8cad`, `63f69024`, `ee46329f`, `144ae9b4`, `cae429a2`, `98e56587`

`.github/workflows/ci.yml` gains `display-conformance-x11`: what the suite needs installed explicitly, two X servers, the suite and the MCP end-to-end with no window manager and under openbox, requirements scenarios 1, 3, 4, 9, 10 and 13 (`scripts/display-scenarios.mjs`, every broker on a state and registry of the run's own), and the support matrix's display rows derived from the run's summaries (`scripts/display-evidence.mjs`). `tools/repo-checks/test/ci.test.ts` holds it; with the job taken out, two of its cases fail.

**"Required on pull requests" and the real X11 desktop of design §8 are deferred to wave 5** (the owner, 2026-10-13): nothing is pushed under the publish policy, `act`'s arm64 image is not GitHub's and has neither Xvfb nor libxres1, and there is no Linux desktop here. The leg's steps were run as written — each step's `run` taken from the workflow (`k08/leg-steps.sh`, generated from ci.yml) — from a clean clone in the X11 image:

| Head | No window manager | openbox | Scenarios | Rows |
|---|---|---|---|---|
| `d9f28982` | 93 passed, 1 skipped; 4 of 4 | the same | 3 and 13: 19 of 19 | validated |
| `cae429a2` | 93 passed, 1 skipped; 4 of 4 | the same | 1, 3, 4, 9, 10, 13: 44 of 44 | validated |

The skipped case is readiness's no-libXRes path, which runs in `yam-verify-linux-full`. Container load 0.1–2.0; this Mac 4–24. The install step's packages were already in the image (checked there); `actions/*` steps are the tarball and the image's Node. `docs/spec/computer-control/evidence/display.json` and the support matrix's "The whole screen" rows come from the run at `cae429a2`: Linux X11 validated; Wayland, macOS and Windows not available, in the adapter's sentence.

What the scenarios measured at `cae429a2`: `^x` in the person's watch left nothing down within 9–11 ms (the 200 ms budget); the agent's host killed mid-batch, nothing down within 120 ms; a stale frame refused STALE_REFERENCE with a screenshot to take, nothing reaching either window; scenario 3 with no person view, no request raised, the audit holding the batches and verifying; scenario 13's broker of its own listed for the person, its request in their watch, `yam stop` stopping it. The scenarios found W3B-05, W3B-06, W3B-08, W3B-09 and W3B-10 (below). Shown failing: scenario 3 with the runner's grants attended — "This needs a person watching, and nobody is.", 4 of 6.

### CA-K09 — points inside a page — `8bf9d58d`

The Playwright adapter offers `input` and `screenshotFrame` through the page's own mouse and keyboard (`ViewportInput`); a web session's frame is its viewport in CSS pixels; `dispatchInput` lets a web session through with no guard set and refuses a native one `UNSUPPORTED_OPERATION`. `packages/cli/test/web-input.test.ts` (6): a canvas click by point reaches the canvas through the broker, no helper started and no OS permission asked; the same call on a native session, granted or not, refused and its adapter never called. `viewport.spec.ts` (16). Shown failing: each guard in the dispatcher and the adapter taken out in turn (the commit body lists them). BiDi does not offer it yet; design §12.6 says so.

### CA-K10 — pixels become steps — `41d018b2`

Hit-test evidence on every input event (`runInput`'s hits: frame, point, application, window, element where one is found), kept from the agent's answer and in the session's event; promotion keeps only the element; the compiler says "Click the Save button" with an unverified binding, or an unbound line for a pixel action on an unlabelled region. `packages/cli/test/pixels-to-a-flow.test.ts`: scenario 7's P0 and P1 halves on a fake screen. On X11 no element is found yet (AT-SPI is not asked): every pixel action there becomes an unbound line.

## W2U-90 with D12 — `a3d7dbb0`

Access's switches (screen, pointer, keyboard, clipboard, windows, programs, apps — Off, Ask, Allowed) and known programs (Allow, Ask, Deny; unlisted is Ask; Allow only for a paired agent or a verified executable), stored in `policy.json`, read by `decide` after the stop and before grants; in the app, the cockpit (`w`, `p`) and `yam access controls|switch|known`. Off is a deny no grant overrides; Allow on an Allowed switch is a `*` grant built at each decision, so Yam, the sensitive set, a stop, attendance (attended) and the audit stay. Design §5.4 new, §5.2, §6, §16 amended. Tests through the broker, MCP, the command line and the app (the commit body lists each and how it was shown failing). Not run live on X11 (fakes stand in for the display).

## W2U-91 — `656ee9dc`

Record and Say say they need a project before anything starts, with Open a project beside the sentence, in the app and the cockpit; Do, which needs none, is unchanged.

## W2-39 — closed

Through the broker, on the packaged Linux app under Xvfb (`.local/reports/…/w2-39/`): an agent with `*` grants of `screen.view`, `input.pointer` and `input.keyboard`, unattended for `:99`, through `computer_*` alone; the oracles the X server's raw-event log and the screenshot's pixels; another program's window as the control.

| Head | WM | Control | Yam click/type/key | A copy of Yam's executable, renamed, elsewhere | Yam's / the copy's pixels not masked |
|---|---|---|---|---|---|
| `22331ae2` | none | 3 raw events | refused, 0 raw | refused, 0 raw | 0 / 0 |
| `22331ae2` | openbox, 4 runs | 3 raw | refused in 3; **in 1 the click landed on the copy, application "notes", 3 raw** | refused once the app had said hello | 0 / 0 |
| `0b12e8b2` | none + 4× openbox | 3 raw | refused, 0 raw | refused, 0 raw (on top at the point in 2 runs) | 0 / 0 |
| `98e56587` | none, openbox | 3 raw | refused, 0 raw | refused, 0 raw | 0 / 0 |

The escape was the copy clicked before the app's hello taught the broker Yam's fingerprint; `0b12e8b2` learns it from running Yam-shaped processes first. Residual: a copy on a broker state that has never seen Yam, while no Yam-shaped process runs, is an ordinary application. Container load 0.4–2.0.

## W2U-70

A display screenshot needs `screen.view` and a stop refuses it as looking (`e1259fca`); the application session's half stays as filed.

## The W3A findings carried

| Finding | State | Commit |
|---|---|---|
| W3A-02 in-scope menus that grab | still refused; said in words | `e1259fca` |
| W3A-03 Ways to connect at 80×24 | the line drawn ("for agents"); the pane's scrolling left to CA-X09 | `7e09b184` |
| W3A-04 click before typing without a WM | in `computer_type`'s description | `6ed922ec` |
| W3A-05 test brokers in the account registry | fixed: `YAM_TEST_REGISTRY` | `3af203f6` |
| W3A-17 the stop and `display:` | fixed | `e1259fca` |
| W3A-30 held set when helper and owner die | fixed: the pressed note | `e1259fca` |
| W3A-37, W3A-40 | stated in design §12.4 | `e1259fca` |
| W3A-43 the driver only through the resolver | shown | `e1259fca` |
| W3A-82 not-paired holder | fixed | `7e09b184` |
| W3A-85 a hung copy with its stream open | fixed: heartbeat | `ea7498a0` |
| W3A-90 screenshot walk with 3,500 windows | not done: neither batched nor measured (Known gaps) | |
| W3A-93 depth-32 windows | stays masked; measured on a desktop in wave 5 | `e1259fca` |
| W3A-94 | CA-X09 (the screenshots below show its long tail still: Runs' wrapped times, raw lint codes, Settings' Project heading) | |
| W3A-96 | retaken on the owner's unlocked display (2026-10-15), all fifteen looked at | `01fd75e4` |

## Findings, new in wave 3b

| Id | Sev | Finding | State |
|---|---|---|---|
| W3B-01 | low | `yam access os` says the broker holds Accessibility while `yam surface doctor` says unknown, on this Mac (W2-01's kind); fails the same on `computer-experiment` | open |
| W3B-02 | low | `yam access watch` follows only the copies of Yam running when it started; one that starts later is not followed until the watch is restarted | open |
| W3B-03 | med (test) | attribution.test.ts's stand-in hosts looped for over 80 minutes after a failed test | fixed `4f8a9d38` |
| W3B-04 | low (test) | failures.test.ts's polls: the 1 s default, an unbounded read inside a poll, and the broker-down sentence that waits on the service's own 10 s | fixed `22331ae2`, `08d722f2` |
| W3B-05 | **high** | Approving an agent's request to see the screen also granted the pointer and keyboard on everything on it | fixed `62da90ab` |
| W3B-06 | low | After a for-good denial, the agent was told it "needs a person's permission" | fixed `deee100e` |
| W3B-07 | med (design) | `computer_left_mouse_down` lets go as its own batch ends, so a drag a model builds from down, move and up calls drops where it was pressed; holding across calls needs a bound and a release on disconnect — a design decision | open → the owner / design §12 |
| W3B-08 | high | A batch ran on to its end after its agent's host was killed (8 s of a button held) | fixed `8d01bd61` |
| W3B-09 | med | A denial naming one application refused screenshots of the whole display | fixed `d4ed62ce` |
| W3B-10 | med | An attended grant elsewhere outranked a runner's unattended one, refusing a CI run | fixed `21969300` |
| W3B-11 | low (test) | viewport.spec counted Chromium's own (0,0) mousemove on Linux | fixed `529cf28c` |
| W3B-12 | low (test) | release-on-stop sent its stop at a time, not once the hold had begun: under load a driver deaf to stops passed | fixed `ab35f837` |
| W3B-13 | med (test) | server.test's commands run outside the agent (a detached subshell, the pty helper, `yam`) were never ended when they did not answer; the owner saw six such processes during the gate | fixed `ad480ce1`, `2d9ddd1f` (a zombie in a container is not a command left running) |
| W3B-14 | **high** | On macOS a client was refused "does not hold this connection" whenever `lsof` did not answer within 2 s: 53 MCP and 6 command-line cases at once at a load of 40 | fixed `fd1c72dc` |
| W3B-15 | low (test) | The packaged app's "what a person sees" pass once found a word broken on Flows at 1100×760 dark ("canc/el"); twice of two alone it did not | open |
| W3B-16 | low (test) | D12's controls case found nobody watching on its fifth input in the X11-image leg's workspace-wide run (twice; alone it passed): the tests kept no reference to the person view's stream, which the HTTP client may collect and close — the likely cause, not a proven one | fixed `0a4c6155` (holdView) |
| W3B-17 | low (test) | W3A-85's watch case read a request the watch drew again before noticing the hung copy as "still offered" | fixed `e6eaa316` |

W2-39's escape is under W2-39 (fixed `0b12e8b2`).

## The gate

`scripts/gate.sh` (wave 3a's, with zsh's NULL_GLOB so its cleanup line runs) from a clean clone on this Mac, no credential in the environment, each step on its own; then `pnpm --filter @svatah/yam-desktop package:test` in that clone and the whole gate again with the packaged build present (`gate-mac-<head>/`, `gate-mac-packaged-<head>/`; `scripts/mac-gates*.sh`). A watcher logged every process from the clone whose parent had gone (`orphans-during-gate-*.txt`).

| Head | Plain gate | With the packaged build | Load |
|---|---|---|---|
| `ab35f837` | every step 0 (test 694 s) | stopped by this session's 30-minute limit on a background job, in its test step (install, browsers, build, typecheck 0); the cleanup line had failed on a zsh glob, so it reused the first pass's install and build | 9–51 |
| `ad480ce1` | test 1: 53 MCP and 6 command-line cases, "does not hold this connection" and what follows from it (W3B-14); every other step 0 | test 1: 32 MCP cases (W3B-14) and 3 of shell.spec's 60 (below) | 33–46 |
| `fd1c72dc` | **every step 0** (test 585 s) | test 1: the same 3 shell.spec cases; everything else 0 | 3–43 |
| `750a1038` | **every step 0** (test 522 s) | **every step 0** (test 725 s; shell.spec 60 of 60) | 2–12 |

The three shell.spec cases: "while an agent may drive Yam, a request's answers are inert" introduced the driver with `--allow-app Yam`, which D10 holds until its configuration is confirmed, so it may not drive Yam and the app's Allow stayed live — rightly; the test confirms the driver now (`750a1038`). The two after it failed only because that case closed the app's page. Run alone at `750a1038`: 59 of 60, and the 60th (W3B-15) 2 of 2.

After `750a1038` only tests, the record and the screenshots changed; the changed test files were run again on this Mac at `08d722f2` (surface-control's controls, display-decided and confirmations 44 of 44; mcp's server 40 of 40; cli's watch-copy-gone 3 of 3; desktop's failures 34 of 34), with lint and docs:check 0.

Every step after test — lint, docs:check, check:licenses, clients:check — was 0 in every gate, and `git status --porcelain` empty.

**Leftovers.** During the gates at `ad480ce1` and `fd1c72dc` the watcher logged suites' own brokers and server.test's detached commands losing their parents; every one had ended by itself when checked. The six the owner saw earlier (two threes) were server.test's: W3B-13.

**The owner's Yam folder** (`~/Library/Application Support/yam`, read only, `owner-yam-folder-*.txt`, before and after each gate and the packaged suite): every md5 — preferences, Local State, the access, audit and clients files — the same at each listing; only the mtime of `brokers/` moved, and it was empty at each listing.

## The Linux leg

The workspace's install, browsers, build, typecheck and `xvfb-run -a pnpm -r --no-bail test`, then `git status`, from a clean clone with its `.git`, in each image alone (`.local/reports/…/linux-*-<head>/`, `scripts/linux-run.sh`). arm64; nothing ran on x86_64.

| Head | Image | Steps | Tree after |
|---|---|---|---|
| `529cf28c` | `yam-v3a-x11` efc38654b114 | test 1: adapter-display's conformance-fake — "a hold deaf to a stop" caught by no case (W3B-12); every other step 0 | clean |
| `529cf28c` | `yam-verify-linux-full` cfd8eee63822 | each 0 | clean |
| `ab35f837` | `yam-v3a-x11` efc38654b114 | each 0 | clean |
| `ab35f837` | `yam-verify-linux-full` cfd8eee63822 | each 0 | clean |
| `2234b483` | both images | test 1 in each: server.test's new check counted a container's zombies as commands left running (W3B-13, second fix); in the X11 image also D12's controls case (W3B-16), in the full image an HTTP pairing case once (passed 2 of 2 alone) | clean |
| `2d9ddd1f` | `yam-v3a-x11` | test 1: D12's controls case again (W3B-16) | clean |
| `0a4c6155` | `yam-v3a-x11` | test 1: W3A-85's watch case (W3B-17) and the broker-down desktop case (W3B-04) | clean |
| **`08d722f2`** | `yam-v3a-x11` efc38654b114 | **each 0** | clean |
| **`08d722f2`** | `yam-verify-linux-full` cfd8eee63822 | **each 0** | clean |

Earlier, at `98e56587` in the X11 image: nine of CA-K09's viewport cases failed on Chromium's own (0, 0) mousemove on Linux (W3B-11). The `529cf28c` full-image run overlapped a ten-minute X11 check in the same colima VM; the `ab35f837` runs were alone.

## Deviations

- W3A-30, W3A-17, W3A-02, W3A-40, W3A-43 and W3A-93 were folded into CA-K05's first commit (`e1259fca`, named in its body) rather than committed each on its own.
- CA-K07, CA-K09, CA-K10 and D12 were built in worktrees of their own by delegated sessions and cherry-picked; each commit's body is that work's record.
- `scripts/display-scenarios.mjs` first ran on the container's account and was moved onto a broker of the run's own (`144ae9b4`), with the stdio MCP server listing a broker it starts in `YAM_STOP_REGISTRY` as well as the account's.
- Scenario 10 is one interrupted batch through `surface_input`, not a drag across `computer_*` calls (W3B-07).

## Known gaps

- Nothing ran on x86_64, on GitHub, or on a real X11 desktop (deferred to wave 5).
- Scenario 5: the accessibility press (no AT-SPI recipe was built) and the renderer attach were not run live; the cockpit in a granted terminal ignoring an agent's `a` is not shown live.
- W3A-90 neither batched nor measured.
- D12 is shown through fakes, not on X11.
- On X11 no element is found under a point (CA-K10), so pixel actions there promote to unbound lines.
- CA-X08's tasks 3–5 and round two, and CA-X10, are the owner's.
