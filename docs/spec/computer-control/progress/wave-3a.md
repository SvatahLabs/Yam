# Wave 3a — progress record

The evidence the [wave 3a prompt](../wave-3a-implementation.md) asks for, in [wave 2U's](wave-2u.md) format: per task, its status and commit, the commands that demonstrate each Done item, what they showed, how "shown failing" was done, deviations and known gaps, and the owner's answers.

**Where it was done.** This Mac: an Apple M3 Ultra (28 cores), macOS 26.6, Node 22 through mise, pnpm 10.30.2; the load ran 3–68 through the session, its top when this session ran both Linux legs, the X11 suite and the gate at once (each measurement says its own). Every live X11 run in Docker under colima (macOS Virtualization.Framework, aarch64, 8 CPUs, 16 GiB) — **arm64; GitHub's runners are x86_64, and nothing here ran on x86_64** (the owner's answer, below). Branch `computer-control-wave-3a`, cut from `computer-experiment` at `46cf8a8` on 2026-10-12, its head matching the tracker's branch row. Local only: nothing pushed, merged, tagged or published, and `computer-experiment` was not moved.

**The X11 image.** `yam-verify-linux-x11`, id `2f6bae5d779c`, built on 2026-10-12 by wave 2U's verification from this Dockerfile (a copy is in this wave's reports folder, `docker/Dockerfile.x11`), on `yam-verify-linux-full` (`cfd8eee63822`: Debian 12.15, aarch64, Node 22.23.3, pnpm 10.30.2, Python 3.11.2):

```dockerfile
FROM yam-verify-linux-full:latest
USER root
RUN apt-get update \
 && apt-get install -y --no-install-recommends libxres1 openbox xdotool xinput x11-utils x11-xserver-utils \
 && rm -rf /var/lib/apt/lists/*
USER yam
```

Checked again before use (`docker/image-check.txt` in the reports): `libXRes.so.1`, openbox, xdotool, xinput, xev, xwininfo, xmodmap, xdpyinfo, Xvfb, `/usr/bin/python3` → 3.11.2. Xvfb is `2:21.1.7-3+deb12u13`.

**Every live X11 run** used Xvfb `:99` — **1280×800×24** in development and for W2-39's run, **1920×1080×24** for the final suite — (`-listen tcp -ac`, so a TCP client exists that the server cannot give a pid for), and `:98` at **2560×1600×24** for the scaled cases; with **openbox** (its `_NET_SUPPORTING_WM_CHECK` set) and with **no window manager** (none set). The oracles' records are in the reports folder (`.local/reports/2026-10-12-computer-control-wave-3a/`: `k04-dev/*.tsv`, `x11-suite-final/*.tsv`, `w2-39-final/`), each with the container's `/proc/loadavg`.

## The owner's answers

Asked once, at the start, on 2026-10-12, each with a recommendation. D6 and D8 were in design §19 with their dates (2026-10-10), so the session did not stop; D10 is wave 3b's and was not asked.

| Question | Recommended | Answer (date) |
|---|---|---|
| May anyone open a display session through the broker in this wave? | No one, a proven person included, until CA-K05 | **No one** (2026-10-12) — CA-K01 refuses it for everyone |
| Where the X11 evidence comes from | Xvfb in Docker on this Mac, with openbox and without; no x86_64 emulation (left to CA-K08's CI leg); a real X11 desktop only with the owner's yes | **Xvfb in Docker only** (2026-10-12) |
| CA-X07's sign-off (`contact-sheet-cd4e086d/index.html`, `key-screens.png`) and CA-X08's two rounds (the owner alone; W2U-01 the other three) | Before wave 3b starts; findings filed as W2U-<nn>, fixed in 3b or a short follow-up, not in 3a's driver commits | **Before 3b; W2U-<nn>** (2026-10-12). Neither was done in this session |
| The packaged-app suite on this Mac, and anything driving its screen (display locked: `IOConsoleLocked` true at 16:47) | Yes to the suite, at a time the owner chooses; nothing else needs the screen | **Suite yes** (2026-10-12); nothing else drove this Mac's screen |
| W2U-87: retake the fifteen committed screenshots | Only with the display unlocked | **Left open** (2026-10-12): the display was locked |

## The wave 3a tasks

### CA-K01 — the display surface and its operations — `6282ff3`, `9445c95`

**Where `display` joins.** `surfaceKindSchema` gains `display` (`packages/schema/src/surface.ts`); `CAPABILITY_FLAGS` and `NO_CAPABILITIES` gain `pointer`, `keyboard`, `clipboard` and `hitTest`, `false` in every adapter but the display's; `connect` takes `display` as a fourth target, one of four (the schema's refine and `dispatchConnect` both count it); `input` is the fifteenth operation — `yam surface input`, `POST /sessions/:session/input`, `surface_input` — and `screenshot` takes `display`, `region`, `maxLongEdge`, `maxPixels` and may answer a `frame`, with `screen.view` among its permissions (W2U-70, below). The wire shapes — a point, an input batch and its outcomes, a frame and what one is asked for — are `@svatah/yam-schema`'s (`src/display.ts`), published as `packages/schema/json/surface.display-*.schema.json`. `AgentSurface` gains optional `input` and `screenshotFrame` (not `frame`: the Playwright surface has a field of that name). The seventeen `computer_*` tools are a table in the contract (`COMPUTER_TOOLS`), mapped onto `screenshot`, `input` and the cursor. `ACTION_FORMS` offers a display session no form: every form names its kinds, and the display's operation is `input`, not `act` (`test/surface.test.ts`).

