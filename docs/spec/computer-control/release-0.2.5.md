# Yam 0.2.5: the `yam` command, web hosts in Recent, Set up's "Try it", and the packaged suite's two artefacts

Status: **specified 2026-11-27, before the code.** These are the owner's four decisions of 2026-11-27 on what the 0.2.2
and 0.2.3 guest UATs left open (`~/setup-logs/guest-rebuild/uat-022/REPORT.md`, `uat-023/REPORT.md`) and on the 0.2.4
gate. The owner chose the recommended option each time.

| Unit | Finding | Decision |
| --- | --- | --- |
| 1 | N7 | Set up offers "Install the yam command". On Linux, the `.deb`'s `yam` becomes the command line, and with no command it opens the app when a desktop is present. |
| 2 | YB-60 | An agent's web request under a handover, or under the catalogue's default, stays unasked. Each host it reaches is listed in Access's Recent and in the log. |
| 3 | YB-63, N3, N2 | Set up gets a "Try it" step: one screenshot and one System Events connect. macOS 27's first-use prompts then come while the person is in Set up. An agent that asks for a handover before Set up is done is told to wait. |
| 4 | YB-07 vs CA-X05 | The copy note keeps its paths, and the checker exempts it. The packaged suite presses the note's OK as a person would, and moves the pointer off Stop after pressing it. |

N4, N5, N6, N8, N9 and N10 stay open.

## 1. The `yam` command (N7)

### What the person saw

- On Ubuntu, `/usr/bin/yam` was the Electron app. `yam ui` and `yam access watch` only brought Yam's window to the
  front and exited 0.
- On a Mac, nothing put `yam` on the PATH.
- A person following `docs/getting-started/computer-control.md` could not reach the cockpit or the watch. The guest
  rig defined a shell function instead:
  `yam() { /usr/lib/yam/resources/yam/node /usr/lib/yam/resources/yam/dist/bin.js "$@"; }`.

### 0.2.5

**Access → Set up → "Install the yam command"**, beside "Connect Claude Code". The button does this:

1. It writes `~/.local/bin/yam`, a short `sh` script that runs the CLI bundled in this Yam, by its path:
   `Yam.app/Contents/Resources/yam/node` with `…/yam/dist/bin.js` on a Mac, `resources/yam/…` beside the executable
   on Linux. The script's second line marks it as Yam's, so a later press can replace it, for instance after the app
   has moved.
   - `~/.local/bin` needs no administrator password, and other installers use it too (Claude Code, pipx).
     `/usr/local/bin` needs a password on a Mac, and on Apple silicon it may not exist.
2. It refuses to replace a file in that place that Yam did not write, such as a link npm made. It says so, and leaves
   the file.
