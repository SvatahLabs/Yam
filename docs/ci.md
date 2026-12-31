# Continuous integration, and the two desktop gates

For the repository owner

The repository lives at `github.com/SvatahLabs/Yam` and GitHub Actions is the
only CI. Three workflows:
- `.github/workflows/ci.yml` runs on every pull request, on a push to main, and
  nightly. It answers one question: did this commit break something?
  - A branch with no pull request is tested by a manual dispatch:
    `gh workflow run ci.yml --ref <branch>`.
  - A push to any branch used to run it too. Each change then ran twice, which
    doubled the macOS runners it asked for, and GitHub often had none to give.
- `.github/workflows/monitors.yml` runs nightly. It watches what moves with no
  commit: the published npm package, and the images GitHub serves as
  `*-latest`.
- `.github/workflows/release.yml` runs on a tag or a manual dispatch. It is the
  only place a publish can happen (`scripts/publish.mjs`).

**Every job runs on a pinned image.** `ci.yml` and `release.yml` name
`ubuntu-26.04`, `macos-26` and `windows-2025-vs2026`, never `*-latest`.
- Why: `ubuntu-latest` moved to Ubuntu 26.04 under an unchanged commit and
  renamed the accessibility roles the Linux desktop gate reads. The gate then
  failed every night from 2026-11-06 to 2026-12-10, a red that no commit had
  caused.
- When `monitors.yml`'s `runner-images` job fails, GitHub has moved a label. Bump
  the pins in a pull request of their own, and fix what the new image changed on
  that pull request's runs.
- The required checks keep their names, such as `workspace (ubuntu-latest)`,
  because the "Main Rules" ruleset lists them by name. A matrix keeps `os` for
  the name and runs on `runner`.

**A retry is for infrastructure, and it says so.**
- `scripts/ensure-electron.mjs` tries Electron's download three times. On
  2026-11-08 GitHub's release host answered 504 to nine jobs at once.
- `scripts/appium-conformance.mjs` runs a case again once, but only when the
  device lost its browser ("not connected to DevTools", or no device), never when
  a check failed.