**The package.** `@svatah/yam-adapter-display`, in HLD §12 (`layout.test.ts`: 38), `registerAllAdapters`, the lint's `ADAPTERS` (so `ALL_PACKAGES`, `MODEL_FREE_CONSUMERS` and "an adapter never reaches the service" cover it), the release set (37 packages: `CHANGELOG.md`, `release.yml`), `probeAdapter` and the doctor's `ADAPTERS`. `probeAdapter` may not import an adapter, so the adapter registers how it answers readiness (`registerAdapterProbe` in `@svatah/yam-surface`), and the probe and the doctor read one function.

**How nothing reaches it before 3b.** `admit` refuses, for every principal and before any check is asked or any adapter is made, a connect that names a display or the display adapter (with a target or none), any `input`, and a screenshot of a display session (`reachesTheDisplay`), with `UNSUPPORTED_OPERATION`, "Controlling the whole screen is not available in this version of Yam. Nothing was done.", `next: do-not-retry`; the dispatcher refuses them again. `surface_input` is the MCP `computer` profile's (`OperationDescriptor.mcp.profile`), which no server offers until CA-K06; `SURFACE_TOOL_NAMES` is the `surface` profile's fourteen. Shown from each client:

| Client | Command | Showed |
|---|---|---|
| Raw `/op`: an agent, the person's terminal, the person on the app, an unattributed script | `pnpm --filter @svatah/yam-surface-control exec vitest run test/display-not-yet.test.ts` | each refused, the adapter factory never called, nothing called on anything; a page still opens |
| An agent over MCP, stdio and Streamable HTTP | `pnpm --filter @svatah/yam-mcp exec vitest run test/server.test.ts test/http.test.ts -t display` | `surface_input` and every `computer_*` on no list; `surface_connect {display}`, `{adapter: "display"}` refused with the sentence |
| The command line, unattributed and attributed to an agent (`YAM_PRINCIPAL`), and the service | `pnpm --filter @svatah/yam exec vitest run test/display-not-yet.test.ts` | each refused; the audit records the attributed calls as the agent's |

**What a person sees.** `adapterWords("display")` is "The whole screen", `sessionKindWord` "Screen", and `notReadyWords` reads the adapter's own reason: "Not on this kind of computer yet." on macOS and Windows, "Comes in a later version of Yam." on Linux. Session lists it only under "Not ready on this computer" — never as a way to connect, since no one may. No state had opened that disclosure, so none of its rows was ever measured; `session-not-ready` opens it and scrolls to the last rows, from a broker's `/targets` re-recorded at this head on this Mac (`apps/desktop/test/see/targets-darwin.json`; the display gets a target kind of its own, `display`, not the default `browser`). Looking at the image found the first wording saying "Comes in a later version of Yam." on macOS, beside rows that say "Not on this kind of computer."; fixed and tested (`packages/screens/test/display-words.test.ts`). The cockpit's Ways to connect gains frames from the same answer (`session-ways-*`); its pane shows three rows and the display's line is reached by scrolling.

**Done items.**