3. It asks the person's login shell (`$SHELL -l -c 'command -v yam'`, 10 s at most) which `yam` a new terminal finds.
   - **Ours:** done.
   - **None, because `~/.local/bin` is not on the login PATH:** it adds one marked line,
     `export PATH="$HOME/.local/bin:$PATH"`, to `~/.zprofile` for zsh (the Mac's default shell) or to
     `~/.bash_profile` for bash. It asks the login shell again. For another shell, it says the line to add.
   - **Another `yam` comes first,** such as npm's `@svatah/yam` in `/opt/homebrew/bin`: it says so. It names the
     folder with `~` for the home folder, and says `npm uninstall -g @svatah/yam` removes that one. It removes nothing
     itself.
4. It says what happened in `#access-yam-command-said`. When the command works, it adds "Open a new terminal window,
   then run `yam ui`." The press is recorded in the app's debug log.

On a Linux `.deb` the command comes with the package (below), and the button finds that the login shell already runs
it. It writes nothing and says so.

**On a Mac, `yam` with no command** is the CLI's own help, as before. The owner's decision about opening the app is
for Linux, where `yam` used to be the app.

### The Linux `.deb`

- `/usr/bin/yam` links to `/usr/lib/yam/yam-command`, a `sh` script that forge's `postPackage` hook writes beside the
  executable. Before 0.2.5 it linked to the app, `/usr/lib/yam/Yam`.
  - With arguments, the script runs `resources/yam/node resources/yam/dist/bin.js "$@"`, which is the command line.
  - With no arguments and a desktop present (`$WAYLAND_DISPLAY` or `$DISPLAY` set), it starts the app detached,
    says "Opening Yam.", and exits 0.
  - With no arguments and no desktop, such as over `ssh`, it runs the CLI, which prints its help.
- The desktop entry's `Exec` names the app itself, `/usr/lib/yam/Yam %U`, so the icon and `yam://` links still open
  the app. The test build's package does the same with `yam-test`.
- The MakerDeb's `bin` is the script; a custom option, `appExecutable`, carries the app's name into
  `build/linux.desktop.ejs`.

### Docs

`docs/getting-started/computer-control.md` gets a section, "The `yam` command", covering the button, `~/.local/bin`,
the `.deb`, and an npm copy that holds the same name. The owner's guest sheet drops its shell-function step.

### Tests

- `apps/desktop/test/yam-command.test.ts` runs the install with the home folder, the login shell and the file system
  faked. It covers:
  - a fresh install with `~/.local/bin` already on the PATH;
  - a fresh install that adds the PATH line to `~/.zprofile`, once only on a second press;
  - a file Yam did not write, which is left alone;
  - another `yam` first on the PATH, which is named with `~`;
  - a `.deb` whose command is already found;
  - no raw `/Users/` or `/home/` path in anything said.
- `apps/desktop/test/linux-yam-command.test.ts` runs the generated script under `sh`, with a fake executable and a
  fake `node`, for each branch: arguments, no arguments with `DISPLAY`, and no arguments without one. It also reads
  `forge.config.ts` and `linux.desktop.ejs` to check that `bin` is the script and `Exec` is the app.
- `apps/desktop/test/setup-panel.test.tsx`: the button is in Set up, and what it said shows in
  `#access-yam-command-said`.

### Proof in a guest

- **Mac:** press the button. Then a new Terminal runs `yam --version` and `yam access watch`, and neither is the
  app.
- **Linux:** in a terminal, `yam --version` prints the CLI's version, and `yam` alone opens the app. The Yam icon in
  the app grid opens the app.

## 2. Web hosts in Recent (YB-60)

### What the person saw

The agent's GET to `https://example.com` was allowed without an ask. The audit has it as a `decision`
(`web.open … allow · "the catalogue's default"`, seq 58). Access's Recent did not show it, because Recent lists only
the audit's `access` entries. Requests sent later on an `http` session to other hosts were not decided at all. The
`http` adapter takes absolute URLs, and `checksFor` has no check for `request`.

### 0.2.5

- What is asked does not change. `web.open` and `http.request` decide as before, and a handover or the catalogue's
  default allows them without an ask.
- **The first time an agent's call reaches a host**, the broker writes an `access` entry to the audit,
  `event: "access.web-reached"`, with these fields:
  - `agent`;
  - `host`, the lowercase hostname, without the port;
  - `permission`;
  - `via`: `handover`, `grant` (something else the person gave it), or `default` (the catalogue's default).

  It also tells the views about it. The calls that count:
  - a `connect` with a `url`;
  - an `act` with `navigate`;
  - a `request` on an `http` session. Its URL is resolved against the address the session was opened on, which is
    the session's `label`.
- **Once per agent and host for each broker run**, so a looping agent does not fill Recent's thirty lines. Each new
  host gets its own line.
- **Recent's words:** "Claude Code reached example.com on the web". The outcome reads "allowed, under your handover",
  "allowed, by what you gave it", or "allowed: agents may by default". `yam access watch` says the same sentence, and
  the cockpit reads the same entry.
- How it went unasked is read from the same decision, quietly. A host the decision would not allow is not said,
  because its refusal is already its record. A person's own calls are not listed.
- The audit is "the log", and nothing more is written to it per request. A refused call writes nothing new, since
  its refusal is already recorded.
- Loopback hosts (`localhost`, `127.0.0.1`, `::1`) are listed like any other host.

### Tests

- `packages/surface-control/test/web-reached.test.ts`, against a real broker with the http adapter faked:
  - an agent's `connect` to `https://Example.com/start` writes one `access.web-reached` for `example.com`, with
    `via: "default"`;
  - a `request` to `/again` on that session writes nothing more;
  - a `request` to `https://other.example/x` writes a second entry, for `other.example`;
  - `GET /access`'s `recent` carries both;
  - a second agent reaching `example.com` gets its own entry;
  - a person's own connect writes none.
  - The handover's `via` is proven in the guest.
- `packages/screens/test/access.test.ts`: the Recent row's summary and outcome for each `via`, read back and live.

### Proof in a guest

On Linux, an agent with a handover sends `http` GET to `https://example.com`. Access → Recent shows "reached
example.com on the web", and the audit has the entry.

## 3. Set up's "Try it", and the handover wait (YB-63, N3, N2)

### What the person saw (macOS 27)

- **N3/YB-63:** two more first-use prompts came in the middle of the agent's task, not during Set up:
  - "Yam is requesting to bypass the system private window picker…", on the first window listing after the reopen
    (`uat-023/mac/m-t7-04-bypass-picker-prompt.png`);
  - "Yam wants access to control System Events", on the first `ax` connect (`mac/m-pc-02-system-events-prompt.png`).
- **N2:** the Screen Recording grant ends in macOS's Quit & Reopen. That ended the agent's handover, which lasts
  "until it disconnects". The agent came back as a new principal and the person was asked again.

### 0.2.5

**"Try it"**, the last step of Set up on a Mac:

- The button `#access-setup-try` says "Try it". Its help says "Take one picture of the screen and reach System
  Events, so macOS asks its questions now and not in the middle of an agent's task". It shows once Accessibility and
  Screen Recording are no longer missing.
- It is the Access action `access.try-it`, for the person only. Through the service, as the person, it does this:
  1. It opens a `display` session, takes one screenshot, and closes the session. The screenshot is not kept or shown.
     The capture lists windows to mask Yam's own, which is what brings the picker-bypass prompt.
  2. It opens an `ax` session on Finder, which reaches System Events and brings the Automation prompt. Then it closes
     the session.
- The note above the button says: "macOS may ask twice: to let Yam see the screen directly, and to let Yam control
  System Events. Each time, choose Allow; neither needs a password." (On macOS 27 both prompts' buttons say Allow.)
- It says what happened in `#access-setup-try-said`:
  - both worked: "Yam saw the screen and reached System Events. Set up is done.";
  - otherwise, which part failed, in the broker's words, with "Try it again" as the button's label.
- The person's two connects are recorded in the audit as the person's operations, as any person's are.
- There is no "Try it" on Linux and Windows: those first-use prompts do not exist there.
- The answer stays until the next press. Yam re-checks the permissions each time it comes to the front, which happens
  as each macOS prompt closes. That re-check is an action of its own; its outcome does not take the answer's place or
  leave the button disabled.

**Found in the guest, fixed before release (2026-11-27).** On the first fresh macOS 27 copy:
- "Try it" said "Yam could not reach System Events: The accessibility call failed: no-window ." Finder ran with no
  window open, as it does on a fresh desktop, and the `ax` connect was refused. The cause was older than 0.2.5:
  osascript ends what it prints with a newline, the bridge kept it on the error (`"no-window\n"`), and so neither the
  sentence for a windowless application nor the open-but-empty session YB-03 gives one applied. The bridge now drops
  that newline. The prompt itself had come, so System Events had been reached.
- The re-check that ran when the first prompt closed erased that answer and left "Try it" disabled.

**The handover wait (N2):**

- It applies only to the broker the app started (the broker option `underApp`, set by `yam surface-control broker`
  when `YAM_BROKER_APP_PID` names the app). The Quit & Reopen ends only that broker's process; a broker a terminal
  started is not the app and is not reopened, so it asks as before.
- On macOS, when that broker's measured OS rows say Accessibility or Screen Recording is `denied` or
  `prompt-pending`, an `access_request` with `handover: true` is not asked.
- Nothing is made, and no prompt opens. The agent gets status 200 with `next: tell-person`, and this message and
  sentence: "Yam's Set up is not finished on this computer: it still needs Accessibility and Screen Recording.
  Granting Screen Recording makes macOS quit and reopen Yam, which would end a handover. Open Yam, then Access, then
  Set up, and finish it; then ask me again." The list names only what is missing.
- Asks for named permissions are not held back. Only the handover waits.
- Rows that are unknown (`unknown`, `not-applicable`, or no measurement, as in tests and on Linux) do not hold back a
  handover.

### Tests

- `packages/screens/test/access-try-it.test.ts`: `access.try-it` against a faked service.
  - It covers both steps passing, and the display step failing.
  - The sessions are closed in every case.
  - The action is the person's only.
- `packages/surface-control/test/handover-waits-for-setup.test.ts`, against a real broker with `osPermissions` faked:
  - with Screen Recording `denied` on darwin, a handover request gets `tell-person` with that sentence, and the
    request list stays empty;
  - with every row granted, it is asked as before;
  - on Linux, with no rows, or for a broker without `underApp`, it is asked as before;
  - a request for named permissions is asked even with Screen Recording denied.
- `apps/desktop/test/setup-panel.test.tsx`:
  - "Try it" is hidden while Screen Recording is missing, and shown once it is granted, on darwin only;
  - its result shows in `#access-setup-try-said`;
  - a later outcome, such as the re-check when Yam comes to the front, keeps both the answer and the button.
- `packages/adapter-ax/test/bridge.test.ts`: the window script's answer as osascript prints it, with its newline, is
  still `no-window` (and "has no window"), and an ambiguous name keeps its pids.

### Proof in a guest

On a fresh macOS 27 copy, after the owner grants Accessibility and Screen Recording:

- Press "Try it". Both prompts appear while Set up is on screen, and the frames are kept.
- Before Set up is done, an agent's handover request gets the wait sentence and no prompt opens.

## 4. The copy note and Stop in the packaged suite (test side)

### What was seen

The 0.2.4 gate's packaged suite failed 3 of 63, every run from `out/`:

- the exploration test's words:path and broken-word findings, all 16 of them from the note
  (`uat-024/gate/see-alone-024.{log,json}`);
- CA-X05's no-`/Users/` check (test at line 2582);
- stop-chip overlaps on every later screen. `shell.spec.ts:2244` pressed Stop and left the pointer there, so its
  hover words drew over each screen after it.

### 0.2.5

- The note itself does not change: it names both copies' paths, because that is what a person needs to tell them
  apart (YB-07).
- `apps/desktop/test/see/measure.mjs` exempts `#copy-warning` (`WORDS_EXEMPT`):
  - its strings are not collected for the words checks, and a sentence around it reads it as " … ";
  - its runs are not checked for broken words.
  - Geometry (overlap, clipping, target size) still applies to the note.
- `shell.spec.ts`'s `beforeAll` presses `#copy-warning-ok` once the shell is up, if the note shows within 10 s. A
  person reads the note once and presses OK. CA-X05's check is then of the screen without it.
- After the CA-U03 test's Stop and Resume presses, the pointer moves to `#crumb-section`, a heading with no hover
  words, so no later screen is drawn under a tooltip.

### Tests

- `apps/desktop/test/measure-exempt.test.ts`, in headless Chromium: a page with the note's markup (two paths and a
  narrow box that breaks them) gives no words or broken-word finding. The same paragraph outside `#copy-warning`
  gives both.
- The packaged suite runs in a macOS guest (triage-2's `verify/guest-e2e/e2e.sh` way), never on this Mac's display.

## Version

0.2.5, lockstep PATCH (memory `yam-minor-version-per-delivered-build`). Built on `claude/yam-023` at f3a46919
(0.2.4).