- `.github/workflows/rerun-unacquired.yml` re-runs a finished `ci.yml` or
  `monitors.yml` run's failed jobs, at most twice, but only when every job that
  failed or was cancelled says GitHub never gave it a runner ("not acquired by
  Runner"). On 2026-12-18 that alone turned three of main's runs red. A run with
  a job that ran and failed stays red (`scripts/rerun-unacquired.mjs`).
- The first two name what passed only on a retry, as a warning on the run.
- One exception retries an assertion. The Windows and macOS test steps run in
  calm mode: one package at a time, with a failed Vitest test retried up to
  twice and named the same way. On those 3- and 4-CPU runners, each run made a
  different timed test miss its deadline. A test named in that warning has a
  deadline that depends on the runner's load, and is a defect to fix.

## 1. What runs on GitHub's hosted runners, today

| Job | Runner | What it proves |
|---|---|---|
| `workspace` | ubuntu, macOS, Windows | the six-command contract, the licence check, compatibility, privacy mode, the examples |
| `quick-start` | ubuntu | the ten-minute quick start, timed, and the committed bindings reproduce |
| `runtime-conformance` | ubuntu with a JDK | the Java runtime writes the published schemas and agrees with the fixture |
| `clients-smoke` | ubuntu with a JDK and a Python | the generated clients have not drifted and drive a live service |
| `app-installers` | ubuntu, macOS, Windows | the app packages on all three and the packaged app opens a project |
| `desktop-conformance` (windows, uia) | Windows | the Windows UI Automation gate |
| `desktop-conformance` (macos, ax) | macOS | the macOS Accessibility gate |
| `yam-on-yam` | macOS | Yam drives the packaged Yam through the command line and MCP. Its command-line pass over the accessibility tree is a script, which may drive Yam only after a person names Yam for scripts on the broker the suite uses — it runs on a broker of its own, never the person's (`export YAM_BROKER_STATE_DIR=…`, then `yam access grant app.drive Yam --agent unattributed --until 30m` and the suite, both with it); without that it is reported `blocked`, as it is in CI, where nobody can. On a change to the renderer, `packages/screens` or `evals/self`, it also runs the self flows (`yam run evals/self --flow …`, one file at a time), the Yam side of `self-parity`, so a UI change cannot leave them stale until the nightly. `04-app-palette.flow` is left out: it has never passed in CI, and it asks for screens the app has since merged |
| `registry-mcp` (`monitors.yml`) | ubuntu, **nightly**, on dispatch, and after a publish in `release.yml` | the published `@svatah/yam-mcp` from npm, in an empty directory: the README's browser install, `surface doctor`, and one page connected and read over the protocol |
| `runner-images` (`monitors.yml`) | each `*-latest`, **nightly** | that each `*-latest` label is still the OS the workflows pin, read from the OS itself |
| `self-parity` | macOS, **nightly** and on dispatch | Yam verifies Yam: every check in `evals/self/checks.yaml` run through Yam and through an external oracle, passing only at 100 percent agreement. Green since 2026-09-21; nightly while it costs 26 minutes a run |
| `desktop-conformance-linux` | ubuntu | the Linux AT-SPI gate, against the packaged app on a virtual display. Blocking; what it measured is in the [support matrix](reference/generated/support-matrix.md) |
| `appium-emulator` | ubuntu with an Android emulator, **nightly** and on dispatch | Android Chrome replays the Appium adapter's conformance subset against the sample application. Green since 2026-09-21 |
| `grounding-eval` | ubuntu | replays the committed answer cache; never spends |
| `model-evals` | ubuntu, on the schedule | the grounding and healing numbers against the real gateway, with the repository's `ANTHROPIC_API_KEY` — it skips, saying so, while the repository has none, which is today |

Nothing here needs a machine the owner provides.

All three were green for the first time on 2026-09-21 (run 35557004246 is the
run that found what was wrong with them; 35585151955 is the one where they
passed). None had ever completed before: the 2026-09-20 nightly was cancelled by
concurrency, so that was the first run any of them finished.

**The Linux leg blocks now.** It costs about three minutes and it is the gate
for a surface nothing else drives. It stays its own job rather than a third
entry in `desktop-conformance`'s matrix, which is what this page used to
anticipate: its host setup — apt, Xvfb, a session bus and `at-spi2-registryd` —
is Linux's alone, so folding it in would put an `if: runner.os == 'Linux'` on
five steps of a job that is green on three platforms. Worth doing; not worth
risking two working gates for.

`self-parity` and `appium-emulator` stay nightly for now. Each has been green
once, and `self-parity` costs twenty-six minutes a run — a leg that has passed
one time is not yet evidence that it passes reliably, and the thing it would
catch is not worth half an hour on every pull request until it is. Promote them when a
week of nightlies has been green.

Nightly is not advisory: each fails its leg when its gate could not run — exit 2
from the two adapter gates, a run that compared nothing from `self-parity` —
exactly as the desktop legs fail on exit 2. Section 5 says what each needs and how to
run it by hand.

## 2. The macOS AX gate, and the runner it would need if hosted macOS stopped granting it

This page used to say a hosted macOS runner could not grant the Accessibility
permission. It can: the scheduled run of 2026-09-16 (run 35051197120) printed
`ax/accessibility granted` in its doctor step, the ax leg reported *conformant —
10 cases across variants 0, 1 and 2*, and Yam-on-Yam reached 118 of its 119
checks on the same kind of runner.

So `scripts/desktop-conformance.mjs` exiting **2** — "this runner cannot host the
gate" — fails the leg, as exit 1, "the adapter is not conformant", always has.
It used to pass with a warning, which would have kept the leg green over
a gate that had stopped running.

The gate launches the app on a throwaway profile, with a broker state and a stop
registry of its own inside it, and removes all three when it ends; it quits only
the app it launched. It finds the app by its name, as the accessibility API does,
so it also exits 2 when a Yam it did not start is already running — on a
person's Mac that may be their own, and the gate would read it.

If a future hosted image stops granting it, attach one Mac. About twenty minutes:

1. **In GitHub:** the organisation's Settings → Actions → **Runners** → *New
   runner* → macOS, arm64 (or x64 on an Intel Mac). Give it the labels
   `self-hosted`, `macOS` and `ax-gate`. GitHub shows the download and
   configure commands; keep the page open, the token is short-lived.

2. **On the Mac, in a graphical session as the logged-in user**, run the
   commands GitHub showed to download and configure the runner. Do not use a
   container and do not run it as a launch daemon or over SSH: a process
   outside the user's Aqua session cannot open a window an accessibility client
   can read. To survive a reboot use a launch *agent*
   (`~/Library/LaunchAgents/`), leave the machine logged in, and keep the
   display awake with `caffeinate -disu` in the same session. A locked display
   is not a usable one, and `yam surface doctor --adapter ax` says so.

3. **Grant Accessibility to the application that runs the runner** (Terminal,
   or whatever started `run.sh`): System Settings → Privacy & Security →
   **Accessibility**. Then, in that same terminal:

   ```bash
   node packages/cli/dist/bin.js surface doctor --adapter ax
   ```

   It must say `ax/accessibility granted` and `ax/session N application(s) own a
   window`. If it says `refused`, the grant is on the wrong application: it
   follows the process that runs the gate, not the runner directory.

4. **Screen Recording is separate and optional.** The same pane, **Screen &
   System Audio Recording**. Without it the adapter still reads the accessibility
   tree and the gate is still conformant; only screenshots are missing, and
   `surface doctor` reports that rather than failing.

5. **Point the leg at the runner.** In `ci.yml`, the macOS entry of
   `desktop-conformance`'s matrix names its runner; change its `os` from
   `macos-latest` to the label set `[self-hosted, macOS, ax-gate]` and the next
   pull request runs the gate there. `tools/repo-checks/test/ci.test.ts` still requires
   the two legs to have different hosts and to run no test suite beside the
   gate.

## 3. What each desktop leg publishes

Each desktop leg publishes an artifact:

| Leg | Artifact | What to read first |
|---|---|---|
| macOS, ax | `reports/adapter-ax.md` | the **Bridge** line: nodes, wall time, ms per node, and the one-minute load average with the CPU count. A per-node cost without the load beside it is not a number. |
| Windows, uia | `reports/adapter-uia.md` | the same line, and whether any variant was retried |
| Linux, atspi (nightly) | `reports/adapter-atspi.md`, what the app printed at each launch, its `app-debug.log`, and the Xvfb and registry logs | on a failure, the launch logs first: nobody has yet seen what this leg prints when it works |

Paste the reports into the current phase's progress record with the runner's
model and OS version beside them. A conformance number whose machine is not
named cannot be compared with anybody's.

## 4. Status

- Every leg in section 1 runs on hosted runners, on every pull request, every
  push to main and the nightly schedule — except `model-evals`, which runs on the schedule and on a manual
  dispatch — and was green at `669430e` and in the scheduled runs after it.
  `self-parity`, `desktop-conformance-linux` and `appium-emulator` were added
  after that, run only on the schedule and on dispatch, and have no green run
  yet.
- Both desktop gates are conformant in CI. The reports committed under
  `reports/` are older, hand-run ones; the current ones are the
  `desktop-conformance-ax` and `desktop-conformance-uia` artifacts of the latest
  run.

## 5. The three nightly legs, and running each by hand

### `desktop-conformance-linux` — the AT-SPI gate

AT-SPI is unvalidated until this leg has passed once: the
[support matrix](reference/generated/support-matrix.md) says so, and nothing
here is evidence that it works. `scripts/desktop-conformance.mjs --adapter atspi` launches the packaged app with
`YAM_A11Y=1` and `ACCESSIBILITY_ENABLED=1` (the second is what Chromium's AT-SPI
connection reads on Linux), finds it on the accessibility bus by the process id
it launched, and runs the same three passes the other desktop legs do. It needs:

- a display — a desktop session, or Xvfb;
- a session D-Bus, with toolkit accessibility on and `org.a11y.Bus` answering;
- `at-spi2-registryd` running on the accessibility bus;
- `python3` with `pyatspi` (`python3-pyatspi`, `gir1.2-atspi-2.0`), which is
  what the adapter's bridge and the gate's own probes run;
- the packaged app, with `chrome-sandbox` root-owned and setuid on a host where
  Chromium cannot use unprivileged user namespaces (Ubuntu 24.04 is one).

It exits 2, naming the missing piece, before it launches anything if one is
absent. On a Debian or Ubuntu desktop:

```bash
sudo apt-get install at-spi2-core python3-pyatspi gir1.2-atspi-2.0 libglib2.0-bin
gsettings set org.gnome.desktop.interface toolkit-accessibility true
pnpm install --frozen-lockfile && pnpm -r build
pnpm --filter @svatah/yam-desktop package
sudo chown root:root apps/desktop/out/Yam-linux-x64/chrome-sandbox
sudo chmod 4755 apps/desktop/out/Yam-linux-x64/chrome-sandbox
node packages/cli/dist/bin.js surface doctor --adapter atspi
node scripts/desktop-conformance.mjs --adapter atspi --report reports/adapter-atspi.md
```

The suite's own build (`pnpm --filter @svatah/yam-desktop package:test`) is
`apps/desktop/out-test/yam-test-linux-<arch>/yam-test` on Linux, and its
`chrome-sandbox` takes the same two lines. It is "Yam Test" on screen and in
Access, but its folder and executable have no space: Chromium starts the sandbox
helper by a path it splits at spaces, and "Yam Test-linux-arm64" did not start.

Without a desktop — a server, a container, or what CI does — make the session
first, in the shell that will run the two commands above:

```bash
sudo apt-get install xvfb dbus-x11 gsettings-desktop-schemas dconf-gsettings-backend
Xvfb :99 -screen 0 1920x1080x24 -nolisten tcp & export DISPLAY=:99
eval "$(dbus-launch --sh-syntax)"
gsettings set org.gnome.desktop.interface toolkit-accessibility true
gdbus call --session --dest org.a11y.Bus --object-path /org/a11y/bus \
  --method org.freedesktop.DBus.Properties.Set org.a11y.Status IsEnabled '<true>'
/usr/libexec/at-spi2-registryd &
python3 -c 'import pyatspi; print(pyatspi.Registry.getDesktop(0).childCount)'
```

The last line printing a number is the registry answering. What the app printed
at each launch is written beside the report as `atspi-app-variant-N.log`.

### `appium-emulator` — Android Chrome through Appium

`scripts/appium-conformance.mjs` is `packages/adapter-appium/README.md`'s
emulator gate as one command. It does not start Appium or the emulator; it asks
for a booted device with Chrome on it, an Appium server that says it is ready and
`webdriverio` resolving from the adapter, serves the sample application on port
4173 (the emulator reaches it at `10.0.2.2`), runs the README's twelve-case
subset through `yam surface conform --adapter appium`, and writes
`reports/adapter-appium.md`. Exit 2 is a missing piece, 1 a failed case — or a
case in the subset the suite no longer has.

CI pins Appium 2.19.0 and UiAutomator2 driver 4.2.9 (the last driver release
that admits Appium 2), and boots an API 34 x86_64 `google_apis` image, which
ships Chrome. By hand, with the Android SDK installed:

```bash
npm install -g appium@2.19.0
appium driver install --source=npm appium-uiautomator2-driver@4.2.9
appium --port 4723 --allow-insecure chromedriver_autodownload &
emulator -avd <an API 34 Google APIs AVD> -no-window -no-snapshot &
adb wait-for-device
pnpm install --frozen-lockfile && pnpm -r build
node scripts/appium-conformance.mjs --report reports/adapter-appium.md
```

`YAM_APPIUM_URL` points it at a server elsewhere, `ANDROID_SERIAL` at one device
of several, and `YAM_APPIUM_CAPS` is merged over the capabilities it sends.

### `self-parity` — Yam verifies Yam

`yam eval self` without `--update`: the parity report goes to the runner's
temporary directory and is uploaded as the `self-parity` artifact, the sources'
own reports go to a temporary directory of the command's, and the job then
checks that `reports/` is exactly what was checked out. It fails on a
disagreement (exit 1), on a run in which no check was reached by both sides, and
when the command itself fails. The step's error says which: "disagreed" only
when the report names a disagreement.
On a Mac with the Accessibility permission granted:

```bash
pnpm install --frozen-lockfile && pnpm browsers && pnpm -r build
pnpm --filter @svatah/yam-desktop package
node scripts/seed-app-recents.mjs --my-profile
node packages/cli/dist/bin.js eval self --report /tmp/self-parity.md
```

`seed-app-recents` puts the fixtures project first in **your own** Yam's Recent
list, and refuses without `--my-profile`: the gate's accessibility side still
starts the app on your profile, and its flows open the first recent
project. The gate's other app, the one its attaching side drives, runs on a
throwaway profile with a broker of its own.

`pnpm self` is the same run with `--update`, which refreshes the committed
reports and is for a person, not for CI.

### The X11 display suite — its own leg, and by hand

The display driver's suite (computer control, wave 3a) runs in a CI leg of
its own, `display-conformance-x11`: two Xvfb servers, the suite with
no window manager and under openbox, and scenarios 3 and 13. It places
windows, moves the pointer and presses keys across a whole X server, so it
does not run in the workspace
job's `pnpm -r test`, where one `xvfb-run` server is shared with every other
package's windows: there its files are skipped, saying so, and only the
readiness checks run (on servers of their own where they need one).
`scripts/display-conformance.mjs` runs it on an X server it is given — never a
display a person is using — with a window manager or without one, and exits 2
naming what is missing:

```bash
sudo apt-get install xvfb libxres1 openbox xdotool xinput x11-utils x11-xserver-utils xclip xcompmgr
pnpm install --frozen-lockfile && pnpm browsers && pnpm -r build
Xvfb :99 -screen 0 1280x800x24 -listen tcp -ac &      # TCP: a client it cannot attribute
Xvfb :98 -screen 0 2560x1600x24 -listen tcp -ac &     # the scaled cases
node scripts/display-conformance.mjs --wm none --display :99 --large :98
DISPLAY=:99 openbox & node scripts/display-conformance.mjs --wm openbox --display :99 --large :98
```