- *The boundary check bites* (`.local/reports/…/k01/boundary-bite.txt`): a throwaway `src/bite.ts` importing `@svatah/yam-gateway`, then `@svatah/yam-service`, by name and by a relative path into their source: `eslint` exit 1 each time, naming "@svatah/yam-adapter-display must not import …"; `@svatah/yam-gateway` declared in the package's `dependencies`: the dependency-graph test fails "packages/adapter-display declares no forbidden dependency". New probes in `import-boundaries.test.ts`: the display adapter to the gateway and the service (named, relative, dynamic), and the broker, the screens and `packages/conformance` to the display adapter.
- *Schemas published*: `pnpm --filter @svatah/yam-schema generate` wrote 36 (four new); the schema package's drift test passes.
- *The fingerprint changes*: `d605fef0b326f860` at `46cf8a8` (read from `computer-experiment`'s build), `8ebf32e0abb1e227` at CA-K01; the shape now includes each operation's MCP profile and the computer map (`packages/contract/test/contract.test.ts`).
- *Transport parity covers the new operations*: `packages/surface-control/test/transport-parity.test.ts` and `catalogue.test.ts` (15 operations); the OpenAPI document gains `/sessions/{session}/input` and `display` on `POST /sessions` (the service may not import the catalogue, so it is written by hand); `pnpm clients` and `pnpm app:client` regenerated (77 routes); `pnpm clients:check` passes.

**Shown failing.** The MCP corpus case with `display` taken out of `surface_connect`'s schema (renamed, so it still compiles): the SDK dropped the key and the call opened a blank Playwright page, `succeeded` — a silent switch SF-04 forbids; restored, refused. The CLI test before the fix: `yam surface connect --display primary` attributed to an agent opened a page, `succeeded`, and `yam surface input` was "Unknown surface subcommand". Both were gaps of this wave's own making and are fixed in the commit (`k01/shown-failing.md`).

### CA-K02 — frames, scaling, masking, PNG — `ef4143a`

Pure TypeScript in `packages/adapter-display/src`: `frames.ts`, `scale.ts`, `png.ts`, `mask.ts`, `scope.ts`, `capture.ts`.

- **Transforms** (§11.1): `toDisplay(p) = origin + p × scale`, rounded; `toFrame` its inverse. One scale for both axes, read back from the width so it is exact there; `planFrame` holds both limits, so the tighter wins — 2560×1600 under 1568 and 1,150,000 is 1356×847, the pixel budget — never enlarges, and refuses a region too thin for one scale rather than stretching it.
- **Staleness** (§11.3): a changed display configuration invalidates every frame of that display (`FrameStore.configurationIs`); the same application under the point passes, the same window in strict mode; `STALE_REFERENCE`, `kind: "frame"`, `next: screenshot`; frames kept ten minutes.
- **The scaler**: area averaging with fractional edges, separable, run after masking, so nothing of a masked window blends into a frame at a mask's edge.
- **PNG on node:zlib**: written again, not shared with `adapter-appium/src/mask.ts`, which only rewrites a device's PNG in place and exports nothing else — and one adapter importing another would tie their releases and pull the Appium adapter's peers in. Writes 8-bit RGB or RGBA; reads every 8-bit colour type, every filter and palette transparency; refuses 16-bit, sub-byte, interlaced, a bad checksum, a short chunk, saying which.
- **Masking** (§11.4) starts opaque: the table is painted bottom to top by frame, and only pixels whose topmost window is attributed, not excluded, in `screen.view` and opaque keep what the display showed. A translucent window, another application's override-redirect window and the root stay opaque; Yam under `*` stays opaque by executable, a new process of it too. The frame lists masked regions as "not shared" and names nothing. The table is read before the grab and inside it; if they differ the capture is taken again, three more times, then refused "changed during capture".
- **No dependency** was added; `pnpm check:licenses` passes.

**Done items**, `pnpm --filter @svatah/yam-adapter-display exec vitest run test/frames.test.ts test/scale.test.ts test/png.test.ts test/mask.test.ts`:

- *CC-02's property at 1.0, 1.25, 1.5 and 2.0*: every point of 200 synthetic frames per scale (over a million points each, origins negative and positive) maps to the display within half a unit and back to the same point; every display point maps to the frame and back within one frame pixel.
- *The three canaries contribute zero pixels*, at scale 1.0 on 1280×800 and at the budget on 2560×1600: an out-of-scope canary, an unattributable one, and one that appears between the listing and the grab (two captures). "Zero" two ways: the canary's colour counted, and a differential — the canaries in two other colours give byte-identical PNGs.
- *The scaler against a reference written apart from it* (two-dimensional overlap weights, no shared code): within one level per channel at 1.25, 1.5, 1.888, 2 and 3.3.

**Shown failing** (`k02/mutations.txt`): `toDisplay` truncating fails the property at 1.25; revealing out-of-scope owners fails the canaries and the menu case; revealing unattributable owners fails the unattributable canary; masking by the client area instead of the frame fails the decorations case; dropping the retry fails the appearing canary's two captures and the refusal after four; unweighted scaler edges fail the reference at every non-integer scale.

### CA-K03 — the driver contract and its oracle — `92aeea9`

**`DisplayDriver`** (`src/driver.ts`) as §13.1 has it, with what changed and why: `capture(monitor)` answers the window table read under the same grab beside the pixels, and takes no region (the region is cut from the masked image); `pointer()` and `close()` are added; `grabStop(onStop)` takes no chord (the contract's `STOP_CHORD`); `clipboard` and `watchPhysical` are P1 and left out. A batch reaches a driver resolved (`resolveBatch`, `src/resolve.ts`): points mapped from the frame and checked to be on the display, the frame's owner under each point carried as an `Expectation`, keys parsed (`src/keys.ts`: X keysym names, the aliases agents send in `KEY_ALIASES`, chords and space-separated sequences; an unknown name refused with up to three suggestions), and — before anything is sent — a middle click or a paste chord without `clipboard.read`, a copy or cut without `clipboard.write`, a reserved chord without `input.system`, refused. Fifty events a second across calls (`EventRate`).

**Where the suite lives.** `src/conformance.ts`, in this package: `packages/conformance` may not import an adapter (`eslint.config.js`), so a driver is handed to the suite, and wave 4's macOS and Windows drivers run the same `DRIVER_CASES` against their own `DriverBench`. A bench is the driver, two applications the window system tells apart, a window it cannot attribute, one claiming to be another application, and an oracle the driver does not write. No test framework: a case throws `Mismatch`; a bench that cannot arrange what a case needs throws `BenchCannot`, and the case is skipped, saying why.

**The cases** (27): where a move and the three buttons land; a click's modifiers; double and triple clicks as presses close together at one point; a drag through its way; a scroll as one wheel press per notch in four directions; the ASCII sample and "é ß 日本" typed exactly; chords and sequences; a click on another application refused and received by nothing; an unattributable window; the focus moving mid-string; a window claiming another's identity; an exclusion under `*`; a drag refused after its button went down (Escape, let go at the origin); two batches never interleaved; a stale point; another program's pointer and keyboard grabs; a character that cannot be typed; a modifier someone else holds; and nothing left down — at the end, on a refusal, on a cancellation, on `release()`, on a stop during a hold, when the owner goes, after a hold.

**The fake driver** (`src/drivers/fake.ts`) runs over a fake screen that behaves as an X server does where the guard depends on it: stacking, focus that follows the pointer or is set, an implicit grab from a press, another client's active grabs, keys and buttons down by holder, events carrying the modifiers from before them, and a delivery log — the oracle. Its rules are protected methods, one each.

**Done.** `pnpm --filter @svatah/yam-adapter-display exec vitest run test/conformance-fake.test.ts`: all 27 pass against the fake; each fails against the broken fake made for it (`test/broken-drivers.ts`), with a `Mismatch` from the oracle, not a crash — the stuck-key cases included. What each was caught by is in `k03/broken-fakes.tsv` (for example: release-at-end "still down on the server {Control_L, Shift_L, button 1}"; release-on-stop "the hold went on 5002 ms after a stop at 300 ms"). Two cases share one broken fake (no pointer guard: the out-of-scope click and the unattributable window).

**The input oracle** is `apps/sample-web`'s `/oracle`: every trusted `mousedown`, `mouseup`, `click`, `dblclick`, `auxclick`, `contextmenu`, `mousemove`, `wheel`, `keydown`, `keyup`, `input`, `dragstart` and `drop`, with screen and page coordinates, button and buttons, click count, modifiers, key and code, deltas, the receiving element, a field's value and a time; read through the browser (`window.oracle.events`). A route of its own, as `/canvas.js` is, so `PAGES` — and the grounding cases and recorded snapshots that iterate it — are unchanged (`apps/sample-web/test/smoke.test.ts`). Its areas are unselectable: after a double click selected a word, pressing on the selection started Chromium's own drag of it, which takes the moves and the release.

**The fault-injection harness** hangs a real helper, so it landed with CA-K04 (`test/x11/faults.test.ts`, below).

### CA-K04 — the Linux X11 driver — `ab1de9f`, `b69f3ac`

**The helper's start.** `src/drivers/x11-helper.ts` is the program (Python 3, ctypes over libX11, libXtst, libXRes; the standard library only), run as `<python3> -I -c <program> <config>`. The interpreter is the first of `/usr/bin/python3`, `/usr/local/bin/python3`, `/bin/python3` that exists and is executable — never `PATH`; none is a readiness row ("No python3 in /usr/bin, /usr/local/bin or /bin."). Its environment is the display, an X authority if there is one, `LANG=C.UTF-8` and `PATH=/usr/bin:/bin`; nothing a caller set reaches it. Shown (`test/x11/readiness.test.ts`): with a `python3` that touches a marker first on `PATH` and a `sitecustomize.py` that writes one on `PYTHONPATH`, `/proc/<pid>/exe` is `/usr/bin/python3.11`, `argv[1]` is `-I`, `sys.flags.isolated` is set, and neither marker exists.

**The window table.** `XQueryTree` on the root, bottom first, so override-redirect windows are in it. Under a reparenting window manager the root's children are the manager's frames; the application's window inside is found by ICCCM's `WM_STATE` (with none, a top-level window is its own). The table reports **the client's box**, and the frame's beside it (`frameBounds`, `frameId`); the frame and its decorations count as the window manager's, so a point on them is refused (`WINDOW_FRAME`). Owners come from `XResQueryClientIds` (the pid the server knows) and then `/proc` (executable, start, name) — never `WM_CLASS`, `_NET_WM_PID` or a title. A window the server cannot attribute has no owner, and is refused and masked. `WM_TRANSIENT_FOR` is carried. Opacity is read from depth 32 or `_NET_WM_WINDOW_OPACITY`, as 32-bit items: Xlib sign-extends them, and 0x80000000 had read as fully opaque.

**The guard** (§12.4): inside one `XGrabServer`, held for one event. A pointer event is judged by the topmost visible window under the point; a key event by the process that owns the focus window (`XGetInputFocus`), or the window under the pointer when the focus is PointerRoot or None — with no window manager the focus follows the pointer, and with nothing under it a key is refused ("No application window has the keyboard."). Another client's active grab cannot be named by the server, so it is tested by trying our own `XGrabPointer` / `XGrabKeyboard` (released at once): AlreadyGrabbed refuses — except the implicit grab of our own pressed button, during a drag. **The guard set's shape** (`src/scope.ts`, for CA-K05 to fill): `view`, `pointer` and `keyboard` as `{ all?, pids?, executables? }`; `excluded` as `{ pids?, executables? }`, honoured under `all`; `system`, `clipboardRead`, `clipboardWrite`. For a scope of `*` the helper receives `{ all: true }`. A process that appears after the set was made is judged by its executable's real path, so a new process of an excluded program is excluded too — though not the same program copied to another path, which the set must name (W3A-10, the verification's correction; the decision point makes the set in wave 3b).

**Capture.** `XGetImage` of the root under the same grab as the table it is masked by; 24- and 32-bit TrueColor with the standard masks only, little- or big-endian, converted to RGBA; anything else is refused ("This display's colour depth (16-bit) is not one Yam can read") — shown on Xvfb at 640×480×16. Cost at 1280×800: 52 ms from the request to the raw image in TypeScript (container load 0.24), against the 300 ms budget.

**Typing.** Keysym by keysym (Latin-1 as itself, Return, Tab, everything else 0x01000000 + code point); Shift from the keymap's column; Caps Lock inverts letters. A character no key carries gets the first spare keycode, remapped to it, 20 ms for the receiving client to read its `MappingNotify` (queued before the key, so a client reading events in order sees the new map first), then put back; the remap is noted in `<state>/x11-keymap.json` first, and a helper killed between remap and restore leaves the key mapped until the next helper finds the note and puts it back (shown: "keycode 8 = U2603 …" after a kill; the next helper `restored: true`). With no spare keycode, such a character refuses its event before any character is typed. A modifier held by another client refuses the text, typed 0, rather than change it. The focus is checked under the grab before every character.

**The stop chord.** `XGrabKey` of Ctrl+Alt+Shift+Escape on the root with each combination of Caps Lock and Num Lock, since a grab matches an exact set of modifiers; registration reported, and its failure when another client holds the grab ("Another program already uses Ctrl+Alt+Shift+Escape, so it does not stop agents here. Stop them from Yam or with yam stop."). On the chord, without waiting for anything else: let go of the pressed set, write the stop file — `StopState` with `schemaVersion: 1`, `global: true`, the agents and configurations already there kept, by temporary file and rename, mode 0600 in a 0700 directory, by "The stop keys (Ctrl+Alt+Shift+Escape)" — and signal every other registered helper whose start still matches; then abandon the batch. **The helper writes the stop file**, not its owner, so it is written while the owner is blocked.

**The pressed set and release.** Released when a batch ends, fails, is refused or cancelled; on `release` (read between events, ahead of the queue); on `SIGUSR2`; on a stop file; and on standard input closing. Python runs signal handlers only between bytecodes on the main thread, so the helper never blocks: it waits in `select` on standard input, the X connection and a signal wake-up pipe, at most 10 ms at a time during a wait or a hold, checking the signal flag, the stop file and the cancellation each time. A drag refused or stopped after its button went down presses Escape, moves back to its origin and lets go there. **The helper registry**: the helper writes `<state>/helpers/<pid>.json` itself, a plain file, with its start read from `/proc/<pid>/stat` as `processStart` reads it, and removes it on exit.

**W3A-01 and the mirror.** The fault harness found that, on Xvfb 21.1.7, a dead XTEST client's presses stay down (Shift alone, button 1 over the root, Control with button 3: all kept with openbox, all let go with none). The window manager is not the cause: the server keeps them while any other client is connected, and lets go only when it resets as its last client leaves — the cases with none had nothing else connected, and with no window manager but one ordinary client connected the presses stay down too (W3A-29, the verification's correction). On a desktop another client is always connected, so the mirror below is always what lets go. Design §8 and review.md counted on the server letting go (measured without a window manager). So the helper tells its owner every press before it injects it and every release after (`{"p": …}`, `{"r": …}`), the owner keeps the mirror, and an owner that has to kill a hung or dead helper starts a replacement whose only job is to release the mirror — what §8 already prescribes for macOS and Windows. The batch answers only once that release has run.

**The watchdog.** A helper that says nothing for two seconds while a call waits is killed (`WATCHDOG_MS`). Time the owner itself was not running does not count: blocked for three seconds, the owner's timer fired on waking before the helper's queued beats were read, and killed a healthy helper (found by the stop chord's blocked-owner case).

**Readiness** (§13.6), in `probeAdapter` and the doctor, from one function: `display/x-server` (the display answers), `display/xtest`, `display/x-resource` (the server's extension and the client library, each named when missing), `display/python`. In this version the adapter is not available anywhere (CA-K01), so `present` is false with "Controlling the whole screen is not available in this version of Yam.", and the rows say what this computer has. `brokerOsHooks` now reads the display's rows beside AT-SPI's on Linux, so the doctor and the Access screen agree row for row (PA-12; W2-01 is not repeated: each row is one check). Their names, in a person's words that fit the cockpit's thirteen columns, and what they let Yam do, read on from the Access table's "Lets Yam" column: **The screen** — reaching this computer's screen; **Mouse, keys** — moving the pointer and typing on this display; **App windows** — telling which app owns a window; **Screen helper** — running the small program that points, types and takes screenshots. The extensions' names are only in the doctor's own lines. Looking at the drawn states found two things fixed here: the first names cut in the cockpit ("Pointing and…", "Telling apps…"), and "Yam can …" under a column headed "Lets Yam". `access-os-linux.json` carries the rows as a Linux broker answered them in the X11 image (`yam access os --json` in a terminal of its own), `access-linux` scrolls to them, and `os-rows-words.test.ts` holds the fixture to the doctor's table.

**Where the suite runs.** `node scripts/display-conformance.mjs [--wm openbox|none] [--display :99] [--large :98] [--report <file>]` (`pnpm conform:display`; docs/ci.md §5): it checks for an X server with XTEST and the X Resource extension, libXRes, python3, xinput, xdotool and xmodmap, and the window manager asked for — or that there is none — and exits 2 naming what is missing; then runs `packages/adapter-display`'s `test/x11` files one at a time (they share one server; run together they injected into each other's windows). The X11 files that inject run only when the script says so (`YAM_X11_SUITE=1`): the workspace's `pnpm -r test`, under `xvfb-run` on Linux, skips them, saying where they run — the first Linux leg ran them there, on a display other files were using and without the X authority `xvfb-run` makes, and 49 cases failed at `ab1de9f` (fixed in `b69f3ac`). Under the script, a file skips, saying why, where the server is smaller than 1280×800 or not 24-bit, and a case that needs a TCP client says so where the server does not listen on TCP. `readiness.test.ts` is the exception: it injects nothing on the shared display but one refused point, starts its own servers for the rest, and runs wherever there is an X server and a python3 — in the image without libXRes too, which is where its no-libXRes case is shown. CA-K08 makes the script a CI leg.

**Done items** — the final run is in "The X11 suite" below; the development runs in `k04-dev/`.

- *The conformance suite passes on Xvfb with a window manager and without one*: 27 of 27 in each.
- *The Unicode sample types exactly*: "é ß 日本" into a Chromium field and into an X client (the remap path for 日 and 本), and the ASCII sample with shifted punctuation.
- *A client that claims another application's class is judged by its owner*: the `claims` case, a window of `out`'s process writing `in`'s pid in `_NET_WM_PID` and its class in `WM_CLASS`, refused and received nothing.
- *Fault injection leaves nothing pressed*: below.

**Fault injection** (`test/x11/faults.test.ts`), what is down read from `xinput query-state` on every slave device — the master devices cannot be opened, and the first version of the bench read nothing there and answered "nothing is down" whatever was: found when a case that needed a key down failed, and the oracle now throws on a device it cannot read.

| Case | Mechanism that let go | Measured (container load ≈0.5) |
|---|---|---|
| Hung: SIGSTOP while holding Shift and button 1, X connection open | the owner's watchdog kills it after 2 s; a replacement releases the mirror (the server does not, with or without a window manager: the bench's own clients stay connected, W3A-29) | 2.09–2.16 s from SIGSTOP to nothing down; the batch's event failed `DRIVER_FAILED` "said nothing for 2000 ms", the rest `not-run` |
| The owner killed (SIGKILL) while a button is held | the helper reads end-of-file and lets go itself, still connected (it stays 1.5 s longer for the proof) | 16–26 ms from the kill to nothing down, the helper alive at that moment |
| Standard input closed during a hold | the helper's own release | 271–293 ms (it ends after) |
| `yam stop` (the stop file, then SIGUSR2 to the registered helper) | the helper's own release; the batch's event `ACCESS_STOPPED`, later `not-run` | 510–547 ms from starting `yam stop` to nothing down |
| A refusal mid-batch, a cancellation, `release()`, a stop during a hold | the helper's own release | the conformance cases |
| A helper killed outright | its record stays; the next `yam stop` removes it and signals nothing | — |

*Shown failing*: with no watchdog, the hung helper's presses were still down after 3.5 s; a helper that ignores end-of-file kept them down while it lived; each release path taken out of the helper in turn — at a batch's end, on a refusal, on `release`, on a stop — fails its conformance case with a `Mismatch` ("still down on the server {keys 37, 50, button 1}", "the hold went on 5132 ms after a stop at 300 ms").

**The stop chord** (`test/x11/stop-chord.test.ts`), measured by the X server's own clock: the person's client reads the server time right after pressing the chord (a property change), and the window the batch points into stamps what it receives. A fifty-event batch, its owner blocked for three seconds: ten times, nothing the batch injected reached the window after the chord (0 ms each), the stop file was on disk before the owner ran again, and nothing was left down. With Caps Lock and Num Lock on, it fired. With the batch holding Super, it did not (an exact set of modifiers), and `yam stop`'s signal stopped it. With another client holding an active keyboard grab, it could not fire, and `yam stop` stopped it.

**Live masking** (`test/x11/canaries.test.ts`, step 7): on `:99` (1280×800, openbox and none) and `:98` (2560×1600 at the computer profile's budget, 1356×847): the out-of-scope canary and a TCP client's canary — shown to get no owner from `XResQueryClientIds` — contribute no pixel, and the frame is byte-identical with the canaries recoloured; a canary mapped in a pause between the listing and the grab took two captures and showed nothing; a canary mapping and unmapping every 3 ms through a hundred screenshots showed nothing (with openbox: 86 retries, 33 refused; with none on `:98`: 16 retries, 0 refused); a translucent window of the application in scope and another application's override-redirect window over it showed nothing; the root is the mask colour. D8: no file with an image extension appeared under `TMPDIR` or the working directory during a run. Clicks into the scaled frame landed within a pixel, five of five.

**The guard on X11** (`test/x11/guard.test.ts`): the in-scope application's own override-redirect menu is reached; another application's menu over it is refused and receives nothing (the spike's case). Under openbox, a click on a window's title bar is refused `WINDOW_FRAME` (frame 200,200 402×325; client 201,220 400×300). A window another client moves into the point between two events receives nothing, the second click refused; a window destroyed between two events leaves the root there, refused.

**The oracle page in a headed Chromium** (`test/x11/oracle-page.test.ts`): the browser window's box in the table equals `xwininfo`'s within a pixel — the client's box; under openbox the frame's is beside it. Left, right and middle clicks landed on the injected pixel with buttons 0, 2, 1 and their `click`, `contextmenu`, `auxclick`, all `isTrusted`; a double click was a `dblclick`, a triple click reached `detail` 3; Shift and Ctrl arrived with a click; a drag pressed at its start, moved nine times, released at its end; one wheel notch is a delta of 120, three notches 360 in each of four directions; "Hello, Yam! 42 #ok ~`|\{}" and "é ß 日本" typed exactly; `ctrl+a Delete` cleared the field.

**Readiness, bad input and edges** (`test/x11/readiness.test.ts`): in the X11 image every row is ready; on an Xvfb started with `-extension XTEST` (confirmed by `xdpyinfo -queryExtensions`) the row says so and a batch is refused before anything is sent; with `DISPLAY` empty the row says so and no helper starts; malformed JSON, a non-object, an unknown operation and a batch of fifty-one are each answered and refused; the fifty-first event in a second is refused `RATE_LIMITED`; a point past the edge is refused `OFF_DISPLAY` and the pointer does not move — while an XTEST motion of another client's to (5000, 10) ends at x 1279, the edge.

**W2-39's part in this wave** (`.local/reports/…/yam-excluded.mjs`, `yam-excluded.log`; verification step 14): the packaged Linux app (`pnpm --filter @svatah/yam-desktop package:test`, `--no-sandbox`, a throwaway profile, a broker state and registry of its own) under Xvfb, and a guard set of `*` with Yam's executable excluded. With openbox and without: a control click on another process's window under the same guard went through and the server's raw-event log (`xinput test-xi2 --root`) showed three XTEST events; a click on Yam's window and keys into it (focused) were refused `EXCLUDED`, typed 0, with **no** XTEST event in the log; a screenshot showed none of Yam's pixels. The decision point's half — `input.*` and `screen.view` excluding Yam by process identity — is CA-K05's, and W2-39 stays open for it.

## W2U-70: the display's screenshot

A screenshot of a display session needs `screen.view` (it is in `screenshot`'s permissions now), on top of `session.observe`; a stop refuses it as looking at the screen, as it refuses an application session's acts (§8 step 1) — in this version a display screenshot is refused for everyone before any of that is asked (CA-K01). CA-K05 implements both; W2U-70's half for application sessions stays as it was filed.

## The gate

From a clean clone of `9445c95` on this Mac (macOS, arm64), no credential in the environment, each step on its own (`.local/reports/…/gate-mac-final/`, `gate.sh`); then `pnpm --filter @svatah/yam-desktop package:test` in that clone (0; `out-test/Yam Test-darwin-arm64`) and the whole gate again with the packaged build present (`gate-mac-packaged/`).

| Step | Clean clone (load 13–24) | With the packaged build (load 5–25) |
|---|---|---|
| install, browsers, build, typecheck | 0 each | 0 each |
| `pnpm -r --no-bail test` | 1: one case, below; 43 of 44 packages pass | 1: the same case; 43 of 44 |
| lint, docs:check, check:licenses, clients:check | 0 each | 0 each |
| `git status --porcelain` after | empty | empty |

The case is adapter-ax's "raises when `screencapture` writes no file" (5013 ms and 5033 ms against vitest's 5 s): it calls `screencapture` three times, and inside the whole suite that takes longer than 5 s. Alone in the same clone it passed three times of three, in 1.4–2.0 s at load 16–25 (`gate-mac-final/adapter-ax-alone.txt`); it failed the same way in the gate at `ab1de9f` and passed in the one at `b69f3ac6`. Wave 3a did not touch it (W3A-06). With the packaged build, the desktop's 28 vitest files (329 cases) and its Playwright suite against the packaged app — `shell.spec.ts` with it, 60 cases — passed.

Earlier gates, kept: at `ab1de9f` two packages failed — this adapter-ax case and the Playwright adapter's capability proof (no proof for the display's four flags; fixed in `9445c95`), which this record's first draft missed; at `b69f3ac6`, run beside both Linux legs and the X11 suite (load 37–68), the capability proof alone.

**The owner's Yam folder** (`~/Library/Application Support/yam`, read only, `owner-yam-folder-01…07.txt`): every md5 — preferences, Local State, the access, audit and clients files — the same at each listing; the only change is the mtime of `brokers/`, empty at each listing (W3A-05). It also moved at 21:21, when nothing of this session ran on this Mac.

## The Linux leg

The workspace's install, browsers, build, typecheck and `xvfb-run -a pnpm -r --no-bail test`, from a clean clone of `9445c95` with its `.git`, in each image alone (`.local/reports/…/linux-x11-final/`, `linux-full-final/`, `linux-run.sh`). The images are arm64 (this Mac's); nothing here ran on x86_64.

| Image | Steps | Tree after | This Mac's load during the run |
|---|---|---|---|
| `yam-verify-linux-x11` 2f6bae5d779c (the full image plus libxres1, openbox, xdotool, xinput, x11-utils, x11-xserver-utils) | install, browsers, build, typecheck, test: each 0 | clean | 4.6–7.7 |
| `yam-verify-linux-full` cfd8eee63822 (no libXRes, no X utilities) | each 0 | clean | 7.2–13.2 |

The X11 files that inject skip there, saying where they run; `readiness.test.ts` runs in both. Earlier runs, kept beside these: at `ab1de9f`, 49 X11 cases failed in the X11 image under `xvfb-run` (no `XAUTHORITY`, one shared display) — the reason the suite now runs only through its script (`b69f3ac`); at `b69f3ac6`, run with both images, the X11 suite and the macOS gate together (this Mac's load 50–68), the Playwright adapter's capability proof failed in both (the display's four flags had no proof, also on macOS: fixed in `9445c95`), two readiness cases called `xdpyinfo` and `xdotool` in the image that has neither (fixed in `9445c95`), and mcp and desktop cases timed out or did not settle (`linux-*-b69f3ac6/`); alone, at `9445c95`, none of them failed.

## The X11 suite

`node scripts/display-conformance.mjs --wm openbox|none --display :99 --large :98`, from a clean clone of `9445c95` built in the X11 image, on Xvfb 21.1.7 servers the run started (`:99` 1920×1080×24, `:98` 2560×1600×24, both `-listen tcp -ac`), openbox started on `:99` for the first run and none for the second; the script's own check confirmed which (`.local/reports/…/x11-suite-final/`, with the reports `openbox.tsv`, `none.tsv`). Container load 1.0–2.9.

| Run | Files | Cases |
|---|---|---|
| openbox | 7 of 7 | 63 passed, 1 skipped (the no-libXRes case, which runs where libXRes is absent) |
| no window manager | 7 of 7 | 63 passed, 1 skipped (the same) |

Measured in these runs (openbox / none): the hung helper 2078 / 2041 ms from SIGSTOP to nothing down; the owner killed 14 / 11 ms, the helper alive at the release; standard input closed 273 / 271 ms; `yam stop` 547 / 467 ms; the chord, ten times, 0 ms each after it in both; W3A-01 again — a client that pressed Control and button 3 and exited still had them down 1 s later with openbox, and nothing down with none (nothing else was connected, so the server had reset: W3A-29); a point past the edge refused, where another client's XTEST motion ended at x 1919; "é ß 日本" typed exactly into Chromium. An earlier run at `b69f3ac6` passed the same (63 and 1, both modes), but on a 1280×800 `:99` left from development, because the script's own could not start; this run checked that its server was its own.

**W2-39's part, at `9445c95`** (`.local/reports/…/w2-39-final/`): the packaged Linux app built from that clone (`package:test`, 0), on a 1280×800 Xvfb of its own, container load 0.5–0.6. With no window manager and with openbox: the control click under the same guard 3 XTEST events; the click on Yam and the keys into it refused `EXCLUDED`, 0 XTEST events; 0 of Yam's pixels shown.

## Findings, new in wave 3a

| Id | Sev | Finding | State |
|---|---|---|---|
| W3A-01 | high (design) | On Xvfb 21.1.7 (Debian 12) the server keeps a dead XTEST client's presses down while any other client is connected — a window manager, or any application; it lets go only when it resets as its last client leaves, which is what "with none, it lets go" measured (W3A-29, the verification's correction). Design §8 ("on X11 the server releases a client's XTEST presses when the client disconnects") and review.md (measured on Xvfb 21.1.12, no window manager) count on the server letting go, so a hung helper killed by the watchdog would leave keys down on a real desktop | fixed in the driver (`ab1de9f`): the owner's mirror and a release-only replacement; design §8's sentence needs the owner's correction |
| W3A-02 | med | An in-scope application's own menu that takes an active pointer or keyboard grab (Chromium's context menu, a `<select>` popup, GTK menus) is refused like any other grab: the server will not say which client holds a grab, so the guard cannot tell its own application's from another's, and an agent cannot use such a menu — nor close it with Escape, which the grab also takes. Safe, not usable. The X RECORD extension could watch grab requests and attribute them | open → CA-K05 |
| W3A-03 | low | The cockpit's Ways to connect pane shows three rows at the sizes drawn; the whole screen's line, and the others below the third, are reached by scrolling, and no golden frame draws them | open → a later cockpit task |
| W3A-04 | low | The guard refuses a key when nothing has the keyboard (PointerRoot over the root), and a window manager is what usually gives a new window the focus: without one, an agent must click a window before typing into it. Correct, and said in the refusal; worth a sentence in CA-K06's tool descriptions | open → CA-K06 |
| W3A-05 | low (owner) | A test that starts a broker through the command line writes its record into the owner's account registry (`~/Library/Application Support/yam/brokers` on this Mac) and removes it on exit — W1B-01's rule, that every command-line broker joins the account's registry whatever `--registry` says. Shown: `yam access os` with `YAM_BROKER_STATE_DIR` and `--registry` of a test's own moved the folder's mtime; its contents were the same before and after (empty). The folder's mtime also moved once when no test of this session was running, so something else on this Mac starts command-line brokers too. The wave's working rule 5 says never to use the owner's registry; the two need reconciling — an environment-only test registry, or the rule's wording | open → the owner |
| W3A-06 | low | adapter-ax's "raises when `screencapture` writes no file" runs three `screencapture` calls under vitest's default 5 s; inside the whole macOS suite it took 5013–5057 ms and failed in two of three gates, alone 1.4–2.0 s. Not wave 3a's code; a timeout of its own, or one call, would settle it | open |

## Carried

- **W2-39** stays open for wave 3b (CA-K05). This wave's part: the guard and the mask take an exclusion list by process identity and honour it under `*` — the `exclusion` conformance case, the mask's Yam-under-`*` case (`ef4143a`, `ab1de9f`), and the packaged Linux app above.
- **W2U-70**: the display's half, as above.
- **W2-01, W2-02, W2-03** (macOS's), **W2-06**, **W2-07**: as recorded; none taken.
- **CA-X07, CA-X08, W2U-01**: the owner's; not done in this session (the owner's answer: before 3b).
- **W2U-87**: open; the display was locked.

## Deviations

- §13.1's interface: as written under CA-K03.
- The conformance suite lives in `@svatah/yam-adapter-display`, not `packages/conformance` (the lint forbids that package an adapter).
- `AgentSurface.screenshotFrame`, not `frame` (a name the Playwright surface already uses).
- The fault harness landed with CA-K04, where there is a helper to hang.
- §8's "a kill releases" does not hold while any other client is connected, which on a desktop is always (W3A-01, W3A-29); the X11 driver does what §8 prescribes for macOS and Windows.

## Known gaps

- Nothing here ran on x86_64 or on a real X11 desktop (the owner's answer); CA-K08's CI leg is the first x86_64 run.
- W3A-02: in-scope menus that grab are refused.
- The display adapter is reachable by nothing; its session, snapshot, the broker's guard sets and attendance are CA-K05's.
- The X11 suite runs only through `scripts/display-conformance.mjs`, by hand, in Docker, until CA-K08's CI leg; whether GitHub's runner has libxres1 is not known, and that leg installs it.
