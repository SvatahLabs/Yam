# Changelog

Yam is a monorepo of packages that release together, so this file is the
whole workspace's changelog and every package version below is the same number.
It follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed

- **A click with its screenshot takes about a quarter less time on Linux (X11).** After a click, a key or a drag, Yam
  looks at the screen twice, a tenth of a second apart, to see whether it has stopped changing. Each look sent every
  pixel of the screen from the helper; now the helper compares the same sample of the screen itself and sends a short
  sum. On a virtual 1920×1080 display a click with its screenshot took 241 ms instead of 337 (three runs each, 12 clicks
  a run, medians). What counts as a still screen is unchanged, and the screenshot itself is taken, checked and masked as
  before. On a desktop with a compositor, Yam's mark now stays on the screen during a look; each one used to hide it for
  a moment.

### Fixed

- **Yam is in macOS's Screen Recording list when Set up opens it.** macOS lists an application there only once it has
  asked for the permission, and "Open the setting" opened the list without asking, so Yam had to be added by hand with
  the + button. It now asks first.
- **The app carries the versions of other people's packages that Yam was tested with.** Building the app took the newest
  version npm had of each package, not the one in the lockfile: 93 of the 312 in the app's command line and 74 of the
  196 in its MCP server differed, Playwright among them (1.66.1 for 1.62.1). One build failed on a version published 90
  seconds earlier. The app is now built from the lockfile, and a build stops when a package in it is not the lockfile's.
  The app's Playwright changes with this, so the app may ask you once to install its browser again.

## [0.2.17] — 2027-01-01

### Added

- **Live view: an agent can watch an application for a few seconds, on macOS.** `surface_live_clip` gives a model that
  reads images up to twelve pictures over at most ten seconds, of the applications you allow and nothing else. It is
  off until you turn on Live view in Access, and a handover never gives it: you are asked for the new permission,
  `screen.live`, on its own, and that question offers no handover. A sign stays on the screen while an agent watches,
  and the clip ends with no pictures if the sign goes or is covered. A lasting permission gives thirty clips, then you
  are asked again. The part that takes the pictures, `yam-capture`, starts only for Yam.app. When Yam is closed and
  opened again while an agent has a session, the agent is told to close it and connect again, and Yam then takes over
  the background service that its closed copy left. Clips of two agents at the same moment are taken one after the
  other. Tried in macOS 15, 26 and 27 guests; not yet on a real display.

### Fixed

- **`yam eval self` keeps its result when it cannot tidy up.** It deleted the temporary profile of the app it had
  tested while the app's broker was still closing, and an error there ended the command before it wrote its report. It
  now waits for them to end and tries the delete again; a folder it still cannot delete is named on stderr, and the
  report is written. The nightly self-parity check says "disagreed" only when the report names a disagreement; when
  the command itself failed, it says that.

## [0.2.16] — 2026-12-31

### Security

- **Yam's signing key on a Mac is kept in a keychain of its own, which stays locked.** `install-yam-macos.sh` signs
  Yam on your Mac with a certificate it makes, "Yam Local Signing", and macOS records Yam's permissions against it.
  Until now its key was in your login keychain with a standing permission for `codesign`, so any program running as
  you could sign a program of its own as Yam, without a question, and macOS answered it as Yam: measured on macOS
  27.2.1, such a program got a picture of the screen. The key is now in
  `~/Library/Keychains/yam-signing.keychain-db`. You choose a passphrase for it at the first install, and each
  update asks for it once, in Terminal; macOS's own `security` tool asks, and the script never sees it. The keychain
  is unlocked only while the app is signed and checked, and locks itself when the Mac sleeps and after five minutes.
  **The first install of this version asks for Accessibility and Screen Recording once more**: the old key cannot be
  moved, so Yam is signed with a new one, the old one is deleted from your login keychain, and what macOS recorded
  for Yam is reset. Later updates keep the permissions. What it does not cover: for the minute an install signs, the
  keychain is unlocked for your whole login session, and a program already running there could sign too; and a
  passphrase typed into a prompt you did not start gives the key away. Measured on macOS 27.2.1 with the script's
  own functions; the trust step and the change of permissions were not measured there.

### Added

- **`@svatah/yam-adapter-display` can be used on macOS by a program other than Yam.** `MacDriver` and `macReadiness`
  take a launcher (`spawn`), a rule for which program should hold macOS's permissions (`holder`), and the name their
  sentences say (`product`, which `createDisplaySurface` takes too). Left out, each is what it was: only the Yam app is
  the right holder, and the words do not change. The package's README says what such a program has to do itself.

### Changed

- **Whole-screen computer use on macOS is about twice as fast.** In a macOS 27 guest (1280×800 at 2×, ten runs each,
  medians, the display adapter alone without the permission checks): a screenshot 917 ms, was 1997; a click, the wait
  for the screen to settle and a screenshot 1818 ms, was 3330; twenty characters typed and a screenshot 1776 ms, was
  3775. The pictures of one frame are taken up to four at a time, and decoding and compressing them takes less time.
  What is masked is unchanged. Not measured on a real display. A screenshot's PNG file is compressed less, so it can
  be larger.
- **A zoomed screenshot on macOS takes no picture of a window outside the zoom**, nor a screenshot of one display of a
  window on another. The windows it shows are masked as before. With everything allowed and
  about 20 windows open, a zoom took 545 ms instead of 800 in a macOS 27 guest; a whole screenshot of one display takes
  as long as before.
- **On macOS, Yam's helper reads for itself where each window it may show paints**, instead of starting `screencapture`
  for each. Only the window's transparency leaves the helper, and no file is written for it. What it cannot be sure of,
  such as the menu bar, which macOS answers empty this way, is still taken by `screencapture`, and so is a large overlay
  that must stay hidden. With everything allowed and about 24 windows open, a whole screenshot took 496 ms instead of 892
  in a macOS 27 guest, and a zoom 352 instead of 881, the change above included. With one application allowed there was
  little to save.

### Fixed

- **Yam's app hears its service after a quiet spell.** After five minutes in which nothing happened, the app lost the
  connection that tells it what agents do, and did not connect again until Yam was opened again: no notification of a
  request, no mark on the screen while an agent uses it, and a tray icon that said what it last heard. About fifteen
  minutes after the last use, agents could not use Yam at all: every call ended with "Yam did not start its background
  service within 15 s" until somebody opened Yam's window. The service now sends a sign of life every twenty seconds,
  and the app connects again whenever the connection ends.
- **An action on a Mac application is done in the window that was read.** `surface_act` could press a control in
  another open window of the same application, a panel for example, when both had something at the same place. It now
  acts in the window that was read, and refuses when what is there is not what was read. An action takes about 60 ms
  longer for it.

## [0.2.15] — 2026-12-27

0.2.15 closes one way for another program on a Mac to use the Screen Recording you gave Yam. It also carries the
fixes made since 0.2.14, among them a `yam surface doctor` that no longer fails on a computer with no screen.

### Security

- **The Node.js inside Yam.app starts only for Yam.app.** Yam.app carries a Node.js that runs its service. It is
  signed as part of Yam, and any program running as you could start it so that macOS answered its Screen Recording
  requests as Yam: a script given to it could capture your screen with no decision of Yam's. That file is now signed
  with a launch constraint, and macOS stops it at launch unless Yam.app itself is responsible for it. Both signing
  routes add it: the build, under a local identity or a Developer ID, and `install-yam-macos.sh` on your Mac, which
  stops the install if the signed file shows no constraint. `docs/project/signing.md` says how to check it by hand.
  Measured by hand on macOS 27 under a local identity before it was built in. What it does not cover: macOS 13, where
  `codesign` has no such option and the script says so; an ad-hoc build, unless it is made with
  `YAM_ADHOC_NODE_CONSTRAINT=1`; and a program that can use the "Yam Local Signing" key, which is a separate, open
  item.
- **The installed Yam.app on a Mac takes nothing it starts from its environment.** Yam.app read three environment
  variables that choose what it starts: `YAM_CLI`, `YAM_NODE` and `YAM_MCP_TEST_COMMAND`. A program running as you
  could set one for your login session and have Yam opened, and Yam.app then started that program itself, so macOS
  answered for it as Yam. Measured on macOS 27 with both permissions on: the named program took a picture of the
  screen. The packaged macOS app now drops the three before it reads anything. Yam's own test build, which has a
  bundle id of its own and none of Yam's permissions, and a development run still read them; so do the Linux and
  Windows builds. `yam` in a terminal still reads `YAM_NODE`. What it does not cover: a copy of Yam.app whose own
  files were changed.

### Changed

- **A terminal and an agent run Yam on a second Node.js, outside the app.** A macOS app carries a second copy of the
  same Node.js, compressed, and unpacks it to `~/Library/Application Support/Yam/runtime/node`. It keeps Node.js's own
  signature, so macOS does not take it for Yam. The `yam` command in `~/.local/bin` runs on it, and says to open Yam
  once when it is missing. Yam.app itself starts nothing from that folder.
- **Claude Code is registered with a script of Yam's**, `~/Library/Application Support/Yam/bin/yam-mcp`, at a path
  that does not change, instead of the Node.js inside Yam.app. Connect Claude Code, `yam setup claude-code` and the
  configuration the agent panel copies all name it. Linux is unchanged.
- **After an update, nothing is left naming the app's own Node.js.** `install-yam-macos.sh` ends by running
  `yam setup refresh`, and the installed Yam runs it each time it starts. A `yam` command or a Claude Code entry from
  before 0.2.15 that is not moved across fails with `Killed: 9`: open the updated Yam once.
- `yam surface doctor` on a Mac reports both Node.js copies, and no longer starts the app's own to ask its version.

### Fixed

- **A screenshot on macOS no longer fails because of macOS's own capture indicator.** On macOS 27.2.1 every
  screenshot could end with "The windows on the screen kept changing while the screenshot was taken (4 tries)". The
  capture itself made macOS show its indicator at the top-right corner of the menu bar, as two small windows of
  WindowServer's with new ids each time, and Yam counted them as windows that changed. Yam now leaves that indicator,
  and nothing else, out of the comparison: its owner must be WindowServer by the kernel's word, and it must be small,
  above the applications and at a display's top-right corner. Any other window that appears, goes or moves during a
  capture still stops the screenshot. Seen in one macOS 27.2.1 guest; the same guest took screenshots earlier that
  day, which is not explained.
- A Yam broker that outlived its app no longer starts the app's own Node.js when it measures the macOS permissions.
  macOS refused each start, four times a measurement, and left a crash report for each.
- **`yam surface doctor` no longer fails on a computer with no screen.** In 0.2.14 a bare `yam surface doctor`
  marked "The screen", "Mouse, keys" and "App windows" as failed when `DISPLAY` was not set, and exited 1 on every
  server and CI runner. Those three rows are now warnings there and the doctor exits 0.
  `yam surface doctor --adapter display` still exits 1 and says why.
- **On Linux (X11), a window with a shape of its own could be read as a plain rectangle**, so a screenshot showed
  what lay under the window's hole. The helper read the window's shape flag after it had freed the X server's
  answer; about one start of the helper in 256 was affected.
- **The screen helper is no longer stopped while it is still starting.** Its watchdog stopped a helper that had not
  answered in 2 seconds, which a busy computer can take, most of all on Windows. A start now has 30 seconds. While
  the helper starts, a list of targets waits 5 seconds for the screen and then says the helper is still starting,
  instead of failing after 10.
- On Linux, the accessibility bus is no longer reported missing when `gdbus` ended before its answer was read.

### Added

- **`yam setup refresh`**: unpacks the second Node.js, rewrites `~/.local/bin/yam` only when Yam wrote it, and
  registers Claude Code again only when its `yam` server names this app's own Node.js. `--json` for a program.

## [0.2.14] — 2026-12-09

Yam 0.2.14 is the first release on GitHub since 0.2.0, and Yam is now in **Beta**. This part sums up what changed from
0.2.0 to 0.2.14; each version's own section below has the details. 0.2.13 was not published: GitHub's CI, which had not
run since September, failed on it. 0.2.14 is 0.2.13 with what that took.

### Since 0.2.0, in short

**Computer control.** An agent can now see your screen, move the pointer and type, on macOS and on Ubuntu (GNOME on
Xorg), through Yam's MCP server (`yam mcp --profile computer`). Yam decides every one of those acts, not the agent:

- **One policy for agents and the command line.** You are asked before any agent, or any program running `yam` in a
  shell, uses System Settings or a password manager, or joins your own browser: in the agent's own app (Claude Code's
  prompt, for one) or in Yam's window. Everything else is left to the agent's own approvals, and Yam records it and
  shows it in Access. Without a handover an MCP agent is asked as before; one answer hands over the whole task until
  the agent disconnects. A program on the command line is named by the program it runs under ("Codex (command
  line)").
- **Refusing is rare, and yours to change.** Cloud metadata addresses, pages that are not web pages and browsers on
  other computers are never allowed by default; you can switch each off, and add your own, under **Never allowed** in
  Access or with `yam access never`. Your switches and Stop still hold during a handover.
- **One action stops every agent**: Control-Option-Shift-Escape on macOS, Ctrl+Alt+Shift+Esc on Linux, Stop every
  agent in the menu bar or in Yam, or `yam stop`. A stop works even when Yam's service is gone, and lasts until you
  let agents act again.
- **You can see it.** While an agent holds a handover, the menu bar names it and the screen says how to stop it.
  Access lists each application, website and program every agent and command-line program first used. What happened
  is written to an audit only you can read, which outlives the broker.
- **An agent cannot give itself access**: no tool allows, denies, stops or resumes anything, and nothing runs while
  nobody can see it.

**The Yam app.**

- **Connect Claude Code** in one click.
- **Set up** walks through the macOS permissions (Accessibility, Screen Recording, Input Monitoring), checks them with
  **Try it**, and installs the `yam` command.
- **Access** shows every agent, request and broker on your account, live.
- The app ships its own Node.js, so nothing else needs installing.

**Installing from GitHub.**

- **Mac**: one Terminal command, `curl -fsSL https://github.com/SvatahLabs/Yam/releases/latest/download/install-yam-macos.sh | bash`.
  Yam has no Apple Developer ID, so `install-yam-macos.sh` installs the app and self-signs it. It checks the zip
  against `SHA256SUMS` and signs it with "Yam Local Signing", a certificate it makes once in your login keychain. It
  then installs it in /Applications. Run it again to update: macOS keeps Yam's permissions.
- **Ubuntu**: a `.deb` for amd64 and one for arm64.
- **Windows comes later**: it has not been run on a real Windows computer yet.

**Not there yet.** Windows; a notarized Mac app (no Developer ID); in the app, flows whose stories need inputs, which
run from the command line.

### Changed

- The desktop healing case `app.heal.moved-panel` measures Record's "Bind targets of …" button, and the app's
  accessibility variant 2 (`YAM_A11Y_VARIANT=2`, used only by the desktop conformance gate) moves Record's ways in
  ("Record a new flow", "Bind targets of …") into the session panel's head. It moved the gateway chooser, which Record
  no longer draws while a session runs, so the case had nothing to record. A person never sees a variant.
- `@svatah/yam-conformance`'s desktop cases follow the app: names are compared without the break marks long file
  names carry, the record view is reached through Flows' Bind targets, and the command palette is closed by its own
  row rather than with Escape.
- Requirements scenario 4 is "Talked into the settings": under `*`, a terminal is taken without a question and the
  settings are asked about (the 0.2.13 ask set).

### Fixed

- CI runs green again on Ubuntu 26.04, macOS and Windows: tests that assumed macOS, X11 or POSIX paths, a stand-in
  program Ubuntu 26.04's coreutils refused, layout timeouts on loaded runners, the Yam-on-Yam eval making the grants a
  person makes since agents need one to drive Yam itself, and the Java build retrying Maven Central's rate limit.
- **Windows: agents can introduce themselves to Yam's broker.** The broker reads its process table with Windows
  PowerShell, and from the broker PowerShell's search of its module folders for a command never ended, so the table
  read as empty and every MCP agent's introduction, and the app's own, was refused "The process you named has gone"
  after 20 seconds. Each of the table's questions now turns that search off and imports Windows PowerShell's own
  modules from its own folder, so no module from any other folder is loaded. The broker also sets `PSModulePath`
  itself, as it sets `Path`, to Windows PowerShell's own modules rather than passing the caller's on, matches Windows'
  variable names whatever their case (`WINDIR` and `PROGRAMFILES` are kept as `windir` and `ProgramFiles` were), and
  keeps the rest of Windows' own description of the machine and the account (`SystemDrive`, `COMPUTERNAME`,
  `USERNAME` and the like). The table's query also asked every process for its start time, and the System Idle
  Process has none, which made PowerShell exit 1; a process with no start time now gives an empty one. Each query's
  input is closed as it starts (`@svatah/yam-surface-control`).
- **A page's first screenshot is taken even before it has drawn.** Chromium answers "Unable to capture screenshot"
  when a page has drawn no frame yet, as just after it opens, and a screenshot then failed. It is now asked again,
  twice at most, a quarter of a second apart; any other error is reported as it was (`@svatah/yam-adapter-playwright`).
- **Windows: a slow first answer no longer refuses an agent, and reading a window opens no console.** The process
  table had 10 s while the console read asked beside it had 20 s; on a busy machine a cold PowerShell answered the
  table late, and the broker refused an agent that was there. The table now has the same 20 s, which makes no
  introduction longer (`@svatah/yam-surface-control`). The UI Automation bridge started PowerShell without hiding
  its window, so from the broker each read opened a console window, and one drawn over the app took a click meant
  for it (`@svatah/yam-adapter-uia`).
- **Session's list of what you can connect to has a name.** Windows reads it as a list box, and it had no accessible
  name, so a screen reader announced an unnamed list and the desktop conformance suite failed it; its heading,
  "What you can connect to here", now names it (`@svatah/yam-desktop`).
- **Linux: buttons are buttons on newer AT-SPI.** at-spi2-core as Ubuntu 26.04 ships it names the push-button role
  `button` (and `status bar`), which the role table did not know, so every button read as `generic` there and the
  healer could not tell a renamed button from a breadcrumb that still said its old name (`@svatah/yam-surface`).

## [0.2.13] — 2026-12-08 (not published)

0.2.13 makes one access policy for MCP agents and programs that run `yam` on the command line
(docs/spec/computer-control/release-0.2.13.md). The summary since 0.2.0 is under 0.2.14.

### Changed

- **One access policy for MCP agents and the command line** (the owner, 2026-12-08: "ask user for System
  Settings/Passwords or anything which should user approved. Rest could be resolved by the harness/approval system").
  What Yam asks about by itself is now **System Settings and password managers** (and Notification Center, by name),
  for an MCP agent under a handover and a command-line program alike. Terminals, code editors, browsers and the OS shell
  are covered by `*` and a handover, and each one used is shown in Access.
- **A command-line program is named and asked.** Every `yam` command used to be its own "An unnamed program · command
  line · pid N", allowed System Settings by default and refused computer control. It is now named by the program it runs
  under ("Codex (command line)", "Terminal (command line)"), one caller for all the commands of that program's run. It
  is asked about the ask set and the person's own browser, and waits up to 60 seconds for the answer in Yam
  (`--wait <seconds>`, `--no-wait`); unanswered, it exits 22 with `do-not-retry` and the request stays in Yam.
- **Joining your own browser is asked about**, for agents and programs alike, unless the caller started that browser.
- **Watching another agent's session** (`session.observe`) is asked about for an MCP agent instead of refused.
- **Words**: the Hand over button, the handover's question in the agent's app, the agent guide, the README and the
  computer-use pages say the narrower ask set.

### Added

- **Never allowed**, on Access and as `yam access never`: cloud metadata and link-local addresses, non-web page schemes
  and browsers on other machines by default, each of which the person can switch off (what it refused is then asked
  about), and the person's own applications, websites and programs, refused for every agent and program.
- **Programs on the command line**, under Agents on Access, in `yam access status` and in the status's JSON: each run,
  with Stop for that run and Deny for its program.
- **Recent** lists each application an agent or a command-line program first used (`access.app-used`), each program it
  started (`access.program-started`) and each website a command-line program reached, once a run.

## [0.2.12] — 2026-12-08

0.2.12 changes only the documentation: it now leads with computer use, and has pages written for the agent as well as
the person. Its summary of everything since 0.2.0 moved to 0.2.13, the first release on GitHub since 0.2.0.

### Changed

- **The documentation leads with computer use.** The README's first screen says what Yam is for now, "let your agent
  use your computer, and stay in charge": how Yam keeps you in charge, in four lines, then the two steps to start
  (install the app, Connect Claude Code). Driving and replaying a browser, an app, an API or a terminal follows, as
  before.
- **The docs index is organised by reader**: for people (computer use first), for agents, then surfaces, flows and
  replay, concepts, reference and the project.
- **Computer use in short pages**, in the order you meet them: How Yam keeps you in charge, Install the Yam app,
  Connect your agent, What you'll be asked (in order, from macOS's questions to Claude Code's prompt), Watching and
  stopping, What's refused and why, Troubleshooting (`docs/computer-use/`). The long getting-started page is now their
  entry, and its "Install the Yam app" link still works.
- **No specification ids in the user pages.** Requirement, design and finding ids (`REQ-…`, `LLD §…`, `W5-…`) are gone
  from `docs/` outside the specification, including the generated reference, and a check keeps them out.

### Added

- **The Agent guide** (`docs/agents/guide.md`): what an agent does before and while it uses Yam: the profiles and their
  tools, asking once with `access_request` and `handover: true`, every `next` and error code and what to do with it,
  the stop, and what never to do. It is checked against the code, and Yam MCP's instructions now point to it.
- **The MCP tool reference, by profile** (`docs/reference/generated/mcp-tools.md`), generated from the server's own tool
  list.
- **`llms.txt` and `llms-full.txt`** at the repository root, generated from the docs: an index, and the Agent guide, the
  tool reference and the computer-use pages in one file. `pnpm docs:check` keeps them current.

## [0.2.11] — 2026-12-07

0.2.11 was not published on its own: what changed since 0.2.0 is summed up under 0.2.12.

### Added

- **A `.deb` for arm64 Linux** (Ubuntu on Apple silicon, or an ARM server), built natively on GitHub's arm64 runner,
  beside the amd64 one. `SHA256SUMS` covers both, and the install words pick the right one with
  `sudo apt install ./yam_*_$(dpkg --print-architecture).deb`.
- **Release notes on the release page**, from this file: `scripts/release-notes.mjs` prints the version's section and
  how to install. The release job refuses a tag that is not the version, or a version with no section here
  (`docs/spec/computer-control/release-0.2.11.md`).
- **A tag makes a draft release.** One job attaches the installers, `SHA256SUMS`, the eval reports and the npm
  tarballs, after all of them are built, so a failed job leaves no half-filled public release. The release goes public
  when a maintainer checks the draft and publishes it.

### Fixed

- **The packaged app's Record-in-Do cases run against the suites' own build.** `record-in-do.spec.ts` looked only for
  the product build in `apps/desktop/out`, so with Yam Test packaged in `out-test`, as the suites expect, its three
  cases were skipped without saying why. Both Playwright suites now look in the same place, `out-test` first.
- **`install-yam-macos.sh` says what to do when macOS will not let codesign use the key.** Run over ssh, or anywhere
  macOS cannot ask, codesign fails with `errSecInternalComponent` and nothing is asked; the script told the person to
  choose Always Allow. It now says to run it in Terminal on the Mac itself, with the login keychain unlocked.

## [0.2.10] — 2026-12-07

From the check of Yam's prompt in the real Claude Code on a Mac (finding F1)
(`docs/spec/computer-control/release-0.2.10.md`).

### Fixed

- **A declined prompt is no longer recorded as the person's no.** Claude Code in auto mode sometimes declined Yam's
  prompt by itself, in under 80 ms, without showing it; Yam took that as the person's Deny, wrote it to the audit and
  told the agent not to ask again. Now only the prompt's own *Deny* is a no. A decline, like a cancel, answers
  nothing: the call returns at once with nothing done, and the request waits in Yam's window for the person.
- **The unanswered wording no longer says the person closed the prompt**, since Yam cannot tell who did: "The prompt
  in <agent> closed without an answer.", and for the person, "My request's prompt closed without an answer, so
  nothing was done."

## [0.2.9] — 2026-12-07

Installing a GitHub release, without an Apple Developer ID
(`docs/spec/computer-control/release-0.2.9.md`).

### Added

- **One Terminal command installs Yam on a Mac from a release.**
  `curl -fsSL https://github.com/SvatahLabs/Yam/releases/latest/download/install-yam-macos.sh | bash` downloads the
  app for the Mac's chip, checks it against the release's `SHA256SUMS`, signs it with "Yam Local Signing", a
  certificate it makes once in the login keychain (macOS asks for the password to trust it), removes the download's
  quarantine mark and installs it in /Applications, with the Yam that was there moved to the Trash. Running it again
  for a newer release signs with the same certificate, so macOS keeps Yam's Accessibility and Screen Recording
  permissions. A zip downloaded by a browser works too, checked against the `SHA256SUMS` beside it.

### Changed

- **What a release ships.** The macOS app zips (Apple silicon and Intel), the install script, the Ubuntu `.deb` and
  `SHA256SUMS` over them. The DMG and the Windows installer are built but not attached: the DMG of an app with no
  Developer ID is one Gatekeeper refuses, and Windows comes later, once it has been run on a real Windows computer.

## [0.2.8] — 2026-11-28

Ctrl+Q on Linux, from the 0.2.7 Ubuntu guest, before the owner's sitting
(`docs/spec/computer-control/release-0.2.8.md`).

### Fixed

- **Ctrl+Q quits Yam on Linux.** In Yam's window on Ubuntu, Ctrl+Q did nothing: the installed app has no menu bar
  there, and the menu bar was what answered Ctrl+Q. Yam's windows now answer it themselves, and quit Yam completely,
  as the tray's Quit Yam does: computer control stops, and the next open starts clean. Windows keeps Alt+F4, and macOS
  keeps Cmd+Q.

## [0.2.7] — 2026-11-27

The stop keys after Yam takes over a running broker (N10), from the 0.2.6 Mac guest, before the owner's sitting
(`docs/spec/computer-control/release-0.2.7.md`).

### Fixed

- **Access says the stop keys again after a reopen.** After macOS's Quit & Reopen, or a quit and open while
  computer control kept running, Access → You said Stop every agent works "with Stop every agent at the top of Access,
  or Stop on the chip while an agent works; this window has no key for it". The keys still stopped every agent; only
  the words were wrong. Yam told its keys only to the computer control it found as it opened, which then made way for
  a new one. Yam now tells the new one too, so You says "with Control-Option-Shift-Escape, from anywhere".

## [0.2.6] — 2026-11-27

Six fixes to Set up, from the 0.2.5 Mac and Ubuntu guests, before the owner's sitting
(`docs/spec/computer-control/release-0.2.6.md`).

### Changed

- **Try it asks one question at a time.** It now reaches System Events first, then takes the picture, so macOS's two
  questions come one after the other instead of stacked. The note says which comes first. It waits for the answer
  to the first: if System Events does not answer, or is refused, Try it says it could not reach System Events and
  takes no picture. It says so in plain words: that macOS's question was not answered in time, or was answered
  Don't Allow and where to switch it on, then to press Try it again. The line above it names "Try it again" too.
- **Set up says it is done once, and only when it is.** On a Mac, until Try it has worked, Set up says "One step is
  left: press Try it, below." After it works, one line says "Set up is done: nothing else is in the way of an agent
  using this computer." Yam remembers that Try it worked across a restart, and forgets it if a permission goes missing
  again.
- **Back to Set up after macOS's Quit & Reopen.** Granting Screen Recording makes macOS quit and reopen Yam. While Set
  up is not finished, Yam now opens on Access with Set up in view, not on Session. Set up looks at computer control
  again every two seconds until Yam runs it, so it no longer says "not running yet" after Yam has taken it over.

### Fixed

- **"Install the yam command" is a button**, like "Connect Claude Code" beside it. It was drawn as plain text.
- **Set up names macOS only on a Mac (N6).** On Linux it said "the macOS permissions it needs are Yam's"; it now says
  "Computer control runs inside Yam."
- **Recent says who moved computer control.** When a reopened Yam takes computer control over as it opens, Recent
  says "Yam took over computer control as it opened". It used to say "You moved this copy of Yam under the app", for
  something nobody pressed. Your own press reads "You moved computer control into the Yam app".

## [0.2.5] — 2026-11-27

The owner's four decisions of 2026-11-27 on the 0.2.3 guest rerun's findings
(`docs/spec/computer-control/release-0.2.5.md`).

### Added

- **Set up installs the `yam` command (N7).** Access → Set up has "Install the yam command" beside "Connect Claude
  Code". It puts `yam` in `~/.local/bin`, running the command line that comes with this Yam, and adds that folder to
  your login shell's PATH once if a new terminal would not find it. A `yam` you installed with npm is named and left
  alone. On Linux, the `.deb`'s `/usr/bin/yam` is now the command line; run alone on a desktop, it opens Yam, and the
  menu icon still opens the app.
- **Set up's "Try it" (YB-63, N3).** On a Mac, once Accessibility and Screen Recording are granted, Set up's last
  step takes one picture of the screen and reaches System Events. macOS asks its two first-use questions then ("let
  Yam see the screen directly", "control System Events"), not in the middle of an agent's task.

### Changed

- **Each web host an agent reaches shows in Recent and the log (YB-60).** An agent's web requests are still not
  asked about under a handover or the default catalogue, but the first time an agent reaches a host, Access's Recent,
  `yam access watch` and the audit say so: "Claude Code reached example.com on the web: allowed, under your handover."
  A request to another host on the same session is shown too; before, it was not decided at all.
- **A handover waits for Set up on a Mac (N2).** While Accessibility or Screen Recording is still missing for the Yam
  that runs computer control, an agent's handover request is not asked. The agent is told to wait, in words it
  repeats to you: granting Screen Recording makes macOS quit and reopen Yam, which would end the handover. Asks for
  named permissions are asked as before.

### Fixed

- **The packaged suite (test side).** Its words checks read the copy note for geometry only, since the note names both
  copies' paths on purpose; it presses the note's OK as a person does once; and it moves the pointer off Stop, whose
  hover words drew over every later screen.
- **An application with no window, on a Mac.** A connect to an application that runs with no window open, such as
  Finder on a fresh desktop, was refused with "The accessibility call failed: no-window ." The bridge kept the newline
  osascript prints after its answer. The connect now opens, with an empty tree that says the application has no
  window, as intended. Set up's "Try it" failed on this.
- **Set up's "Try it" keeps its answer.** The permission re-check that runs when Yam comes to the front, as each macOS
  prompt closes, erased what "Try it" said and left the button disabled. Its note now says to choose Allow for both
  prompts, as macOS 27's buttons say.

## [0.2.4] — 2026-11-27

One fix from the 0.2.3 guest rerun, made before the owner's sitting
(`docs/spec/computer-control/release-0.2.4.md`). N2–N8 from that rerun are still open.

### Fixed

- **Set up's "Open the setting" opens the setting while your hand pauses agents (N1).** On macOS 27, once Yam held
  Accessibility and an agent's session was open, pressing Screen Recording's "Open the setting" in Access → Set up
  did nothing: no status line, no Recent line, no audit entry. Your press paused agents, and Access drew its "Paused
  while you use the keyboard or mouse" line above Set up. The button moved down before you let go, so the click
  reached nothing. The line is now the last thing on the Access screen, so it moves nothing you might press. The
  OS permissions table's buttons had the same defect and are fixed with it.

## [0.2.3] — 2026-11-27

The eight findings that blocked certifying 0.2.2 in the owner's guest UAT, and one found while fixing them
(`docs/spec/computer-control/release-0.2.3.md`). Still the owner's to decide: YB-60 (an agent's outbound `http`
GET is allowed without an ask), whether YB-62 blocks the Mac, and YB-63 (macOS 27's first-use prompts).

### Security

- **No run of ordinary typing gives an agent access (YB-57).** In the cockpit (`yam ui`) and `yam access watch`,
  a single letter answered a request. A person typing `q` and then "yam access watch" over a high-risk request
  allowed it "until it disconnects" with the `t` of "watch". Now an answer that gives access (`o`, `t`, `A`, `h`,
  and `N` for no for good) opens a line saying what it allows and to whom. Only Return, at least half a second
  later, sends it, and any other key cancels it. `q` quits the cockpit's request box and never answers. `n` (no,
  this once) stays one key.
- **Answers follow the agent that asked (YB-51).** A request made while Yam was closed was filed under an id that
  no connection had any more. The person's Allow went to that phantom agent, the real agent was asked again, and
  the "until it disconnects" grant never ended. A request now remembers the MCP server process that asked it, and
  goes back to it when it introduces itself again. An answer given while nobody is connected is kept until the
  request expires, never granted to nobody, so no grant outlives its agent.
- **"Start …" is asked only when Yam will start the program (YB-52).** An AT-SPI connect to an application that is
  already on screen no longer asks to start it. The variables that would make an allowed program run another one
  are refused in `launch.env` for every adapter, not only `process`.

### Fixed

- **On the Mac, the agent's clicks and keys reach an ordinary app (YB-62).** Every `computer_*` click, pointer move
  or key over TextEdit was refused "Yam cannot tell which window is at that point" or "…which window has the
  keyboard", with every permission given. The display helper declared one name twice, so Accessibility was
  asked through nothing. This affected every macOS, not only 27. When Accessibility cannot say, the point now
  goes by the window server's list and the keys to the frontmost ordinary window's app. Such a refusal is now
  `CHECK_FAILED`, retryable, not `PERMISSION_REQUIRED`, and carries macOS's codes.
- **A closed Yam opens itself on Linux when an agent connects (YB-50).** The agent was told "Nobody is at Yam to
  approve this" and Yam stayed closed. The client now finds the installed app (`/usr/lib/yam/Yam`) and opens it in
  the person's desktop session (`systemd-run --user`, or detached), then waits for it, as on macOS.
- **An agent can start a program with windows on Linux (YB-52).** `surface_connect` with `adapter: "atspi"`,
  `app` and `launch.path` starts the program in the person's session, waits for its window and stops it when the
  session closes. Without `launch`, a program that is not running fails with "… is not running" instead of a
  session on nothing.
- **Under a handover the Ubuntu desktop shows in the agent's screenshot (YB-54).** GNOME's desktop window is drawn
  translucent, so the whole frame was masked "not shared". It now counts as opaque over the wallpaper, and is
  still shown only when the person's grant covers it.
- **Hand over on the Session card hands over in one step (YB-53).** It asked "For how long", and the answer said
  "Choose a request to allow first." A prompt's answer now keeps everything the press gave it.
- **An answer given after the call stopped waiting is kept (YB-56).** A person who took more than 25 s was asked
  again, because the agent's retry was a new request. A late answer is now used by that agent's next call that it
  covers, once, until the request expires. A late no is kept too. The agent is told to call again.
- **The Accessibility check no longer crashes `osascript` on macOS 27 (YB-36).** It crashed about every 40 s.

## [0.2.2] — 2026-11-26

From the owner's decisions of 2026-11-26 (`docs/spec/computer-control/release-0.2.2.md`). (d) the menu bar,
(h) terminals in the harness and (i) the 500-character limit are unchanged, as decided. (f) waits on Apple
enrolment.

### Security

- **Under a handover, GNOME's desktop is the shell's (YB-35, option A).** On Ubuntu 24.04 GNOME (X11) every
  screenshot under a handover was masked whole. The desktop is the Desktop Icons extension's full-screen window,
  a `gjs` process the handover's shell names did not cover. It is now known by the script it runs
  (`…/gnome-shell/extensions/ding@rastersoft.com/app/ding.js`), never by `gjs` itself, and is counted as the
  operating system's shell: seen, clicked and dropped onto under a handover, and asked about as "the desktop"
  without one. Another `gjs` script is still asked about.
- **Keys sent while GNOME's overview is open are the shell's (YB-35, option A).** With the overview open, the
  keyboard belongs to GNOME Shell, but keys were judged into the window behind it, a terminal included. The
  driver reads `OverviewActive` from the Shell's D-Bus. While it is open, keys count as the shell's, which a
  handover covers. If the Shell does not answer, keys are judged as before.

### Fixed

- **Stop every agent works on the first click, even with Yam in the background ((g)).** On macOS the first
  click on Yam's window only brought it forward, so Stop took two clicks. The main window now takes the first
  click. That click acts only on Stop every agent, in the access chip and the bar. Anywhere else it is
  swallowed whole, as macOS did before, so it answers, chooses or focuses nothing. Windows and Linux are
  unchanged.
- **A flow whose stories need inputs says it runs from the command line ((j), YB-24 option C).** Yam's window
  cannot give a story's inputs yet. On such a flow, Run, Bind targets and Run story (for the chosen story) are
  now greyed, and Flows says why under its toolbar, naming the stories, the inputs, and the command to use,
  for example `yam run --flow flows/login.flow --input username=… --input password=…`. A refused run and a
  binding that fails for an input now say the same. They no longer show the service's API words, "Pass it with
  --input", or "Check that the application is running…". `yam run --help` and `yam record --help` list
  `--input`. An inputs form comes later.
- **A build signed with a local identity launches.** A self-signed identity such as "Yam Local Signing" has no
  Team ID. Under the hardened runtime, library validation refused the app's own Electron Framework at launch
  ("different Team IDs"). An identity that is not Developer ID now signs with entitlements that add
  `disable-library-validation`, for the app and its GPU and renderer helpers, and skips @electron/osx-sign's
  identity check, which a certificate trusted for code signing alone does not pass. Developer ID builds keep
  the release's entitlements exactly (`docs/project/signing.md`, "Signing with a local identity").

## [0.2.1] — 2026-11-12

### Security

- **A form for your terminal says why it asks, and what the lasting answer gives (YB-30).** A cmd+space meant
  for Spotlight would have landed in iTerm2, which had the keyboard, and the form did not say so; the owner
  could not tell what was asked and allowed it until the agent disconnected. The form's second line now reads
  "Your terminal has the keyboard, so it would land there and run as commands. A handover does not cover it."
  The lasting answer reads "Allow until it disconnects: it may see, click and type in your terminal (iTerm2)
  without asking". Deny stays first and the default.
- **A key your computer keeps for itself is judged as that alone, per platform (YB-29).** Under a handover,
  cmd+space with a terminal in front was judged as typing into the terminal and raised its form. A single
  system chord is now judged as `input.system` only. Which chords count is the platform's own: cmd+space on
  macOS; Super, Ctrl+Alt+T and Alt+F2 on Linux; Super and Super+R on Windows. Any other chord, cmd+r on a Mac
  included, is judged into the window that has the keyboard, so a terminal there is still asked about.
- **A handover reaches the operating system's shell, and says what it still asks (YB-31).** Under a handover
  the Dock, Spotlight and Notification Center were masked in screenshots, listed with no application, and
  unreachable, so an agent on the screen could not open an application. While a handover lasts they are now
  seen, listed and used like any application; without one nothing changes. The handover's words now say that
  terminals, browsers, password managers, System Settings and programs that run code are still asked about.

- **A form for your terminal names it in its first lines, and defaults to Deny (YB-25).** Under a handover,
  typing into the terminal in front still raised a form whose first lines said "type into a window not shared
  with you". Claude Code shows only a form's first three lines until it is opened, and the terminal note was
  below them. The form now begins "type into your terminal (iTerm2): …". Its next line says that what is typed
  there runs as commands and that a handover does not cover terminals. The third line says how to stop the
  agent. Deny comes first and is the default, and Hand over is not offered. The agent's own request
  (`access_status`) and Yam's record say "your terminal (iTerm2)" too. So an agent now learns that a window it
  may not see is a terminal, and its name. "A window not shared with you" stays for any other window it may not
  see.
- **A form for a terminal says it is one.** When an agent's keys or pointer
  would reach a terminal, or another application a handover never covers,
  the form in the agent's app used to say only "a window not shared with
  you". It now says what kind of application it is, and that every answer
  except Deny lets the agent act there. Every form also says how to stop the
  agent: the stop keys, or Stop every agent in Yam.
- **You can see when an agent is using the computer.** While an agent holds a
  handover, or has sent input in the last ten seconds, Yam's menu-bar item
  (the tray, on Windows and Linux) names the agent. Its first item is **Stop
  every agent**. Yam still does not notify you or come to the front.
- **The stop keys are reported as a stop.** Pressing them while an agent
  typed was first reported to the agent as someone using the keyboard, which
  it could retry. Only its next call said it had been stopped. The first
  reply now says stopped.

- **Hand the computer over to an agent once, and be asked in one place.**
  An agent driving the computer asked for each application and each kind of
  act in turn, and each ask notified Yam and brought its window to the front
  while the same question sat in the agent's own prompt (D1, D2). Now every
  form in the agent's app offers **Hand over: let <agent> use this computer
  until it disconnects** first: it allows the call and grants the agent every
  permission it uses on this computer everywhere until it disconnects (web
  pages and browsers, file uploads, web requests and other sessions included,
  by the owner's answer of 2026-11-10; not a Yam project's own), and keeps your
  switches, your denials, the applications Yam never hands over, Stop, the
  on-screen mark, the wait for your hands and the record (each covered act is
  logged with `handover: true`). It is never *always*. `access_request` takes
  `handover: true`, and the MCP instructions tell an agent to ask that once at
  the start of a task; its form lists everything a handover covers. Yam's
  window offers **Hand over until it disconnects** to a client that cannot
  show a form (`yam access approve <id> --handover`). For an agent whose app
  asks, Yam no longer notifies or comes to the front: its window lists the
  request as being asked in that app's prompt. A hold in the agent's app now
  lasts as long as the request, ten minutes, and when it runs out the agent is
  told the prompt was taken back even with Yam open, where before it was told
  nothing about the prompt (YB-08). Yam steps back on macOS once you answer a
  request whose notification raised it (YB-13). The form now says what else an
  answer allows when a grant comes in a bundle ("Allowing it lets it see,
  click and type in TextEdit."). `access_request` no longer takes `until`,
  which it accepted and dropped: the person chooses how long.

- **`yam access watch` hands the computer over too (D1, D2).** The watch
  offered no handover, so a person who answers in a terminal had to type
  `yam access approve <id> --handover` in another one. It now offers **[h]
  hand over until it disconnects** after allow and no, as Yam's window offers
  it first under More answers, and in the place of **[t]** for a request that
  asks for a handover, whose other allows send nothing. `[h]` sends the
  window's approve with its handover, recorded as given in Yam, and says
  everything it gave. A request asked in the agent's own prompt says so under
  it: "Being asked in claude-code's prompt. You can answer it there, or here."

- **An ask goes to the agent's own app, and its answer counts as yours.**
  The owner, 2026-11-09: "Yam in mcp mode needs to be an extension of the
  harness driving it." When the MCP client can show a form (it declared form
  elicitation, or a bare `elicitation: {}`), a call that needs your permission
  is held, and the client shows a form: what the call would do, the risk, the
  agent's reason, and **Allow once**, **Allow until the agent disconnects** or
  **Deny** with an optional reason. Yam's own window, if open, is asked too,
  and the first answer wins. The call waits up to two minutes
  (`YAM_BROKER_HARNESS_WAIT_MS`); a form closed without an answer ends the call
  at once, with nothing done and the request still waiting in Yam.
  `access_request` is asked in the form too. A client that can ask counts as you being
  there, so the screen and the keys need no Yam window for it. This reverses
  the rule that consent never comes through the agent's channel and that no
  form counts as approval (PA-07, PA-14 for answers, PA-18). What limits it:
  the answer is no MCP tool; only the MCP server's own code sends it, for a
  request its own connection raised, while that call waits, once; it can never
  allow *always* or for a time, deny for good, or change the policy, the
  switches or the OS permissions; the policy's denials and the switches apply
  first; Stop stops it; and the log records it `via: "harness"`, with the
  reason. Yam cannot tell a harness that asks a person from a program that
  answers its own form, so a verified agent not started inside another can
  allow its own requests, once or for its session; the owner accepted that.
  A client with no form support is unchanged.

- **A terminal in a remote login no longer answers Yam's requests.**
  `yam access watch` in an `ssh -tt localhost` session allowed a request,
  since an ssh terminal looks like any other, so a program that could ssh to
  this computer could answer for you. Now a terminal with `sshd`,
  `sshd-session` or `mosh-server` above it, by the program the system says it
  runs, is not taken for you, nor one where Yam cannot read which program
  opened the terminal. `yam access watch` and `yam access approve` there say
  "it runs in a remote login over ssh, and Yam does not take answers from
  one" and to answer in Yam's window or in a terminal on this computer
  itself. GNOME Terminal, Terminal and the others still answer (W5-1027).

- **Dropping something onto a terminal counts as typing into it.** An agent
  allowed only to point at a terminal could press on another window and
  release over the terminal. The terminal types what is dropped on it, such
  as text or a file's path. Now such a drop needs the same permission as
  typing there (`input.keyboard` naming the terminal), and the request says
  "drop onto" the terminal. Clicks, moves and scrolls inside a terminal
  still need only the pointer (W5-10).

- **Dragging inside a terminal counts as typing into it, too.** A terminal
  types a selection dragged onto its own prompt, so an agent allowed only to
  point at it could make it type with a drag inside one window. Now a press
  and a release in one terminal window with the pointer moved between them
  needs `input.keyboard` naming the terminal, as a drop from another window
  does, and the request says "drag in Terminal, which can type what is
  dragged there, so it needs the keyboard". A click, a move and a scroll
  still need only the pointer. The owner chose this on 2026-11-01 ("Count it
  as typing") (W5-111).

- **On macOS, a click goes through another program's window that ignores
  the mouse only where macOS itself says so.** A see-through overlay or a
  key-cast over an allowed application used to take the click in Yam's
  plan, so the click was refused as touching the overlay's program. Now,
  when the overlay belongs to another program, the click is planned at the
  window under it only if macOS's own hit test names that window, and its
  process, at that point, when the click is planned and again when it is
  sent. Otherwise it is refused as before. The overlay stays masked in every
  screenshot. The owner chose this on 2026-11-01 ("Look through such
  windows") (W5-20).

- **A screenshot of an application shows that application alone, whoever
  takes it.** A screenshot of an application opened through its
  accessibility interface showed the whole screen when a person or a script
  took it; only an agent's was limited. Now a person's, on Yam or in a
  terminal, and a script's show that application alone too, through the
  same masked capture an agent's uses, and nobody is asked anything. The
  `screenshot` action on such a session, which has no masked form, is
  refused to anyone and points to the screenshot operation. Where Yam cannot
  list the screen's windows it refuses, naming the application, rather than
  show the whole screen. On Windows it is the same masked capture, through
  Windows' own screen driver. The owner chose this on 2026-10-30 ("Mask it
  for everyone"), narrowing D4 (W4-147).

- **A stop of everyone now stops a screenshot of an application from a
  terminal or a script.** A screenshot of an application opened through its
  accessibility interface (macOS, Windows) shows the whole screen when a
  person in a terminal or a script takes it. A stop of everyone did not
  refuse it, though it refused their screenshot of the screen itself and
  their key presses in the same application. Now the stop refuses it, as
  the operation and as the `screenshot` action, and Screen turned Off on
  Access refuses a script's, with the sentences a screen screenshot gets. A
  person is still not held to the switches. The picture itself is now
  limited to that application (above). An agent's screenshot of a desktop session that names no application is
  refused, since there is no application to show alone.

- **An agent can no longer attach to Yam's own window on a Mac without the
  developer tools.** Yam refuses an attach to the debugging port its own
  process serves. On a Mac without the Command Line Tools, Yam could not
  read which program served it, so the attach went through when the
  developer setting was on. Yam now asks macOS which program the port's
  process runs (W4-17).
- **A cockpit or `yam access watch` inside tmux is kept from agents in the
  terminal that shows it.** Yam excluded the terminal a view runs in by
  following its processes upward, which inside tmux or GNU screen stops at the
  multiplexer, so the terminal you read it in was not excluded: an agent
  allowed that terminal could click and type into the view. Yam now asks tmux
  which terminals are attached to the view's session and excludes exactly
  those; where it cannot ask — GNU screen, a tmux it cannot trust or that does
  not answer — it excludes every terminal while the view runs (W3B-101).
- **A terminal, browser or editor is asked about by name even when Yam does
  not know its name.** What must be named one by one — terminals, programs
  that run code, browsers, password managers, settings — was a list of names,
  and each re-check found more missing; a renamed copy of a terminal was an
  ordinary application that `*` covered. Yam now also tells them by what the
  system says they are: a Linux desktop entry's categories, a Mac app's own
  `Info.plist` (a handler for web addresses is a browser), an interpreter a
  program or script runs under, and a copy's contents. The lists stay: this
  only adds to them (W3B-112).
- **On Windows too, a renamed terminal is asked about by name.** On Windows
  Yam read none of what the system says a program is, so a copy of `cmd.exe`
  or PowerShell under another name was an ordinary application that `*`
  covered. Yam now reads the name a Windows program was built under from its
  own file (its version resource's original file name), and knows a copy of
  Windows' own `cmd.exe` or PowerShell by its contents. As elsewhere, this
  only adds to the lists (W5-45).
- **On Windows, a program named by its full path in other case is still
  that program.** Windows' file names are one file in any case, and Yam
  compared full paths exactly. A denial, an exclusion, or the list of
  programs `*` does not cover, written in other case than Windows gave the
  window's program (`exe:c:\windows\system32\notepad.exe` for
  `C:\Windows\System32\notepad.exe`), missed it, and an agent allowed
  everything else could use that program. Yam now compares full paths on
  Windows without case, and with `\\?\` or `/` too. Linux's are still
  compared exactly, as its file systems tell case apart (W5-120).
- **A denial of a program that is not there is refused, not kept.** On a
  Mac, Finder shows TextEdit in Applications, but on macOS 26 it is in
  /System/Applications. A denial of
  `exe:/applications/textedit.app/contents/macos/textedit` named no file:
  it was kept, said nothing, and a click on TextEdit went through. Now an
  `exe:` that names no program, or names a folder, is refused when it is
  given, in an agent's request and in a denial for good, and the refusal
  names where the program is when one of that name is found
  (`/System/Applications/TextEdit.app/Contents/MacOS/TextEdit`). One already
  in your policy is kept, and `yam access grants` and `yam surface doctor`
  say it names no program, so it stops nothing (W5-78).
- **A program denied by its full path stays denied however the path is
  written.** On a Mac, whose disks ignore case by default, a denial of
  `exe:/applications/notes.app/contents/macos/notes` did not hold for Notes,
  and a renamed terminal started by a path in other case slipped past the
  screen driver's own check (Yam's decision still asked about it). A
  denial now holds through a link and by Windows' short names too. A grant
  still allows only the path as written, and an `exe:` that is not a full
  path is refused when it is given (W5-121).
- **On Windows, a program started by its short name is known by its full
  name.** Windows can name a process by the path it was started by, and a
  path in short names (`POWERS~1.EXE` for `powershell.exe`) matched none of
  the names Yam keeps out of reach or asks about. Yam now asks Windows for
  the full name first (W5-122).
- **You say on Access what Yam may control, and with whom.** Each of the
  screen, the pointer, the keyboard, the clipboard, windows, programs and apps
  has a switch: *Off* refuses every agent and script whatever it was allowed,
  *Ask* is as before, and *Allowed* lets the programs you allow use it without
  asking. Known programs are each *Allow*, *Ask* or *Deny*, and anything not
  listed asks you first. A program is one Yam can tell from another — an agent
  you paired, or a program by where it is and, on macOS, its signature —
  never the name an agent gives itself, which can be *Ask* or *Deny* but not
  *Allow*, and Yam says why. Nor can a shell or an interpreter (`node`,
  `python3`, `bash`): as the program that started an agent it stands for every
  agent and script it runs, so Yam refuses *Allow* for it and says to pair the
  agent instead, and an *Allow* your settings already hold for one is read as
  *Ask*, and Access says so (W3B-41). *Allowed* never reaches Yam's own windows,
  terminals, browsers and the rest of what must be named one by one, or
  anything while agents are stopped; it needs you watching, as any grant
  does; and every decision and every batch is still in the access log. In the
  app and the cockpit (`w`, `p`), and from the command line: `yam access
  controls`, `yam access switch`, `yam access known` (W2U-90, D12).
- **An agent reaches the whole screen only through Yam's decision point, only
  where you allowed it, and only while you can see it (Linux X11).** A session
  on a display needs permission to see the screen; `input` needs permission to
  point and to type in each application it would touch, and a reserved
  shortcut, a paste or the X11 middle click its own; one request covers a
  whole batch — every application and every character it would type — and
  *Allow once* allows that batch alone. What `*` allows never covers a
  terminal, a browser, a program that runs code, a password manager, your
  settings or your desktop's shell; Yam's own windows are refused by what Yam
  is, not where it lies — a copy of Yam's executable elsewhere is still Yam —
  and so are password prompts and screen locks. A grant made for when nobody
  watches covers only its display, until its time. On macOS the screen helper
  does the same (computer control, wave 4). Windows has a screen driver too,
  tested against what Windows documents; it has not yet run on Windows
  (computer control, wave 5).
- **What `--allow-program` and `--allow-app` allow now waits for you to confirm
  the agent's configuration once.** So does what the new `--grant
  <permission>[=<scope>]` allows. Until you confirm it (`yam access confirm`,
  or the Access screen), Yam asks you when you are there — and what you allow
  then goes ahead, as any answer does — and refuses with a
  sentence that says so when you are not; a refusal for anything the flags do
  not allow is the same as before, word for word. A changed flag, folder or
  host is a configuration to confirm again; a server started inside another
  agent's tree grants nothing that agent lacks. The configuration's
  fingerprint does not cover the environment it was started with, which no
  process can read reliably, nor the script an interpreter runs: confirming an
  agent that `node` or `python` runs covers whatever else that interpreter
  runs with the same flags from the same folder. The design says why. `yam access grants` lists
  such a flag as *ask* until you confirm it, and says how.
- **You read what an agent would do on the screen before you allow it.** A
  request for a batch of clicks and typing says, line by line, every
  application it would touch and everything it would type — kept exactly as
  it would be typed, a newline or a character you could not see drawn as a
  mark — in the app, the cockpit and `yam access watch`, and *Allow* waits
  until you have read them all. The chip says an agent is using an
  application for ten seconds after it last clicked or typed there; what a
  screen helper may have left held down is said on Access and in `yam access
  watch`; what an agent's configuration allows and waits for you to confirm
  has a Confirm on Access (`C` in the cockpit); and Session marks a holder
  nobody paired, as Access does. A secret the agent declared is withheld from
  what it types, in any case of its letters, wherever you read the request;
  and a batch that declares as a secret an application it would touch, or the
  words around what it types, is not asked about, since you would read
  `[secret]` in its place. You read the request whole; the agent reads its own
  without the name of anything it may not see — in `access_status`, `yam access
  status` and when it withdraws one, a window its screenshot masks is "a window
  not shared with you" — so clicking where it cannot see and asking does not
  tell it what is there.
- **An agent told no through MCP is told what to do next, and the refusal is
  recorded.** A page no flag allows — a `file:` or `javascript:` address —
  that an agent navigates to through MCP is refused as through the command
  line: the same words, what it needed, that the same call will not succeed,
  and an entry in the access log.
- **`yam stop` lets go of what a stuck screen helper held.** A helper that still
  holds a key or a button after a stop — hung, or stopped outright — is ended,
  and what it held is let go of, without the broker; and what a helper noted
  pressed when it died with its broker is let go of by the next helper, or by
  the next broker as it starts. When nothing could let go, Yam says what may
  still be held. An agent whose screen helper stopped answering is told
  whether what it held was let go of once that is known, not before.
- **Allowing an agent any application no longer lets it drive a terminal.**
  A grant of every application — yours, a configuration's `--allow-app '*'`,
  or one to every agent — let an agent drive Terminal, a browser, a password
  manager or System Settings through their accessibility interfaces, typing
  into them with nothing asked. Those need a grant that names them, as on the
  screen; a nested server is handed one only where its parent names it.
- **The cockpit and `yam access watch` allow nothing while an agent may type
  into a terminal.** An agent allowed to type into xterm typed `o` into the
  cockpit and `t` into the watch, and approved its own request. While any
  agent may type into a terminal — a grant to type into one or to drive one,
  or a session on one it has open — their keys that allow, grant, confirm or
  resume do nothing, say why, and send you to `yam access approve` in a
  terminal no agent may type into; the broker refuses such an answer from them
  too. No, stop and taking back work as before.

- **An agent you pair keeps its name, and only it can be allowed always.**
  `yam access agents --pair "<name>"`, or *Pair an agent* on Session, gives an
  agent a record and a credential its MCP configuration carries
  (`YAM_AGENT_KEY`; over HTTP, each session's `x-yam-agent-key` header). What
  you decide for it — for a time, for good, a stop — follows the credential
  across restarts, host programs and whatever name its client gives, and a
  client giving the same name without it receives none of it: its requests
  are marked "not paired — this is the name it gives itself" in Yam, in the
  cockpit and in `yam access watch`, which now also says who is asking, and
  are offered no *Allow always*. *Always* was
  accepted on `yam access grant` for configurations, `unattributed` and every
  agent; it is now refused for anything but a paired agent. `yam access
  watch` and the cockpit's request overlay offer it, on `A`, for a request a
  paired agent made — known by the connection that asked, never by the name
  it gives — and for no other.
- **A command line Yam cannot place with a person no longer forces a handoff
  or borrows another holder's name.** A process that has left an agent's tree,
  its session and its `YAM_PRINCIPAL` is unattributed, and it could still run
  `yam surface control --take --force --holder "Yam desktop"` and take the
  person's target. It is now refused a forced take, and refused a holder that
  is the app's, an agent's, or one that reads as yours (`You (terminal)`, any
  name whose first word is You), however it is spelled — in Cyrillic or Greek
  letters that look like Latin ones, or with a mark, a joiner or a blank
  nobody sees; a script keeps its own holder names, as before.
  Take a target from its holder in Yam, in the cockpit, or in a terminal of
  your own.
- **Share revocation, a floor for the audit, and a rate limit on what one
  writer adds to it.** `yam access unshare` takes back a shared session. Size
  retention never removes a day in the last seven, and an agent's
  configuration, or every script together, may add 8 MB an hour and 32 MB a
  day to the audit; past that its calls are refused until the next window.
  `yam access log` names every day retention removed.

- **Bearer tokens are compared in constant time.** The broker, the HTTP MCP
  transport and the local service compared a presented token with `!==`, which
  stops at the first character that differs. A repository check now holds all
  three to `timingSafeEqual`.
- **The broker writes screenshots only into its own store.** `screenshot` and
  the `screenshot` action wrote wherever the caller said — over the command
  line and the service as well as MCP — and a relative path was resolved
  against the broker's own working directory. The broker now writes into an
  owner-only directory in its state directory and answers with that path.
  `yam surface screenshot --path` copies the file where you asked, relative to
  where you typed the command; the app's preview reads and removes the stored
  file. A screenshot nobody reads is removed after ten minutes.
- **The MCP server ignores the environment when deciding to run a project's
  code.** `YAM_TRUST_PROJECT`, `YAM_TRUST_STORE` and `XDG_STATE_HOME` no longer
  count for it, as `CI` already did not: an agent configuration's `env` — a
  repository's own `.mcp.json` — could set them and so run that repository's
  step code. Trust a project with `yam trust` or the app's prompt.
- **`yam ui --tmux` no longer exports the service token into the session.** It
  was in the tmux session's environment and every pane's, so every program run
  in the workspace's shell, an agent included, started with it. The cockpit and
  the events pane now read it from an owner-only file.
- **The app's service lock file is the owner's alone**: `0600` in a `0700`
  directory. It holds the service token and was written with the default mode.

- **An agent with a shell is still that agent.** Every client now introduces
  itself to the broker (`POST /hello`), which reads who it is from the
  operating system and checks it again on every new connection: a connection
  token used from another process is refused. A program the broker started for
  an agent carries `YAM_PRINCIPAL`; that, the program itself, the agent host's
  other children — its own shell tool — and any session they created are the
  agent. `yam surface control --take --force --holder "Yam desktop"` run from
  any of them is refused as the agent rather than taking a person's target.
- **The service admits only its own address and the app's own renderer.** A
  request whose `Host` is not the service's loopback address is refused, and so
  is one with an `Origin`, unless it is the app's renderer carrying the secret
  the app hands its service at launch over an inherited pipe. The app no longer
  adopts a service another launch of it left running; it replaces it.
- **The broker decides what an agent may do, for every client.** The rules the
  MCP server alone applied — which programs and applications its flags allow,
  `file:` pages, uploads, a second session on a target somebody holds, closing
  a session somebody else holds — are now the broker's, so an agent's shell
  running `yam surface` or a raw call to the broker meets them too. Their
  refusals are word for word what they were; how to get permission now travels
  in `error.next`.
- **Yam is never driven by an agent unless a person names it.** `--allow-app
  '*'` no longer covers Yam, by name or by process: an application found under
  another name that is Yam's own process, and a debugging port Yam's process
  serves, are refused too. Naming Yam (`--allow-app Yam`) still allows it, which
  is what Yam's own self-test suite now does. While a grant names Yam for an
  agent — to drive it, to see, point or type in it, which is what allowing an
  agent to *use Yam* gives, or to join its window at the debugging port Yam
  serves — or a session on Yam you opened is shared with one, or an agent or
  a script has a session open on Yam (taking back the grant it was opened
  under does not close it), Yam's own answers to requests are off — whichever
  copy of Yam on your computer the grant or the session is on — and you
  answer from a terminal with `yam access approve`. Yam refuses those answers
  itself then, not only its buttons, so an agent driving its window cannot
  answer for you through it. A grant that names Yam, by name or by that port,
  lasts an hour at most, unless it is to an agent you paired — whether you
  make it with `yam access grant` or by allowing a request for a time.
- **Keys and clicks go only where they were meant.** The AX, UIA and AT-SPI
  adapters' keyboard and click fallbacks post input to whatever is in front;
  they now send nothing unless the application in front, or the one under the
  point, is the one being driven, and say which one was.
- **An agent's script in a page asks first.** The `evaluate` action now needs a
  person's permission when an agent asks for it; nobody can be asked yet, so it
  is refused with a sentence to pass on. A person's and an unattributed
  command line's are unchanged.
- **A program an agent starts cannot be made into another one.** The broker
  refuses `PATH`, `LD_*`, `DYLD_*`, `BASH_ENV`, `ENV`, `GIT_*`, `PAGER`,
  `EDITOR`, `VISUAL`, `PYTHON*`, `NODE_OPTIONS`, `DISPLAY`, `XAUTHORITY` and
  `YAM_*` in the environment an agent supplies, and starts the program with a
  shell's environment rather than the broker's, whichever client asked.
- **A project's code runs for an agent only on its own project.** The service's
  and the MCP server's project operations ask the broker before they run or
  change a project; an agent may do so only when its server was started on that
  project.
- **A server started inside an agent's tree gets no more than that agent.** Its
  `--allow-*` flags are capped at the outer agent's.
- **Policy is the person's file.** The broker reads its grants from an
  owner-only file and refuses one any other account could read or write,
  saying so and how to fix it, and applies the defaults instead.
- **A packaged Yam refuses debugging switches.** `--remote-debugging-port`,
  `--remote-debugging-pipe` and the inspector switches let any program on the
  computer control Yam; the packaged app now refuses to start with them unless
  a person turned on the developer setting. `yam eval self` starts the app on a
  throwaway profile with the setting on and a broker of its own, so it runs in
  CI as well, and it never touches your profile, your setting or your broker.
- **What only a person may do is refused to anyone else.** The broker's access
  routes — approving, granting, resuming, writing policy — refuse an agent and
  an unattributed process before they are built; they arrive with the next
  release.
- **On macOS, who is asking is read from the kernel.** The broker took a
  process's own name for its program (`exec -a` sets it), took "has a
  terminal" for "its input and output are a terminal", and could not read a
  process's session, so on macOS a command whose output an agent's tool reads
  could pass for you, and so could a child of a program that called itself
  Yam. It now reads the program's real path, where standard input and output
  point, and the session from the kernel; a Mac without the developer tools'
  Python is read with `ps` and has no person on it rather than everyone.
  Introducing a command to the broker takes about a quarter of the time it did.
- **A program that leaves an agent's tree is still the agent's.** One that
  forks twice to leave its parent stays the agent's by the job your shell made
  for the agent's host, or by its session; a program an agent's command line
  opens is recorded as the agent's as it starts.
- **`YAM_PRINCIPAL` can only lower what a program may do.** Another agent can
  read the variable on Linux, so on its own it now makes a program an agent
  Yam cannot confirm, with none of the named agent's grants or sessions.
- **An agent uses the sessions it opened, and the ones you share with it.**
  Any client could act on, read or screenshot any session nobody held, so one
  agent could drive or watch another's browser, or yours. An agent is now
  refused another's session, and told the command that would share it
  (`yam access share`); looking at one needs a permission that is refused by
  default. You, and a script that is neither you nor an agent, are unchanged.
- **Holds are kept per target, not per session.** Two sessions on one running
  application or browser were two holds, so a second session was a way round a
  target somebody had taken; they are now one target.
- **Sessions and holds expire.** A session closes after thirty minutes without
  use (the limit was there and nothing enforced it) and after eight hours in
  any case; a hold nobody takes again lapses after two hours. Each is a setting
  in your policy file.
- **The app is proven on Windows too.** The broker checks which process holds
  the connection with `netstat` and who started the app's service, so the app
  is you there. A terminal is you there too when Windows says its console is
  yours: a console window you see, or Windows Terminal's, opened from the
  desktop, in your own Windows session, and shared with nothing but what you
  started from it. Both are tested against what Windows documents until they
  run on Windows.
- **An address's password and tokens are not drawn.** Connecting to an
  address with a password in it put the password on the status line, and
  when the address did not answer *Details* showed it and every token in the
  query, and *Copy* copied them. Yam and the cockpit now name an address by
  its host and path — "Connected to …", a session in the list and the
  inspector — and keep what the system said word for word behind *Details*
  but for an address's user name and password and the value of any query or
  fragment key that names a secret (a token, a key, a password, a signature,
  an authorisation code), each drawn as `•••`; *Copy* copies the same. An
  agent's request is still shown exactly as asked. A key that writes its
  words together — `authtoken`, `apitoken`, `accesstoken`, `privatekey` — is
  read as naming a secret too; it was kept. So is a secret word run together
  with the word before it — `authkey`, `authcode`, `PHPSESSID`, `dbpwd` —
  which was kept after that.
- **A declared secret is withheld from what failed, too.** The broker
  withheld a secret a call declared from its answer when the call worked,
  and from nothing when it failed: a request whose address carried it came
  back as `GET …?key=<the secret> failed: fetch failed`, in its answer and in
  the session's events, and Yam drew it in Session's alert and the Last
  action card. Every answer withholds it now, failed or not, and so do the
  session's events and its name in the list of sessions. A secret `connect`
  or `request` declares is kept with the session, as one `act` declares has
  been, and is withheld however an address encodes it — and in any case of
  its letters, since an address's parser writes a host in lower case.

### Added

- **Connect Claude Code, in one click (D3).** Access has a **Set up** panel
  with **Connect Claude Code**: it runs `claude mcp add-json --scope user yam`
  for Yam's own MCP server, run by the Node and the CLI the app already uses,
  by their paths, or shows the line to copy when `claude` is not found. The
  panel says whether Yam's background service runs under Yam and lists each
  missing macOS permission (Accessibility, Screen Recording, Input Monitoring,
  Automation) with **Open System Settings** for its pane, and checks again when
  Yam comes back to the front. `yam setup claude-code` does the same from a
  terminal.

- **Yam.app ships its own Node.js.** Connect Claude Code needed a Node.js 22
  on the computer, and registered the one it found by its path, so a Mac
  without Node had nothing to connect and a version manager's upgrade broke the
  entry. The app now carries the Node.js it was built with beside its CLI,
  `Resources/yam/node`, with its licence, and Connect Claude Code,
  `yam setup claude-code` and the MCP configuration Yam gives other agents run
  Yam's server with it (the owner's answer of 2026-11-10, "Bundle a Node").
  The service still prefers your own Node.js of a supported version. Packaging
  refuses a Node older than 22 or Homebrew's, which needs Homebrew's libraries;
  `YAM_STAGE_NODE` names another.

- **`yam mcp` runs Yam's MCP server again.** `yam mcp [dir] [--profile …]
  [--http]` runs `@svatah/yam-mcp`, and Yam.app carries it beside the CLI, so
  `claude mcp add yam -- yam mcp --profile computer` registers the server of
  the Yam you have. This reverses PK-05, which removed the subcommand; it runs
  the one server package, not a second copy.

- **The MCP server and the broker say their versions.** The broker's
  `/health` answers `version` and `commit`, and the MCP server ends its
  instructions with `Yam MCP <version> (<commit>)`. When the two differ, the
  server warns once, in a log message and before its first tool result: a
  server and a broker from different builds refuse each other, and the
  stale server behind a refusal in the UAT went unnoticed.

- **A getting-started page for computer control.**
  [Let an agent use your computer](docs/getting-started/computer-control.md)
  takes a person on macOS or Linux under X11 from *Connect an agent* to the
  first request, the mark and the chip, every way to stop, what is refused,
  and the commonest sentences with what to do.

- **On Linux, Yam marks the screen while an agent drives it, where a
  compositor runs.** The mark names the agent and the stop chord, as on macOS,
  and is hidden for the length of each of the agent's screenshots, so it is in
  none; a screenshot it cannot be hidden from in time is refused. On an X
  server without a compositor Yam still shows none and says why (computer
  control, wave 4; CA-D05).
- **`yam-mcp --profile computer` lists the seventeen `computer_*` tools.** An
  agent built for computer use drives the whole screen through them — a
  screenshot, clicks, a drag, scrolling, typing, keys and chords, a zoom —
  each through Yam's decision point, each returning the settled screen. Calls
  one agent makes at once run in the order they came instead of refusing each
  other. `--profile` now decides which tools a server lists: no `computer_*`
  tool without `computer`, and the operation tools with `automation` — which a
  project with no `--profile` turns on, as before (computer control, wave 3b;
  Linux X11). The button `computer_left_mouse_down` presses stays down into
  the next calls, so an agent can drag in steps with `computer_mouse_move` and
  `computer_left_mouse_up`. While it is down only moving, waiting, screenshots
  and letting go can come. Anything else, a refusal, a stop, the agent going
  away, or 10 seconds with no call lets go of it where it was pressed, so
  nothing is dropped. Another agent's input on that screen is refused while it
  is down (computer control, wave 4; W3B-07). A drag in one call is still
  `computer_left_click_drag`, and the descriptions say all of this.
- **The whole screen is a surface in the contract, behind the decision
  point.** `connect` names a fourth target, `display`; `input` is an operation
  (`yam surface input`, `POST /sessions/:session/input`, and `surface_input`
  in the MCP server's `computer` profile); `screenshot` can carry
  a frame; and four capability flags — `pointer`, `keyboard`, `clipboard`,
  `hitTest` — say what a display session will offer. The new
  `@svatah/yam-adapter-display` package holds frames, scaling, masking, a PNG
  codec and the Linux X11 driver (computer control, wave 3a). The broker
  decides a display connect, input and a display screenshot as it decides
  everything else (wave 3b; see Security).
  The release set gains the package: `node scripts/publish.mjs` now
  prints the 37 exact `npm publish` commands.

- **The OS permissions computer control needs, in one place.** The Access
  screen, the cockpit and `yam access os` list each one, its state and the
  program macOS attaches it to, measured in the broker's process with the
  doctor's own checks. Yam asks macOS only for a permission Yam would hold;
  `yam access adopt-broker` hands a broker another program started over to the
  app, and `--open` opens the setting.
- **Yam asks you, instead of refusing, when you are there to answer.** What an
  agent's configuration does not allow — a program, an application, an upload,
  a script in a page — becomes a request you answer with `yam access watch`
  open in a terminal: once, until the agent disconnects, for a time, or no
  (for good, if you like). While you are watching, the agent's call waits up to
  25 seconds for your answer, and an MCP client that asked for progress hears
  that it is still waiting; with nobody watching it is refused at once, with
  the same message as before and a sentence the agent can pass on, and
  `yam access requests` and `yam access approve` still answer it. An agent can
  ask once for what a task needs with `access_request`, and see where it
  stands with `access_status`, which lists every grant that applies to it —
  to its connection, its configuration, every agent, and a paired agent's
  record, *always* included. Identical requests merge, an agent has at most
  three waiting however often it reconnects, ten a minute are asked across all
  agents and four of them for any one, and an agent you refuse three times in
  five minutes is not asked about for five. An agent you have not paired is
  held to the three and the four by the MCP server it runs in as well: a new
  name for each request gets it no more, and the agents one server serves
  unpaired share them. Nothing the agent's own client answers counts. What you
  approve is exactly what you read: a request is shown whole — a `*` as
  "anything (*)", a path or an address with its `..` resolved, and never an
  empty entry — or, longer than 500 characters, not made at all; the cockpit's
  request overlay (`^o` in `yam ui`) draws every one of a request's asks,
  wrapped rather than cut, and when there are more than it has room for it
  says how many are below and takes no allow key until you have read on to
  the last (`j`), while no is always a key away, and Access, where `v` takes
  it, shows it whole as well — and neither `a` there nor the palette's *Allow
  the request* allows a request until every one of its asks has been on
  screen, in the overlay or in Access's inspector, at any width: one that has
  not been opens in the overlay first; a call that
  waits for you says that allowing it for a while allows its program with any
  arguments; a call that declares as a secret the program it starts, the file
  it uploads or where an address goes — or the words beside them that say what
  you would allow, such as "with any arguments" — is not asked about, since
  you would read `[secret]` in its place — a secret in a program's arguments,
  or in an address's query, fragment or user part, is still withheld from
  what you read; an upload is checked file by file; and a key
  in `yam access watch` answers the request on screen, never one that took its
  place less than a moment before — or arrived just as the one before it went.

- **One action stops every agent.** `yam stop` (or `yam stop --agent <id>`),
  `^x` in `yam access watch`, Yam's Stop — on its chip, in its tray, or
  ⌃⌥⇧⎋ from anywhere while it runs — and `SIGUSR2` to the broker stop agents:
  their running calls are cancelled, what they were allowed for a while is
  revoked — an answer to a request or a grant you made for a time, and on a
  stop of every agent what scripts were allowed too — what a paired agent is
  allowed always is paused, their holds are released, and every later call of
  theirs that would act — and, by anyone but the app, any program start, and
  any use of an application through its accessibility interface or of a
  browser that was already running, a script's and your terminal's included —
  is refused `ACCESS_STOPPED` (exit 24) until you resume with `yam access
  resume`, which only you can. The stop is a file the broker reads on every
  call, written by the trigger itself before it tells the broker, so a broker
  that is busy cannot delay it, and it survives a restart. The log and the
  Access screen say who stopped: a stop made in Yam is yours. A broker too
  busy to hear a stop does the rest of it — cancels, revokes, releases and
  logs — the moment it finds the file.
  `yam stop` that cannot write into a broker's state, or read the list of
  brokers or a broker's record in it, still stops every broker it can, names
  what it could not reach and exits failed. A record there that is not a file
  — a named pipe, which any program of yours could put there — is named and
  never opened; every stop is in its own broker's state before the list is
  read at all, and Yam's Stop does not first wait for Yam's broker to answer.
  A program a stop signals directly is one still running as the helper it
  registered as: the record a helper left when it ended is removed, and
  whatever program has its process id now is left alone.
  A stop file that cannot be read
  stops everyone, and a broker whose state cannot hold the stop `SIGUSR2`
  asks for keeps it, and does it, until you resume, rather than ending. A
  resume you make while a stop's notice to a broker is still on its way is
  kept: the notice says when the stop was written, and a broker leaves a stop
  you have lifted since then lifted. A broker that had not yet done that stop
  when you resumed does it first — its agents' running calls are cancelled,
  what they were allowed for a while is revoked, and the log shows the stop
  and then your resume.
  Stopping one agent stops its configuration as well as its connection, so it
  is still stopped when it comes back as a new one, and resuming it resumes
  both, even after the broker restarted. Stopping a paired agent by its
  record (`a_…`) does all of the stop to every connection that carries its
  credential, whatever name or configuration it came with, and its own
  `access_status` says it is stopped. A stop also refuses a
  project's run (`yam_run`, `yam_record`, `yam_heal`, and the service's runs)
  to anyone but the app, because a run starts browsers and applications —
  never the stopping of a run, a recording or a capture — and a call that was
  waiting for your answer when the stop came is refused even if you approve it.
  An agent's `yam_run`, `yam_record` or `yam_heal` already going ends with the
  step under way: nothing after it is done, a recording keeps only what a
  step that passed proved, a heal writes no repair, and the agent is told at
  once that what the last step did is unknown.

- **An audit that outlives the broker.** Every access decision, every
  operation an agent or a script makes (reads included), every attempt by one
  of them at what only you may do — approving its own request, granting itself
  a permission, reading the log — every change you make,
  and every request, answer, stop and resume is appended to a hash-chained log
  in the broker's state directory, owner-only, with the latest hash kept apart.
  `yam access log --verify` names an entry that was edited, removed or moved,
  and an end that was cut off — or a log whose record of its last entry is
  gone, so that cannot be told; `--export <file>` writes it out. Typed text and
  printable keys are kept as their length — a key that types a character counts
  as printable whatever its name, `Shift+H`, `Shift + H`, `KeyH`, `Space`,
  `NumpadAdd` or `Alt+s` — so a secret typed key by key is not kept one key at
  a time; a key that types a character is withheld from the session's steps
  and the trajectory too: on the screen always, as typed text is there, so a
  saved automation has a line for you to write in its place, and elsewhere in
  a call that declares secrets. A declared secret is withheld from
  every entry and event about the call, its decisions and any request it
  makes, as written and percent-encoded in an address. A batch of input on the screen is one
  entry that holds what decided it — each permission it needed, what allowed
  or refused it (a permission you gave and its scope, your answer to a
  request, a switch, a stop) — and the screenshot its points were in, whether
  or not the agent named one; `yam access log` reads each batch in words. It keeps 30 days
  and 100 MB unless your policy file says otherwise. An entry keeps at most
  512 characters of any value a caller chose, so no call can fill the log and
  have the size limit remove the days before it. A damaged day file — one
  that cannot be read, a directory in its place, or a line that is no entry —
  is named by `--verify`, and neither ends the broker nor keeps it from
  closing sessions past their limits.

- **Every broker on your account is one you can see and stop.** A broker
  registers itself in a registry found from your account, not from the
  environment, so one an agent's configuration starts with a state directory of
  its own is still listed by `yam access status` — with a warning — watched by
  `yam access watch`, and stopped by `yam stop`; so is one started with
  `yam surface broker --registry`, a flag for test suites that lists a broker
  in a registry of their own as well, never instead. A broker now starts with an
  environment of its own: the names it needs and a `PATH` of fixed
  directories, so the first program to need one no longer chooses, through its
  `PATH`, `PYTHONPATH` or `NODE_OPTIONS`, what the broker runs.

- **Access everywhere, live.** The local service serves the access operations
  — `/access` and its requests, grants, agents, log, stop and resume, and
  `POST /decide` — answered by the broker, so the service, the SDK and the
  TypeScript, Python and Java clients say what `yam access` says. The app's
  renderer, which the service knows by its per-launch secret, receives the
  broker's ten new event kinds on the service's event stream as they happen,
  from `access.requested` to `screenshot.taken`; a client with only the
  service's token receives none of them, and an agent is refused the broker's
  stream. Every `yam access` command and `yam stop` takes `--json` and writes
  its result, and nothing else, to standard output.

### Changed

- **A refusal says who refused, and why.** An agent driving Yam over MCP was
  refused with a sentence for whoever configures Yam, telling it to use
  `--allow-app` or `--allow-program`, "none are allowed by default"; those
  flags no longer allow anything until a person confirms the configuration.
  Now each refusal names its source, and its `next` agrees: the person's
  policy ("A person refused this: …"), a switch, a configuration not yet
  confirmed, the person in the harness (`The person said no in claude-code's
  prompt: "…". Nothing was done.`, with the agent's name), or nobody to ask
  ("This needs a person's permission: start "bash"." and "…: drive gedit").
  The launch-refusal fixture's sentences for these were amended, each with the
  old one and the new (W6H-D4). `surface_targets` says, for each target,
  whether Yam would allow, ask or deny, and who would be asked.

- **A window that waits for the keychain says so.** The app keeps Chromium's
  cookie encryption, so its window's requests wait for the app's "Safe
  Storage" key; with a build signed otherwise, macOS asks for it, and Access
  said "Checking access…" and Session "Loading…" for as long as the prompt
  was up, with no word why. Past eight seconds the chip says "Waiting for
  the keychain…" ("the keyring" on Linux), and Access, Session and the
  inspector say a prompt may be holding the window and to answer it (W4-133).

- **A program Yam cannot attribute is "An unnamed program", everywhere it is
  drawn.** Its label was "Unattributed command line · pid 4164", the
  principal kind's internal name, and the mark, the chip, Access and `yam
  access watch` drew it so. It is now "An unnamed program · command line ·
  pid 4164" (or "· MCP over standard input", "· MCP over HTTP", "· Yam's
  service"), and the mark says "An unnamed program is using this screen.".
  The mark names the stop chord's last key in a word ("⌃⌥⇧ Esc" on a Mac),
  since ⎋ read as a circular arrow at its size. `yam access status` says
  "Yam cannot tell which agent or person this is." where it named the kind
  (W4-108).

- **An agent refused a target someone holds is no longer told to ask them to
  hand it over.** A second session on a browser, application or display that
  another agent or a person holds is refused as before (`CONTROL_BUSY`), but
  its sentence asked the agent for something no tool can do: no tool asks
  another agent for anything. It now says the target is theirs until they let
  it go or a person takes it back, and to try again then:
  `"<holder>" holds a session on this target. It is theirs until they let it go
  or a person takes it back; try again then.` This is a deliberate change to
  one of the launch refusals kept word for word since 0.2.0; the oracle that
  pins them lists it as an amendment (W4-47).
- **A held mouse button and an application out of reach have codes of their
  own.** On the screen, letting go of a button that was not down, doing
  anything but moving, waiting or letting go while the agent's own button is
  held, and a click or a window change that would reach an application the
  agent may not use were all answered `PERMISSION_REQUIRED`, which sent an
  agent to ask for a permission that could not help. They are now `NOT_HELD`,
  `BUTTON_HELD` and `OUT_OF_SCOPE`, through MCP, the command line and the
  broker alike, and the command line exits 1 for the first two (it exited 22)
  and 22 for the third. The driver's code is still in `details.outcome`
  (W4-50).
- **A window change that did not take fails, as a clipboard write does.** A
  window that ignored a change, or one the platform would not change, was
  refused `UNSUPPORTED_OPERATION` (exit 22), which says the operation is not
  there at all, while a clipboard write that did not take failed
  `CHECK_FAILED`. Both now fail `CHECK_FAILED` (exit 20), with
  `details.outcome` `NOT_TAKEN` and what was read back; the command's exit
  table said 1 for both, and now says 20 (W4-76).

### Fixed

- **The `ax` route works on an unsigned Mac build (YB-28).** The packaged app's signature did not verify (the
  packager edited the bundle after the only ad-hoc signature), so macOS refused every Apple event Yam sent, and
  connecting with `ax` was refused as "Accessibility denied" with Accessibility granted. Unsigned builds are now
  signed ad hoc once packaged and carry Automation's purpose string. The connect asks macOS for Accessibility
  directly, and a refused Apple event names Automation (System Settings → Privacy & Security → Automation).
- **A key the computer keeps for itself reaches the computer (YB-29).** cmd+space was posted to the application
  that had the keyboard, so iTerm2 got it and Spotlight did not open. Such keys now go to the system (on macOS
  through the HID tap). If the system cannot get one, Yam refuses it and says why; it never sends it to the
  front application instead.
- **A stop mid-typing says how much was typed (YB-34).** After the stop keys or Stop every agent cut an agent's
  typing short, the agent and Yam's record were told "whether it took effect is unknown". They are now told who
  stopped it and how far it got, for example "Agents were stopped by a person, with the stop keys
  (Control-Option-Shift-Escape). 51 of 451 characters were typed; nothing more was sent." `access.stopped`
  counts the agents whose calls it cut short.
- **A screenshot hidden behind your terminal says how to get past it (YB-32).** The note now names
  `surface_snapshot` to list the windows and `surface_window` "focus" to bring one forward, and how to start an
  application that is not open.
- **The computer tools reopen their screen session (YB-33).** After their own display session lapsed, the next
  `computer_screenshot` failed `SESSION_NOT_FOUND` as not worth retrying, naming a session the agent never
  opened. It now opens a new session in the same call; an action there is refused as retryable, to be sent
  again after a new screenshot.
- **The menu bar names the agent that holds a handover (YB-26).** When the agent's own request opened Yam, the
  menu-bar item read "An agent +1" for one agent. Yam had not heard that agent connect, so it named the handover
  "An agent" and counted its typing as a second agent. Yam now asks the service for the agent's name, and an
  answer to a request says who asked.
- **With Yam closed, a client opens it (YB-14, YB-15).** A terminal or an agent opened the Yam app only when the
  app's record was present. Without it, the client started the background service under itself, and macOS held
  the terminal to the permissions. It now opens the Yam that holds the `yam` it runs, else the recorded one. A
  refusal says "Open the Yam app" rather than `adopt-broker`. In the packaged app, the service and its broker
  run on the app's own Node.js first, not on one found on the computer.
- **A handover after an agent reconnected reaches the agent.** An agent that reconnected while its request
  waited asked again, and its ask joined the waiting one. Your answer went to the connection that had gone, so the
  agent was asked again at once. An answer now goes to the connections that asked it and are still connected.
- **The rail's words keep their room beside a scroll bar that stays.** With a mouse rather than a trackpad, or
  with scroll bars set to "Always", the rail's scroll bar took its width from the rail's words. At 200 % zoom,
  "Import prototype database" was drawn one word to a line. The rail is now wider by its scroll bar.
- **A request too long to show you no longer reads like a lapsed handover (YB-21).** It says what the agent's
  grants did not cover, that nobody was asked, and how to go on.
- **Smaller answers for an agent (YB-16, YB-17, the YB-09 family).** `computer_*` tools open a new session after
  the old one is closed. `access_status` folds a handover's grants into one entry. A screenshot that is almost
  all hidden says why.
- **"Let agents act again" says it does not hand the computer back (YB-18).** A stop ends every handover. The
  agent asks again.
- **A macOS application Yam starts is started once, and stopped when the connect fails (RC-4; YB-01, YB-03,
  YB-05).** A connect with `launch` ran `open -n` even when a copy was running with no window, so a second copy
  made the name ambiguous; a connect that failed before a window showed left the copy it started running; a
  windowless application closed the session; a dialog's message was cut from the controls-only snapshot; the
  session list said `ready` of a session whose application had gone; and two `launch.args` became
  `--args a --args b`. Now a windowless copy is reopened, a launch is remembered as soon as it starts and quit when
  the connect fails, a snapshot of a windowless application is an empty tree that says why and the session stays
  open, a dialog keeps its text, a session whose target has gone is `closed` in the list, and the arguments follow
  one `--args`. A refusal the bridge makes before sending anything says "Nothing was sent" and is no longer
  `OUTCOME_UNKNOWN`.
- **`surface_connect`'s fields and refusals speak to the agent (RC-5; YB-02, YB-09, YB-12).** Each field says what
  `ax`, `uia` and the terminal do with `app`, `launch.bundle` (a `.app` path on macOS), `launch.path` and
  `launch.args`; the accessibility and terminal refusals name those fields, never `yam.config.yaml` or `--app`. A
  terminal's program is `app` alone: `launch.path` is its directory, and given alone it failed to spawn
  (`ENOTDIR`). `surface_targets` and `surface_capabilities` say that `keyboard: false` is about keys sent to the
  screen, and that an application's session types with `surface_act type`. A frame's masked list holds at most 16
  rectangles, so a menu bar is no longer 45 to 64 strips.
- **One answer to "which program does macOS hold" (D4, YB-10, YB-11).** The accessibility adapter refused a connect
  naming `.../dist/bin.js` and advised switching Accessibility on for "Yam", while the screen said macOS held another
  program; `surface_targets` said it was ready. It now takes the screen helper's holder: its refusal names that
  program, and never sends a person to switch on `osascript`. In the broker, an accessibility session is refused at
  connect with the screen's refusal while the holder is not Yam, and its target is `ready: false` with the reason.
  The screen's refusal says where to act: in Yam's window, or in your own terminal. `yam surface doctor` against a
  serving broker labels only the rows the broker measured with its holder (Automation stays this terminal's, said as
  such), and no longer rewrites a program's name inside a path ("/Applications/iTerm.app" stays whole).

- **Yam did not say when it was not the installed copy (D3; YB-07).** Two
  copies with one bundle id, the installed one and a build run from a checkout
  or a second download, are one app to macOS: a person could give a
  permission to one and watch the other refuse, and nothing said which copy
  ran. At start on macOS, Yam now looks for another copy with its bundle id and
  checks that it runs from `/Applications`; when either is not so, its window
  says once, above the screen, where this copy runs and where the other is,
  and what to do. It blocks nothing.

- **The broker was started by whoever called first, and a second build fought
  the first (D3; YB-04, YB-06, YB-07).** A terminal or an agent's MCP server
  started a missing broker under itself, so macOS held that program to the
  permissions; a client of another build stopped the running broker and
  started its own, and the app's retry and the MCP server's took turns at it.
  The Yam app now owns the broker on macOS: it records itself beside
  `broker.json`; while it runs, a client waits for its broker and never stops
  it; when it is installed and not running, a client opens it by its path
  (`open <path>`, never by bundle id) and waits; with no app, a client starts
  one as before. The app takes over, at start, a broker it does not hold when
  no session is open. "Another build" names both builds by path.
  `yam access adopt-broker` no longer says "the next call through Yam starts
  one under the app" when nothing would: it opens the app by path when it is
  not running and says which of these happened. The MCP server's access tools
  reconnect when the broker is replaced, rather than answering "fetch failed"
  until the client restarts.
- **The see pass draws Access with the service not answering, and a screen gone to whose read is out (W5-1622).**
  Round 9's two changed screens (W5-1570, W5-1571) had none of the pass's overlap rules and were not on the contact
  sheet. Both are now states of the pass, at 1100×732 and 607×275 at scale 2, in both themes.
- **The small window says a stopped service as the main window does (W5-1618).** With Yam's service stopped, the
  small window's chip said "Access not checked" with "Stop", while the main window's said "Yam's service stopped"
  with "Stop every agent". W5-1547 had done this only for a service that is running and has not answered.
- **W5-1570's entry below says what its test counts (W5-1620).** It said Access says the state "once"; the test
  counts the page, and the window's chip and foot name it too. The entry now says the page.
- **A refused `yam access` command says why on standard error (W5-1616).** `yam access agents --pair <name> >
  pair.json` exited 10 with the reason inside pair.json and nothing in the terminal. A refused or failed `yam
  access` command's sentence now goes to standard error; `--json` answers stay on standard output.
- **The foot does not offer again what the page's red panel offers (W5-1606).** With Yam's service not answering,
  Access drew "Ask it again" on its red panel and in the foot; with the service stopped, "Start Yam's service again"
  twice. Where the page's panel offers the service's remedy, the foot now names the state without a second button.
- **Session's reads through a frozen broker say it has not answered in a read's time (W5-1614).** With Yam's
  service running and not answering, Access's reads said so in 10 s (W5-1545), but Session's two, `GET /targets`
  and `GET /sessions`, waited for ever, so Session said "Loading…" for 76 s and more. With a broker registered and
  running, those two reads now fail as `BROKER_NOT_ANSWERING` after 10 s, as Access's do, and Session is drawn; a
  broker still being started, and every other operation, keep their wait.
- **While a screen gone to loads, the foot, the palette and the letter keys are that screen's too (W5-1621).** W5-1571
  pointed the page, the inspector and the crumb at the screen gone to; the foot still said the screen left's words
  (on Session, Access's "Who may use your sessions, your agents and your computer, and how to take it back."; from
  Runs, the run's name), and the palette and the letter keys judged Session's actions over the screen left. Now the
  screen gone to's actions wait for it, and Access's, Stop every agent among them, stay as Access holds them.
- **A screen gone to that is slow to load no longer asks for a keychain or keyring password (W5-1613, W5-1605).**
  Since W5-1571, a screen gone to with Yam's service not answering said, after 8 s, "Yam is waiting for macOS's
  keychain … type your Mac's login password" (on GNOME, the keyring's Unlock or Continue) of a prompt that was not
  there, while the chip and the foot said the service had not answered. Those words are now kept for the window's
  first load, which such a prompt holds (W4-133); a screen gone to after one was drawn says "Yam is taking longer than
  usual to load this screen. It loads as soon as Yam's service answers."
- **The desktop's service-down tests say each system's words, so the Linux leg passes again (W5-1601).** Since
  W5-1521, Access on Linux names no tray, but two older tests still expected "the tray's Stop" on every system: 4
  tests failed on Linux, where jsdom reports the system it runs on, and passed on a Mac. They now run once as macOS and
  once as Linux, each with that system's sentence.
- **The X11 suite's no-copy clipboard case accepts only a desktop's own keeper (W5-1513).** Once the helper had
  ended, it passed whoever held CLIPBOARD, so long as it was not the helper itself and a window manager ran: a copy
  left in a child of the helper passed. The holder must now be a desktop's keeper by name (mutter, gnome-shell or a
  clipboard manager), started before the helper, and none of Yam's processes or theirs; the case names it.
- **The X11 suite's "helper and owner killed together" drag case kills them together (W5-1512).** It killed the
  helper 600 ms after the drag reached the drop zone and then the owner; under load the owner could outlive its helper
  long enough to let go for it, and the case then found nothing left to let go of (1 run in 31 under 32 busy shells).
  It now waits for the middle button to be noted and down, stops the owner before the kill, and checks both buttons
  stay down until they are let go of.
- **A screen gone to is drawn as that screen while its read is out, not as the one left (W5-1571).** With Yam's
  service not answering, ⌘K (Ctrl+K on GNOME), "Session", Return from Access, or Session in the rail, showed Access's
  title, red panel and Requests under the crumb "Session / Access", with the rail on Session, until Session's read
  gave up 10 s later. The page, the inspector and the crumb now wait for the screen gone to, and say "Loading…" until
  it answers.
- **Access's page says once that Yam's service has not answered, with one thing to do and one Stop (W5-1570).** With the
  service running and not answering, Access said "did not load" under its title, then a grey sentence and a red panel
  that made the same point, each ending "Run yam access status in a terminal of your own", and on macOS drew "Stop
  every agent" twice, on the chip and on the page. The red panel now says it once, with what still stops agents and
  the one command to run; the subtitle and the grey sentence are gone, and the chip's Stop is the one Stop. The top
  bar's chip and the foot still name the state, as they do on every screen; since W5-1606 the foot offers no second
  "Ask it again".
- **A terminal in a Dropbear, telnet or Tailscale SSH login is refused as a remote login (W5-1548).** Yam's table of
  remote-login servers named only OpenSSH and mosh, so a terminal under dropbear, in.telnetd or tailscaled was not
  refused by name as a remote login. They are in the table now.
- **The getting-started page says what the mark says with no chip on the screen, and what to do when the service has
  not answered (W5-1549).** The page said the mark says "Stop on the chip stops it."; since W5-1416 it says "Open Yam
  and press Stop to stop it." where no chip is on the screen. And it had no row for "Yam's service is running and has
  not answered". It now quotes both, and says what to do.
- **On Linux, Access no longer names a tray a desktop may not have (W5-1521).** With Yam's service down, Access said
  "Stop, the stop keys and the tray's Stop still stop every agent"; GNOME without AppIndicator has no tray. On Linux
  the sentence now names Stop and the stop keys.
- **The small window says a service that has not answered as the main window does (W5-1547).** With Yam's service
  running and not answering, the small window's chip said "Access not checked" while the main window's chip said "Not
  answering" and its foot "Yam's service is running and has not answered". It now says the service has not answered
  too.
- **A person's approve, deny or resume through a frozen broker says it is running and has not answered (W5-1545).**
  With the broker frozen behind `yam serve`, a write from the app waited a minute and failed 500 with no code, with
  the command line's "End it (kill N) and run this again", which the app read as a stopped service. A write whose
  broker is registered and running is now given a read's time, ten seconds, and fails 503 BROKER_NOT_ANSWERING, as a
  read does.
- **Access's red panel and Session no longer say a service that has not answered must start again (W5-1546).** With
  Yam's service running and not answering, the foot said so, but Access's red panel still offered "Start Yam's service
  again", and Session said nothing can be connected, and what can be, "until Yam's service starts again". The panel
  now offers Ask it again, as the foot does, and Session says "while Yam's service does not answer".
- **A broker frozen behind `yam serve` is said as running and not answering in the app, as serve says it (W5-1536,
  W5-1520).** With the broker frozen, `yam serve` answers the app's read of Access with 503 BROKER_NOT_ANSWERING, and
  the app took only a read with no answer at all as unanswered: on macOS and on GNOME it said "Yam's service stopped"
  and offered "Start Yam's service again" for as long as the broker was frozen. A read that serve answers
  BROKER_NOT_ANSWERING is now the service running and not answering: the foot says so with Ask it again, and the chip
  says Not answering.
- **The chip names an application the request did not list as a person says it (W5-1483).** On GNOME the small
  window's chip said "vgc is using chrome" where the request said Chrome: a click that landed in an application the
  batch's plan did not list kept the name the system gives the process. Such an application is now named from Yam's
  own table of applications ("Chrome"), and one the table does not know as the system names it.
- **On GNOME, a double click, a drag and a click's outcome wait for the desktop to let each press through (W5-1413).**
  mutter holds every click on a window it frames until it has looked at it, 10 to 120 ms in an idle GNOME session, and
  until then the X server has not taken the release or the moves. Yam on X11 sent a double click's second press into
  that hold and refused it as another program's, so only one click went; a drag's moves made during the hold reached
  the window as one; and a click's outcome could come back before the window had the click. Each press, release and
  drag move now waits, for at most half a second, until the X server has taken it; a refusal in the middle of a double
  or triple click says how many clicks were sent. The X11 conformance suite failed multi-click, drag and buttons on
  GNOME, and passes.
- **The X11 clipboard's no-copy case allows for a desktop that keeps a copy (W5-1412).** Under GNOME's mutter it
  failed every run: once Yam's helper ended, mutter pasted its own copy, as the write's sentence now says it may. The
  case reads who holds CLIPBOARD once the helper has ended: nobody, and nothing pastes; or a desktop's keeper, never
  the helper, with a window manager running, said by name.
- **The X11 drag cases say what holds the pointer, and end a drag Chromium begins too late (W5-1402).** Under load
  drop.test.ts failed four cases in a row after 15 s waits for the pointer. What held it was Chromium's drag loop,
  begun after the two-button case's release: the page had a dragstart and no dragend, nothing was down, and an Escape
  let go at once. That case now ends such a drag as a person would and says so, and a wait that runs out names what
  the page saw. A drag Chromium begins after Yam let go is recorded for the driver (W5-1490).
- **The X11 clipboard's retake case proves a retake mid-write on a loaded machine (W5-1403).** W4-75's case left a
  retake between a write's own check and its read-back to chance; with 32 busy shells and no window manager the other
  program woke too late for all 10 writes, 2 runs of 3, and the case failed without having shown it. Every other
  write's read-back now waits for the retake, and each of those must be NOT_TAKEN with the other program never asked
  for its text. The AT-SPI no-tree case, whose bench and 2.5 s lookup outran vitest's 5 s under the same load, checks
  the lookup's own bound instead.
- **Another agent's click during a drag is refused naming the agent that holds it (W5-1484).** Since W5-1418, on
  X11 a click while another agent held a mouse button down across calls was refused "Something has taken the pointer
  for itself, often an open menu", as if a menu held it, instead of CONTROL_BUSY naming that agent: the press's own
  hold on the pointer was taken for another program's. A button down that is not the helper's is now left to the
  broker and to the send, which say whose it is; CI's X11 job failed three of its drag-across-calls cases on it.
- **`yam serve` tells the app a frozen broker from a stopped one (W5-1415, the service's half).** With the broker
  frozen behind a live `yam serve`, Access's reads failed with "Yam's broker did not answer within 10 seconds.", the
  same as for any read past its time, and the app said "Yam's service stopped" and offered to start it, while the
  command line said it was running and had not answered. A read that runs out of time finding a broker that is
  running now fails 503 `BROKER_NOT_ANSWERING`: "Yam's background service (pid N) is running but did not answer
  within 10 seconds." So does a read the broker was found for and then did not answer in its time, which still
  failed 500 with no code.
- **The doctor asks no capture question wherever Yam refuses control (W5-1481).** Where the person's Terminal had
  started the broker, or no broker served, the doctor said "Yam refuses computer control here" and still "ok · macOS
  may ask once whether Terminal may capture the screen": W5-1435's fix skipped it only against another program's
  broker. "Screen capture asked" is now skipped wherever macOS holds a program that is not Yam: "Not asked: Yam
  refuses computer control here, so it does not capture the screen."
- **Access asks no capture question wherever Yam refuses control (W5-1481, Access's half).** Access reads the
  broker's own rows, and the broker's capture row still said "macOS may ask once whether Terminal may capture the
  screen" beside "Yam refuses computer control here". That row is now not asked wherever macOS holds a program that
  is not Yam, or names none, so Access shows no capture question there, and the doctor says the same.
- **`yam access status | tee` in the person's own Terminal says why it is not them (W5-1480).** The CLI had the
  words for a piped output (W5-1434), but the broker's status carried the person check's reason only for a remote
  login, so status still said "Yam cannot tell which agent or person this is". Status now carries the reason for a
  command whose input or output is not a terminal too, and says "Its output is not a terminal, so Yam does not take
  it for you" and to run it on its own, with its output not piped.
- **The cockpit's footer names `g` (W5-1421).** The rail draws "a Agents and tools" and a letter works only after `g`;
  the strip said "g then:", but the footer, the line read for the keys, did not name `g`. It now says "g go to" at
  80, 111 and 120 columns, giving way after Tab and `[ ]` and before `j k`, so a 60-column footer, and Access's
  80-column footer with a request selected, still say `j k move`.
- **A service that is running and has not answered is no longer said to have stopped (W5-1415).** With the broker
  frozen under `yam serve`, Access's read of the person's status ran out of its wait with no answer, and the app said
  "Yam's service stopped" and offered "Start Yam's service again", while `yam access status` said it is running and has
  not answered. The foot, the chip and Access now say "Yam's service is running and has not answered", the foot's
  button asks it again, and its hover says to run `yam access status`, which names the process and how to end it.
- **What the chip's Stop does is read in the window (W5-1482).** On GNOME at scale 2, in a 607×275 window, Stop said
  what it does only in a native tooltip, which the system drew from the pointer past the window's right edge: "Stop
  every a…". Pointed at or moved to with Tab, Stop's words now show under the chip, right-aligned to it and wrapped
  inside the window on a ground of their own, and a screen reader hears them as Stop's description; Stop has no native
  tooltip. The words take no clicks: a click aimed at what they cover lands there.
- **The cockpit's strip says its letters come after `g` (W5-1421).** It drew "a Agents and tools", "f Flows" and the
  rest as if the letter were the key, and nothing on the screen named `g`: on Session, `a` did nothing a person could
  see. The strip now starts "g then:", wherever it has scrolled; at 80 columns with no project open it gives way to
  how many screens need one.
- **A click on the desktop no longer reads as typing (W5-1422).** An agent that only clicked on GNOME's desktop was
  asked about with "high risk: It types and presses keys in this app.": the line "click on the desktop" was not
  counted as the pointer, so the bundle's typing was said as the act, and the desktop is not an app. It now reads
  "It moves and clicks your pointer on the desktop."
- **A clipboard write on X11 no longer promises the text goes when the session closes (W5-1412).** It said the text
  was kept "until another program copies something, or this screen session closes … not in the X server", but on
  GNOME the desktop keeps a copy once Yam's helper ends. It now says the helper holds it while the session is open,
  and that a desktop that keeps the clipboard, as GNOME does, keeps a copy after.
- **The chip names an application as the request does (W5-1420).** On Linux the chip said "vgc is using chrome",
  by the name the system keeps for the process, while the request and the audit named it "Chrome". What the
  person's views are told a batch used is now said in the request's names, the desktop as "the desktop".
- **A program's screen-saver reset is no longer taken for a person's hand (W5-1400).** On an X11 desktop, a video
  player's or a game's `xset s reset` within 3 seconds before a session opened set every device's idle time at once,
  and Yam refused the agent with "Someone at this computer is using its keyboard or mouse" though no one had touched
  anything. Where every device, the XTEST pair included, was used at the same moment, no person did it.
- **A pointer another program holds is refused before anyone is asked (W5-1418).** While GNOME Shell held the
  pointer, a plain click was refused "held by another program", but a shift-click or a ctrl+alt click raised a
  request to use GNOME Shell, about an act that could not run. The plan now asks the X11 helper whether the pointer
  is held, as the send does, and answers such a batch HELD_BY_ANOTHER_PROGRAM before any request is raised.
- **The mark no longer points to a chip that is not on the screen (W5-1416).** Where the stop keys are not Yam's
  (GNOME's own shortcut on them), the mark said "Stop on the chip stops it." even with Yam's window minimised, or
  hidden on GNOME with no tray. With no chip shown it now says "Open Yam and press Stop to stop it."
- **With Yam's service gone, the Access chip says what the foot says (W5-1441).** Once the service had gone after
  it had answered, the chip said "Access not checked" ("Not checked" when narrow) beside the foot's "Yam's service
  stopped". It now says "Yam's service stopped" ("Service stopped").
- **A command whose broker is frozen ends in a sentence, not a stack trace (W5-1414).** With Yam's background
  service stopped (SIGSTOP), `yam access status` said it was waiting, then after a minute ended in an uncaught Error
  and a Node stack trace, telling the person to run the developer command `yam surface broker`. It now says the
  service (by its pid) is running but has not answered for a minute, so nothing was done, and to end it and run the
  command again; it exits 1.
- **The doctor says who macOS holds once, and no capture question where Yam refuses control (W5-1435).** In a
  person's Terminal, against a broker Yam's own screen helper holds, "Screen, pointer, keys" and "Computer control"
  both said the holder, in two wordings, with "This terminal is held by Terminal." beside it, and "Screen capture
  asked" was still ok, saying macOS may ask whether the helper may capture. The first now points to "Computer
  control" below, and the capture row is skipped: Yam captures nothing where it refuses control.
- **A command not on a terminal is told which side, and what to do (W5-1434).** In a person's own Terminal,
  `yam access status | tee f` said "Yam cannot tell which agent or person this is" without the reason, and refusals
  (`yam access os`, `yam pair`) told the person to use "your own terminal", where they were. Status and every
  person-only refusal now say "Its output is not a terminal" (or its input) and to run the command on its own in the
  terminal, with its output not piped, or to do it in Yam's window.
- **`yam surface doctor` over plain ssh names the broker, as it does over `ssh -tt` (W5-1431).** With no terminal, the
  broker refused its rows in words that name no remote login, so the doctor gave its own process's "macOS did not say
  which program it holds … refuses computer control here", and "Open the Yam app" while the app was open. Any refusal
  of the broker's rows as a person's only now says computer control runs in the broker, which tells only a person, and
  that this command is not one.
- **On a Mac without the Command Line Tools, a person's own Terminal is the person again (W5-1430).** W5-1309's fix
  asked `ps` for the path of Terminal's root `login`, but Terminal starts it as "login" and the person's `ps` cannot
  read a setuid program's arguments, so the path never came and `yam access status` still said "an unnamed program …
  Yam could not read which program opened this terminal". Where `ps` gives no path, the table now reads the name the
  kernel keeps for the program it ran, which is all the remote-login check compares.
- **`yam access deny` from a remote login says why, as approve does (W5-1433).** From an `ssh -tt` login, deny (and
  taking back a grant) said "Yam could not tell that this came from you", while approve and status said the login is a
  remote one and to answer in Yam's window or a terminal on this computer. Every person-only refusal now says the
  caller's reason.
- **A command in the app's words breaks only between its words (W5-1419).** Agents and tools' empty state broke `yam
  tool serve --expose` between its two hyphens at 1280x800, so a person copying it from the screen got it wrong. Each
  word of a command is now kept whole; it is copied as written.
- **The doctor counts a terminal whose opener Yam could not read as the broker does (W5-1457).** The broker counts such
  a terminal as a remote login and refuses it the rows, with words that start with "Yam"; the doctor lower-cased that
  first letter before asking, did not see a remote login, and said its own process's measurement instead (the symptom
  W5-1311 fixed for ssh).
- **`yam access requests` says an app's risk apart from what the batch would do (W5-1417).** It read "it would Chrome
  can open local files and addresses, and a drop puts a file into a page.": the broker says a sensitive app's risk first
  among a batch's lines, and the listing put "it would" before it. The risks are now their own lines before "it would",
  as the watch, the app and the cockpit already say them.
- **Access's waiting request holds still as the pause comes and goes, in Linux's fonts too (W5-1405).** At 1280x800 at
  200 % on Linux the request moved 31 px under the pointer: W5-1268 kept a short app's name whole in the least of the
  chip's words, and in Linux's fonts "Claude… is using the whole screen" did not fit beside Access's crumb, so the chip
  took a row of its own while the agent held the screen. The chip now keeps the bar's row while any of its least words
  fit there: the short name whole first, then what it uses begun.
- **A change of the desktop's colour scheme with Yam's window closed raises no error (W5-1410).** With Yam's window
  closed and the app staying for a live grant, a change of GNOME's colour scheme raised Electron's "A JavaScript error
  occurred in the main process: Object has been destroyed" dialog: the main process still held the closed window. It now
  forgets the window when it closes, and follows the theme only into a window that is still there.
- **Closing Yam's window after an agent worked is closing the last window (W5-1411).** The mark is a window that is
  hidden between batches, never closed, so once an agent had worked, closing Yam's window never made Electron say every
  window was gone: on GNOME, which has no tray, no small window appeared and the app stayed running with an attended
  grant live and nothing on the screen. A window that closes now asks whether only the mark is left, and if so does what
  closing the last window does. On macOS the Dock brings Yam's window back while only the mark is left.
- **W5-1285's test asks a broker of its own (W5-1404).** `packages/mcp/test/program-refusal-request.test.ts` assumed a
  test file is a process of its own, and so a server of its own to the broker. Vitest runs several files in one fork,
  and after `launch-refusals.test.ts` in the same fork this process already had three requests waiting, so all four
  refusals named none. The Linux leg failed it in both images. The case now starts a broker in a state directory of its
  own and gives the package's broker back afterwards.
- **The X11 drag cases wait for the pointer to be let go (W5-1249).** Under concurrent load Chromium let go of its pointer grab more than
  500 ms after a drag or a menu ended, and the next drag case's first event was refused `HELD_BY_ANOTHER_PROGRAM`
  (4 of 25 once). Each case and round of `test/x11/drop.test.ts` now waits for no other client to hold the pointer, as
  the helper judges a grab, after its 500 ms floor. Under 32 busy shells they still fail (8 of 19 runs; W5-1402 is open). W4-75's clipboard retake that failed once was taken for W5-1250's case
  (a stale `_NET_SUPPORTING_WM_CHECK`), but with no window manager ever and 32 busy shells beside it it failed 2 of 3
  again (W5-1403 is open).
- **The X11 suite no longer runs its window-manager cases after the window manager has gone (W5-1250).** A manager
  that exits can leave the root's `_NET_SUPPORTING_WM_CHECK` behind, naming a window that is gone; the suite read the
  property alone, so on an X server whose openbox had ended (as the verify's revert runs left one) the cases that need
  a manager ran with none and failed. The suite and `scripts/display-conformance.mjs` now check that the window the
  root names still exists and names itself, and skip those cases, or report a missing manager, when it does not.
- **A person's move just before an agent's first keys on X11 now pauses them (W5-1304, W5-1322).** On GNOME on Xorg a
  pointer move about 0.1 s before an agent's 50-key batch let all 50 keys through, `succeeded`, 5 of 5: the display
  session opens at the agent's first call, and the helper heard a person's hand only from the moment it selected raw
  events, so a move just before that was never heard. The helper now also reads, as its watch begins, the X server's
  own idle time of each of the person's devices (SYNC's `DEVICEIDLETIME` counters, never an XTEST device's or a
  master's), and a device used within the 3 s grace period counts as a person's hand then: the batch is refused
  `CONTROL_BUSY`, and the owner hears of it.
- **Who may type into a terminal is named, never shown by id (W5-1341).** With a grant to a paired agent counted as
  typing into a terminal (W5-1284's paste rule among them), the views said "a_QH54Oek-2OyK may type into a
  terminal": the grant is to the agent's record, which no connection is keyed by, and the broker gave the id back.
  A paired agent is now the name the person gave it, an agent that left the name it had, and a configuration or a
  connection the broker does not hold now "an agent that is not connected" or "an agent that has gone".
- **`yam access status` from a remote login says so, as `yam access approve` does (W5-1362).** For one caller,
  `script(1)` inside an ssh login, approve said "It runs in a remote login over ssh, and Yam does not take answers
  from one", while status said "an unnamed program … Yam cannot tell which agent or person this is". The broker's
  status carries the reason (`you.notAPerson`), and status says approve's words and where to answer instead.
- **The doctor, `yam access os` and Access say the same, true thing of a broker no app holds (W5-1311).** On a Mac
  without the Command Line Tools, a broker a yam command started over ssh has no app above it, so macOS holds Yam's
  own screen helper (osascript) to the permissions. The doctor in the person's Terminal named "osascript" with a
  terminal's sentence ("would let every program it starts"), its steps said to switch osascript on in
  Accessibility, and over ssh the same broker was "macOS did not say which program", of the ssh login's own
  process. Every row names Yam's own screen helper, the step is the Yam app, and over ssh the doctor names the
  broker and says its holder is told to a person only.
- **What each connect choice does is read in the window (W5-1325).** On GNOME at scale 2, "An app on this computer"
  said what it does only in its native tooltip, which the system drew from the pointer to past the window's right
  edge: "An app that is already open. Yam uses it thr…". Pointing at a choice, or moving to it with Tab, now puts its
  words in the line under the choices, which wraps inside the window, and a ready choice has no tooltip.
- **The chip names a short app whole at 607×275 at scale 2 (W5-1268).** Session's chip read "Claude Code is using
  TextE…" where Access's, beside a shorter crumb, read the sentence whole: the least of the chip's words that kept it
  on the top bar's row began the app's name with four characters, so the chip stayed beside the crumb and cut the
  name. An app's name of sixteen characters or fewer is now whole in that least, beside the agent's first word, and
  where the chip's words must give way the agent's name goes first: "Claude… is using TextEdit".
- **Agents and tools says what agents can call and what they called, and the cockpit draws each tool's name whole
  (W5-1265).** The screen said "0 exposed · 0 refused · 0 invocations", "Invocations", "invoker", "No story is exposed
  as a tool" and "Each invocation is a deterministic run with an audit record.", a tool server's words, and the words
  check let them through. It says "2 tools · 1 refused · 0 calls", "Calls", "called by", "offered to agents" and
  "Run `yam tool serve` to offer them; Runs keeps each call."; the words check flags exposed, invocation and
  deterministic outside a command. In the cockpit at 120×40 and 80×24, the Tools list cut "checkout_happy_path" to
  "checkout…" to fit "safe to repeat" beside it; where the two do not fit on a row, "safe to repeat" goes under the
  name.
- **Ctrl+K, "Access", Return goes to Access, and never answers a waiting request (W5-1329).** With a request
  waiting, the palette matched "Access" in every Access action's area, drew its actions before Go to, and Return ran
  Allow the request: "For how long" opened over the request's card. A row whose name starts with what was typed
  comes first, then one whose name has it further in, then one that matched only by its area or its command.
- **The see pass draws Yam's service gone (W5-1263).** With the broker killed under `yam serve`, the window's
  "Yam's service is not running" was drawn only by its own frame test, not by the pass that holds every state to the
  geometry and words checks. The pass draws it now, after two agents and with none, at 1100×732 and at GNOME's
  1214×550 at scale 2, and checks that nothing says an agent is connected, Yam is running, or "No agents". The pass
  had not counted the pinned "Yam's service stopped" as a band the page scrolls under, as it counts the pinned status
  line, and read the error under it at 607×275 as crossing its button.
- **A project's name is no longer read as Yam's words (W5-1363).** The words check flags "portal", a name from
  inside Wayland, and on Ubuntu it flagged it inside a recent project's name, "customer-portal-acceptance-tests", so
  the see pass failed on a word the person chose. The recent projects and the open project's name are marked as the
  person's own, as a flow's text is, and the words check leaves them out; "Project:" beside the name is still Yam's.
- **The small window's More answers is no longer drawn over Deny (W5-1361).** With Debian's fonts, at 380×254
  dark, More answers crossed Deny by 7 px. A ghost button that starts a line is drawn 13 px out, and its mark was
  read again only when the bar of answers changed size; a button that grew once drawn (a font in late) moved Deny
  down beside it with the bar as tall as before, and the mark stayed. The mark is read again when any button in the
  bar changes size too.
- **Keys that were typed are no longer answered as a failure to try again (W5-1305).** Under mutter an approved
  computer_type answered "Yam's mark on the screen could not be hidden from this screenshot in time, so it took
  none. Try again.": the screenshot an input call returns, taken after the keys were sent, failed, and the batch
  that had run was answered failed. Trying again would have typed the keys twice. The batch is answered with what
  it did, and no screenshot.
- **Access says where Stop every agent is when the chip has no Stop (W5-1302).** With no stop keys and no agent
  connected, the You panel said to stop agents "with Stop on the chip", while the chip read "No agents" and showed no
  Stop. It names Access's own Stop every agent button first, and the chip's Stop for when an agent works.
- **A long prompt in the cockpit no longer pushes the header off the terminal (W5-1321, W3B-55).** At 80×24, d's
  deny prompt ("Deny Claude Code's request to start … : once, or always") and w's took two rows while the screen
  was given room for one, so the frame was a row too tall and the header scrolled out. A prompt's line is given the
  rows it wraps to, up to three.
- **The cockpit's header says no project is open while a pause shows (W5-1320).** At 80×24 with no project open
  and "Paused: computer in use" showing, the header gave up "no project open". The chip now says itself in its fewer
  words first, until "no project open" fits beside it.
- **An agent's request for access says each ask once (W5-1324).** A request an agent made for three asks on any app
  said each of them twice in Access and the watch: under "Wants to" and again, word for word, under "It would". Only a
  request a call made, for what that call would do, has "It would" lines now.
- **W4-22's four-line floor in the small window is guarded again (W5-1272).** With the request box's min-height put
  back to 5.5em, every test still passed. small-read.test.ts now reads the box's own floor at both of the window's
  sizes, and fails at 5.5em (72 px).
- **The support matrix no longer quotes Yam for rows nobody ran (W5-1261).** Its Wayland and Windows rows put
  sentences in Yam's mouth: the Wayland one was the script's own, and Windows' is no longer said on win32. Both rows
  read "not run" and say why, from the record.
- **A small chip still says another program paused agents (W5-1264).** At 607×275 at scale 2 the chip for another
  program's input said only "Paused", where a person's pause said "Paused: computer in use". It says "Paused:
  another program" there now.
- **What Yam tells a paired agent calls it by the name you gave it (W5-1316, W5-1327).** "Yam asked the person to let
  vg-client …" named a paired agent by its MCP client's name while Access and the log named it vga. A paired agent is
  called the name the person gave it, renamed with it; an unpaired one, its client's name, as before.
- **The see pass draws the pause for another program and Yam's give-back (W5-1263).** No state drew "Paused:
  another program's input", and "Yam puts the keyboard back in …" was only in its own frame test, so the contact
  sheet lacked both. Session, Access and the small window draw each now, at every size and in both themes, under the
  words check.
- **The ax doctor says macOS may be asking you (W5-1312).** Run in a Terminal, its System Events check raised macOS's
  "Terminal wants access to control System Events" and then printed only "could not be asked… run it again". A check
  that times out now says that macOS may be asking in a window of its own, that the question is the person's to
  answer, and where Automation's settings are.
- **Closing Yam on a GNOME with no tray leaves the small window (W5-1317).** On Ubuntu's GNOME with the AppIndicator
  extension off, Yam took "ubuntu:GNOME" to mean a tray, so closing it with an attended grant live left it running
  with no window and no mark anywhere. Whether a tray is seen is now asked of the session bus
  (org.kde.StatusNotifierWatcher), when the window closes too; the desktop's name decides only when the bus cannot
  be asked.
- **A request still waiting after a new login names its agent (W5-1307, W5-1319).** Its connection was gone, and
  Session's card read "an agent Yam does not know asks you to" while the notification named the agent. The card
  names it by the agent's record the request carries; a snapshot no longer shows a connection's id.
- **With Yam's service gone, the chip's Stop says it stops every agent (W5-1315).** It read "Yam's service stopped"
  beside a red "Stop", which a person reads as stopping the service. The button reads "Stop every agent" then.
- **A request for one app says why of that app (W5-1271).** A request to type into gedit alone read "It types and
  presses keys in these apps."; it reads "in this app." now, and "these apps" for more than one.
- **The cockpit's reviewed frames of a stop say what the cockpit says (W5-1269).** Two frames on the contact sheet
  read "You stopped every agent in cockpit.", drawn from a fixture's "You (cockpit)", which no code writes. The
  fixtures use STOPPED_BY's values, and a test keeps every stop the cockpit's tests draw to those values.
- **A notification of a request into a terminal says what the agent would do (W5-1306, W5-1318).** Its title read
  "vga wants to xterm runs commands as you: allowing it allows everyth…": the terminal's risk, which the request says
  first, was taken as the action. The risk is said in the body; the title reads "vga wants to type into xterm: …".
- **The app's reads of Access end when Yam's service itself never answers (W5-1314).** With `yam serve` frozen and
  its broker killed, the chip and the foot said "Yam is running" 30 s later: the renderer's reads had no time limit.
  The status, agents and permissions reads now end after 12 s, past the service's own 10 s for its broker, and the
  app says the service is not running.
- **A frozen broker is said in one wait, by the app and the command line (W5-1300).** With Yam's broker
  stopped by SIGSTOP and `yam serve` up, Access, the chip and the foot said "Yam is running" 35 s later: the load read
  the status, the agents and this computer's permissions one after another, each given its 10 s. They are asked
  together now. `yam access status` waited up to a minute in silence; it now says at once that the service is running
  and has not answered, and that it waits up to a minute.
- **A call that leaves out its session is asked to name one (W5-1283).** A clipboard write with no session field
  answered OUTCOME_UNKNOWN "Cannot read properties of undefined (reading 'trim')"; it now answers SESSION_NOT_FOUND
  "No session was named.", as a blank one did (W4-134).

- **Design §8 quotes another program's refusal as Yam says it (W5-1246).** It quoted "Another program is sending keys
  or clicks to this computer…"; the shipped sentence is "Another program on this computer is sending keys or clicks.
  Nothing was sent; try again once it has stopped for 3 seconds."

- **The getting-started page pairs Allow for an hour with `--until 1h` (W5-1266).** It gave `--until 2h`, while the
  app sends 1h.

- **The computer-control getting-started page no longer quotes sentences Yam does not say on Windows and Wayland
  (W5-1260).** It said Windows answers "Yam cannot control the whole screen on this kind of computer yet." and Wayland
  "On Linux, the whole screen is X11's for now." On win32 the head picks the Windows driver, no code says the Wayland
  sentence, and nothing tells a Wayland session apart. The page now says Windows is built and not run on a real
  computer, and that Wayland is not told apart, so to log in to GNOME on Xorg.

- **The words check knows Wayland's own names (W5-1262).** Contract step 9 puts the portal, xdg-desktop-portal,
  PipeWire, D-Bus, mutter, XWayland and the restore token into a drawn string and expects the words pass to fail; no
  rule knew one of them, so the mutation left it passing. A new rule, wayland-term, flags them.

- **The access log says nothing was sent for an act that named no open session (W5-1313).** A `surface input` with no
  session failed SESSION_NOT_FOUND, and `yam access log` read "An unnamed program, in session : typed 7 characters
  (what came of it is not known). It did not run to the end." It now reads "would have typed 7 characters (not sent).
  Nothing was sent: it named no session that is open.", and an empty session is not named.

- **`yam access grant … --agent <name>` grants to the paired agent of that name, or refuses (W5-1326).** `--agent vga`
  answered "Granted g_…" and listed the grant under vga, but its principal was the string "vga", which no agent is, so
  it applied to nobody; by id it held. A paired agent's name now means its id, and a name no paired agent has is
  refused, with nothing granted.

- **A pointer grant on a terminal counts as typing there while a program set to Allow may use the clipboard
  (W5-1284).** W4-43's paste rule read stored grants only, and the clipboard a known program set to Allow gets while
  Clipboard is Allowed is made at its next call and kept nowhere: with the pointer granted on gnome-terminal,
  `terminalTypists` was empty and the watch's approve answered 200. Now any program set to Allow, with Clipboard
  Allowed, counts.

- **A pty of its own inside an ssh login is no longer the person on Linux (W5-1280).** `script -qc 'yam access approve
  …' /dev/null` in an ssh shell leads a session of its own, with `script` as the opener, and the `sshd-session`
  processes above it, whose program Linux will not say, were skipped: the request was approved. A process the check
  cannot read now refuses when it calls itself a remote-login server, anywhere up the line. A pane of a tmux server,
  or a pty opened by a child that left the login for pid 1, still has no line to the login, and is open (W5-1280).

- **On a Mac without the developer tools' python3, a person's own Terminal is the person again (W5-1309).** Terminal's
  root `login` leads the shell's session, and without python3 `ps` reads it while `lsof` cannot, so the remote-login
  check took it as an opener it could not read: status named the person an unnamed program, deny was refused and `yam
  ui` was not a person's view. Only under script(1) did it pass. The check now asks the kernel which program such a
  process runs, as it already did above the line, and refuses one it will not name or one that is a remote-login
  server.

- **Agents and tools in the app says `yam tool serve` offers its tools to agents, over MCP (W5-1231).** It said
  "exposes them over MCP", where the cockpit already said it in a person's words (W5-1224).

- **In a window too short to pin it, a waiting request is part of the page and scrolls with it (W5-1205).** At
  GNOME's 1214x550 at scale 2 (a 607x275 page) the request on Session, pinned under the top bar, scrolled as a whole
  inside the page and scrolled again inside itself, its first ask cut by the inner box, and More answers went below
  the window where no scroll reached it. Below 340 px high the request is laid out whole in the page's one scroll,
  under the pinned top bar; at 640x400 (1280x800 at 200 %) and taller it is pinned as before.
- **The app's Agents and tools says what a tool does in a person's words, as the cockpit does (W5-1224, the app's
  half).** Beside each tool it said "idempotent" or "side effects" under a "side effects" column, the tool's inspector
  "Side effects: idempotent" or "declares side effects", and Refused "Every exposed story is idempotent.". It says
  "safe to repeat" or "changes things" under "Run again", "Run again: safe to repeat" or "changes things each time",
  and "Every exposed story is safe to repeat.".
- **Recent tells two agents of one name apart, as Access and Agents do (W5-1204).** With two connected agents that
  both call themselves "claude-code", Access and Agents said "claude-code #1" and "claude-code #2" and Recent said
  "claude-code" on every line: "You allowed claude-code's request to …" named the agent in its sentence, where the
  number was not put, and a request answered and gone from the list lost its asker. Recent now says the number in the
  sentence too, and the window remembers who asked each request it saw. A line about no request (a share, a stop) and
  a request answered before the window opened still read the name alone: the record's line carries no agent's id.
- **The window's foot follows a resume main wrote with Yam's service gone (W5-1202).** After a stop and then the
  tray's "Let agents act again" with the service gone, Access's foot still said "Stopped every agent.": no event tells
  the window. Main's resume now sends its words on `access:resumed-on-disk` to the main window and the small one
  ("Agents can act again.", or why agents are still stopped), as it sends a stop it wrote (W5-1063); the preload
  exposes `onResumedOnDisk`, and the foot says it in place of the stop.
- **A typed act refused for a key someone else holds says it is a hand, not a missing permission (W5-1226).** An act
  nobody was asked about, refused because a person held a modifier key, answered `PERMISSION_REQUIRED` (with
  `details.outcome: "KEY_HELD"` and a wait for release), which sends an agent to ask for a permission no answer gives.
  It is now `CONTROL_BUSY` with `next: wait-for-release`, as a person's input is and as the allowed act's ran-out
  refusal already was; `details.outcome` still says `KEY_HELD`. A modifier the agent itself holds is unchanged. Design §8's
  "An act the person has just allowed" now says how a held key is waited out (W5-1026) and why `KEY_HELD` is not a
  contract error code.

- **An agent's first type after the person allowed its connect in the cockpit types where it was going to (W5-1028).**
  MCP's `computer_type` connects, then types. The person allowed the connect ("see everything on your screen") in the
  cockpit, its key left the keyboard in the cockpit's terminal, and the input, planned into that terminal, was refused
  "That would reach the program where a person answers Yam's requests…" with nothing typed: the keyboard was given back
  only after an answer to the act's own request. The broker now reads the window with the keyboard as a connect is
  asked (the display adapter's `keyboardWindowOn`, through a driver opened only to look), and the connection's next
  input gives the keyboard back to it by the cockpit's and the watch's rule: only where the keyboard is in a terminal
  the view that answered runs in. The log keeps `keyboardBack` with `answeredIn`. A later act, an answer from
  `yam access approve`, or another terminal is refused as before.

- **A request's "it would" line says each ask in its own words, and a wildcard in words (W5-1222).** A request for
  clipboard.read, screen.view and input.pointer on every app read "read what is on your clipboard; use anything (*);
  use anything (*)": the broker wrote `*` as "anything (*)", and both screen.view and input.pointer said "use". It now
  reads "read what is on your clipboard; see the windows of any app; move and click your pointer in any app", and names
  before a wildcard read "start git, and any other program", in screens' words for the request's rows. Requests already
  stored keep the line they were asked with.

- **The window's foot follows a resume main wrote with Yam's service gone (W5-1202, the window's half).** After a stop
  and then the tray's "Let agents act again" with the service gone, Access's foot still said "Stopped every agent.":
  no event tells the window. The window now hears main's `onResumedOnDisk`, as it hears a stop main wrote (W5-1063),
  and says it in the foot in place of the stop. Main's send of `access:resumed-on-disk` and the preload's are to come.
- **With Yam's service gone and `yam serve` still up, the app says the service is not running (W5-1023, W5-1025).**
  With the broker killed, the foot kept "Yam is running", the chip "2 agents connected · Stop" (or "No agents"), and
  Access "2 agents connected · 0 requests waiting · 6 permissions given" with both agents "connected"; with no agent
  ever connected it read "No agents" and "0 agents connected · …", like no agent set up. Access's failed read of the
  person's status (its red panel, W5-1185) is now the service gone for the chip, the foot, Access's header and rows,
  as a stream that ended is: the foot says "Yam's service stopped" with Start Yam's service again, the chip "Access
  not checked" with Stop, and Access "Yam's service is not running, so no agent can use your computer through Yam.
  Stop, the stop keys and the tray's Stop still stop every agent." It runs again once a read answers. While
  `yam serve` is up, Start Yam's service again reads the screen again (its next read starts the broker); it reopens
  the project only once `yam serve` is gone. The app learns of the kill on Access's next read, within 15 s.
- **A request or a grant for every app says so in its own words (W5-1211).** A request for clipboard.read on every app
  read "read what is on your clipboard anything", the scope's word glued to a sentence already ended; "use the app
  anything", "see the windows of anything" and "see the windows of gedit, and anything else" read wrongly too. It now
  reads "read what is on your clipboard", "use any app", "see the windows of any app" and "see the windows of gedit,
  and any other app", each permission with its own noun (address, page, program, folder, host, project, anyone).
- **The banner reads as English with the broker's own words for programs that are not agents (W5-1206).** With
  every agent and programs that are not agents able to use Yam, it read "Every agent and programs you run that are
  not agents can use Yam right now" (or the two the other way round): the broker names them "programs you run that are
  not agents", which the banner listed as a name. In either order it now reads "Every agent, and every program you run
  that is not an agent, can use Yam right now", as the broker's terminal refusal says it.
- **On macOS the menu-bar item is Yam's mark, not a plain dot (W5-1024).** Among a menu bar's other dots a person could
  not tell which was Yam's without opening each. It is now the brand kit's small mark (leaf, stem and tuber), still a
  template image so macOS tints it, drawn at 32 px and loaded at scale 2, so it is 16 pt and sharp on a Retina display;
  it was shrunk to 16 px before. Linux and Windows keep the ringed green dot (W5-53).
- **A modifier key the person holds is their hand: an act they allowed waits for it, and one refused can be asked
  again (W5-1026).** With shift held 9 s, a typed act the person had just allowed was refused at 6.1 s "Someone is
  holding a modifier key, which would change what is typed. Nothing was typed." with `retryable: false`: a held key
  sends one event as it goes down, so the 3 s grace ran out while it was still held, and the refusal said nothing of
  what to do. The helpers (macOS, X11, Windows) now mark a key someone else holds, the display surface gives that
  refusal `next: wait-for-release` (so `retryable: true`), and the broker waits it out as it waits out a hand, within
  the call's time; one the agent itself holds is unchanged.
- **The app's "Waiting for you" note says what each number counts (W5-1189).** With a request and an act not sent
  yet it read "1 · 1 not sent yet"; it now reads "1 request · 1 not sent yet". The cockpit's title says one number
  (W5-1187).
- **With Yam's service gone, Access's Requests column no longer repeats the red panel (W5-1185).** It read "Yam could
  not check who may use your computer, so there is nothing to show here yet." while the red panel beside it said the
  same, with its fix. It now reads "Nothing to show here yet." and the reason is said once, in the panel.

- **With no project open, the cockpit says so in words, on its header and its tab row (W5-1188, W5-1158).** The
  header read "yam Session yam", the folder's name where an open project's name goes, above a tab row that wrapped
  the screens needing a project in brackets, "p (API) d (Data)", which said it to nobody. The header now reads "yam
  Session  no project open", and the tab row lists those screens last, after "need a project:", with no brackets
  ("… t Settings  need a project: f Flows  b Bindings …"); where they are past the row's end, "need a project: ›".
- **At 80x24 with agents connected, the cockpit's header still says "no project open" (W5-1208).** With two agents
  connected and two sessions open it read "yam Session ● 2 agents connected · ^x stop 2 sessions open live 80×24":
  "no project open" was the first thing given up. The session count gives way for it now, and the tab row's end, which
  read "need a project: ›" with nothing after it, reads "6 more need a project ›".
- **The cockpit's stopped chip says its way out in the app's words (W5-1221).** It read "Agents stopped · R on Access
  resumes", and on Access "R resumes"; the app, the tray and the docs say "Let agents act again". It now reads "R on
  Access: let agents act again", and on Access "R: let agents act again".
- **On the cockpit's Access, the request the cursor marks is the one a and d answer (W5-1223).** At 80x24 with three
  requests waiting, ▌ marked claude-code's request while the line under the panes said "“Request from Gemini” is hidden
  at this width": the inspector, and a and d with it, held the request chosen with Enter or the first one, so a person
  reading the marked card and pressing a would have allowed Gemini's. Moving onto a request now chooses it; moving onto
  a permission under the requests keeps the request chosen before.
- **The cockpit's Agents and tools says whether a tool is safe to repeat, in words (W5-1224).** It read "idempotent"
  and "side effects" beside each tool, "idempotent true" in its inspector, "every exposed story is idempotent" under
  Refused, and "yam tool serve exposes them over MCP". It now reads "safe to repeat" or "changes things", "run again
  safe to repeat", "every exposed story is safe to repeat", and "yam tool serve offers them to agents, over MCP".

- **The cockpit's Waiting title says one number with a request and an act not sent yet (W5-1187).** At 80x24 it read
  "2 Waiting for you · 1 · 1 not sent yet", two bare numbers, neither saying what it counts. With both waiting it now
  reads "Waiting for you · 2": all that waits for the person, each row under it saying what it is ("Allowed once, not
  sent yet: …" for the act). With one kind, it reads as before.

- **The broker's refusal of a terminal view's Allow reads as English (W5-1186, the broker's half).** With every agent
  and programs that are not agents allowed to type into a terminal, it read "Every agent and programs you run that are
  not agents may type into a terminal, …", one and many mixed. It now reads "Every agent, and every program you run
  that is not an agent, may type into a terminal, …", as Access's banner says it.

- **`yam access watch` and `yam access requests` say what the agent would do first, and what Yam does as its own
  sentence (W5-1133, the CLI's half).** A request to type into gedit read "it would: Yam puts the keyboard back in
  gedit, then types", the line for what Yam does itself printed as the first thing the agent would do. Both now read
  "it would: type into gedit: …" and then "Yam puts the keyboard back in gedit first.", as the app and the cockpit
  say it.

- **The app's Access says Yam gives the keyboard back, after what the agent would do (W5-1133, the app's half).** Since
  `@svatah/yam-screens` carried Yam's own line apart (`yamDoes`), Access drew it nowhere: a request to type into gedit
  read "It would type into gedit: …" and never said that Yam puts the keyboard back first. Its row and its inspector
  now say "Yam puts the keyboard back in gedit first." as its own sentence after "It would …"; it is not counted among
  the lines read before Allow.

- **Access's "Stop every agent" row says GNOME's hold on the stop keys in sentences (W5-1176).** It read "with Stop on
  the chip: GNOME's own shortcut for "cycle panels backward" holds Ctrl+Alt+Shift+Esc. To keep the keys for Yam,
  run: …", two sentences joined by a colon. It now reads "Stop on the chip stops them. GNOME's own shortcut for
  "cycle panels backward" holds Ctrl+Alt+Shift+Esc. To keep the keys for Yam, run: …".

- **The Linux .deb names its maintainer, so dpkg no longer warns about it (W5-1139).** Once Yam's .deb was installed,
  `dpkg -l` and `dpkg -L` warned "missing 'Maintainer' field": the maker takes it from package.json's author, which
  Yam has none of. forge.config.ts now gives it ("Yam <https://yam.svatah.com>", until the owner names a contact).

- **The tray's "Let agents act again" with Yam's service gone asks through Yam's own `yam`, and never shows an
  agent's sentence (W5-1134).** The resume connected from the app's main process as the app, and the registered broker
  refused it PERSON_ONLY: a broker proves the app's channel by the connecting process's parent being Yam's, true of the
  app's children and not of main. Agents stayed stopped and the tray's first line read "Only a person can do this …
  an agent is told only about itself." Main now runs the bundled `yam access resume` as a one-shot child, as it runs
  its other children, with the registry and its state dir; the trust rule is unchanged. A refusal that is the agent's
  sentence is said as "Agents stay stopped: a broker did not take this click as yours. To let them act again, run yam
  access resume in a terminal." (The CLI's half, declaring the app's channel in that child, is open.)

- **Access offers to free the stop keys again once GNOME holds them again (W5-1131).** After "Free the keys from
  GNOME", a person who ran the undo Access gave them (`gsettings reset … cycle-panels-backward`) still read "The stop
  keys are Yam's again", with no button, while GNOME's shortcut held Ctrl+Alt+Shift+Esc and the keys stopped nothing.
  Main re-read GNOME's shortcuts (34873350) but told only the service, which sends no event for it, and the row kept
  the button's answer over any later report. Main now tells the window each report it gives the service, and the row
  follows the newest one: when it says GNOME holds the keys, the reason, the command and the button come back.

- **The tray's "Let agents act again" with Yam's service gone lets agents act again (W5-1134, the CLI's half).** Yam's
  app now runs `yam access resume` once as its own child for it (YAM_PERSON_CHANNEL=app), and the CLI always said it
  was at a terminal, so the child, which has none, was refused and agents stayed stopped. With that variable the
  resume says it comes from Yam's app; the broker still proves it by the parent's executable, so a program under a
  shell that sets the variable is refused as before.

- **A person's call that the broker refuses as not theirs carries a sentence for the person (W5-1134, the broker's
  half).** With Yam's service gone, the tray's "Let agents act again" was refused, and the tray's first line was the
  sentence for an agent: "Only a person can do this, from Yam or from their own terminal: … an agent is told only
  about itself." The refusal now also carries, in its error's details (`forPerson`), "Yam could not tell that this
  came from you, so nothing was shown or changed. Do it again in Yam's window, or with yam access in your own
  terminal." for Yam's own surfaces to show. The message an agent or a script reads is unchanged.

- **`yam bindings verify` opens and waits on each page once, however its bindings' ids interleave (W5-1191).** The
  bindings were checked in id order, and a page was opened, and its 2 s wait begun, each time the next binding's page
  was not the last one's. The fixtures' 30 bindings are on six pages that interleave in id order, so verify said nine
  pages and waited nine times: 19.7 s on the GNOME guest for 30 drifted bindings, 18.5 s on the Mac. Each page is now
  checked once, in the order its first binding comes, with every binding recorded on it: six waits, 12.5 s on the Mac.
  `--json` keeps the store's id order.

- **`yam access log` says an act nothing sent would have happened, not that it did (W5-1140).** A type-only batch
  allowed once and taken back while it waited read "typed 29 characters (refused). Refused: what you allowed changed
  while it waited, so nothing was sent." and "Yam put the keyboard back in gedit, where you answered in Yam's window,
  before it typed." (g9 on GNOME). An event that was refused, not run or not sent now reads "would have typed 29
  characters (refused)", as the log's refusals already say "it would have reached …", and the give-back says "before
  it typed" only when something was typed after it.

- **A request's card in the cockpit keeps its asker's name in view while Down reads through it (W5-1137).** At 80x24
  with two requests waiting, a card taller than the Waiting pane was read a row at a time, and its first row, who asks,
  went above the pane while the foot still offered "a allow". The card's first row now stays at the top of the pane
  while the rows under it scroll.
- **The banner that says who can use Yam reads as English (W5-1186).** It read "Every agent and programs you run that
  are not agents can use Yam right now", one and many mixed. It now reads "Every agent, and every program you run that
  is not an agent, can use Yam right now", and "Every program you run that is not an agent can use Yam right now" when
  those are all; the line about who may type into a terminal says it the same way.
- **The cockpit's grant to programs that are not agents names them in whole words (W5-1136).** At 120x40 and 111x33
  the "What agents may do" row read "programs y…ot agents": the name column cuts a name in its middle, which tells two
  agents' names apart and cut these words in two. Where the column is narrower than the words, it reads "non-agent
  programs" (`shortWho` in `@svatah/yam-screens`).
- **A request that gives the keyboard back says what the agent would do first, and what Yam does as its own sentence
  (W5-1133).** A request to type into gedit read "It would Yam puts the keyboard back in gedit, then types; type into
  gedit: …" in the cockpit's Waiting card, its inspector and its answer box: the line that says what Yam does itself
  was drawn as the first thing the agent would do. `@svatah/yam-screens` now carries it apart (`yamDoes`, and
  `yamApart` for any other view), and the cockpit says "it would type into gedit: …" and then "Yam puts the keyboard
  back in gedit first."
- **The palette lists what can run first (W5-1184).** After typing "b" in the app's palette, six "Not available now"
  rows came before Bind targets, the one that could run. With a query, the rows that can run now come first in each
  group, in their usual order, and the others follow, still shown greyed with why. The full list keeps its order.
- **Nothing shows as a strip under the inspector's pinned request heading (W5-1183).** At GNOME's 1214x550 at scale 2,
  after Read and allow, the line the page stopped across the edge of the pinned "Request from claude-code" drew its
  lower part there: a dashed strip of fragments under the heading. What scrolls under the heading now fades into it,
  as under the top bar, and only once the request has scrolled under it; at rest nothing after the heading is faded.
- **A Connect that failed says why beside Connect in a small window too (W5-1182).** At GNOME's 1214x550 at scale 2,
  Connect to a page with the browser not installed said "… so the page could not open." only in the line pinned at
  the window's foot, which took 60 of the window's 275 points with its Install the browser and Details and was drawn
  over the address and the Connect just pressed. Where the window is a page that scrolls, the reason, its Install the
  browser and Details are now said once, in the panel under Connect, brought into sight as before, and the pinned
  line does not say it again or cover anything.
- **The app numbers two connected agents of one name, as the cockpit does (W5-1181).** Two agents that both called
  themselves "claude-code" were two identical rows in Access's Agents list, each with its own Stop, while the cockpit
  beside them said "claude-code #1" and "#2". A person could not tell which Stop stopped which, nor which of the two
  had asked. The app now names each by the order it connected in, "claude-code #1" for the first, wherever it names
  one: the Agents list and its Stops, the request and its inspector, the chip and Recent.
- **"A page" stops saying ready once Connect has found its browser missing (W5-1172).** The broker believed a probe
  that found the browser for as long as it ran: with the browser uninstalled, or a Playwright whose build is not
  installed, Connect said "Executable doesn't exist" while "A page" kept saying ready until the broker restarted. A
  Connect that fails because the browser is missing now drops that answer, and the next readiness read asks again and
  says what to install. A Connect that fails for anything else keeps what the probe said.
- **Yam gives the keyboard back after an Allow in the cockpit too (W5-1171).** An Allow answered in `yam` left the
  keyboard in the terminal the cockpit runs in, and a batch that only typed into gedit was refused, as it was for
  `yam access watch` before W5-1126. The cockpit is a person view in a terminal, as the watch is: the broker gives the
  keyboard back to the window the agent asked to type into when the window with the keyboard is owned by a process
  the answering cockpit runs under (never by a title), under the same conditions. Another terminal, a cockpit over SSH
  or inside tmux, and `yam access approve` are refused as before. `yam access log` says "where you answered in the
  cockpit (yam)".

- **The cockpit's status line says the screen's title whole, or "yam" alone (W5-1157).** At 111x33, beside "claude-code's 2
  requests wait · Paused: another program is sending keys or clicks", the title was cut to "yam Ac…". The chip keeps
  its whole wording, and where the title does not fit whole it is left out; the tab row under the line names the
  screen.
- **After you answer one of two requests in the cockpit, the other is chosen and drawn from its name (W5-1156).** At
  80x24, with an agent's two requests waiting, allowing the second once left the cursor on a permission under the
  first, and Access's Waiting pane showed that request's card without its first line: "high risk · it would click in
  gedit" with no name of who asked. The cursor now stays on the request it was on while it waits, and moves to the
  request that still waits once it is answered, its card whole from the asker's name.
- **The last answer's line goes when you open another screen (W5-1086).** "You allowed what Claude Code asked." stayed
  in the status bar on Agents and Flows, where nothing it answered was shown. An answer now goes with the screen it was
  said on, as a failure does; one whose action opens another screen is said there.
- **With Yam's service gone, the tray's "Let agents act again" works (W5-1073).** It was greyed while the tray's Stop
  worked, so a stop made from the tray needed a terminal to undo. The tray's own click now resumes as `yam access resume`
  does: the app's own state on disk first, then each broker told, naming its stop; nothing else reaches it.

- **The cockpit's Agents list draws an agent that connected and went several times as one line (W5-1116).** Each time
  claude-code had connected and gone was a row of its own, nine rows of one name, and after a stop "10 agents not
  connected now" counted connections for two agents. The gone ones are now listed under the agents connected now, one
  line for each, its latest connection's, with "connected 9 times" under its name; the count says agents. The rule is
  screens' `foldGone`, for the app's Access to use too.

- **The broker says "programs you run that are not agents", not "every script" (W5-1161).** Its own name for a grant
  to unattributed callers reached `yam access status`, `yam access log` and its refusal sentences as "every script",
  which read as every script an agent writes, while Access already said "programs you run that are not agents". The
  broker now says Access's words, and its sentence for a terminal view's answers joins the names "a, b and c", as
  Access's banner does.
- **"A page" no longer says ready while Connect says the browser is missing (W5-1088's cause).** The service's
  readiness probe asked the Playwright that surface-control resolves where its browser is, while the playwright adapter
  launches with the one it resolves itself; two installs or two versions give two browser paths, so the probe found one
  that exists and the launch looked for another. The playwright adapter now registers how it answers readiness, from
  the Playwright it launches with, and the probe asks it; a process that never registered the adapter asks its own, as
  before.
- **Yam gives the keyboard back after an Allow in `yam access watch` too (W5-1126; the owner, 2026-11-04: "Cover the
  watch too").** Answering in the watch left the keyboard in the terminal it runs in, where no agent may type, so an
  act that only typed into gedit was refused ("The keyboard went to the program where the person answers Yam …").
  Now, when the watch's own process sent the Allow and the window with the keyboard belongs to a process that watch
  runs under (X11's `_NET_WM_PID`, macOS's frontmost application; never a title), Yam gives the keyboard back to the
  window the agent asked to type into, as after an Allow in Yam's window, on the same conditions. Another terminal,
  a watch over SSH or inside tmux whose chain reaches no window's process, or an answer from `yam access approve`:
  refused as before. `yam access log` says "Yam put the keyboard back in gedit, where you answered in yam access
  watch, before it typed."
- **With Yam's service gone, the red panel's "Start Yam's service again" starts it (W5-1065).** It had the foot's name
  but loaded the screen again, which fails while the service is gone; it now does what the foot's button does.
- **An agent's own Stop says the agent's name, "Stopped claude-code." (W5-1064).** The window passed only the agent's
  id to the main process and said the registry's "Stopped p_yY8ONS77sWed."; it now passes the name Access shows the
  agent by, and the foot says it.
- **After the stop keys or the tray's Stop with Yam's service gone, the window says agents were stopped (W5-1063).**
  The main process wrote the stop and said so on the tray's first line only; the window's foot kept "Yam's service
  stopped" and nothing said agents were stopped. Main now sends its words to the window, and the foot says them as
  the window's own Stop does.
- **On GNOME, Access offers to free the stop keys from GNOME's shortcut (W5-1061).** GNOME's default
  cycle-panels-backward holds Ctrl+Alt+Shift+Esc, and Mutter takes the keys from Yam after any keyboard change, so they
  stopped nothing after their first use. Access's stop-keys row now has "Free the keys from GNOME": only that click, in
  Yam's own window, clears exactly GNOME's shortcut on the keys (`gsettings set <schema> <key> "[]"`, keeping any other
  accelerator it holds), registers Yam's keys again and reports them. Access then says the keys are Yam's again and
  gives `gsettings reset <schema> <key>` to put GNOME's shortcut back, or says what gsettings said. It refuses off Linux
  and without gsettings, and nothing else reaches it: not at start, not the tray, an agent, the service or the CLI.
- **While GNOME holds the stop keys, the app says so and promises only Stop on the chip (W5-1071).** Access's "Stop
  every agent" said "… is taken by another app" and dropped the chord report's reason; it now names GNOME's shortcut
  and gives the command that frees the keys, whole, as code. The mark on the screen said "Ctrl+Alt+Shift+Esc stops
  it." while those keys stopped nothing; while they are not Yam's it says "Stop on the chip stops it."
- **On GNOME, Access and the cockpit name GNOME's shortcut on the stop keys and give the command again (W5-1111).**
  Main's chord report says "… To free them, run: gsettings set …" since its reason was shortened to fit the service,
  and the stop keys' words looked for the first wording, "To keep the keys for Yam, run: ", and a reason starting
  "GNOME ". Merged, both views said "taken by another app" and gave nothing to do. The words read both.

- **Access's gone agents are one line each, with how many times they connected (W5-1116).** Under "not connected
  now", each time an agent had connected and gone was a row of its own: on the GNOME guest nine rows of claude-code,
  and the fold said "9 agents not connected now" for two. Now an agent's gone connections are one line, its latest,
  with "connected 9 times" beside its name, and the fold counts agents. A paired agent and one that only gives the
  same name stay apart, as do two in different folders.
- **Record's Details shows the page's own error text after a failed bind (W5-1107's renderer half).** With the base
  URL down, Record's red panel said "The page at … did not answer: nothing is listening there …" and drew no Details:
  it read only the message, which is in a person's words, and Playwright's own text ("page.goto:
  net::ERR_CONNECTION_REFUSED … Call log: …"), which the service now passes on as `details`, was nowhere in the
  window. Details, closed, now shows the service's `details` when it gives them, and never repeats the panel's words.
- **After Connect fails for a missing browser, "A page" no longer reads "ready" (W5-1088).** In Session's "What you
  can connect to here", "A page" kept the service's "ready", read before the Connect, beside the foot's "The browser
  Yam drives is not installed on this computer, so the page could not open." The list now follows the failure's own
  kind: "A page" says "not here" and "Needs the browser Yam drives, which is not installed.", until the next action
  (installing the browser, Look again) gives the list back to the service. The kind stays choosable, so Connect can
  be tried again after a browser installed in a terminal.

- **The cockpit draws a sentence its pane's edge would cut whole, or not at all (W5-1089).** At 120x40 Access's
  Known programs note ended "Ask or Deny only: any program can call / itself this; pair the agent to allow" over
  the pane's border, and a person read half an instruction. A line other than the chosen one that the pane's top or
  bottom edge would cut is left blank; the scrollbar says there is more, and moving down brings it in whole.
- **Access says "programs you run that are not agents", and its banner starts with a capital (W5-1089, W5-1068).**
  Programs that connect with no agent named were "every script" in Access's labels, the Known programs form and
  the banner, which read "every agent, every script can use Yam right now, …" in lower case. They are "programs you
  run that are not agents" now, the broker's "every script" is said that way too, and the banner's names are
  joined with "and" and start with a capital.
- **The clipboard switch says "what is on your clipboard", as its permissions do (W5-1075).** Access's clipboard
  switch said "Read what you copied, and copy over it." while the requests under it said "Read or paste what is on
  your clipboard." and "Copy into or replace what is on your clipboard.": two names for one thing. It now says
  "Read, paste or replace what is on your clipboard."
- **With Yam's service gone, the chip says "Yam's service stopped", as the foot does (W5-1077).** It read "Access
  not checked" next to Stop, which said neither why nor what to do. Access's load kept only that its status read
  failed; it now keeps why (`notChecked`), so a service that never answered is told from a broker that answered
  with a failure, which still reads "Access not checked". The short form is "Service stopped".
- **A failed bind's model keeps the adapter's own text for Details (W5-1107, the screens half).** The service's
  `record.failed` carries `details` (Playwright's "page.goto: net::ERR_CONNECTION_REFUSED … Call log: …"), and
  Record's model dropped it. `failure.details` now keeps it for the app's Details; the panel and the cockpit still
  say only the person's words.

- **`yam bindings verify` says a drifted binding at once with the page up (W5-1070).** Each candidate that matched
  nothing was looked for until just short of 2 s, so a binding of four or five candidates took about 9 s to fail, and
  thirty ran past 250 s with nothing said. Now each page has one stated wait of 2 s from when it opens, and each
  binding's candidates are looked for once, at once: a binding not there is looked for again every 100 ms until the
  page's wait ends, so one that is merely slow to appear is found, not called drifted, and every one after it on
  that page is looked for once. Thirty drifted bindings take about 4 s here, the browser's start included (53.6 s
  before).
- **Yam gives the keyboard back to the window an allowed act types into (W5-1106; the owner, 2026-11-04: "Give the
  keyboard back").** Clicking Allow in Yam's window gave that window the keyboard, so an act that only typed into
  gedit was refused ("The keyboard went to Yam's window …") and never ran. Now, just before it is sent, if the
  keyboard went to Yam's own window from the window that had it when the agent asked, and that window still exists,
  Yam gives the keyboard back to that window alone, plans the batch again and types. The request says so before the
  person answers: "Yam puts the keyboard back in gedit, then types". On X11 the window manager is asked with
  `_NET_ACTIVE_WINDOW`, with the X server's time (without one, the window is given the input focus); on macOS the
  window is raised through Accessibility and its application activated. A window that does not take the keyboard
  within 1 s gets nothing typed, and the refusal says so. The window gone, the keyboard in a third application, or a
  click in the batch before it types: refused as before. Windows is deferred by the owner and refuses as before.
  `yam access log` says "Yam put the keyboard back in gedit, where you answered in Yam's window, before it typed."
- **A failed recording passes on the adapter's own text, for Record's Details (W5-1107).** When Bind targets failed
  because the page did not open, the service passed on only the error's message (the person's words), and dropped
  the adapter's `details` (Playwright's own "page.goto: net::ERR_CONNECTION_REFUSED … Call log: …"). `record.failed`
  and GET /project's ended row now carry `details` beside `message`.
- **`yam access log` says a refusal once, and why (W5-1076).** A refused batch read "typed 288 characters (refused:
  Yam refused it). Refused: it was not allowed.": the refusal twice, and never the reason. The broker now records
  why with the entry, from the agent's answer: what you allowed changed while it waited, the keyboard went to a
  window no agent may use, someone was using the keyboard or mouse, a notification was in the way. The log says it
  once: "typed 152 characters (refused). Refused: what you allowed changed while it waited, so nothing was sent." An
  entry from before has its event's own code in words ("it would have reached a window no agent may use"), never
  "Yam refused it".
- **An allowed act that types says the keyboard went to Yam's window, not that the application is forbidden
  (W5-1078).** A person who allowed an agent to type into gedit by clicking Allow in Yam's window gave that window the
  keyboard. After their hands, the act was sent and refused with "That window belongs to an application no agent may
  use", which reads as gedit's. Just before it is sent, a batch is now planned again: a key that would go to Yam's
  window, to the program where a person answers Yam, or to one never driven, refuses the batch with nothing sent,
  and says so: "The keyboard went to Yam's window, where the person answers Yam, before this was typed … Nothing was
  typed into gedit. Click in gedit first, then type." The person's views say the act did not run for that reason,
  not that their access changed.

- **With Yam's service gone, Access's red panel and the foot name their act the same way (W5-1065).** The panel offered
  "Start it again" while the foot offered "Start Yam's service again" on the same screen. The panel's button is now
  "Start Yam's service again" too.
- **The last answer's line names the agent and goes when a new request waits (W5-1086).** After an answer, the foot said
  "Allowed. The agent may go ahead." while the chip said "Paused for you · 1 request" (the act waited for the person's
  hands), kept "Denied. The agent was told no." while a new request waited, and never said which agent. The app and the
  cockpit now say "You allowed what Claude Code asked." and "You refused what Claude Code asked." (Recent's words; "the
  request" when the agent is not listed), promise nothing the act may still wait for, and drop the line when a new
  request waits.
- **The cockpit says "Binding targets failed" after a bind that failed, with why and what to do whole (W5-1079).** After
  a bind that failed (its page down) and that nobody stopped, the cockpit's header said "Recording stopped" and Record's
  pane was titled "Ready to record", while the app says "Binding targets failed"; at 80x24 the reason and the advice
  were cut ("…did not an…", "…the application is ru…"). The header and the pane now say what failed ("Binding targets
  failed", or "Recording failed" for a recording), the reason and the advice wrap whole at every size, and the advice
  says "No target was saved." for "Nothing was written to the bindings store.".
- **On GNOME, the cockpit says which GNOME shortcut holds the stop keys and the command that frees them (W5-1071).**
  When GNOME's own "cycle panels backward" shortcut is on Ctrl+Alt+Shift+Esc, the app's chord report says so and gives
  the gsettings command, but the views said only "Ctrl+Alt+Shift+Esc is taken by another app". The cockpit's Waiting for
  you now says "GNOME's own shortcut for "cycle panels backward" holds Ctrl+Alt+Shift+Esc, so those keys may not stop
  agents; ^x here or Stop on the chip stops agents", then the command whole, and screens gives the app the same words
  (`stopKeysWords`), including "Stop on the chip stops it." for any promise of a stop while the keys are not Yam's.
  Nothing changes a GNOME setting; the person runs the command.

- **An agent's own Stop with Yam's service gone can say the agent's name (W5-1064).** It said "Stopped
  p_yY8ONS77sWed.", the id the stop is written under. The app's stop now takes the agent's name with its id and says
  "Stopped claude-code."; the stop is still written under the id. The window passes the name in a later change.
- **GNOME draws Yam's own icon for its windows, not a gear (W5-1074).** The desktop entry's `StartupWMClass` said the
  product name ("Yam Test", "Yam"), but Electron gives the windows a lower-case, hyphenated class ("yam-test", "yam"),
  so GNOME matched no entry and drew a gear in the dock and Alt+Tab. The entry now says the class the windows have,
  the package's own name, for the test build and the person's. A build run from its folder has no desktop entry, so
  GNOME still draws a gear for it.
- **On GNOME, the stop keys' warning reaches Access whole, with the command that frees the keys (W5-1061).** The app's
  words for GNOME's own shortcut on Ctrl+Alt+Shift+Esc were 281 characters and the service keeps 200 of them, so what
  the screens could show stopped before the `gsettings` command. The words are shorter now and fit with the command
  whole; when GNOME has more than one shortcut on the keys, they give the command that lists them.
- **The app packages again (W5-1060).** `package:test` failed before it packaged anything: Rollup could not resolve
  "kerberos" (on Linux; fsevents.node on macOS) from playwright-core, which the main process's bundle had taken in
  through the stop that is written with the service gone. The main process drives no browser, so its bundle now leaves
  the browser adapter's probe import outside it, and a test builds that bundle as Forge does and fails on an unresolved
  import or a browser driver in it.

- **The app's Flows lint says what is wrong in words, without the check's code (W5-1087).** Each diagnostic in the
  app's Flows began with its code, "W_SECRET_UNSET", in red before the sentence, after the cockpit's had been put in
  words (W5-1056). The app now draws the line and the sentence only; `yam lint` gives the code.
- **A request's "It would" heads the first thing it would do, on its line (W5-1090).** On Session's card and in
  Access's inspector, "It would" was a line of its own above the list of what a batch would do, so at GNOME's
  1214x550 at 200 % it sat alone on its line. It now begins the first line, "It would type into gedit: …", and what
  wraps goes under it.
- **The palette's Enter runs the row drawn chosen (W5-1085).** Ctrl+K, "Bind targets" typed and Enter on Flows
  started the bind once in four tries, while a click on the row started it every time: the palette had no row chosen
  by the keys, Enter in its field ran nothing, and the row that looked chosen was the one under the pointer. One row
  is now drawn chosen, the first available one for what is typed, the up and down arrows move it, and the pointer
  chooses the row it moves over; Enter runs that row however fast the keys came. An input method's Enter picks its
  characters and runs nothing.
- **Who asks stays in view beside Allow in Access's side inspector, at every width (W5-1084).** At 1100x732 and
  other wide windows, Access's inspector is its own scroll area beside the work, holding the request, You and
  Recent. Scrolled to its end, "Request from claude-code" went above the window while Allow once and Allow until it
  disconnects stayed in view and enabled; at 1440x900 the heading sat half under the top bar. The request's heading
  now stays at the inspector's top while the request is in view, as it already did where the inspector is part of
  the page.
- **Yam has its own icon in GNOME's dock (W5-1058).** On GNOME, Yam's windows had a generic gear in the dock: a
  Linux window carries no icon unless it is given one, and the Debian package's desktop entry named no window class
  for the shell to match Yam's windows to. Yam's windows on Linux now carry the app icon, which a Linux package
  carries beside the bundled CLI, and the desktop entry says `StartupWMClass` with the product's name ("Yam", "Yam
  Test"), the class Electron gives the window.
- **Record's header says what failed after a failed bind, and Playwright's own text is behind Details (W5-1004).** A
  Bind targets session that failed at once, with the project's base URL down, had Record's header say "Recording
  stopped" for a session that recorded nothing and that nobody stopped. It now says "Binding targets failed" (or
  "Recording failed"), and "Recording stopped" only for a stop. A failure whose message is Playwright's raw text (an
  API's name, a net::ERR_ code, its call log) says the page did not answer, or its first line, in the panel, with the
  whole text behind a Details disclosure.
- **The mark across the top of the screen says an allowed act waits for your hands while it waits (W5-1046).** An act
  a person had just allowed, waiting out their hands (W5-419), had the mark say "claude-code (not paired) is using this
  screen" while the chip said "claude-code: waits for your hands". The mark now says "claude-code (not paired) waits
  for your hands" (or, for another program's input, that it waits until the keyboard and mouse are left alone) for as
  long as the pause lasts, "is using this screen" once the pause ends or the input is sent, and comes down when the
  waiting act ran out or was taken back, nothing sent.
- **The app's own stop ends a screen helper that still holds a key (W5-1043).** With Yam's service gone, the stop
  keys, the tray and the window wrote the stop and signalled each state's helpers, but a helper that was signalled and
  still held a key or a button (hung, or stopped with SIGSTOP) was left as it was, so a key could stay down until a
  broker or `yam stop` ended it. Every trigger now ends such a helper by its pid and start, and lets go of what it
  noted pressed, as `yam stop` does (adapter-display's `endHelpersStillHolding`, on macOS
  `macEndHelpersStillHolding`), before the stop answers.

- **The stop is written first, and a service that does not answer never holds it (W5-1044).** With Yam's service up
  but not answering (busy, or its loop blocked), the stop keys, the tray's Stop every agent and every Stop in the
  window waited on the service, with no limit, before anything was written. Every trigger now writes the stop into
  the app's state and every state the registry names, each one's helpers signalled, before it tells anyone (PA-08);
  then the service is told within a second so it records who stopped and from where, and when it does not answer the
  app tells the brokers itself. The service's own write of the same stop keeps it one stop, made by the same trigger.

- **The cockpit's Flows says what lint found in words (W5-1056).** It showed the check's code first ("W_SECRET_UNSET
  user.password reads ${YAM_SAMPLE_PASSWORD}"), which at 80x24 took 22 columns and cut the words off. The rows and the
  footer say the words ("user.password reads ${YAM_SAMPLE_PASSWORD}, which is not set. …"); `yam lint` gives the code.
- **The cockpit says an unpaired agent's note once (W5-1048).** At 120x40, "What agents may do" said "not paired —
  this is the name it gives itself" under each of claude-code's rows. It is said once per agent, under its first
  permission; another agent keeps its own.
- **`yam record` says each step before the binding it made (W5-1055).** A click on the Send paragraph printed
  "home.send: bound from what you did" above "Click the send", the step it belongs to: the binding was said as soon
  as it was written, before its sentence. The line, and "… not bound — …", is now said after its step.
- **A failed bind names the button that is there, and says once what to check (W5-1004).** With the base URL down,
  Record's red panel said what to check twice, the adapter's "Check that the application is running at that address,
  then try again." and its own "Check that the application is running at the project's base URL, then press Bind
  targets on Flows again.", while a "Bind targets of g5-shop.flow" button was on the same panel. It now says the
  adapter's check once and ends with that button: "Check that the application is running at that address, then press
  Bind targets of g5-shop.flow." ("Record a new flow" after a recording). That nothing was written is said once, in how
  the session ended. The cockpit, whose Record draws no ways in, still says "on Flows".
- **'A page' says the fix that is needed (W5-1006).** With the browser Yam drives not installed, Session's 'A page'
  said "Needs a browser started with remote control turned on.", beside a panel that said the browser Yam drives was
  not installed: a person was pointed at the wrong fix. The broker lists the browser with remote control before Yam's
  own, and the kind took the first that was not ready. A kind now gives the reason of its own first way, in its own
  order: "Needs the browser Yam drives, which is not installed." The line, the greyed kind's tooltip and the line
  under the kinds say the same.
- **A click on blank page is "the page", not the page's whole text (W5-1008).** During `yam record`, a click below
  the form was recorded as "Click the g4 shopg4 shopyour name send", bound `home.g4-shopg4-shopyour-name-send`: the
  body's text, run together. A container of more than four words (body, main, a form, a large div) is now named by
  its own name or test id where it has one, else by its landmark or the nearest one it is in ("the form", "the
  header"), else "the page". Text nodes that ran together get their space back ("Your nameSend" is "your name send").
- **bind()'s banner covers nothing of the page (W5-1007).** In record mode the banner that asks a person to click
  was laid over the page's top: in headless Chromium it took the top 32 px, and a "Sign in" heading at 8 px was 24 of
  its 37 px under it. The page now moves down by the banner's height while the banner is shown, and is given back as
  it was before the pick is described; where a page fixes its own header at the top, the banner steps to the bottom
  while the pointer is there. The "about:blank" selected in the test browser's address bar is Chromium's, for a page
  filled with `setContent`, which never navigates; a test that opens its page with `page.goto` shows the address.
- **A page that does not answer is said in a sentence, not Playwright's call log (W5-1004).** After a bind failed
  with the base URL down, Flows and Record said "page.goto: net::ERR_CONNECTION_REFUSED at http://127.0.0.1:4199/
  Call log: - navigating to …, waiting until "load"". The Playwright adapter now says "The page at
  http://127.0.0.1:4199/ did not answer: nothing is listening there (the connection was refused). Check that the
  application is running at that address, then try again." A host name that is not found and a certificate that is
  not accepted have their own words. The raw text is kept on the error as `details`, for a Details view.
  `yam bindings verify` says the same why in one line.
- **`yam bindings verify` with the page down says so at once, and checks nothing (W5-1005).** With the base URL
  down, verify printed nothing for 295 s, then said every one of 30 bindings "the page's shape has drifted from the
  one it was recorded on" and exited 1: the navigation's connection refusal was dropped, and each binding was looked
  for on the browser's error page. It now stops at the first page that does not open and says, once, "The page at
  <url> did not open, so none of the 30 bindings was checked.", why, and to start the application there, then exits 1
  within seconds. A page that answers with a status is still checked. While it checks, it says how many bindings and
  where ("Checking 30 bindings at …", "On 127.0.0.1:4173/login:"), and each result as it comes.

- **With Yam's service stopped, the status line no longer says a connection is open (W5-1003).** It kept Connect's
  answer, "Connected to 127.0.0.1:4199/, without a window.", beside "Yam's service stopped", when no session can be
  reached. What an action said before the service went is no longer said after it; the chip says what is so.

- **One press of "Start Yam's service again" starts one service (W5-1001).** Two presses 180 ms apart (or a click and
  a second click on its label) started two `yam serve` for one project, and the app kept only the last, so the first
  ran on with nothing holding it. A press while the project's service is starting now waits for that start.

- **With Yam's service stopped, every Stop still stops every agent (W5-1000).** The stop keys
  (Ctrl+Alt+Shift+Esc), the tray's Stop every agent, the small window's Stop and Access's Stops went through the
  service only: with it stopped, the keys and the tray did nothing and said nothing, and the window greyed its Stops
  while Access said "Stopping every agent still works, without that check." Each now takes `yam stop`'s path when the
  service cannot be reached (PA-08): the stop is written into the app's broker state and every registered broker's,
  their screen helpers are signalled, then each broker is told. The window's Stops stay live and say "Stopped every
  agent."; the tray's first line says what was stopped. Let agents act again stays greyed with its reason.

- **A take-back names all it took (W5-1002).** Taking back an Allow once takes back every permission of that
  answer, and the banner said all three of an act's ("Taken back: claude-code will not see the windows of gedit;
  move and click your pointer in gedit; type and press keys in gedit."), but Recent and the record said only the
  one pressed ("You took back claude-code's permission to see the windows of gedit"), and Access kept the other
  two rows until it read the broker again. The broker's `access.revoked` event and record line now carry the
  others (`also`), Access drops every row taken, and Recent says them in the fewest words: "You took back
  claude-code's permission to see, click and type in gedit".
- **An agent counted as another is told whose refusals cooled it down (W5-1047).** A server started inside
  another agent's tree is that agent (W1B-28), its cool-down after three refusals included. One program started
  two unpaired servers, cursor and claude-code; a person refused only cursor, three times, and claude-code's next
  request was refused "The person refused this agent three times in the last five minutes", which nobody had. It
  now says "This agent was started inside cursor (MCP), so Yam counts it as that agent, which the person refused
  three times in the last five minutes; Yam is not asking them again for either for a while." Two agents started
  by two programs share no cool-down, as before.
- **A request names the clipboard one way (W5-935).** One request said it two ways: its asks "read what you last
  copied" and "replace what is on your clipboard", its batch's lines "paste what you last copied" and "change what
  is on your clipboard", so a person read two clipboard lines and could not tell they were one permission. The
  batch now says "paste what is on your clipboard" and "replace what is on your clipboard", and the read ask "read
  what is on your clipboard" ("It reads or pastes what is on your clipboard."), as the broker's own words for it
  already did. The screens still match a batch's older lines to their permission. The permission's own sentence,
  which every view shows, says "Read or paste what is on your clipboard." too.
- **At a page's end, the status line is drawn whole beside the rail (W5-987).** Where the window is a page that
  scrolls (200 %, or under 600 px high), the rail is pinned down to the window's foot, and the status bar, the page's
  last row, ran under it from the window's left edge: on Access at 1280x800 at 200 %, scrolled to Recent, the rail
  covered the bar's first 150 px and the line read "sions, your agents…" and "rl+K". Nothing scrolled sideways. The
  bar now starts beside the rail; what is pinned at the foot keeps the window's width.
- **Paused, with a request waiting, the chip says both at 200 % (W5-985).** At 1280x800 at 200 % the chip said
  "Claude Code's request waits" and nothing of the pause: its shorter forms dropped the pause first, and the chip is
  where the pause lives (W5-424). Its fewer words now keep both, and why while they can: "Paused for you · 1
  request" at 200 %, down to "Paused · 1 request"; with more room it says "Claude Code's request waits · Paused
  while you use the keyboard or mouse" as before. The cockpit's chip takes the same forms.
- **With Yam's service gone, the palette says why once, at its top (W5-984).** Every greyed row said "Yam's service
  stopped, so this cannot be done now. Press Start Yam's service again, at the bottom of the window, first." under
  its words, and at 1280x800 at 200 % three rows were in sight. The reason and what to do are said once above the
  rows ("Yam's service stopped, so only Go to works now. Press Start Yam's service again, at the bottom of the
  window, for the rest."), and each greyed row is read with it; a row says only what is its own (Stop: "Stop cannot
  reach any agent now."), and keeps its words, tag and key. Five rows are in sight at 200 %, against seven with the
  service up.
- **"Take back a shared session" is greyed when no session is shared, and says why (W5-951).** With Yam's service
  up and nothing shared, the palette offered it as live, and choosing it asked for a session and an agent there were
  none of. It says "Nothing to take back: you have not shared a session with an agent.", as Take back a permission
  does with nothing given.

- **With Yam's service stopped, Session's "not known" lines keep their column's margins (W5-983).** At 1214x550 at
  200 % the inspector's "Whether this session is still open, and who holds it, is not known…" ran flush to both of
  the inspector's edges, and the list's "Whether these sessions are still open…" began at the list's edge. Both are
  inset as the lines around them are.

- **Before the window has read Access, the palette no longer says your view is not a person's (W5-952).** Over
  any screen but Access, until the window's copy of Access loaded, Take back a permission and the other things only
  a person decides were greyed with "Only a person decides, and this view is not a person's: open Yam, or run yam ui
  in a terminal of your own." They say "Yam has not read Access yet: open Access, then try again." A view that is
  not a person's is still told so once Access says it.

- **The window's palette says the action's words first, the command apart, and the key last (W5-937).** A row ran
  the area, the words, the command and the key together, the area in monospace in front as if it began the
  sentence: "record Bind targets yam record --flow <file> B". The words lead now; the command is a quieter line
  under them that says what it is, "in a terminal: yam record --flow <file>"; the area is a small tag after the
  words, in the window's own type, before the key. Where the window is narrow the command is still not drawn.

- **The app's Recent says once that an agent is not paired (W5-994).** Every line about an agent nobody paired
  ended with the mark: "You refused what cursor asked · cursor is not paired — this is the name it gives itself",
  then the same mark again on "You shared a session with cursor". It is said once now, on the newest line the agent
  itself did or else the newest line about it, as the cockpit says it.

- **`yam access log` says which ended a wait: the agent, its caller or its session (W5-960).** An act that ended
  while it waited for your hands to be off the keyboard and mouse, or for a notification to go, read "Nothing was
  sent: the agent or its caller went, or its session closed, before it began." Now it says which, and which wait,
  as the agent was told: "Nothing was sent: its caller went away while it waited for your hands to be off the
  keyboard and mouse." An older entry that does not keep it reads as before.

- **Taking back a permission given by answering a request says whose and what (W5-953).** Recent's take-back
  read the grant's own "allowed" line for whose permission and what, and a grant given by answering a request has
  none, so taking it back still read "You took back a permission". The take-back's line in the record, and its live
  event, now name the agent, the permission and where it applies, whichever way the grant was given.

- **The record says how long an answer allowed an act for (W5-992).** Answering a request wrote two lines, "asked
  to …" and "was allowed what it asked", and neither said whether the act was allowed once, until the agent
  disconnects or for a time, so Recent could not say "once". The decided line, and the live event every view reads,
  now carry `lifetime` (`once`, `disconnect`, `until` or `always`) whenever the answer made a grant. A denial, an
  expiry or a withdrawal carries none.

- **The cockpit's Record says once that nothing records here (W5-993).** At 80x24 its header said
  "Nothing recording here", its pane "Record · nothing recording here", and its first line
  "nothing is recording here" again. Now the header says it; the pane's title says why ("Record ·
  no session open here") and its line says where a recording begun in the Yam app shows.

- **After a stop, the cockpit's Agents pane says who is still connected, as the app does
  (W5-919).** After Ctrl+X it listed four agents as "stopped", though three of them had left. Now
  it lists the connected agent as stopped, then "3 agents not connected now", and those three as
  gone.

- **While Yam waits for your hands, another agent's waiting request leads the chip, in the app as
  in the cockpit (c88's change for W5-945).** With Claude Code's allowed click waiting for your
  hands and cursor's request waiting, the app's chip said "Claude Code goes ahead in TextEdit once
  your hands are off", or "Paused while you use the keyboard or mouse", and only the cockpit put the
  request first. Now screens' chip says "cursor's request waits · Claude Code goes ahead in TextEdit
  once your hands are off", and its shorter forms keep only words that name whose act waits, never
  "Allowed: waiting" after another agent's request. The cockpit draws that chip; its own wrapper is
  gone.

- **A decision you made is said as yours in Recent, in the app and the cockpit alike, and one
  answered request is one line that says "once" when it was (W5-917, W5-992).** The app's Recent
  read "cursor was refused what it asked · by you", and an allow once was two lines ("Claude Code
  asked to … · allowed" and "Claude Code was allowed what it asked · by you"), neither saying once.
  Now screens says "You refused cursor's request to move and click your pointer in gedit" and "You
  allowed Claude Code's request to …, once" (once only when the record's answer carries the
  grant's lifetime), from the answer's own line; the line that asked it folds into it. A decision
  that is not a person's keeps "was refused its request to … · by <who>". Who is not paired comes
  without "cursor: " in front: the mark alone on the agent's own line, "cursor is not paired — …"
  on yours. The cockpit draws screens' line instead of rewriting it (its Recent shows your decision
  first, in view, at 80x24, 111x33 and 120x40: W5-982).

- **Session's list ends above the foot's fade (W5-938).** At GNOME's 1214x550 at 200 %, with
  Yam's service stopped, the list's explanation ("Whether these sessions are still open is not
  known…") was the last thing in it and was read through the foot's fade however far the page was
  scrolled. While the foot draws its fade, a list now ends that much later, so its last line comes
  to rest above it.

- **A session chosen as the service stops says "not known" where the person is (W5-955).** At
  1280x800 at 200 %, choosing the session left the page scrolled to "What you connected to", past
  the subtitle, the row and its hint; as Yam's service stopped, nothing in sight said its state
  was not known. Now the pane says, under its head, "As last read. Whether this session is still
  open is not known until Yam's service starts again."

- **With Yam's service stopped, Access claims nothing only the service knows (W5-954).** Beside
  the chip's "Agents not known", Access still said "2 agents connected · 0 requests waiting · 3
  permissions given", showed green "connected" pills, and said "Nothing is waiting for you". Now
  its subtitle says "Yam's service stopped · agents and requests not known · last known: 3
  permissions given", Agents and Waiting say "not known", each agent's pill says "not known", and
  Waiting and the inspector say "Yam's service stopped, so what is waiting is not known." Stop
  every agent keeps its greyed place, and the service's own words come back with it.

- **Recent's take-back says what was taken back, and whose (W5-991).** After Take back, Recent
  said "You took back a permission", neither what nor whose. Now it says "You took back Claude
  Code's permission to move and click your pointer in TextEdit", from the grant's own line in the
  record (or the take-back line, where it carries them). A permission the record no longer lists is
  still "a permission". The desktop's Recent and the cockpit's read the same line.

- **What scrolls under the pinned top bar fades into it, and is no longer cut through by its edge
  (W5-981).** At 1214x550 at 200 %, with Access scrolled to its gone agents, "Stop Claude Code"
  was cut by the bar's edge, its lower half drawn below it. Where the window scrolls (below 600
  px high or 820 across), the bar now has a fade under it while the page is scrolled, its first
  third the bar's own colour, as the pinned foot has (W5-761); at the page's top it is not drawn.
  The cuts c89 measured at 1100x732 ("Stop Cursor") and in the rail at 200 % ("Bindings") were
  inside scroll views that clip below the bar, so nothing of them was drawn under it.

- **A chosen session's inspector says its state is not known once Yam's service stops (W5-916).**
  The session's row said "not known", but its inspector still showed the last State, "ready",
  "In use by You control" and a live Take control; at 1280x800 at 200 % the row was below the
  fold, so nothing in sight said it. Now the inspector says State and In use by "not known",
  that whether the session is still open is not known until the service starts again, and offers
  no control; Session's subtitle reads "Yam's service stopped · 1 session, its state not known".

- **With Yam's service stopped, nothing that needs it is offered live, and the greyed Stop stays
  in sight (W5-950).** At 1100x732 and at 200 %, Access's greyed "Stop every agent" was put behind
  "3 more in Ctrl+K", while "Allow an agent to do something", which needs the service too, stayed
  live; Ctrl+K offered both as live. Now Access's bar keeps Stop every agent (and Let agents act
  again) greyed with why in its place, and leaves the rest to the palette, which greys every
  action but Go to with "Yam's service stopped, so this cannot be done now. Press Start Yam's
  service again, at the bottom of the window, first." (Stop with its own words). All of it is live
  again once the service is back.

- **The access log keeps why a wait ended and that nothing was sent (W5-960).** When an agent left, its caller went
  away, or its session closed while its act waited for your hands to be off the keyboard and mouse or for a
  notification to go, the log kept only "failed SESSION_CLOSED", with each event "unknown", though the agent was told
  "… Nothing was sent.". The entry now says which of the three ended it, which wait it was, and that nothing was
  sent, with each event not run. The agent's answer is unchanged.

- **The browser a bind opens for you comes up in front, fits the screen, and is its own window (W5-918).** With You
  pick, Bind targets opened a headed Chromium that on GNOME came up behind Yam's window, 2492x1610 px on a 2560x1600
  screen at scale 2 (Playwright's 1280x720 page plus the browser's bars, whatever the screen), with the address bar
  selected, and grouped under Yam's icon (its WM_CLASS was the app's, "Yam-test"). A headed browser now starts
  maximized to the screen's work area with the page filling the window, is named as Chromium and not as Yam, and is
  brought to the front with the page focused. The same holds for `yam record` and `yam run --headed`. A viewport the
  project names is kept, and headless runs are unchanged.

- **During a bind, Session's foot no longer says the chip's sentence again (W5-890).** In Do, the
  chip beside Session's name said "Binding targets · waits for your click in the browser it
  opened", and the foot said it again whole, on two rows at 200 %: "Yam is binding the targets. It
  waits for your click: in the browser it opened, click the element it names. Stop binding targets
  ends it." The foot now says "Yam is binding the targets.", on one row; the chip says what it
  waits for. The cockpit's bind sentence is unchanged.

- **A drag's answer no longer sends the agent to a screenshot masked whole (W5-911).** After a
  drag, the computer tools and `surface_input` said "Look at the screenshot this returns to see
  what it did." even when Yam had painted all of that screenshot over. Now such an answer says the
  screenshot shows nothing of the screen, why, and to ask the person whether anything took the
  drop; a screenshot masked in part is offered as before.

- **The palette's Take back a permission says when there is nothing to take back (W5-915).**
  With no permission given, Ctrl+K listed "Take back a permission" as live, Enter left the palette
  open with the query, and nothing said there was nothing to take back. Now the row is greyed, with
  "Nothing to take back: no agent has been given a permission." under it (or, where every
  permission is an agent's configuration's, that Yam cannot take that back). The cockpit's palette
  reads the same action.

- **With Yam's service stopped, Access's own Stop is greyed and says why (W5-980).** Access's
  "Stop every agent", each agent's Stop and the stop keys in the window go through the service,
  and were still offered, red and live, while it was gone. Now Stop every agent (and Let agents
  act again) and each agent's Stop are greyed with "Yam's service stopped, so Stop cannot reach
  any agent now. Press Start Yam's service again, at the bottom of the window, then Stop.", the
  stop keys say that in the status line instead of asking the service, and all of it is live
  again once the service is back. The tray's Stop every agent is unchanged.

- **Session no longer says a session the stopped service took is ready (W5-916).** As Yam's
  service stopped, Session still listed the open page "in use by you · State ready", and
  "Disconnect the page" was live beside "Yam's service stopped". Now the row's state reads "not
  known", nothing says who holds it, the list says "Whether these sessions are still open is not
  known until Yam's service starts again.", and the toolbar offers nothing that goes through the
  service (Record stays, greyed). Once the service is back, the row and Disconnect are as they were.

- **An ask is said with one verb (W5-990).** The cockpit's request pane and its card said
  "wants to type and press keys in TextEdit" beside panel 2's "Claude Code #2 asks to type and press
  keys in TextEdit". Both now say "asks to".

- **Recent says a refusal as you would, and who is not paired once (W5-917).** In the cockpit's
  Recent, a request you refused read "claude-code was refused what it asked · by you"; it now reads
  "You refused claude-code's request to …", with what it asked. And "claude-code: not paired — this
  is the name it gives itself" was a row of its own under the line, naming the agent a second time;
  it is now said once, on the newest line that names the agent: "…; it is not paired — this is the
  name it gives itself".

- **A bind that fails closes the browser it opened (W5-970).** When a bind failed because its
  base URL did not answer, the service had already launched its headless browser, and nothing
  closed it: four processes kept running until the service ended, one more set for every bind
  that failed. Every failure after the launch now closes the session, for a bind, for bindings
  verify and for heal, which open their sessions the same way.

- **Record says who chooses in a person's words (W5-901).** Where you pick who chooses each
  element, the app's Record said "human — you click each element", "anthropic — the service's
  credential" and "fake — committed answers, no model", the service's ids. Each now leads with the
  words the cockpit uses: "You, in the browser", "Claude, a model" and "A stand-in for tests".

- **Record says first, and once, that a bind the stopped service took failed (W5-944).** At
  1280x800 at 200 % Record showed the flow list first and the failure below the fold, and on GNOME
  "Binding targets failed, so nothing was written." sat in its own box under the red box that said
  the bind failed. One red box now comes before the flow list: "Binding targets failed, so nothing
  was written. Yam's service stopped while it was binding the targets. Once Yam's service is
  started again, press Bind targets again."

- **The rail stays beside a page that scrolls (W5-934).** At 1280x800 at 200 % and at GNOME's
  1214x550 at scale 2, with Access scrolled to its gone agents, the rail went up with the page and
  its column was empty. In a short window the rail is now pinned under the top bar, scrolls in
  itself where it is taller than the window leaves it, and keeps the open screen in its view.

- **With Yam's service stopped, the chip's Stop is greyed and says why (W5-943).** The chip said
  "Agents not known" beside a red Stop, though the chip's Stop goes through the service and could
  reach no agent. It is now greyed, not red, and its hover says "Yam's service stopped, so Stop
  cannot reach any agent now. Press Start Yam's service again, at the bottom of the window, then
  Stop." "Let agents act again" is greyed the same way. Both are live again once the service is back.

- **The chip says whose request waits before another agent's work (W5-942).** While cursor's
  request waited, the top bar's chip said "Claude Code is using TextEdit", and a person reading the
  chip and then the card could take the request for Claude Code's. It now says "Cursor's request
  waits · Claude Code is using TextEdit" (with less room, "Cursor's request waits"), and keeps Stop.
  The cockpit's status line says the same.

- **What Show the rest brings in is no longer half under who asks (W5-941).** At 1280x800 at
  200 %, after "Show the rest" in Session's request card, the heading "It would" sat half under the
  pinned "Cursor asks you to": the scroll left room for the pinned line but not for the gap painted
  below it or the box's padding. What it brings in now starts whole below who asks, at every press.

- **Record's flow names are whole (W5-907).** At 80 columns the cockpit's
  Record cut them at the end, "booking-compensation.fl…" and
  "natural_language_login.…". Under FLOWS each is now said without ".flow",
  unless that would make two read the same, and whole at 80, 111 and 120
  columns.

- **The cockpit's chip says whose request waits, and keeps where an act
  waits (W5-945).** With two Claude Codes, at 80 columns the chip dropped "in
  TextEdit" for "#1" with room to spare; and with #2 asking, it named #1's
  waiting act while #2's request was what panel 2 offered to allow. The chip
  now says "Claude Code #2's request waits" first, as the app does, and #1's
  act second where it fits ("· Claude Code #1 in TextEdit: waits for your
  hands"); with nothing asked, "Claude Code #1 in TextEdit: waits for your
  hands" at 80 columns.

- **The cockpit's waiting request says that it asks, and two agents of one
  name are listed by number (W5-947).** Panel 2's row read "Claude Code #2
  type and press keys in TextEdit", with no word saying it asks, under
  "Claude Code #1 will move and click…"; Agents listed #2 above #1. The row
  now reads "Claude Code #2 asks to type and press keys in TextEdit", as the
  app's request row does, and Agents lists #1 before #2.

- **Recent says what an agent asked (W5-946).** A line of the cockpit's
  Recent about an ask whose record carried nothing of it read "Claude Code #2
  asked to … waiting", ending at the verb. It now says what was asked, from
  the request the cockpit lists, "asked to type and press keys in TextEdit",
  folded under itself where it does not fit, at every width.

- **The end of a pause for your hands is said, at its end (W5-862).** On GNOME the watch and the
  status chip sometimes kept saying "Paused" after your hands had been off for 3 seconds, until you
  touched the keyboard or mouse again: the broker's end of the pause came a millisecond early and was
  said as the pause again. The end now comes when the pause is over, and is said once.

- **"Paused" stays until the pause is over, when you keep moving (W5-910).** A pause for your hands
  was said once, with the end it had at your first move. Moving on for more than a moment, the app's
  chip went back to "1 agent connected" before the 3 seconds after your last move, while agents' clicks
  still waited. A pause that goes on past the end it said is now said again, with its new end.

- **A click under a GNOME notification says so, and no longer loops the agent (W5-866).** With a
  notification's banner over the point, a click was refused "Something else is at that point than in
  the screenshot. Take a new screenshot…", and a new screenshot, which showed the banner, was refused
  the same way: no window list has GNOME Shell's banners, so no screenshot could ever match what the
  click would reach. Nothing is still sent, and the agent is now told what is there and what helps:
  "A notification, or another part of the desktop's own that is shown over every window, is over that
  point, and a click there would land on it. Nothing was sent. Wait for it to go, or ask the person to
  close it."

- **A refused `yam access watch` says which of its input and output is not a
  terminal (W5-861).** `yam access watch | tee` was refused with "its input
  and output are not a terminal", though only its output was piped. Every
  refusal for a terminal now names the side: "its output is not a terminal",
  "its input is not a terminal", or both, on Linux, macOS and Windows. A
  piped output is still refused, because an agent's command in a person's
  terminal has its output piped back to the agent (W1A-01), and the watch
  now says so, and that `yam access log` keeps what agents did.

- **`yam access log` says nothing was sent for an act that ended before it
  began (W5-865).** An act whose caller went while it waited for the
  person's hands read "clicked (what came of it is not known). It did not run
  to the end.", though nothing was sent (L70-2 on GNOME: none dispatched). An
  input batch is recorded as ended because its session closed only before its
  first event, so the log now reads "clicked (not sent). Nothing was sent:
  the agent or its caller went, or its session closed, before it began." A
  batch that failed part-way still says it did not run to the end.

- **`yam access watch` says a pause and its end as they happen, whatever an
  earlier screen session left (W5-863).** A session that went away while a
  person's pause was on never said its end, and the watch counted that pause
  as on for a minute: every pause and every end of the sessions after it was
  held back. On GNOME three move-and-rest cycles printed nothing for 60 s, and
  the watch's last line said "Paused" while the hands were off. The watch now
  asks the broker which sessions are open and paused, before another
  session's pause or end is held back, and as a pause's time runs out. So a
  gone session's pause ends with its time, each cycle after it is said as it
  comes, an end the broker says as a pause a millisecond long (W5-862) is
  said as the end, and a pause already on as the watch opens is said to end.

- **During a bind, Session's Do has one primary button (W5-891).** At
  1100x732 Stop binding targets and Connect were both green. Connect is a
  plain button while the bind runs; it still works, and says what it does.

- **Allow on Access's inspector is pressable once the page has scrolled the
  request into view (W5-940).** At 1280x800 at 200 %, a row's Read and allow
  scrolled the page to the request, the whole of it was in view, and Allow
  went on waiting: "Read the whole request before allowing it: 1 more ask
  below." Turning the wheel did not count either. What was read was measured
  only when a box around the request scrolled; the page's own scroll counts
  now.

- **Record says once that a failed bind wrote nothing (W5-932).** After a
  bind failed because Yam's service stopped, "Nothing was written" was said
  three times on Record: its ended line, its failure and the foot. Record's
  ended line says it now; the failure says why and what to do, and the foot
  says the service stopped, with its remedy.

- **A bind the stopped service took with it says the one remedy (W5-931).**
  Record said "Quit Yam and open it again to start its service, then press
  Bind targets on Flows again." while the foot offered "Start Yam's service
  again", and Bind targets is on Record itself. It now says "Once Yam's
  service is started again, press Bind targets again."

- **The top bar's chip says agents are not known while Yam's service is
  stopped (W5-936).** It went on saying "No agents", or "1 agent connected",
  from the service's last answer, though nothing about agents is known then.
  It now says "Agents not known", with Stop; a stop, a hold and a person's
  pause are still said as they were, and the count comes back with the
  service.

- **A Connect's failure stays on Session, while it is so (W5-930).** "The
  address did not answer… Details" stayed in the foot after the person left
  Session: on Flows and Access, and beside "Yam's service stopped", where at
  1214x550 it was the only thing pinned at Access's foot. It now ends when
  the person leaves the screen it was said on, and when the service stops;
  Connect's own panel on Session still says what that Connect met.

- **Session opened after Yam's service stopped is the Session it was as it
  stopped (W5-869).** Opened after the stop, Session showed only "Yam's
  service has stopped, so nothing new can be shown." with Start Yam's
  service again and Details, and no Connect; opened before the stop, it
  showed Connect greyed with its reason. Now both ways in draw Session with
  the same controls, Connect greyed with "Nothing can be connected until
  Yam's service starts again.", and the foot's one remedy. Nor does it say
  "Connecting still works" from the read that failed.

- **Who asks stays in view wherever Allow can be pressed (W5-933).** After
  "Show the rest", Session's request card at 1280x800 at 200 % scrolled
  "Cursor asks you to" above its box while Allow was live, and the only agent
  named in view was the top bar's chip, another one. The same happened at
  GNOME's 1214x550 at scale 2, in the small window scrolled to its end, and in
  Access's inspector at 200 %. Who asks is now pinned at the top of what
  scrolls, Show the rest brings what it would do in under it, and the
  inspector's "Request from …" heading stays under the top bar while its
  answers are in view.

- **A take-back is said once, in panel 2, until your next key (W5-868).**
  After Take back on an act that waited, panel 2 said "The act you allowed
  did not run: … Nothing was sent." for 30 s, the top bar said "The act you
  allowed did not run" beside it, and once the 30 s were over the foot said
  "✓ Taken back. The agent can no longer do that." under the panes. Panel 2
  now keeps its sentence until your next key, the foot does not repeat it,
  and the top bar goes on saying who is connected, or, while your hands are
  busy, the pause.

- **The cockpit says which of two agents of one name asks (W5-906).** With two
  Claude Codes connected, the chip said "Claude Code in TextEdit: waits for
  your hands", panel 2 "Claude Code will move and click…", pane 3 "Request
  from Claude Code" and Recent "Claude Code", none saying which; Agents said a
  time at 111x33 and "#1/#2" in the list's order elsewhere. Each is now named
  by the order it connected in, "Claude Code #1" for the first, in the chip,
  Agents, panel 2, pane 3 and its hidden line, and Recent, at every width.

- **A request with four asks offers to show what it would do (W5-822).** On
  Session, at 1280x800 at 200 % and at 1100x732, "It would" showed one line
  over "Read the rest to allow it: 3 more lines below.", and nothing said the
  box scrolls. That line now has a "Show the rest" button: it brings what the
  act would do into the box, whole, and Allow is then enabled and in view.

- **Access lists the agents connected now first, and folds the gone ones
  (W5-824).** "2 connected" sat over six rows, four of them "gone", in the
  order the broker gave them. The table now holds the connected agents; the
  gone ones are under one closed line, "4 agents not connected now", that
  opens to them.

- **Record during a bind speaks plainly (W5-871).** It showed a "human
  gateway" badge and said "A grounding appears here when the recorder needs a
  decision." The badge now says "You pick" ("When Yam needs to know which
  control a step means, you click it in the browser that opens. No model is
  asked."), and the running session says "When Yam is unsure which control a
  step means, it shows you here what it found."

- **During a bind, Session says what Connect does (W5-872).** The Connect
  form stayed live under "Binding targets" with nothing said of it. Connect
  works then: it opens a session of its own, and the bind goes on waiting in
  its own browser. Under Connect it now says "Connect opens a session of its
  own. Binding targets still waits for your click in the browser it opened."

- **Show it on Record looks like a button during a bind (W5-823).** In Do,
  while Bind targets waits for a click, "Show it on Record" was a ghost button
  with no edge; at 1280x800 at 200 % it wrapped to a line of its own and read
  as a heading. It now has the edge of the app's other buttons, at both sizes.

- **The foot's Start Yam's service again looks like a button (W5-875).** It
  was plain text beside "Yam's service stopped" and read as the chip's second
  sentence. It is now the app's button, with an edge, the size of the status
  line's own fix, so the foot stays one row at 1100x732 and at 1280x800 at
  200 %. With no project open it starts the service again in the Surfaces
  workspace, as it does for a project.

- **Connect that failed offers its fix once at 1100x732 too (W5-870).** With
  the browser not installed, the red panel beside Connect and the foot's line
  each said so, each with Install the browser and Details. Beside Connect is
  where it is said now, and the foot's line is blank until the next answer; at
  1280x800 at 200 %, where the panel is below the window, the pinned line says
  it instead, as before.

- **After r on an act that waits, the cockpit says the take-back once
  (W5-904).** Panel 2 said "The act you allowed did not run: your access
  changed while it waited. Nothing was sent." and the message row under the
  panes said "✓ Taken back. The agent can no longer do that." as well. While
  panel 2 says what became of the act, the row is not drawn; a take-back of
  anything else still answers on it.

- **Two agents of one name keep one row each in the cockpit's Agents pane
  (W5-902).** Told apart by "Claude Code, since 23:07" (W5-839), each
  agent's state went under its name at 80x24, 111x33 and 120x40, so three
  agents took six rows. Where the time and the state do not fit on one row
  the pane says "Claude Code 23:07", and narrower still "Claude Code #1" and
  "Claude Code #2", in the order listed.

- **The cockpit's empty Recent says the command for the whole record as a
  command (W5-903).** It said "…appear here; run yam access log for the full
  record.", which at 80x24 broke as "run yam" on one row and "access log" on
  the next. It now says "Nothing has been decided yet. Requests and your
  answers appear here; for the full record, run yam access log.", and no
  row breaks inside the command.

- **Record's first pane says who chooses each element in a person's words
  (W5-901).** The cockpit's "Who chooses each element" listed the service's
  gateway ids, "human", "anthropic" and "▸ fake". It now lists "You, in the
  browser", "Claude, a model" and "A stand-in for tests", each whole at
  80x24 (W5-905: "Claude, Anthropic's model" was cut there).

- **The cockpit names what a hidden pane holds on every screen (W5-900).**
  At 80x24 the line under the panes still quoted pane 3's placeholder title
  where W5-830 and W5-881 had not reached: Record said "“Decision” is
  hidden at this width" with no decision waiting, and Heal, API, Flows,
  Runs, Bindings, Tools and Data said "“Proposal”", "“Response”",
  "“Inspect”", "“Tool”" or "“Value”". They now say "What Yam asks you to
  decide is hidden", "The repair Yam proposes", "The answer to your
  request", and "The step (run, binding, tool, key) you choose".

- **Yam's service gone is said one way, with its one remedy in the foot
  (W5-822).** The foot said "Yam's service stopped: quit and reopen Yam"
  while a failure on the same screen offered "Start Yam's service again", and
  Session said the long sentence three times; at 1280x800 at 200 % the Connect
  hint was cut under the foot's fade. The foot now says "Yam's service
  stopped" with a "Start Yam's service again" button (it reopens what was
  open, as the failure's button does); Session's subtitle says "Yam's service
  stopped", and beside Connect "Nothing can be connected until Yam's service
  starts again."

- **Take back a permission with none chosen says where they are (W5-874).**
  From the palette it said "Choose a permission to take back first." It now
  says "Choose the permission to take back: each is on Access, under What
  agents may do, with its own Take back."

- **Stop with nothing recording names the Yam app, not "Yam.app"
  (W5-873).** It said "A recording started in Yam.app is stopped on the app's
  Record", a Mac bundle's name, on Linux too. It now says "A recording started
  in the Yam app is stopped on its Record".

- **A program is named once in what an agent may do, not beside its name cut
  short (W5-838).** On GNOME a grant read "see the windows of
  gnome-terminal-server, gnome-terminal-, gedit": the grant holds an
  application's executable and its process name, the executable cut to 15
  characters. Every view now says "gnome-terminal-server, gedit"; the grant
  still holds both.

- **`bind()`'s picker asks for the step's words, not the element id
  (W5-853).** Module (a)'s record mode gave the picker the id only, so its
  banner said "Click “login.submit” on this page…". It now names the
  step's words, "Click “the Sign in button” on this page…", and the id only
  where the test gave no words.

- **An act that runs out of time behind its agent's call that waits for a
  person says what that call waits for (W5-852).** A later act refused in line
  behind an earlier one still being asked, or allowed and waiting out the
  person's hands, was told "Your previous call on this target is still running
  past its time". It now says "Your previous call on this target has not run
  yet: it waits for the person, for their answer or for their hands to be off
  the keyboard and mouse. Nothing of this call was sent; call again once that
  one is answered." It is still refused CONTROL_BUSY, and nothing is sent.

- **The cockpit's zero state for what agents may do says how to allow one
  here (W5-885).** Panel 2 said "No agent may do anything beyond what Yam
  allows by itself. Run yam access grant to allow one.", the broker's
  sentence and a command for a person at the cockpit. It now says "No agent
  may do more than Yam allows on its own. When one asks for more, ^o opens
  its request here."

- **The cockpit's terminal frames in its tests start at the status line
  (W5-884).** Two of the 80x24 frames began "^Dloading…": the rig's, not the
  cockpit's. The test rig took a frame from its last status line with a
  whole title, and at 80 columns the title was cut, so it took everything
  from the pseudo-terminal's echo of "^D" and the cockpit's first frame,
  which a terminal erases. The rig now finds a frame by its status line
  whatever its title, without that echo.

- **The cockpit's Record names its first pane for what it shows (W5-883).**
  It was titled "Gateway", the cockpit's word. It holds who chooses the
  element each step means, you or a model, and the project's flows, and is
  now titled "Who chooses each element".

- **The row over the cockpit's request box is the panes' again (W5-882).**
  With the box open at 111x33 the row between the panes and the box was
  blank: the line that names a hidden pane is not said while the box holds
  the keys (W5-843), and its row was kept for nothing. The panes over the
  box now take it.

- **The cockpit's Session names its hidden pane by what it holds (W5-881).**
  At 80x24 the line under Session's panes said "“Selected” is hidden at this
  width · press 3 to show it" with nothing selected. It now says "The
  control you choose in a session is hidden · press 3 to show it", or "The
  control you chose", or "What this session is and how it connects", as pane
  3 holds.

- **The cockpit's tab strip and two agents of one name can be told apart
  (W5-839).** When the strip had scrolled, its "‹" sat on the first key ("‹p
  API", "‹f Flows"), and two agents with one name and no folder were two
  rows reading "Claude Code · controlling". The mark now has a space after
  it ("‹ p API"), and each of two such agents says since when it is
  connected, by this computer's clock ("Claude Code, since 14:02").

- **The cockpit's chip names the agent whole at 80 columns (W5-880).** With
  an act waiting, the status line read "yam Acce… ● Clau… goes ahead in
  Text… once your hands are off · ^x stop": the agent's name beside Stop,
  what it will use and the screen's title were cut. Where the long form does
  not fit, the chip now says its fewer words whole, "● Claude Code in
  TextEdit: waits for your hands · ^x stop", and the project and "live" give
  way to it.

- **The bind browser says what a bind asks of you, in the step's words
  (W5-851).** During Bind targets the browser's banner said "Yam is
  recording — click the element for “shiny-thing” (Esc to cancel)": a bind
  records nothing, and "shiny-thing" was the element's id, not words the
  person wrote. It now says "Click “the shiny thing” on this page, so Yam
  knows which part of it the step means. Esc stops without choosing."

- **A recorded step names a plain element by its words, not "generic"
  (W5-850).** A click on a `<p>` reading "Send" was recorded as "Click the
  send generic" and bound as `home.send-generic`: the recorder put the
  element's ARIA role after its words, and an element with no role of its
  own has the role "generic". A role a person would not say ("generic",
  "none", "presentation") is now left out: the step reads "Click the send"
  and is bound as `home.send`; with no words, it names what the element is
  ("the paragraph", "the item", "the area").

- **The tray's menu is no longer replaced as the desktop opens it (W5-840).**
  On GNOME 46 (Ubuntu's appindicator extension) neither a left nor a right
  click on Yam's icon drew its menu, though the menu's five items were on
  D-Bus, so "Stop every agent" could not be reached from the tray. The app
  made a new menu on each of the tray's clicks — on Linux the shell's
  activation, which comes as it opens the menu — and on every access or agent
  event, whatever it said. The tray is now made with its menu on it, the menu
  is replaced only when what it says changed, and on Linux a click replaces
  nothing. On macOS and Windows a click still reads the status again and
  changes the menu only if it changed.

- **An agent's acts run in the order it sent them (W5-841).** A call took
  its place in its agent's line on a target only once it was dispatched, so a
  click still being decided — held on its request while the person had yet
  to answer — was in no line. The same agent's minimize, sent after it and
  allowed by a grant, ran in 99 ms on GNOME and hid the window the click was
  for. A call now takes its place as it arrives: a later act of the same
  agent waits behind the earlier one, whether that one waits on the person's
  answer or for their hands, and is decided again at its turn, so a stop
  meanwhile refuses it and nothing is changed. Past its own time it is
  refused `CONTROL_BUSY`, saying the earlier call is still running.

- **Access holds still as your hand pauses agents (W5-718).** As the hand
  moved and rested, the app's Access put "Paused while you use the keyboard
  or mouse…" above Waiting and took it away again, and Waiting's rows moved
  62 px under the pointer. The pause's sentence now sits under Waiting, and
  the chip at the top says the pause, as the cockpit does (W5-424): the
  waiting request's row stays where it is, paused or not.

- **A bind you stopped says it was stopped, and that nothing was written
  (W5-820).** After a person's Stop binding targets, Record's bar said
  "Binding finished" over "Binding targets stopped before every step passed,
  so nothing was written." It now says "Binding stopped · nothing written",
  also when Record is loaded after the stop: `GET /project`'s ended list marks
  such a bind `stopped`.

- **A bind that wrote nothing says why (W5-716).** Bind targets of a flow
  with a story and no `test:` ran no step and said "Binding targets finished:
  every target was bound already, so it wrote nothing." It now says "no step
  ran, so nothing was bound or written." where no step ran, "no step needed a
  target" where the steps that ran needed none, and that every target was
  bound already only where the report says targets were reused.

- **One capture has one step count, in every window (W5-713).** Session's
  chip read "Recording on 127.0.0.1:4199 · 1 step" while Record read "No step
  yet", and after a bind the bar read "1 step written down" over Session's
  "No step yet": each load counted the steps it had heard, from zero. The
  service now says the open capture's steps in `GET /project`'s
  `recording.open`, and numbers each `capture.step` (`at`), so a window that
  loads mid-capture counts what came before it and never counts a step twice.

- **Session says a bind that waits for your click, with its Stop (W5-717).**
  While Bind targets waited for the person's click in the browser it opened,
  Session in Do said "Nothing connected yet", with no Stop and no way back to
  Record. Do now says "Binding targets" in the bar, a chip beside the name
  says what it waits for ("waits for your click in the browser it opened", or
  "waits for your answer on Record"), Show it on Record goes back, and the
  toolbar's Stop binding targets ends it. A bind begun elsewhere while Do is
  open is followed from its `record.started`.

- **The cockpit's Record speaks of the Yam app, not Yam.app, and of no
  gateway (W5-837).** On Linux it said "a recording begun in Yam.app" and "a
  gateway is chosen once a project is open". It now says "the Yam app" and
  "nothing to choose until a project is open".

- **r in the cockpit's Agents pane says where to go (W5-836).** It said "!
  Choose a permission to take back first.", and nothing said the act that
  waited was in pane 2. It now says "The act that waits is in pane 2: press
  2, then r to take it back.", or where the permissions are, and takes back
  nothing.

- **The cockpit's Recent says an agent is not paired once (W5-835).** It said
  "not paired — this is the name it gives itself" under every line about an
  agent nobody paired; it is said once, under the newest of them.

- **The cockpit says what "never Allow" means for the person (W5-834).**
  Under a program known only by the name an agent gives itself it said
  "never Allow: it is only the name it gives itself", which reads as an order.
  It now says "Ask or Deny only: any program can call itself this; pair the
  agent to allow it", and under a shell or an interpreter "Ask or Deny only:
  it runs any code it is handed; pair the agent to allow it".

- **The cockpit's request box shows "n or d deny" on Access (W5-844).** The
  box took d as deny, as n, but its legend showed "n deny" alone.

- **A key typed into the cockpit no longer flashes "Paused while you use the
  keyboard or mouse" (W5-842).** On GNOME the broker hears a key before the
  terminal hands it to the cockpit, so the first key's pause was drawn for
  about 0.1 s before the cockpit knew the key was its own. A pause heard
  while the cockpit runs is drawn a quarter of a second later, and not at all
  when it was the cockpit's own key; one already in force when the cockpit
  opens is drawn at once.

- **Session's zero state is one line at 80 columns (W5-832).** "no session
  open · press c to connect something" left "something" alone on the next
  line of a pane 45 columns wide inside. It now says "no session open · press
  c to connect".

- **The cockpit's pane 2 keeps its name when the act it showed is taken back
  (W5-831).** With an act waiting it read "Waiting for you · 1 not sent yet";
  just after r it was renamed "What agents may do · 0" under the person, over
  "The act you allowed did not run…". It now reads "Waiting for you ·
  nothing" while it says what became of the act, and what agents may do
  follows as before.

- **The cockpit names what a narrow terminal hides, and says nothing of it
  over the request box (W5-830, W5-843).** At 80 columns the line under the
  panes said "“You” is hidden at this width · press 3 to show it", which
  reads as if the person were hidden; it now says "Who answers and this
  computer's permissions are hidden · press 3 to show them". With the request
  box open at 111x33 it said "“Request from Claude Code” is hidden", over the
  box that showed that request, and 3 does nothing while the box holds the
  keys; the line is empty while the box is open.

- **`yam access watch` says a person's pause on one line (W5-719).** Each
  time the hand moved and rested, the watch printed "Paused while you use the
  keyboard or mouse…" and "Agents may use the screen again…" on lines of
  their own: six lines in about 30 s on GNOME, which pushed the request
  waiting for the person off the top. On a terminal the watch now says the
  pause, in the same words, on one line that the end of the pause, and the
  next pause, rewrite in place while nothing else was said after it, as the
  cockpit's and the app's chip say it without moving anything (W5-424). A
  line said meanwhile, such as a request, is never written over. Piped to a
  file, each pause and its end stay lines of their own.

- **A drag inside a web page says what was sent, and that whether the page
  took the drop is not known (W5-780).** On a page session, `input` runs
  through the page's own mouse, and its drag answered `succeeded` with
  nothing beside it, as the display's did before W5-710. The page surface
  now makes the display surface's one decision, which moved into
  `@svatah/yam-schema` (`dropsIn`): a `drag`, and an `up` that lets go of a
  drag made in steps (in one call or across calls), say `drop: "unknown"`,
  on a page that takes the drop and on one that does not alike. The agent
  reads the same words after `surface_input` on a page ("The press, the
  moves and the release were sent. Whether anything took the drop is not
  known…"), and the audit and `yam access log` say what they say for the
  display.

- **A drag says what was sent, and that whether anything took the drop is
  not known (W5-710).** Every driver answered a drag `succeeded` once the
  button went down, the pointer moved and the button came up, and nothing
  beside it: on GNOME, Chromium ended a drag with no drop while the outcome
  said succeeded (W5-417). The display surface now marks a `drag`, and an
  `up` that lets go of a drag made in steps (in one call or across calls),
  `drop: "unknown"`, for X11, macOS, Windows and the fake driver alike. The
  agent reads "The press, the moves and the release were sent. Whether
  anything took the drop is not known…", with the screenshot to look at; the
  drag tools and `surface_input` say so before they are called; the audit
  keeps `drop: "unknown"` beside the event, and `yam access log` reads
  "dragged in chrome (sent; whether anything took the drop is not known)".

- **The cockpit says "offline · ^r" beside a long chip at 80 columns
  (W5-801).** The status line gave up the stream's state before the chip's
  words, whatever that state was: at 80x24 "Paused while you use the keyboard
  or mouse · ^x stop" pushed off "live" (W5-660), and in the same way
  "offline · ^r" and "reconnecting…", so nothing said that what the cockpit
  showed, the chip among it, was no longer current. Now a stream in trouble
  stays, and the chip says itself in its own fewer words, "Paused: computer
  in use · ^x stop  offline · ^r  80×24". "live" gives way as before, to the
  pause's whole sentence.

- **The cockpit keeps "once" with the act's words (W5-800).** An act you
  allowed once and that is not sent yet heads Waiting, "Claude Code will move
  and click your pointer in TextEdit", with "once" in a column of its own. At
  80x24 and 120x40 that column folded onto a line by itself under the act's
  words, and at 111x33 it sat at the pane's far edge. Now the words end
  "…your pointer in TextEdit once" at every size.

- **The cockpit says why a click asks to type, where the request pane has no
  room (W5-712).** A click's request asks for the whole app, so it asks to
  type there too, and the request pane says why: "Yam asks for the whole app,
  so allowing this lets it type there too." At 111x33 and narrower that pane
  is hidden, and the waiting row said what it asks and what it would do but
  not why; the line under the panes only said "press 3 to show it". Now,
  where the pane is hidden, the waiting row says it short, "allowing this
  lets it type anywhere in gedit"; where the pane is drawn, it says it there,
  once.

- **While an act waits for your hands, the chip says who and where (W5-792).**
  With an act allowed once and waiting until the keyboard and mouse had been
  left alone, the chip beside Stop said "Allowed: goes ahead once your hands
  are off", in the app and in the cockpit, naming no agent and nothing it
  would use. Now it says, for example, "Claude Code goes ahead in TextEdit
  once your hands are off", and in less room "Claude Code in TextEdit: waits
  for your hands", then "Claude Code: waits for your hands". A wait for a
  program, not a person, is said as before.

- **One state for Yam's service gone, in every place (W5-715).** After `yam
  serve` died, the page said "Yam's service has stopped, so nothing new can be
  shown." while the foot kept "Yam is running" and "Nothing is connected yet.
  Choose a page, … and press Connect.", and Record's header said "Recording
  stopped" with Record a new flow and Bind targets offered. The foot's chip
  listened only to the service's event stream, which the window can hear end
  after a page's read has failed. Now a read or an action the service does not
  answer is the service gone too: the chip says "Yam's service stopped: quit
  and reopen Yam", the foot no longer says to press Connect, Session's header
  says what the chip says, and Record a new flow and Bind targets are greyed
  with that reason. A record's own failure is still said in the foot.

- **At 380 px, what you just allowed is a sentence, not a column of words
  (W5-660).** In a window 380 px wide, the row that sums up what was just
  allowed, "You just allowed Claude Code 4 things.", was four lines of two
  words beside its Show them. Now the sentence takes the row first, at most
  two lines, and Show them goes under it where the two do not fit side by
  side.

- **Why Allow waits is said beside it (W5-793).** On a request with more to
  read than its box shows, at 1280x800 zoomed to 200 %, Allow until it
  disconnects and Allow once were greyed, and why ("Read the rest to allow it:
  3 more lines below.") was under More answers, a row away. Now it is directly
  over the answers it holds, and under what is left to read, in the app's
  request card. In the small window itself, 254 px tall, it stays under them,
  so Deny and More answers stay in sight.

- **At 200 %, nothing of the page shows as a sliver above the pinned foot
  (W5-761).** After Connect failed at 1280x800 zoomed to 200 %, the grey top
  edge of the Advanced box showed 4 px above the foot pinned at the window's
  foot, and the rail's "Import prototype database" was cut through its second
  word. Now what goes under the pinned foot fades into it over 24 px, so no
  edge of a box and no part of a word is drawn against it. The fade takes no
  clicks, and the foot's pinning is as it was.

- **Take back on an act is said once, with who and what (W5-792).** After Take
  back on an act waiting to be sent, the chip said "Taken back: it will not
  run" beside its Stop, naming no agent; the banner said "Taken back: it will
  not run."; and the foot said "Taken back. The agent can no longer do that."
  Now the banner over Waiting, where the act's row was, says it once with who
  and what, for example "Taken back: Claude Code will not move and click your
  pointer in TextEdit.", even where no wait was heard for it; the chip goes on
  saying who is connected and what it is using; and the foot does not say it
  again. Taking back a permission that is not an act's is still answered in
  the foot.

- **With Yam's service gone, Session no longer says what can be connected
  (W5-791).** Under the foot's "Yam's service stopped: quit and reopen Yam",
  Session still said each kind was "ready", from the service's last answer,
  and Connect was green though it could only fail. Now Session says what you
  can connect to is not known while the service is stopped, Connect and Check
  again are greyed, and beside Connect it says "Yam's service stopped, so
  nothing can be connected now: quit and reopen Yam." When the service is
  back, the list and Connect are as they were.

- **At 200 %, the window says when Yam's service is gone (W5-790).** At
  1280x800 zoomed to 200 % the foot, with its "Yam's service stopped: quit and
  reopen Yam", was the page's last row, below the window, so Session looked as
  if all was well. Now, in a window that scrolls as a page, the service's chip
  is pinned at the window's foot while the service is gone, in the place of
  the line about now, and says it stopped and what to do. At 1100x732 the foot
  is the window's last row, as before.

- **`yam access revoke`, `approve` and `deny` with no id say an id is
  needed (W5-706).** With none, the command sent the route as it was and
  answered "There is no grant :id.", exit 1. Now it says which id it needs
  and where to find one, "Say which grant to take back: yam access revoke
  <grant id>. yam access status lists the grants, with their ids.", sends
  nothing, and exits as a usage error.

- **Take back ends an allowed act's wait at once (W5-708).** An act the
  person allowed waits for their hands to be off the keyboard and mouse, or
  for a notification to go. Taken back meanwhile, it was decided again only
  when that wait ended, up to 3 s later; until then the chip and the banner
  said "Allowed: goes ahead once your hands are off" while the footer said
  "Taken back. The agent can no longer do that." Now a take-back, a deny or
  a switch turned Off reaches the waiting act at once: it is decided again
  then, the agent is told "Your access changed while this waited. Nothing
  was sent.", and the views get the session's person row saying it did not
  run. A change that leaves the act allowed lets it wait on.

- **An agent that leaves while its allowed act waits is not told a person
  stopped it (W5-709).** An act waits for the person's hands, or for a
  notification to go, inside its call. An agent leaving, or its caller going
  away, cancelled the call as a stop does, and the wait read any cancellation
  as a stop: the agent was answered `ACCESS_STOPPED`, "Agents were stopped by
  a person while this waited…", though nobody stopped anything. Now a call is
  cancelled with what ended it, and each wait answers for that: only the
  person's stop gives `ACCESS_STOPPED`; an agent that left gets
  `SESSION_CLOSED`, "The agent left while this waited for … Nothing was
  sent."; a caller gone is answered the same way for the log alone, which no
  longer says the outcome is unknown. Nothing is sent in any case.

- **Access's counts line counts an act you allowed once as an act (W5-760).**
  With one act waiting to be sent, Access said "0 requests waiting · 1
  permission given" beside "Waiting for you · 1 not sent yet". The act's
  spent Allow once is now counted as "1 act not sent yet", one however many
  asks it had, and only what stays given is a permission given.

- **Take back on an act that waits for your hands is said at once, in every
  view (W5-708, the views' half).** For up to 3 s after Take back, the chip
  and the banner still said "Allowed: goes ahead once your hands are off"
  while the footer said "Taken back": the broker keeps the wait until it
  ends, and every read in those seconds said it again. The take-back's own
  answer (the broker's `access.revoked` naming the grant, and in the app its
  204) now says "Taken back: it will not run." where the wait was, in the
  banner, the chip and the cockpit, and the act's row goes; a read the broker
  answered before it re-decided does not bring "Allowed" back.

- **The foot says when Yam's service is gone (W5-730).** The foot's "Yam is
  running" was fixed text: it stayed green after `yam serve` was killed. When
  the service's event stream ends the chip says "Reconnecting to Yam's
  service…"; when the service does not answer either, "Yam's service
  stopped: quit and reopen Yam", in red, with how to start it by hand a
  hover away; once the stream opens again, "Yam is running".

- **At 200 %, Connect with no browser offers Install the browser once, in
  view (W5-707).** The line pinned at the window's foot said the browser was
  not installed, with Install the browser and Details, and the page's red
  panel under Connect said it again: its own Install the browser was below
  the window and its top edge showed as a red sliver above the line. Where
  the line is pinned and says Connect failed, the page's panel is not drawn;
  where the line is the window's last row (1100x732 and larger), the panel
  stays beside Connect as before.

- **At 200 %, Session's request card gives what it asks room to be read
  (W5-704).** At 1280x800 zoomed to 200 %, four asks sat in a box 74 px tall
  holding 337: who asks, "asks you" on a line of its own, the two-line "Read
  the whole request" note and the guard were kept outside what scrolls, and
  Allow waited for that box to be scrolled four times over. In a window that
  short the card is laid out as the small window lays it out: who asks and
  the guard scroll with what is asked, a shade at the box's foot says more is
  below, and why Allow waits is one line ("Read the rest to allow it: 3 more
  asks and 4 more lines below."). The box is now 177 px of the 400.

- **`yam access watch` names one agent one way from its request to its
  take-back (W5-741).** An agent its copy did not list yet asked as "An agent
  (not paired — this is the name it gives itself)", was allowed as "an
  agent", and waited as "Claude Code". The request is said by the name the
  broker sends with it, as the app and the cockpit say it, and every line
  after it, the waiting line's too, names the agent as the request did.

- **A paired agent's name is whole on the chip at 520 px (W5-660's rest).**
  The chip read "Clau… is using gedit" beside Stop: the least of its words
  that kept it on the top bar's row was the sentence's first twelve
  characters, so it stayed beside the crumb and the name gave way. The least
  is the agent's name whole (a long one to its first words) with what it uses
  begun; where that does not fit beside the rest, the chip takes a row of its
  own and reads "Claude Code is using gedit".

- **An act you allowed once that is about to be sent is at the top of
  Access, with Take back (W5-740).** With an agent's click allowed and waiting
  for your hands, Access opened on "Waiting for you · nothing" and "Nothing is
  waiting for you."; the act's Take back was under What agents may do, below
  the fold at 1100×732 and at 1280×800 at 200 %. Its row is now the first in
  Waiting for you, in the app and the cockpit: "Claude Code will move and
  click your pointer in TextEdit", "Allowed once, not sent yet: it waits until
  your hands have been off the keyboard and mouse for 3 seconds.", and Take
  back (r in the cockpit). Waiting's title counts it ("1 not sent yet"), and
  it is drawn once, not again under What agents may do.

- **A click's request says why it asks to type as well in one sentence
  (c65's leftover of W5-428).** "Typing is asked as well: Yam asks to use an
  app as a whole, so allowing this lets it type there too." said the ask
  twice and took two rows of the cockpit's request box at 80x24. It is now
  "Yam asks for the whole app, so allowing this lets it type there too.", in
  the app, the cockpit and the watch, and the box at 80x24 is a row shorter.

- **The chip keeps "Unpaired" and what the agent is using at every width, and
  a nameless agent has a noun (W5-660).** At 520 px the top bar's chip cut
  "Unpaired Claude Code in gedit" to "Unpa… in gedit", and an agent that
  gives no name read "Unpaired in underapp". An unpaired agent's chip now
  falls back to "Unpaired agent in gedit", whole, and takes a row of its own
  where even that does not fit beside the bar's others (at 520 px it is now
  drawn whole there); a nameless agent is "An unpaired agent is using
  underapp".

- **The request's notification says who and what first, and is not sent over
  Yam in front (W5-426).** GNOME's banner draws a notification's title and
  about one line of its body, and cut "… Open Yam to answer; nothing is
  allowed unti…". The title now says who and what, "Claude Code wants to
  click in gedit, and 1 more" ("Unpaired cursor wants to …" for an agent
  nobody paired), and the body begins "Nothing is allowed until you answer in
  Yam.", with why a name or a line is not all it seems after it. No
  notification is sent while a Yam window has the focus, where the request
  is already drawn; the app cannot tell a terminal's watch is in front, and
  the banner's words fit for it.

- **A permission chosen under waiting requests keeps the request in view
  (W5-429).** In the cockpit's Access, the cursor moved onto a permission
  under three waiting requests centred the list on it, and the request the
  inspector shows, the one d answers, went off the top of Waiting at 120x40,
  where every request fits with the permission. The list now scrolls only as
  far as the chosen line needs under a request. d on a permission row asked
  "Once, or always ›" and named nothing; it now asks "Deny Claude Code's
  request to move and click your pointer in gedit, and 1 more: once, or
  always". At 80x24 the footer gave its room to the cockpit's own keys and
  dropped "a allow" and "d deny", which still work there; they now keep it,
  and a chosen permission's "r take back the permission" is shown where it
  fits.

- **The watch says a stop in the app's words, and keeps its keys (W5-705).**
  With every agent stopped, `yam access watch` ended on "To let them act
  again, press R." and printed no key line, where the app's button and the
  cockpit's key say "Let agents act again". It now says "… lasting ones are
  paused until you let agents act again." and, under it, the keys that work:
  "[R] let agents act again  [q] leave".

- **Bind targets refused during a recording names no id (W5-703).** The
  refusal said "Yam is already recording what you do (session
  00mw1cllx1ubjzv0), …", an id nothing on screen shows or takes. It now says
  what runs and the Stop on Record that ends it, by the name it has there:
  "Yam is already recording what you do, and it records one thing at a time.
  Stop recording on Record ends it; then press Bind targets again." (for a
  bind, "binding targets" and "Stop binding targets").

- **The cockpit's Record says what it follows, and `s` says why it stops
  nothing (W5-701).** `yam ui --screen session --mode record` said "Nothing
  connected yet" while Yam.app's capture recorded, and `s` did nothing,
  silently. The cockpit runs a service of its own, and a recording Yam.app
  started is the app's service's (REQ-REC-13), which the cockpit cannot reach
  without the app's secret. Record mode now says "Nothing recording here"
  rather than "Nothing connected yet", its pane says a recording begun in
  Yam.app shows and stops there, and `s` with nothing to stop says "Nothing is
  recording here, so there is nothing to stop. A recording started in Yam.app
  is stopped on the app's Record, and one started with yam record by Enter in
  its terminal."

- **A bind whose service goes away says it failed, and its Stop is named for
  a bind (W5-700).** With Yam's service killed during Bind targets, Record
  kept "Binding targets" and "The session is running", the status bar kept
  "Binding the targets in the project's flows.", and the button read "Stop
  recording". A killed service sends no end for its session, so the window
  now asks the service when its event stream drops: no answer, or a service
  started since that has no word of the session, is the session lost. Record
  and the bar say "Binding targets failed, so nothing was written." with why
  ("Yam's service stopped while it was binding the targets.") and what to do,
  and Stop is gone. The bind's button reads "Stop binding targets".

- **A pause says it is your keys, and moves no row (W5-424, W5-425).** The
  cockpit put "Paused: someone is using this computer…" at the top of Waiting
  as the person's hand moved, and took it away again, so the rows under it
  moved under the pointer; the chip already said it. Waiting's rows now stay
  where they are, and the chip alone says the pause. "Someone" was said of
  the person's own keys: it now reads "Paused while you use the keyboard or
  mouse" in the app, the cockpit and the watch. And a key pressed in the
  cockpit itself no longer turns its status line to Paused.

- **An allowed act that waits can be taken back from its row (W5-671).** An
  act that used up all of its *Allow once* as it was decided (a click whose
  typing and seeing were allowed already) had no row in Access while it waited
  for the person's hands, a notification or its turn: only the chip's
  "Allowed: goes ahead once…" and Stop. Access now lists it, in the app and in
  the cockpit, with Take back, which reaches the act as the answer's id does
  (W5-420). `yam access watch` says "[b] takes it back." on the line that says
  the act waits, and b does. The row goes as soon as the act has run or was
  refused, and the views are told to read Access again.

- **`yam access watch` says an answer once, with what was allowed, and no
  id (W5-423).** After o the watch said "Allowed ar_54303463…." and then,
  as the act waited for the person's hands, "Allowed. … goes ahead once
  …". Now the key's line says what was allowed, by the agent's name and for
  how long: "Allowed once: Claude Code may move and click your pointer in
  gedit." The wait that follows says only when it goes ahead. `--json`
  keeps the id.

- **A request on GNOME's desktop says "on the desktop", and no program
  name (W5-422).** A click on the desktop asked to "move and click your
  pointer on the desktop, the program gjs-console": the program is GNOME's
  desktop-icons process, which a person never sees. A place a person is on
  (the desktop, the top bar, a dock or panel) is now said alone in the app,
  the cockpit and `yam access watch`; `--json` still gives the program
  granted, and a notification still says whose it is.

- **With the request box open below the panes, the cockpit's keys act on
  it or say why not (W5-421).** A request an agent raises opens the request
  box over whatever screen is showing, and the box takes the keys. A click
  on a row behind it still moved the highlight there, and r and d then did
  nothing and said nothing. Now a click behind the box moves nothing; a key
  the box does not take says "The request box is open: answer it with o, t
  or n, or press esc to put it away first."; and on Access, d, "deny the
  request", denies the request the box shows.

- **The cockpit says in words what is hidden at a narrow width (W5-427).**
  The line under the panes said "Pane 3, Request from …, has no room at this
  width · press 3 to open it below". It now says what is hidden and the one
  key that shows it: "“Request from Claude Code” is hidden at this width ·
  press 3 to show it". A pane with no title, or titles that do not fit, are
  said as parts of the screen, and the line is never cut.

- **A click's request says why it asks to type as well (W5-428).** A
  request for an agent's click or keys asks to use the application as a
  whole: seeing its windows, pointing and typing in it, less what is
  already allowed. A click's request on GNOME asked to "type and press keys
  in gedit" too, and nothing said why, though allowing it allowed that.
  Now the request says what it asks beyond what the act would do, and what
  allowing it means: "Typing is asked as well: Yam asks to use an app as a
  whole, so allowing this lets it type there too." The app, the cockpit
  and `yam access watch` say it under what the act would do.

- **Access no longer lists what was left of an Allow once after its act
  ran (W5-670).** A click's Allow once also allowed typing in that
  application, once, for that click. The click used only the pointing, and
  the typing stayed in Access as a permission the agent had, after the click
  ran and after the agent disconnected, until agents were stopped or Yam
  restarted. Nothing could use it. Now all of an Allow once goes when its
  act ends, and what an agent was allowed once and did not use goes when it
  disconnects.

- **Taking back an Allow once while its act waits means it is not sent
  (W5-420).** An act a person allowed once can wait after their answer: for
  their hands to leave the keyboard and mouse, for a notification to go, or
  for its turn behind the same holder's call. A click's answer allows
  pointing and, beside it, typing in that application, once, for that click.
  The click uses the pointing as it is decided, and Access went on listing
  the typing. A person who pressed Take back on that row inside the wait
  took back only the typing, and the click was sent seconds later; the id
  the answer gave for the pointing was "no grant" by then. Now taking back
  any grant of an Allow once, from Access, the cockpit, `yam access revoke`
  or the API, takes back all of that answer until its act has ended.
  Nothing is sent: "Your access changed while this waited. Nothing was
  sent.", and the views say the act you allowed did not run.

- **A clipboard write or a window change queued behind its holder's own is
  not sent once the person has taken its access back (W5-630).** On a
  session on the whole screen, a `clipboard` write or a `window` change that
  arrives while the same holder's earlier call runs waits its turn, up to
  that call's time. It was decided as it arrived and sent at its turn with
  what the person allowed then. If the person revoked its `clipboard.write`
  or `window.manage` grant, turned Clipboard or Windows Off, or stopped
  agents while it queued, the clipboard was still replaced or the window
  still changed, and after a stop the agent was told it succeeded. Now it is
  decided again at its turn, as an act, a request and an input call are
  (W5-610, W5-611), and sent only with what the person allows then. Refused,
  nothing is sent: "Your access changed while this waited. Nothing was
  sent.", or `ACCESS_STOPPED` after a stop.

- **The Access chip keeps the agent's name and what it is using in a narrow
  window, and still marks an agent nobody paired (W5-569).** An unpaired
  agent was "<name> (not paired) in <app>", and in a 380 px window the name
  went first: "(not paired) in underapp". The mark is now the front of the
  name, "Unpaired Claude Code in gedit", which a narrow chip and the
  cockpit's status line keep whole as they shorten the name after it. A
  paired agent is "Claude Code is using gedit", as before.

- **The terminal calls the broker Yam's background service, and says what
  it does (W5-568).** A command that started it said "starting the surface
  broker; it holds your sessions between commands.", and its other lines
  spoke of "the surface broker" and "the broker", which a person has no
  name for. Each line now says, for example, "Starting Yam's background
  service; it keeps your sessions open between commands.", and a line that
  sends the person to run it by hand names `yam surface broker` once.
  docs/setup.md quotes the new line.

- **At 1280x800 zoomed to 200 %, what you just allowed is one row, and a
  connect that failed is brought into sight (W5-640).** Four approvals made
  on Session were drawn as a panel pinned under the top bar for a minute,
  each sentence two lines long with Take it back: 227 of the window's 400
  px, with Connect below the window. Where the window is a page that
  scrolls, they are now one row, "You just allowed Claude Code 4 things.",
  with Show them; with room, every row is drawn as before. A connect that
  failed was drawn under Connect, below the line pinned at the window's
  foot, so the fix it offered was covered; it is now brought into sight
  above that line.

- **An act or a request queued behind its holder's own is not sent once the
  person has taken its access back (W5-611).** A call that arrives while its
  holder's earlier call runs on the same target waits its turn, up to that
  call's time. An `act` or a `request` was decided as it arrived and sent
  when its turn came. If the person revoked the grant that allowed it, set
  the agent to Deny, turned Apps Off or stopped agents while it queued, it
  was still sent, and after a stop the agent was told it succeeded. Now it
  is decided again at its turn, as an input call is (W5-610), and refused
  with nothing sent: "Your access changed while this waited. Nothing was
  sent."

- **Record with no steps yet says what to do straight under its head
  (W5-641).** Over a capture with no step, Record drew a tall blank above
  "becomes a step here": the empty list's centred padding. The sentence now
  starts under the panel's head.

- **At 1280 x 800 at 200 % the foot pins only what is said now (W5-621).**
  W5-602 pinned the whole status line to the window's foot, and the line is
  most often the screen's description and the key hints. On Access it covered
  the waiting request's only answer. Now only a sentence about now is pinned,
  on one row: an action's answer, a capture recording what the person does,
  or how it ended. With nothing to say now nothing is pinned, and the
  description and hints stay at the page's foot. Below 720 px a listed
  request's answers come straight after its name, so they are in view when
  Access opens.

- **`yam access os` names the package to install for a missing X library
  (W5-567).** On a Linux desktop without libxtst6, the Mouse, keys row said
  "unknown" and its fix sent the person to `yam surface doctor` for the
  library's name: another command to run before they could act. App windows
  did the same without libxres1. Each row now says "Install the libxtst6
  package from your system's packages (its name on Debian and Ubuntu).", or
  libxres1, in the row itself.

- **An input call queued behind its holder's own is decided again when its
  turn comes (W5-610).** A holder's calls on one target run one at a time,
  and a call that arrives while its own earlier call runs waits its turn, up
  to that call's time. It was decided as it arrived and sent with that guard
  set when its turn came. If the person revoked its grant while it queued,
  for instance behind an act waiting out their hands, it was still sent. Now
  it is decided again at its turn, as an act that waited is (W5-566), and
  refused with nothing sent if its access changed.

- **What a person takes back while an act waits holds when the act is sent
  (W5-566).** An act can wait inside one call after it was decided: for the
  person's hands after they allowed it (W5-419), or for a notification to go
  (W5-571). It was then sent with the guard set made before the wait, so a
  grant the person revoked meanwhile, the agent they set to *Deny*, or a
  switch they turned *Off* did not reach it, and it ran seconds later against
  what they now said. Only a stop or the agent leaving ended the wait. Now the
  broker decides the batch again after each wait and before anything is sent,
  under the grants, switches and known programs at that moment. If the
  batch's access changed, nothing is sent: "Your access changed while this
  waited. Nothing was sent.", with `details.kind: "access-changed"`.
  `retryable` is true only when calling again would ask the person; a
  *Deny* or a switch turned *Off* answers `next: do-not-retry`. The views
  hear that the act the person allowed did not run, and why.

- **Session's recording chip says what records (W5-620).** It read
  "recording · 1", with no page and no unit, beside a status line that said
  "Yam is recording what you do on 127.0.0.1:4173. 1 step so far." It now
  reads "Recording on 127.0.0.1:4173 · 1 step", and is not drawn on Record,
  whose own panel says it.

- **Heal review's run row leaves out what it does not know (W5-606).** A run
  begun with `yam run --story` names no flow in its summary, and Heal reads no
  results, so its row read "— · 12 h ago". It now reads "12 h ago"; a run
  whose summary names its flows still names them.

- **Record over a capture shows the capture (W5-607).** A capture begun over
  the API, and Bind targets pressed on Flows, opened Record with Bind
  targets' flow list, the fake gateway's note about "groundings" and an empty
  Decisions around it, and counted "0 sentences" where the status line said
  steps. Record now says "Yam is recording what you do on 127.0.0.1:4173",
  counts steps as the status line does ("No step yet", "1 step"), lists them
  as they come, and offers Stop recording. The cockpit's Record says the same,
  in place of its gateways and flows.

- **At 200 % the status line is in view on every screen, and covers nothing
  (W5-602).** At 1280x800 zoomed to 200 %, where the app is a page that
  scrolls, the status line was the page's foot, below the window on every
  screen: Session's "Yam is recording what you do on …" and Bind targets'
  refusal over a capture were said where no one could read them. It now stays
  at the window's foot there, as the top bar stays at its top. A focused
  control stops above it, a docked request gives it its height so the page
  keeps the room it had, and the page's end is above it.

- **On macOS a notification is out of `*`'s reach, and an act a notification
  is in the way of waits for it to go (W5-571; the owner, 2026-11-03: "B and
  C").** Every banner and alert is a window of Notification Center's process,
  which was in neither the sensitive set nor the exclusions: an agent granted
  `*` saw each banner unmasked, and a click or a key aimed under one went into
  it, unasked. Notification Center is now an operating system shell, beside
  the Dock and Spotlight: `*` masks a banner (the banner alone, not the display
  under its window) and sends nothing into it, and only a grant that names
  "Notification Center" reaches it; a request that names it says its risk
  first. An act whose point a notification is over, or whose keyboard is in
  one, waits for it to go, planned again every 500 ms within the call's time,
  then runs through every check; Yam's own request banner, come over the point
  as the person is asked, is waited out where the allowed act is sent. One
  still there is refused: "A notification is over that point, and a click
  there would land on it. Nothing was sent. Wait for it to go, or ask the
  person to close it."

- **A request says what a notification is over (W5-565).** On macOS a
  request's lines said "click in a notification" where a banner is over
  G1Oracle; they now say "click in a notification over G1Oracle", by the
  platform's hit test at that point, as a person sees it there. Its asks still
  say "a notification", since a grant covers every one, and a refusal says
  nothing of what is under it.

- **The broker tells an agent "on the desktop", as the views say it
  (W5-580).** The views said "click on the desktop" since c55, but the
  broker's own sentence to an agent still said "type and press keys in the
  desktop", and a request's lines "click in the top bar". The desktop and the
  bars along its edges (the top bar, the menu bar, the Dock, a panel, the
  taskbar) are now places an act is on; an application is still one it is in.

- **Heal review's proposals fit the window at 200 % (W5-605).** With four
  proposals the table ran past a 640 px window and cut its State column
  ("appl"). How a control was found again and how sure Yam is now read under
  the binding ("Card number · found again on the page · 94 % sure") instead
  of as "relocalize" and "0.94" in columns of their own.

- **A bar's subtitle breaks between its parts, never inside one (W5-603).**
  Access at 1100x732 read "0 agents connected · 0 requests waiting · 0" over
  "permissions given". Each part between the " · " is now kept on one line
  while it fits.

- **A bar draws only what can be pressed, and the screen's primary (W5-601).**
  Over a capture with nothing connected, Do's bar drew Stop recording and,
  greyed beside it, "Check the page or app" and "Refresh and select again",
  with nothing that said why they could not be pressed. A secondary action
  that cannot be pressed is now left out of the bar while it cannot; the
  command palette lists it, greyed, with its reason ("Nothing is connected
  yet."). The screen's primary action stays, after what can be pressed, where
  the screen says beside it why it waits (Do's Record with no project open).

- **Heal review says what the healer found (W5-600).** Every heal ended "0
  bindings repaired, 0 still failing." under the proposals it had just
  listed: the counts are in `heal.finished`'s report, and the screen read
  them off the event itself. It now reads the report, counts a re-grounded
  binding as repaired, and says it as a person would: "Yam found a repair for
  3 bindings and none for 2. Nothing is written until you apply a proposal.",
  "Yam repaired 2 bindings and saved them." once applied, and "Nothing to
  repair: no step of this run failed to find its control." A re-run reads
  "passed" or "failed", not "re-ran green" or "did not verify".

- **The cockpit's palette leads with the screen's own actions (W5-404).** On
  Access, ^K led with Session's surface rows, each beside its command line;
  the screen in view's own actions now come first, as in the app's palette.

- **The cockpit's key line on Access leads with the keys for the selected
  request (W5-403).** With a request selected at 80x24 the line said
  "^K commands  1-4 pane  Tab next  j k move  Enter open  [ ] screen  q quit"
  and left out allow and deny: it was filled in the order the keys were
  bound, and a and d came last. The selected request's keys now come first,
  and the cockpit's own keys give way for them ("… Enter open  a allow  d deny
  ? keys  q quit" at 80 columns; whole words where there is room).

- **A request on the desktop says "on the desktop" (W5-580).** A GNOME
  desktop request read "move and click your pointer in the desktop, the
  program gjs-console" in Access, the cockpit and the watch. A place a person
  is on (the desktop, the top bar, the menu bar, the dock, the panel, the
  taskbar) is now said with "on"; every other place keeps "in".

- **An act you allowed that did not run is said, once (W5-524).** When an
  act a person allowed ran out of its call's time because their hands stayed
  on the keyboard or mouse, the broker said so (`display.person`'s `notRun`)
  and no view drew it: "Allowed. … goes ahead once your hands …" went away,
  and the person could not tell that nothing ran. The app's Access, the
  cockpit's Access and `yam access watch` now say the broker's words once,
  where "Allowed…" was ("The act you allowed did not run: your hands were on
  the keyboard or mouse until its time ran out. Nothing was sent; the agent
  may ask again."), for 30 seconds or until a new act is allowed, and the
  chip says "The act you allowed did not run" ("Did not run" where room is
  short).

- **Disconnect is offered only with something to disconnect, and the rail's
  Session reads as a thing to press (W5-564).** Record and Do drew
  "Disconnect" beside Stop recording with nothing connected: a recording's own
  session is the service's browser, not one the broker lists, so Disconnect
  had nothing it could close, and Stop recording is what ends it. Disconnect
  is now available only for a chosen session or the one the broker has open,
  and Session's bar leaves it out when no session is open. And since W5-482
  the rail's Session was drawn in its section heading's small grey type, over
  Flows and Runs; it is now drawn as the rail item it is, like its neighbours.

- **Session says that Yam is recording what you do, on which page, and how
  far (W5-550).** While a capture recorded with nothing connected, Do's status
  line said "Nothing is connected yet. Choose a page, … and press Connect."
  and the bar "Nothing connected yet"; only a small "recording · 1" said
  anything was recording, and nothing said what. Do's status line now says
  "Yam is recording what you do on 127.0.0.1:4173. 1 step so far." and the bar
  "Recording what you do", in the app and the cockpit (whose Do pane says it,
  with S to stop); Record's status names the page too ("Recording on
  127.0.0.1:4173. 1 step written down."), and once the capture ends Do says
  how it ended.

- **Session's list of sessions follows the agents (W5-531).** Session read
  its list (`GET /sessions`) once per load, and no session event read it
  again, so it said "No session is open yet." while the cockpit listed two
  sessions an agent had opened. The app's Session and the cockpit's now read
  the list again when the broker says an agent connected or left, or who
  holds control changed, and keep the recording they were drawing.

- **A recording the service has open is on Session with its Stop, and Bind
  targets says which one is open (W5-563).** A capture started over the API
  showed on Session as "recording · 0", then "recording · 1", with no Stop
  offered anywhere: Stop recording was Record mode's alone, and Record was
  reached only through Bind targets, which then said in red "A recording
  session is already open. Stop it before starting another." with nothing on
  screen that showed or stopped it. Session now reads the open recording from
  the service when it loads, in the app and the cockpit; Do's Stop recording
  (S) ends a capture that is running however it started, and Record's does
  too; and Bind targets refused for it says "Yam is already recording what
  you do (session cap-9), and it records one thing at a time. Stop recording
  on Record ends it; then press Bind targets again." and opens Record on that
  session, with its Stop.

- **What happens while a screen loads is on the screen after it (W5-530).**
  The app folded each of the service's events into the screen it held, so an
  event heard while the next screen loaded went into the one being left, and
  the load then drew the state from before it: a recording that started while
  Session loaded, a step that ended while Run loaded or the healer's summary
  heard while Heal loaded was gone until the next load. The window now keeps
  the events heard since a load set out and folds them into its answer before
  it draws it, on every screen that follows events.

- **On macOS a click into a screenshot is no longer refused as stale
  (W5-570).** Since W5-492 a batch's first point into a screenshot was
  checked against the window list, and macOS lists the Dock's window over
  the whole display, above every application, with no shape (a capture
  reads where it paints). The Dock was the window at every point, so every
  click into a screenshot was refused STALE_REFERENCE, "Something else is at
  that point than in the screenshot", and a new screenshot did not help.
  The check now reads the list as the screenshot does: a window keeps the
  shape the screenshot read while its box is the same, and a window over a
  quarter of a display or more above the applications whose shape no
  screenshot read (Notification Center's, while a banner shows) does not
  count as what is at a point. Where the click is sent, the hit test still
  decides, so a click under a banner is never sent into it.

- **A request about a macOS notification says "a notification" (W5-565).**
  A banner is a window of Notification Center's process, drawn over whatever
  application is under it, so an agent's moves across an application under
  one were asked about as "move the pointer over NotificationCenter", and the
  person was asked to let it "move and click your pointer in
  NotificationCenter". The request's lines, each ask's `said` and a refusal
  now say "a notification", for the system's own Notification Center (by its
  executable's path, never by a name). Words only: the scope stays
  `NotificationCenter`, as it is granted, and nothing else changes in what
  is asked or allowed. Who posted a notification is not said: it is in what
  the notification shows, which Yam masks.

- **The views are told when an act you allowed did not run (W5-524, the
  broker's half).** An allowed act that waited for the person's hands past
  its call's time was refused to the agent alone (CONTROL_BUSY, with the
  request); the views heard only the pause end, so a person could not tell
  it ran from it did not. The session's `display.person` row now carries
  `notRun` — the request, whose act, `why: "hands-past-deadline"` and the
  sentence "The act you allowed did not run: your hands were on the
  keyboard or mouse until its time ran out. Nothing was sent; the agent may
  ask again." — with no `allowed`, so no view goes on saying it will go
  ahead. The views draw it in a later part.

- **Stop recording after Bind targets ends what is running and says so, and
  Record says how a session ended (W5-406).** On a Mac with no model key,
  Flows' Bind targets failed at once ("Recording needs a model…") while
  Record said "human gateway" and "The session is running": the app's
  service, which has no terminal, chose no gateway when Bind targets named
  none, and the end came while the window was still loading Record, so it
  was never drawn. Stop recording then said "That did not work." over a raw
  404. Now a Bind targets that names no gateway takes the one Record shows
  (the model's when there is a key, a person's clicks when there is a
  display); `GET /project` says which recording is open and how the last
  ones ended (`recording`), so Record loaded after an end draws it ended,
  with the recorder's words, and offers no Stop; Record says what an ended
  session did ("Binding targets finished: it bound 2 targets."); and a stop
  of a session that had already ended answers 409 in words ("That recording
  had already finished: it bound 2 targets.") instead of a bare 404.

- **Details says what failed in words, with the raw text under it, wrapped
  (W5-409).** The status line's Details showed only "/record/<id>/stop
  answered 404: {"error":"no-session"}", in a one-line box cut at the dialog's
  width with a scrollbar. It now opens with a sentence ("Yam's service did not
  find what was asked for: no session."), then the raw text under "What the
  system said, word for word", wrapped at any character.

- **Heal review's table keeps its heads and states on one line, and "0
  bindings repaired, 0 still failing." is no longer green (W5-408).** At 1100
  the Proposals table cut its State column and "Re-ran" wrapped, and the
  healer's summary was green when it had repaired nothing. Heads and states no
  longer wrap, and the summary is green only for a repair made. The Run
  inspector's Heal run is drawn only where healing can repair the run
  (W5-407).

- **Record's empty "Nothing has been decided yet." keeps a gap above the
  status bar (W5-541).** The line's box ended on the status bar's top edge at
  1100 x 732; the audit below Record's sentences now keeps 8 px below its last
  line.

- **The words of what a batch would do are evenly spaced (W5-472).** At 200 %
  the space before "xterm" in "click in xterm" was 4.6 px wider than the
  others: each word was an inline-block with a hanging indent, so the spaces
  fell on rounded box edges. The words of a would sentence are now drawn
  inline; every gap measures 0.0 px apart in Chromium at 1100 x 732 and at 200
  %.

- **Heal run is offered only for what healing can repair, and "Healing run …"
  ends when the healer finishes (W5-407, W5-408's status).** A run whose only
  failure was a missing input was offered "Heal run <id>", and Heal review
  then had nothing to propose. Heal run is now greyed on such a run, saying
  "Healing repairs controls a run could not find. This run failed on something
  else (data), which healing cannot repair." And the status line kept "Healing
  run <id>." after the healer had finished; the healer's summary now ends it.

- **Record says what it does once (W5-523).** "Yam writes down what you do, as
  steps you can run again." was in Record's mode row and again on the status
  line. The status line now says where the recording is: "Not recording.",
  "Recording. No step written down yet." or "Recording. 3 steps written
  down.", in the app and the cockpit.

- **The app's palette leads with the screen's own actions, in words, and says
  which run "Go to Run" opens (W5-404).** On Access, ⌘K led with Session's
  surface rows and their commands ("yam surface connect [--url <url> | --app
  <name> | --attach <endpoint>]"), and at 1280 x 800 at 200 % those were all
  it showed; "Go to Run" sat beside "Go to Runs" with nothing to say which
  run. The screen in view's actions now come first, a narrow window draws each
  row's words without its command (the search still matches it), and "Go to
  Run" says "the newest run".

- **A request on GNOME's desktop names the desktop in Access, the cockpit and
  the watch (W5-481, the views' half).** Each ask carries `said` ("the
  desktop") since the request's half, but the views drew only its scope: "move
  and click your pointer in gjs-console", a program a person at the desktop
  never sees named. They now say "move and click your pointer in the desktop,
  the program gjs-console": the place in a person's words, and the program it
  grants beside it, exactly as asked. An ask without `said` is said by the
  program, as before.

- **The top bar's chip says what Access says while an act you allowed waits,
  and says fewer whole words when its room is short (W5-540, W5-402).** While
  an allowed act waited for your hands, Access said "Allowed. Claude Code goes
  ahead once your hands have been off the keyboard and mouse for 3 seconds."
  and the chip beside it "Paused: someone is using this computer", cut at 200
  % to "Paused: someone is using this…"; stopped, at 200 %, the chip could cut
  "Agents stopped" to "Agents…". The chip now says "Allowed: goes ahead once
  your hands are off" (or the other program's words), in the app's top bar and
  the cockpit's status line, and every state of the chip but an agent's has
  fewer words, each whole ("Allowed: waits for your hands", "Allowed:
  waiting"; "Stopped"; "Paused: computer in use", "Paused"), the most of which
  that fit are drawn.

- **A request on GNOME's desktop carries the words a person knows it by
  (W5-481, the request's half).** A request's asks carried only their scope,
  the program (`gjs-console`), so Access's list of asks could name nothing
  else, while the request's own lines said "the desktop". Each ask now
  carries `said` ("the desktop") beside its scope, in the request the views
  load and in the record a restarted broker reads; the scope stays the
  program's, as it is granted and recorded. One ask that covers the desktop
  and another window of the same program is said by the program's name. The
  views draw it in a later change.

- **A click on a GNOME page's tab names the tab, not the tab list
  (W5-493).** On X11, the element a press acted on is asked of AT-SPI, which
  walks down by "what is at this point". GNOME's page tab list answers that
  with nothing over its own tabs, so the walk stopped there and the evidence
  named "page tab list". A container that answers nothing is now asked for
  its children and where each one is, and the walk goes on into the one the
  point is in, so the click names the tab ("page tab", "Inbox"). The probe is
  bounded (24 children a container, 4 containers deep, and the lookup's own
  time limit), so a large tree cannot hold up a click.

- **The MCP display tools say what a one-monitor session holds, which
  coordinates a point is in, and what an allowed act's wait answers
  (W5-512).** `surface_connect`'s `display` said only "primary, or a display
  id such as :99", and `surface_input` only that points are a screenshot's
  pixels, so an agent met a one-monitor session's refusals, display-space
  points and the wait for a person's hands as surprises. `surface_connect`
  now says a second monitor's own id opens a session for that monitor alone;
  `surface_input` says points are a screenshot's pixels or display space
  naming the monitor, that a one-monitor session refuses a point off it (or a
  pointer act with no point while the pointer is off it) INVALID_ARGUMENT
  before anything is sent, and that an act a person allowed with a key or a
  click waits until their hands have been off for 3 seconds, then runs, or is
  refused CONTROL_BUSY (wait-for-release, naming the request), ACCESS_STOPPED
  or SESSION_CLOSED with nothing sent; `surface_screenshot` and
  `surface_snapshot` say a one-monitor session's are that monitor's.

- **A one-monitor session's snapshot lists that monitor's windows alone
  (W5-511).** A session opened for one monitor (`--display 2`) listed every
  monitor and every window of the whole display in its snapshot, the other
  monitor's too, though it may neither see nor point at them. It now lists
  the monitor it holds and the windows that show on it (a window across two
  monitors shows on both), their boxes in display space as its points are;
  a window only on another monitor is not listed, not even as "not shared".
  A connect with no display, or by the whole display's name, lists
  everything as before.

- **A click, a scroll or a press "where the pointer is" stays on the monitor
  a session holds (W5-510).** A session opened for one monitor (`--display 2`)
  refused a point off that monitor, but a pointer act with no point acted
  wherever the one pointer was, on the main monitor too, and nobody was told.
  Now, when the pointer is off the session's monitor, the act is refused
  before anyone is asked and before anything is sent: "This session holds the
  display 2 alone, and the pointer is at (100, 100), which is not on it. Point
  into a screenshot of this session, or move the pointer onto it first." With
  the pointer on the monitor, or after a point in the same batch, it runs as
  before.

- **Record's sentences say when more are above or below (W5-522).** A
  capture longer than its list's room was cut through a line at the list's
  foot, with nothing to say more sentences were below. The list's edge is
  now shaded while more are beyond it, and the shade goes once it is
  scrolled to that end.

- **Record's Decisions is as tall as what it says (W5-521).** While nothing
  was decided, Decisions kept 220 px under its one line, "Nothing has been
  decided yet.", and the sentences of a capture above it were cut through
  their sixth line at 1100x732. The audit under Record, Run and the other
  split screens is now as tall as what it holds, up to 220 px, then scrolls.

- **`yam access watch` says the program where you answer, as the app and the
  cockpit do (W5-481).** An agent's try at the terminal you answer Yam's
  requests in was "… tried to use the window where you answer Yam's
  requests …" in the watch, and "the program …" in Recent: no agent may use
  any window of that program. The watch now says "the program" too.

- **`yam access watch` says a pause once, however many screen sessions it
  pauses (W5-483).** The broker says a pause for each screen session, so a
  person typing with two sessions open read "Paused: someone is using this
  computer." twice, and "Agents may use the screen again" twice, the first
  while the other session still waited. The watch now says the pause as the
  first session pauses, and the resume as the last one resumes.

- **Access, the cockpit and the watch say an act you allowed waits for your
  hands (W5-520).** Since W5-419 an act a person allows with a key or a
  click waits until their hands have been off the keyboard and mouse for 3
  seconds, then runs; but every view said only "Paused: someone is using
  this computer", so the person saw nothing happen after allowing it. The
  app's Access and the cockpit's now say, in place of the pause, "Allowed.
  Claude Code goes ahead once your hands have been off the keyboard and
  mouse for 3 seconds." (by the agent's name; "Allowed. It runs once …"
  where they cannot name it), and nothing more once the wait is over.
  `yam access watch` says it once a request.

- **`yam record` says a page that does not open in a sentence, not a stack
  trace (W5-405).** When the application did not answer in time, `yam record
  --flow … --gateway fake` (and `yam record` alone) printed Playwright's
  TimeoutError with Node's trace and the bundle's chunk names, and exited 1:
  the first navigation was outside every handler, where `yam run` says the
  same failure as a failed step. Both now close the browser and say "The
  page at <address> did not open, so nothing was bound." (or "recorded"),
  the reason ("page.goto: Timeout 10000ms exceeded"), and to check that the
  application answers there; the exit is 1, as before.

- **`yam access resume` waits for a busy broker instead of dropping the
  resume (W5-400).** When Yam's broker had not answered within two seconds,
  the command said "Your resume is on its way … Run yam access to see
  whether it has." and returned, and its process ended with the resume
  still in it: on the macOS guest a broker held through a resume at a
  terminal never had it, and agents stayed stopped. It now says "… Yam
  waits here for it.", waits up to a minute, and says what came of it:
  "Your resume has landed: agents may act again.", the broker's refusal
  (and ends refused), or that the broker has still not answered and where
  to see whether the resume lands.

- **A connect to a second monitor opens that monitor alone (W5-300).** A
  connect by a second monitor's id (`--display 2`) was decided on that
  monitor but opened the whole screen, so its screenshots showed the main
  monitor, its points could land on any monitor, and its later checks were
  decided on the main monitor's names: a grant on that monitor alone opened
  the session, and then its screenshot was asked about. Now such a session
  holds that monitor alone: its checks are decided on it, its screenshots are
  that monitor's (one of another monitor is refused, saying which the session
  holds), and a point off it is refused before anyone is asked and before
  anything is sent, "This session holds the display 2 alone, and (x, y) is not
  on it." A connect with no display, or by the whole display's name, is as
  before.
- **What a person allows with a key or a click happens once their hands are
  off (W5-419).** Answering a request with the watch's o or t, or the app's
  Allow, is a press on the keyboard or mouse, and a person's press pauses
  agent input for 3 seconds. So the act the person had just allowed was
  refused, "Someone at this computer is using its keyboard or mouse", and did
  not happen. Now an allowed act waits until the person's hands have been off
  the keyboard and mouse for 3 seconds, then runs; if they keep typing, it
  keeps waiting. Nothing is sent while their hand is on the computer, as
  before. A stop ends the wait at once, with nothing sent. If the hand
  outlasts the call's time, the agent is told that the person allowed it and
  that nothing was sent. While it waits, the person's views are told which
  request's act waits and until when. A batch nobody was asked about is still
  refused at once while a person uses the computer.

- **The nav says "Session" once (W5-482).** Session is a section whose one
  screen is itself, and the nav drew its heading and, under it, an item of the
  same name. Its heading is now the only one; it opens Session and is marked
  current there, and keeps the ids flows and conformance cases open it by.
- **Access's Recent says an agent was refused the program where you answer
  Yam's requests, not "the window" (W5-481).** No agent may use any window of
  that program, since nothing the platform keeps tells which window a person
  answers in, and the agent is now told so; the app's and the cockpit's Recent
  said one window where every one was refused.
- **An action's answer leaves the status bar once the service tells of a
  change to it (W5-470, W5-401).** Only the next action ended an answer, so
  "Binding the targets in the project's flows." stood through a capture begun
  after Bind targets' session had ended, "Agents were stopped again after you
  chose to resume…" stood in red after agents were let act again, and "Denied.
  The agent was told no." stood through a stop. In the app and in the cockpit,
  an event that changes what the screen in view says of itself now ends the
  answer, and so do a stop and a resume, except an answer that worked heard
  back as its own action's change. Record's mode row under Bind targets now
  says what Bind targets does, not "Yam writes down what you do".
- **A click in the cockpit's Access chooses the row under it, and r takes back
  the permission the cursor is on (W5-480).** A click took the row's number on
  screen as the number of a line, so a click on "Waiting for you · 3" put the
  cursor on the setting "Windows" far below, the pane scrolled the requests out
  of view, and r answered "Choose a permission to take back first." over a row
  drawn as chosen, because it took the one Enter had chosen. A click now
  chooses the line drawn where it lands, and r takes back the permission the
  cursor marks; on any other row it says to move to one under "What agents may
  do" first.
- **Every "Let agents act again" names the stop it shows (W5-450).** The top
  bar's chip, pressed over another screen, sent no stop, so the service named
  the one on disk as the resume reached it, which could be a stop made after
  the press; and Access's own button sent none after one agent was resumed
  while others stayed stopped. The palette, over any screen but Access,
  greyed the action as "Nothing is stopped." under "Agents stopped". Now an
  Access action pressed anywhere is judged and sent by what Access holds, and
  Access keeps the time of the stop that remains after one agent is resumed,
  in the app and in `yam ui`.
- **Record's sentences read as a list of sentences (W5-471).** The sentences
  a capture writes were drawn one word to a line, in the log's monospace face,
  and cut off by Decisions below them ("Click / the / Search / box…"). Each
  is now a numbered line of words in the text's face, and the list scrolls in
  its own space under its heading, ending above Decisions.
- **A point into an old screenshot is refused before a person is asked
  (W5-492).** When another window had opened over a point after the
  screenshot, the batch still asked a person to allow it, naming the window
  the screenshot showed there, and only after they allowed it was it refused
  as stale. Now the batch's first point into the screenshot is checked against
  the window table when it is planned: if another program or window is there,
  it is refused at once, "Something else is at that point than in the
  screenshot. Take a new screenshot and point into it. Nothing was sent.", and
  nobody is asked. Points the screenshot looks through on macOS are left to
  the check at the moment of the act, as before.
- **The desktop is called the desktop (W5-412).** On GNOME the desktop's
  icons are a gjs program, so a click or a key there was asked about and
  refused in its executable's name: "type and press keys in gjs-console", and
  GNOME's banner for the request said the same. The X11 helper now reports a
  window whose type is `_NET_WM_WINDOW_TYPE_DESKTOP`, the plan carries it, and
  the request's lines, GNOME's banner (which shows the first of them) and the
  refusal say "the desktop". For the words alone: that type is written by the
  window's own program, so what a grant covers stays the process, and the list
  of what a request asks for still names `gjs-console`.
- **An agent refused a terminal's other window is told the truth about it
  (W5-491).** On GNOME one process draws every GNOME Terminal window, as
  Terminal and iTerm2 draw theirs, so while `yam access watch` ran in one of
  them every one was refused, and the refusal called each "the window where a
  person answers Yam's requests". Every window stays refused — nothing the
  platform keeps tells which one shows the watch: a tab moves between windows
  after its shell started, and a title is what a program writes — and the
  refusal now says so: "That would reach the program where a person answers
  Yam's requests. Yam cannot tell which of its windows they answer in, so no
  agent may use any of them while they do."
- **A click by point on Linux X11 records the element under it (W3B-63).** On a
  GNOME desktop a click on gedit's Save button recorded gedit's window and no
  element, where macOS records the button AX names there. A press, a release
  and a drag's start are now looked up through AT-SPI before the batch runs,
  so the evidence and a recording name the element (a push button "Save").

- **Access and Record read as words (W5-337).** What a request would do
  ("It would click in xterm; paste what you last copied") was drawn as
  code, in monospace on grey chips, in Access's rows, its inspector and
  the request panel; it is now drawn as the sentence it is, and only a
  program's name under "Wants to" keeps its chip. Record's way back, "Back
  to connect and act", read as a heading; it now has an arrow before its
  words, in a link's colour and the text's weight. And Record's heading
  said "Session", so nothing on screen said Record: the app's heading and
  `yam ui`'s top line now say "Record", under Session in the crumb.

- **Record shows a recording begun at a terminal after Bind targets
  (W5-336).** Once a Bind targets session had finished, Record stayed on
  it: the bar still said "Binding targets", the list "The session is
  running", Stop recording was offered for a session that had ended, and
  a recording then begun with `yam record` was not shown at all. Record
  now says "Binding finished" when Bind targets ends, offers the ways in
  again, and follows the next recording: "Recording what you do", its
  sentences as they arrive, and Stop recording stopping that recording,
  in the app and in `yam ui`. A recording still running keeps Record.

- **Record says what it records in words (W5-333).** During a recording
  Record's bar said "Session cap-1 · recording", the broker's id; the
  status bar said "Recording session rec-1 started.", or "Recording
  session ? started." where the service named no session; and the way
  back said "Back to Do", a name Yam never shows. The bar now says
  "Recording what you do", "Recording finished · flow written",
  "Recording stopped" or "Binding targets"; Bind targets says "Binding
  the targets in checkout.flow.", or that nothing is being bound when no
  session was named; and the way back is "Back to connect and act", in
  the app and in `yam ui`.

- **Session says when agents are stopped (W5-332).** While every agent
  was stopped, Session listed an open session, such as "Screen · The whole
  screen", as "ready" under the top bar's "Agents stopped · Let agents act
  again". Each open session now says "agents stopped" in the app and in
  `yam ui`, and "ready" again once agents may act, as the stop and the
  resume happen. With one session open and none chosen, Session's
  Disconnect says which it ends ("Disconnect the screen"). In `yam ui`
  the session's state is no longer cut to "agents st…" beside an empty
  "in use by" column.

- **One agent's two requests read apart under Waiting for you (W5-65).**
  Two input batches from one agent on one app ask the same ("move and
  click your pointer in xterm; type and press keys in xterm"), so their
  rows read the same in the app and in `yam ui`, and a person could not
  tell which was which. Each row now says what its batch would do under
  what it asks, as the inspector and the answer box say it: "It would
  click in xterm; paste what you last copied" and "It would click in
  xterm; type into xterm: “y”". In a cockpit pane too short for a
  person's pause, both requests and these lines, the lines give: the
  pause stays at the pane's top, where a person reads it first (W5-84),
  and the answer box says what the chosen request would do.

- **`yam access watch --json` says it is a person's view (W5-231).** Its
  help called `--json` "one JSON document on stdout, nothing else", as if a
  script could read it, but a watch runs only in a person's own terminal: a
  script, or a terminal a script opened, is refused, because while a watch
  is open agents' requests wait for a person. The help now says `--json`
  gives each event as one JSON line in place of the words, that the keys
  still answer, and that a script reads its own calls' answers and `yam
  access status --json` instead.
- **The HTTP API's resume says it takes `at`, the stop it lifts (W5-335).**
  A resume names the stop it lifts by when it was made, and the broker
  refuses one that names none while a timed stop is in force, but the
  contract's resume input listed `agent` alone and the OpenAPI document
  described its body as any object, so the generated clients and the HTTP
  reference left `at` out. Both now list `agent` and `at`, and the
  reference says a stop made later stays.
- **A refusal because another program holds the input says so on the
  envelope too (W5-411).** A click or key another program has grabbed or
  claimed there was refused `HELD_BY_ANOTHER_PROGRAM` on its outcome while
  the envelope said `PERMISSION_REQUIRED`: the agent was sent to ask for
  access no person could give, and `yam access log` said "Refused: it was
  not allowed." `HELD_BY_ANOTHER_PROGRAM` is now a code of the contract, as
  W4-50 made `NOT_HELD`, `BUTTON_HELD` and `OUT_OF_SCOPE`; the envelope
  carries it, and the log says "another program holds that input there, so
  it would not reach the application".
- **Access's "Let agents act again" names the stop Access shows
  (W5-430).** The service names the stop on disk as a resume reaches it;
  a resume a busy renderer sent late could reach it after a stop-keys
  press the person made after clicking, and name, and lift, that newer
  stop. Access's resume now sends the time of the stop it shows, and the
  service tells every broker that stop when its own disk holds a later
  one, so the newer stop stays on each and the person reads "Agents were
  stopped again after you chose to resume, so they stay stopped."
- **The app's "Let agents act again", and its tray's, reach every broker
  its stop reached (W5-334).** The app's stop is written into every
  broker's state on the account, as `yam stop`'s is; its resume went to the
  service's own broker alone, so the agents of every other copy of Yam
  stayed stopped while Access said they could act. The resume now goes to
  each broker the app follows, naming the stop on that broker's own disk as
  the resume reaches the service, and the answer says what came of it on
  each: "Agents may act again, on 2 brokers.", or "Agents may act again on 1
  of 2 brokers. On the other: Agents were stopped again after you chose to
  resume, so they stay stopped. Resume again to let them act."
- **What the cap per agent counts is what the person is shown, and its
  words say whose (W5-232).** A second MCP client that the program running
  another agent started was refused "This agent already has 3 requests
  waiting for the person" while it had asked nothing: Yam counts such a
  client as the agent it was started inside (W1B-28), and the three were
  the other's, shown to the person under the other's name. It is now told
  so: "This agent was started inside generic-computer-client (MCP) · …, so
  Yam counts it as that agent, which already has 3 requests waiting for the
  person; …". And `yam access status` counted every request its broker had
  kept, answered ones too ("2 grants, 5 requests."); it now counts what is
  waiting, as the watch, the app and the cap do, and says whose: "3 requests
  are waiting for you." for the person, "3 of this agent's requests are
  waiting for the person." for an agent.
- **Record's bar says what a capture begun at a terminal is doing
  (W5-331).** With Record open and empty, a `yam record` started at a
  terminal showed in Record's mode row ("recording · 2") while the bar
  kept the words it loaded with, "Nothing connected yet · ready to record",
  through the capture and after it. The bar now says "Session cap-1 ·
  recording" while it records, "· flow written" once it stops, and
  "· recording stopped" if it fails, in the app and in `yam ui`; the
  status line no longer says what Bind targets does over a capture that
  has ended.

- **In the cockpit's Access, the answer box, the inspector and the marked
  row are one request (W5-440).** When a second request arrived while
  Access was on screen, the answer box opened on it, but the inspector and
  the marked row stayed on the first: the box said "it would · type into
  xterm" beside an inspector that said "it would · click in xterm · paste
  what you last copied", so a person who read the inspector and pressed `t`
  allowed the request they had not read. Access now chooses the box's
  request the moment the box opens, and keeps it chosen once the box
  closes; `^o` on Access opens the request chosen there, not the first that
  waits. A list no longer opens part way into a line it can show whole.

- **"Agents may act again." only once a broker lifted the stop (W5-391).**
  A resume gives each broker two seconds. When one had not answered, the
  watch's R, `yam access resume` and the cockpit still said "Agents may act
  again." with the request on its way, and nothing when it landed or was
  refused. They now say which brokers lifted the stop and, for one that
  has not answered, "Your resume is on its way: Yam's broker has not
  answered within two seconds, so agents stay stopped until it does.",
  with where to see it land: the watch says it when it does (or why it
  was refused), the cockpit's Access shows it, and at a terminal `yam
  access` reads it. `yam access resume --json` adds `waiting`.

- **The app's and the tray's resume leave a newer stop in force too
  (W5-392).** W5-390 held only for a resume that said which stop it lifts.
  The app's "Let agents act again" (Access, its chip, its palette) and the
  tray's sent nothing of the kind, and the service passed them on as they
  came, so in the app a resume that reached a busy broker after the
  person's next stop keys still lifted that newer stop. The service now
  names the stop on disk the moment a resume reaches it, before it waits
  on any broker, as `yam access resume` does when it sends; the tray's
  resume runs in turn with its stop keys and says, on its first line,
  "Agents were stopped again after you chose to resume, so they stay
  stopped. Resume again to let them act." A broker no longer lifts a stop
  for a resume that names none: an older `yam` or a program of the
  person's own is told "Agents stay stopped: this resume did not say which
  stop it lifts, …" and where to resume.

- **A resume never lifts a stop made after it (W5-390).** A stop is on
  disk the moment it is made; a resume is a request to the broker. A
  resume that reached a busy broker after the person's next ^x lifted that
  newer stop, so their last word was "stop" and agents could act. `yam
  access resume`, the watch's R and the cockpit now say which stop they
  lift, by when it was made; a broker that finds a newer one keeps it and
  answers "Agents were stopped again after you chose to resume, so they
  stay stopped. Resume again to let them act." A trigger's notice of its
  own stop no longer gives the stop a new time.

- **A screen's title keeps a readable measure beside its bar (W5-373).** In
  a window 960 px wide or less, a toolbar's heading took whatever its
  actions left: at 1280 x 800 at 200 % on a Mac, stopped Access's "2 agents
  connected · 1 request waiting · 1 permission given · every agent stopped"
  took three lines of 27 characters in the 203 px beside "Let agents act
  again", Import's title "Import prototype database" two lines in 199, and
  on Linux Access's subtitle for a view that is not a person's two lines in
  207. Beside its bar a heading is now at least as wide as its own words or
  30 characters, whichever is less, and where the two do not fit side by
  side the actions go under it (two lines, one, and one). A heading of a few
  words, such as Access while it checks, keeps its bar beside it.

- **Stop recording stops the capture Record shows, and says so (W5-374).**
  With Record open and nothing in it, a capture begun at a terminal (`yam
  record`) showed in Record and Stop recording was offered, in the app and
  as the cockpit's `s`, but pressing it said "No recording session is
  open." and the capture kept running; opened on the capture's id, it took
  the binding session's route and said "Stopped the recording session." The
  two passed the screen's parameters, and the capture is in what the screen
  shows. Both now pass that too, by one rule (`argsFor`, from the action's
  `shown`): Stop ends the capture and says "Stopping; the flow and its
  bindings are being written."; a Bind targets session still says "Stopped
  the recording session." and answers its waiting grounding.

- **Connect an agent's switch starts on its cards' line (W5-371).** In
  Session's inspector, "It may ask to use this computer" sat flush with the
  inspector's edge, its knob at 815 where the cards above and under it start
  at 833 (1100 wide; 150 against 168 at 740). A switch between cards now
  takes their 18 px.

- **Session's top reads as a column (W5-370).** In Record, "Back to Do"
  and "Yam writes down what you do, as steps you can run again." shared a
  line, the sentence starting at 276 where the title's words start at 170
  (740 wide; 302 against 196 at 1100), and "Flows to record" sat 9 px under
  it; in Do, "Open sessions" sat 2 px under "Connect, look and act; …". What
  the mode does now has its own line under Back to Do, on the title's line,
  and the list under the mode row starts 16 px down, the room a section has
  above it.

- **Record's bar has one Stop recording (W5-342).** With Bind targets'
  session running, the bar drew "Stop recording S" and "Stop recording" side
  by side (`capture.stop` and `record.stop`), and both ended the same
  session; the one with S called the capture's route, which left a grounding
  that was waiting unanswered. There is one now, with S: it answers a waiting
  grounding before it stops a binding session, writes the flow when it stops
  a capture, and is the bar's primary until a grounding waits, so a narrow
  window keeps it. Q, which stopped the other, is gone from the app and the
  cockpit; S and the cockpit's `s` stop either kind.

- **A note in Access starts where the words above it do (W5-350).** "not
  paired — this is the name it gives itself" sat a column left of the
  permission it is under ("move and click your pointer", "until it
  disconnects"), and a known program's "never Allow: …" and "Anything not
  listed asks you first." a column left of "Ask". Each note now starts in the
  column of the row's own words, after the name.

- **Agents keeps every agent's state in one column (W5-323).** At 120×40
  Agents is 27 columns inside: "p2b-agent-screens   stopped" fit on one row
  and "p2b-agent-screens-2" put "stopped" on the row under it, so the two
  states sat in two columns. Where one agent's state does not fit beside its
  name, every agent's goes under its name, two columns in; where all fit,
  all stay beside.

- **Settings says where its values come from whole (W5-320).** Its third
  pane cut what `--json` lists to one row, "yam ui --screen settings --json
  lists …" at 120×40 and "… lists wha…" at 200×50. Both of its lines now
  wrap: "yam ui --screen settings --json lists / what the service read".

- **The chosen row stays in its columns (W5-322).** The cursor's ▌ took a
  column of the chosen row, so its name and value sat a column right of the
  rows above and below it ("▌The screen           Off" over "The pointer
  Allowed"). The mark is now drawn in the gutter every row has, between the
  pane's border and its text, as the design's bar down the row's left edge
  is, and the chosen row's text starts where every other row's does.

- **The line under the panes names a pane as a pane (W5-321).** At 80×24 it
  said "3 You has no room at this width": the pane's number, its title and
  then the verb, so a pane called You read as a person. It now says "Pane 3,
  You, has no room at this width · press 3 to open it below", the title set
  off by commas whatever the pane is called ("Pane 3, user.email, has no room
  …"). A title too long for the row keeps its place with "has no room here"
  before the pane is named by its number alone.

- **W5-344: in a narrow window, what is under a screen's title starts on its line.** At 960 px and less the toolbar's padding went from 20 px to 16 and nothing under it did, so at 1280 x 800 at 200 % and 740 x 680 Session's "Connect, look and act; …", its connect form and Access's sections all started 4 px right of the title (170 against 166). The toolbar now keeps the page's 20 px line at every width.
- **W5-343: an empty section says so under its heading, on its line.** On Access with nothing in it, "Nothing is waiting for you.", "No agent is connected. …", "No agent may do anything …" and "No session is shared. …" each stood 16 px right of their section's heading (229 against 213 at 1100 x 732) and 49 px under it, so every empty section was a tall box with a sentence floating in it; in the inspector, Requests' "Nothing is waiting for you. …" stood 24 px under its heading. An empty table's sentence now starts where a row's words would, a row's room under the heading, and an inspector's zero state under its heading as an empty inspector's already did (W5-254).
- **W5-341: in Access's inspector, why Allow waits starts inside the request's card.** Under a request's answers, "Read the whole request before allowing it: 1 more ask below. …" started on the inspector's edge, 16 px left of the answers, the card and the stopped note above it (150 against 166 at 1280 x 800 at 200 % and at 740 x 680), so it read as outside the request. It now starts on their line.
- **W5-340: in a narrow window, a toolbar's actions under its title start on the title's line.** At 960 px and less a toolbar's actions go under its title, and they kept their place at the bar's right: on Session at 1280 x 800 at 200 % "Disconnect" began 66 px right of "Session" (232 against 166), at 740 x 680 166 px right, and Access, Runs, Flows, Heal review and Bindings did the same; where the row was full it began 4 px in, and Runs' "behavior: all", a ghost, 13 px in. The first action's edge, or a ghost's words, now start where the title's words do; beside the title the actions are still at the bar's right.
- **W5-311: on Session, "No picture", its Details and the tree read as one block.** With no picture, "No picture: …" stood 39 px under its pane's heading and the tree 48 px under Details, a line being 18 px, and the tree's words started 4 px left of Details' (413 against 417 at 1100 x 732): Details read as a section of its own, between two gaps. "No picture" is now 15 px under the heading, the tree 7 px under Details, and the tree's words start on the pane's line with the heading's, "No picture"'s and Details'.
- **W5-310: the dock's answers start on the request's own line.** Over Session, "Allow until it disconnects" stood 16 px in from "Claude Code asks you" above it (227 against 211 at 1100 x 732, 201 against 185 at 1280 x 800 at 200 % and at 740 x 680), and so did the bar More answers opens: the panel's answers kept the inspector's 16 px inset inside the panel's own padding. They now start where the request's words do, as the small window's already did.

- **In `yam surface doctor`, a step that wraps has one arrow (W5-361).** A
  step longer than a row had an arrow on each of its rows, so it read as
  two steps: "→ Driven here against an X11 server with the XTEST and X
  Resource extensions, as Xvfb 21" and then "→ serves them.". The arrow is
  now on a step's first row only, and its next rows start under its first
  word.

- **Without libxtst6, Access says to install a library, not to sign in again (W5-360).**
  On Linux, with an X server that has XTEST but without its client library,
  Access's "Mouse, keys" row (and `yam access os`) said "This desktop does
  not let a program move the pointer or type, so Yam cannot. Sign in to a
  standard desktop session, which does.", which changes nothing. It now
  says "A library Yam needs to move the pointer and type is not installed.
  Install it from your system's packages: `yam surface doctor` names it.",
  as the App windows row does for libXRes.

- **`yam surface doctor` says what to install on the screen's own row (W5-182).**
  Without libxtst6, "Screen, pointer, keys" said the "Mouse, keys" row's
  sentence again, word for word, and its arrow was the range Yam is driven
  against ("Driven here against an X11 server with the XTEST and X Resource
  extensions…"), which nobody can act on; without python3 it said "Not
  checked: there is no python3 to ask :0 with.". Where a row below already
  says what is missing, the screen's row now names it and gives its step:
  `Not ready: "Mouse, keys" below says what is missing.` then
  `→ Install libXtst (Debian and Ubuntu: libxtst6).` In `--json`,
  display/reachable keeps its keys; its `detail` and `fix` are those words.

- **On Linux, the mark's border reaches each edge of its monitor from its first show (W5-181).**
  The mark is a row or a column larger than the monitor it covers, so the
  pixel that takes input is off every monitor. Chromium fits a window it
  creates into its display, and makes one of the display's own size a pixel
  smaller each way, so the mark was cut wherever its display was no larger
  than its monitor. On one monitor, 1280×800, it was 1279×799 at every show,
  and the two right columns and two bottom rows had no border. On the right
  of two monitors side by side on one output it was 1920×1080 at 1920,-1,
  not 1920×1081, and that monitor's bottom row had no border until the mark
  had moved away and back. The new window is now given the bounds asked
  for before it shows.

- **What a switch covers reads as a sentence at 80×24 and 120×40 (W5-292).**
  In "What Yam may control", each switch's description was wrapped in the
  column left beside its name and its pill: at 80×24 a word or two to a row,
  "Type, press / keys, and press / the shortcuts / your computer / keeps for /
  itself." Where that column is narrower than 24, the description now goes on
  the rows under its name, two columns in, at the pane's width ("Type, press
  keys, and press the shortcuts your computer keeps for itself." in two rows).
  A known program's "known by …" and its notes go under its name the same way.
  At 200×50, where the column is wide, they stay beside the name.

- **What Access says is whole, never cut with "…" (W5-291).** A request in
  panel 2 cut what it asks for to one row ("see the wind… high risk"), Recent
  cut what came of an entry to 22 columns ("press and let go of it" lost its
  end at 80 columns), and the inspector cut where a request also shows to one
  row. A request now reads whole: what it asks wraps across the pane and its
  risk goes on the row under it when the row is full. A Recent entry keeps
  one row when it fits, and otherwise puts what came of it on the row under
  the summary, at the pane's width. "also shows in" wraps in the inspector.
  Recent keeps its place on the screen at 80×24 while its entries fold.

- **The cockpit tells two agents apart by name (W5-290).** Access cut every
  agent's name to 14 columns at its end, so p2b-agent-screens and
  p2b-agent-screens-2 both read "p2b-agent-scre…" in Agents, in panel 2 and
  in Recent. Each column of names is now as wide as its widest name, from 14
  to 20 columns, with two spaces after it; a name wider than that is cut in
  its middle, keeping its start and its end ("an-agent-t…started-2"). In
  Agents, the status column is as wide as the widest status, and where a
  name does not fit beside it the status goes on the row under the name, two
  columns in.
- **A heading in the cockpit is never chosen (W5-293).** A heading over a
  list — "WHAT YAM MAY CONTROL · NOTHING OFF", "KNOWN PROGRAMS", Settings'
  "PROJECT" — was a row of it: with every agent stopped, Access's panel 2
  opened with the cursor on its heading, drawn chosen with ▌ beside it, and
  `j` stopped on each heading though no key did anything there. The cursor
  now passes over a heading, as it does over a note (W5-273): panel 2 opens
  on the first switch, Settings on the project's name, and each heading is
  kept on screen over the row under it.
- **W5-287: a ghost button that starts a line puts its words where the line begins.** "Back to Do" stood 13 px in from the session's name above it, and "More answers", where it wrapped under "Allow once", 13 px in from that button's edge: each read as a step in. A ghost is drawn as its words, so its words now line up with what is drawn above it (a bordered button's edge, a line's first letter); after another button on its line it keeps the bar's gap. One rule in `packages/ui`, used by the request's answers and Session's mode row: `useGhostLineStarts` marks a ghost that starts its line, and `.sv-btn-ghost[data-starts-line]` draws it out by its own 13 px with `translate: -13px 0` (`13px` right to left), so nothing else on the line moves and the ghost stays in the flow (CA-X02).

- **W5-285: the top bar stays one row, stopped or not.** At 1280 x 800 at 200 %, "Agents stopped" and its button went to a second row and the bar took 83 of the window's 400 px; with no project open, three recent projects took a second row at 1100 x 732 and at 740 x 680. The chip now fits its words to what the rest of the row leaves (it fitted them to the whole bar, so they never had to share it); a narrow window's palette button is its magnifier alone and the bar's items stand 8 px apart; and the bar keeps the recent projects that fit, newest first. What gives way, in order: the palette's words and keys and the crumb's section, the recent projects, the chip's words, and only then a second row. The project's name stays whole. At 1280 x 800 and at 900 x 680 the chip's longest sentence, on the row beside the project, is drawn short (whole a hover away and to a screen reader), as it already was at 200 %.

- **W5-286: the way out of a stop has one name, "Let agents act again".** On the stopped Access the banner said "To let them act again, choose Resume.", the top bar's chip said "Resume", and the bar's button and the palette said "Let agents act again". The chip's button, in the main window and the small one, now says "Let agents act again", and the banner ends "… lasting ones are paused until you let agents act again.", beside the button that says those words. The small window's note says who stopped the agents, under the chip's button.

- **`yam run --flow` names a flow of the project, or is refused (W5-179).** A
  `--flow` is the flow's path in the project, such as `flows/login.flow`. One
  that named no flow (`--flow login.flow`) ran nothing, said "0 passed, 0
  failed, 0 skipped", exited 0, and wrote a run the app listed as passed, so a
  typo in a CI job's flow name was a green build. It is now refused with exit
  code 64 before anything is written: "There is no flow login.flow in this
  project, so nothing would run.", followed by the project's flows.
- **`yam surface doctor` says each check in words, its detail at one indent
  (W5-295).** It named each check by its id: "-/platform", "ax/screen-recording",
  "display/capture-confirmed", and an id wider than its column pushed that
  check's detail right of the others'. Each check is now said in words —
  "This computer", "Screen Recording", "Screen capture asked", "Web pages
  (Playwright)" — and every detail starts at the same column; words wider than
  the column go on a row of their own. The ids are unchanged, and are still
  in `--json`, which is what scripts read: no script parses the text.

- **A note under a permission is read with it, and never drawn as chosen
  (W5-273).** In the cockpit's Access, the lines under a permission — "not
  paired — this is the name it gives itself", "This denial names no program,
  so it stops nothing: …", and the like under a share, a known program and a
  Recent line — were rows of the list: `j` stopped on each, and each was drawn
  chosen, ▌ beside it, as if it were a permission to take back. The cursor
  now goes from permission to permission; the note under the chosen one is
  kept on screen with it, without ▌, and a note taller than the pane is read
  a row at a time with `j` before the cursor leaves its permission.

- **`yam access watch` says a request's id only where a person types it
  (W5-294).** At 80 columns the request read "… type and press keys in
  G1Oracle (risk high, id ar_1e62a0762a3fad2d4c48346c)" and then "it would:
  · click in G1Oracle": a raw id in the sentence, and a bullet before the
  first thing it would do. The sentence now ends "(risk high)", kept on one
  row, "it would: click in G1Oracle" has no bullet, and the id is said once,
  under the keys, in the command that allows the request from another
  terminal: "To allow it from another terminal: yam access approve ar_…",
  the command whole on one row. While an agent may type, the sentence that
  says to approve from elsewhere names the same command.

- **The cockpit's empty Data says what a person can do there (W5-296).**
  It said "data.yaml is empty · add a value to it and press ^s to save",
  and Save cannot run on Data (W5-194): ^s only said why not. It now says
  "data.yaml is empty · add a value to the file itself, in your editor:
  nothing is edited here". No zero state in the cockpit names a key whose
  action cannot run where the sentence is said.
- **A deny you write into the policy file by hand shows in Access at once
  (W5-177).** The broker held a hand-written deny from the next decision, but
  nothing told the views: the app's Access showed it only when its 15-second
  reread came round, and the cockpit not until something else happened. The
  broker now watches `access/policy.json` as it watches the stop file, every
  250 ms, and tells every view of an edit it did not make itself
  (`access.decided`, by "the policy file"), so the app and the cockpit read
  their lists again within a quarter of a second. What the broker writes
  itself is told once, by the route that wrote it.
- **Two sessions on one screen take turns, whatever each called it
  (W5-178).** On a Mac, agent A connected as `--display primary` and agent B
  as `--display 1` (the same screen's CGDirectDisplayID) were held as two
  targets, so B's click landed in the middle of A's batch of 24 moves. A
  session is now held under the display the adapter names (W5-174): B on
  `1` is refused `CONTROL_BUSY` ("Wait for it to finish, then try again.") while A's
  batch runs, as B on `primary` was, and runs after it. A Mac's second
  monitor shares the one pointer and is held with the primary; two X
  displays, `:0` and `:99`, are still held apart.
- **A connect to a screen that is not there is refused before anyone is
  asked (W5-176).** `yam surface connect --display 999999` asked the person
  to let an agent "see everything on the screen named 999999", and only a
  click there said "There is no display called 999999 here." The broker now
  asks the display adapter first, and a name it does not list is refused
  with those words ("… Nothing was opened.", `INVALID_ARGUMENT`): no access
  request is raised, no person is asked, and a grant on every screen does
  not open it.
- **A grant on a screen holds that screen by any of its names (W5-174).**
  On a Mac, `screen.view` granted on `display:primary` did not hold
  `yam surface connect --display 1`, though 1 is the main display's own id
  (its CGDirectDisplayID): the agent was told "This needs a person's
  permission: see everything on the screen named 1." A grant on `display:1`
  held the connect but not that session's screenshot, and an unattended
  grant on display 1 was no grant on `primary`. The broker now asks the
  display adapter what a display name names before it decides. `primary`
  and the main screen's own id — a Mac's CGDirectDisplayID, Windows'
  `\\.\DISPLAY1`, the first RandR monitor's name, and `$DISPLAY` in any
  spelling on X11 — are one screen, held as one target, and an allowance, a
  denial or an unattended grant on any of them is on it. A second screen's
  id is not the primary: a grant on `display:primary` does not hold it.

- **The last "element(s)" are counted in words (W5-262).** The macOS and
  Windows adapters said a waited-for element "cannot be told apart from the 1
  element(s) like it in the window now"; recording said the best candidate
  "resolved to 2 element(s) rather than to the one it was made from"; and
  `pnpm self:relocalize` said the recorded candidate "now resolves to 0
  element(s)". They now say "the 1 element like it", "2 elements", "another
  element" or "no element", and "no element", "1 element" or "2 elements".

- **The mark on the screen says the stop keys in the words Access says
  them (W5-272).** On a Mac the mark said "⌃⌥⇧ Esc stops it.", in the
  menus' glyphs, which read as "^⌥⇧⊘" at its size (W5-152), while the app's
  Access, the cockpit and `yam access watch` say
  "Control-Option-Shift-Escape". The mark now says "Claude is using this
  screen. Control-Option-Shift-Escape stops it."; elsewhere it still says
  "Ctrl+Alt+Shift+Esc", as Access does.

- **`yam access watch` says how many times an agent tried the window where
  you answer Yam, once the stretch is over (W5-271).** The watch said a
  stretch of refused tries once, by its first try, and never how many there
  were, while Recent said "tried 3 times … and was refused each time". The
  watch now says the count once, when the stretch closes: a minute after the
  agent's last try, as Yam counts a stretch, or as the same agent's next
  stretch begins, so the count comes before the next stretch's line. A
  stretch of one try is not said twice.

- **The cockpit says no agent may do anything, under its notices
  (W5-261).** Where Access's "What agents may do" held a notice — a person
  using the computer, a key that may still be held, "Not detectable here"
  — or the sessions you shared, and no permission, the cockpit left the
  rest of the pane blank; the app says "No agent may do anything beyond
  what Yam allows by itself." under its notices. The cockpit now says it
  there too ("… Run yam access grant to allow one."), except while agents
  are stopped, when the pane says the stop alone.
- **The cockpit and the watch break a path between its names (W5-173).**
  The cockpit cut a long path at its pane's edge, so a rule read
  "exe:/applications/textedi" over "t.app/contents/macos/text" over
  "edit", and `yam access watch` left a path wider than the terminal for
  the terminal to cut the same way. A path or an address now breaks after
  a "/" or "\\", or before an "@", and inside a name only when the name is
  wider than the line: "exe:/applications/" over "textedit.app/contents/"
  over "macos/textedit".
- **Recent says a stop the way the stop is said (W5-220).** Access →
  Recent, in the app and the cockpit, said "You stopped every agent"
  whichever of the tray, the small window, Access, the cockpit or a
  terminal made the stop, "The stop keys (Ctrl+Alt+Shift+Escape) stopped
  every agent" for the keys and "yam stop stopped every agent" for the
  command. It now says the stop's own sentence: "You stopped every agent
  from Yam's icon in the menu bar", "You stopped every agent with the stop
  keys (Control-Option-Shift-Escape)", "Every agent was stopped by the
  command yam stop", with the names of the system Yam runs on.
- **W5-284: the app's Recent lists the newest first.** It drew the last twelve decisions oldest first, so the one just made was at the foot of the list and, in a short inspector, below its fold; the cockpit lists the newest first. The app now does too.

- **W5-282: a ghost button in a column of text puts its words on the column's line.** "Copy id" under "this request's id" or "this session's id", and "Copy the path" in Import, stood 9 px in from the value above them; "Details" under "No picture…" and "Open a project" under the sentence that asks for one stood 13 px in; Runs' "Details" stood 20 px out of the card it explains. Each now starts its words where the text it belongs to does, and Runs' "Details" is in its card.

- **W5-283: while Bind targets runs, the record view's status line says what binding does.** It said "Yam writes down what you do, as steps you can run again." — the capture's sentence — while Yam was running the flow and binding its steps. It now says "Yam runs the flow and binds each step to the control it means, asking you first where it is unsure."; a capture still says the capture's sentence.

- **Every empty inspector says what is true (W5-281).** Bindings, Flows,
  Heal, Run, Runs, Agents and API headed theirs "Inspector", inside the
  region already named Inspector, so a screen reader said it twice. Each
  now says "Nothing selected", as Session's and Data's do, with how to
  choose something; where there is nothing to choose yet, it says what
  will show there instead of "Choose a run…" over an empty list.
- **During a stop, Access's "What agents may do" says the stop (W5-274).**
  With no permission given and every agent stopped, it said under the
  stop's sentence "No agent may do anything beyond what Yam allows by
  itself. Choose Allow an agent to do something to give one a permission.",
  offering a permission whose answer waits for the stop to end. It now says
  "Every agent is stopped, so none may do anything until you let them act
  again.", as the cockpit says only the stop there.
- **Access shows a stop and its way out in sight (W5-280).** When every
  agent was stopped while Access was scrolled down to read a request, the
  stop's sentence and "Let agents act again" stayed above the view. And at
  1100 x 732 and at 1280 x 800 at 200 %, the bar put "Let agents act again"
  behind ⌘K and kept "Allow an agent to do something", whose answer waits
  for the stop to end. Access now brings the stop's sentence and its bar
  into sight when a stop comes into force or when it opens on one, and
  while agents are stopped "Let agents act again" is the bar's main button,
  never put away.
- **The cockpit's Recent shows what just happened, whole (W5-240).** Its
  pane is three or four rows, and it listed the oldest line first: at
  120x40 a person saw last month's record cut and an old share, while the
  answers of the last minute were below the pane. Each line was also cut at
  its column ("tried to use the window where you answer Yam's reques…").
  Recent now lists the newest line first and wraps a long line onto the
  rows under it; a line with nothing to add after it uses that column too.
- **The X11 screen helper names the stop keys as the views do (W5-222).**
  Its record of a stop said "The stop keys (Ctrl+Alt+Shift+Escape)" and,
  when another program held the keys, "Another program already uses
  Ctrl+Alt+Shift+Escape"; every view says "Ctrl+Alt+Shift+Esc". The helper
  now writes "Ctrl+Alt+Shift+Esc" in both, so `yam access log` and Access
  read alike.
- **You are told when an agent tries the window where you answer Yam
  (W5-203).** Keys, clicks or a window change aimed at the terminal a
  cockpit or `yam access watch` runs in are refused before you are asked
  (W5-86, W5-204), and nothing told you an agent had tried. Each try is now
  in the record with what it tried and on which application, and Access →
  Recent (the app and the cockpit) and the watch say "cursor tried to use
  the window where you answer Yam's requests, and was refused." Tries by one
  agent less than a minute apart are one line: Recent counts them ("tried
  3 times … and was refused each time") and the watch says them once. The
  service's event stream and the SDKs carry the new `access.view-refused`
  event.
- **On a Mac, an agent can no longer type into the Terminal where you
  watch Yam (W5-172).** While `yam access watch` or the cockpit ran in
  Terminal, an agent granted Terminal could click and type into it.
  Terminal starts each shell under the system's `login`, which runs as
  root, and Yam could not read past it to find Terminal. Yam now asks the
  system for the parent of a process it cannot read, and finds Terminal.
  Where it still cannot follow a view's processes to the end, it treats
  the view as being in any terminal: while it runs, no terminal app takes
  an agent's input.
- **Data and Bindings count in words (W5-214).** Data's subtitle said "3
  secret(s), redacted", the cockpit's Data said "3 secret(s), 3 unset" and its
  Bindings "30 element(s) · 0 unverified". Now they say "3 secrets,
  redacted", "1 secret", "3 secrets, 3 unset" and "30 elements", as the Data
  artboard does; a project with no secret says nothing about secrets, and the
  cockpit no longer says "0 unset".
- **A notice in the cockpit is never drawn as the chosen row (W5-260).**
  Where Access's "What agents may do" had no permission, the cursor rested
  on the notice above where they would be (a key that may still be held
  down, a person's pause, "Not detectable here: …") and drew it as chosen,
  with ▌ on each of its rows. A notice is now drawn in its own tone only;
  the mark stays on each row of a chosen permission or request that takes
  more than one row, as the artboards' chosen row is a bar down the whole
  item.

- **Data's inspector breaks a value only where it must (W5-257).**
  `user.email`'s value was broken after its "@" in the narrow column beside
  "Value", with room for it whole on the line below. A value now stays
  beside its key while it fits, moves whole under it when it does not, and
  breaks at its separators only where it is wider than the inspector.
- **An alert's mark is on its sentence's line, and an alert over a table
  starts on the table's (W5-256).** Where a button made an alert's first
  line taller, as the record view's "Choose what to connect" did, the "!"
  sat 6 px above the words beside it. Data's alert box sat 6 px right of
  the table's caption and cells. The mark now shares the first line's
  baseline, and an alert over a table keeps the table's 14 px line.
- **Session's discovery list keeps its heading in sight (W5-255).** Scrolled,
  "What you can connect to here" and its Discover button went up with the
  rows. The heading now stays at the list's top on its own ground, and the
  shade that says more is below is 16 % ink over 14 px, where 9 % over 10 px
  was hard to see.
- **An empty inspector says what is true, under its heading (W5-254).** The
  record view's and Data's empty inspectors were headed "Inspector", inside
  the region already named Inspector. They now say "Nothing to decide yet"
  and "Nothing selected", as Session's does, and every empty inspector's
  sentence starts on its heading's line, 8 px under it, not 2 px right of it
  and 48 px under it.
- **The top bar stays one row in a narrow window (W5-253).** At 1280 x 800
  at 200 %, 640 px across, it wrapped, with "No agents" alone on a second
  row. The palette's button now draws the design's magnifier, and in a
  window under 820 px keeps only it and its keys; its words stay its name
  for a screen reader, and its hover.
- **The do view's lines start on their column's line (W5-252).** The hint
  that recording needs a project ran flush from the rail's divider, 20 px
  left of the mode's line above it, and "Connect something else" sat 15 px
  right of "Open sessions". Both now start where the line above them does.
- **The record view says what is true while its session runs (W5-251).**
  With Bind targets' session running, Disconnect and Stop recording on its
  bar and "Recording session rec-1 started." below, the view said "Nothing is
  connected, so there is nothing to watch yet." and "Nothing connected yet ·
  ready to record". It now names the session, "Session rec-1 · recording",
  and says what recording does.
- **A stop made with the stop keys in Yam's window is the keys' (W5-221).**
  Pressed while the window had focus, the stop keys were recorded as "You
  (Yam)", the palette's and Access's Stop, and every view said "You stopped
  every agent in Yam." They are now recorded as the stop keys, as the
  shortcut pressed anywhere else is, and the palette's Stop stays Yam's.
- **The palette says why an action is greyed now (W5-213).** It said "Not
  available on this screen." of Session's Disconnect, Perform the action,
  Check the page or app, Read a value and Refresh and select again, on
  Session, and of "Start the tool server". Each now says what is missing:
  "Nothing is connected yet.", "No session is chosen: choose one in Open
  sessions.", "Only in Do: …", "It runs from a terminal, as yam tool serve.".
  Where an action gives no reason, both palettes say "Not available now.". A
  file or command a reason names is drawn as code in the app and as plain
  words in the cockpit, never with its backticks.
- **A stop says who made it, how, and what to do (W5-205, W5-200).** Every
  view said "Every agent is stopped by …" followed by a name: "by the stop
  keys (Ctrl+Alt+Shift+Escape)" on a Mac, "by yam stop", "by You (Yam)"
  whichever of the chord, the tray or Access made the stop. Each view now
  says, for example, "You stopped every agent from Yam's icon in the menu
  bar. What they were doing was cancelled, permissions for a while were
  taken back, and lasting ones are paused. To let them act again, choose
  Resume.", with the platform's names for the stop keys. The stop records
  whether the stop keys, the tray, the small window, Yam, the cockpit, the
  watch or `yam stop` made it, and the small window says it under its chip.
- **`yam access watch` says a stop of one agent (W5-201).** A stop of one
  agent was not said at all; the watch now says "You stopped cursor in the
  cockpit. … To let it act again, press R." once, and "cursor may act again:
  you lifted its stop from a terminal." when it ends.
- **The cockpit's notices fill their pane (W5-202).** Panel 2 cut the stop,
  a person's pause and the other notices into 36-column lines at any width;
  each now wraps to the pane, and "press R" is never split. The watch's
  pause, presence and held-key lines break between words at the terminal's
  width instead of mid-word.
- **The window a person's view runs in is refused before asking
  (W5-204).** Closing, moving or focusing the terminal a cockpit or watch
  runs in asked the person for something no answer could do; it is refused
  at once, as keys and clicks there are (W5-86).
- **The person is told the agents were stopped (W5-83).** The watch said
  nothing of a stop; it now says the stop once, and when agents may act again.
- **After a stop the cockpit's Access says one thing (W5-84).** It said the
  stop, a person's pause and "Agents may use the screen again" together; it
  now says the stop, no pause, and how each request ended.
- **`yam access watch` says each thing once (W5-85).** A request seen on two
  copies of Yam was printed twice and the emptied queue said twice; each is
  said once, with what changed since it was shown.
- **An agent's input into the terminal a person's view runs in is refused
  before the person is asked (W5-86).** On GNOME's Xorg desktop the person
  was asked to let an agent type into the terminal running the watch, and
  allowing it did nothing.

- **The palette's greyed row reads as one (W5-219).** The reason was
  darker than the greyed name it explains, and ran on from it on one line:
  "Save data Nothing here is edited yet: …". Now the name and its reason are
  the same grey, both readable at 4.5:1 or more, and the reason is on its own
  line under the name.
- **Session's discovery list says it scrolls (W5-218).** At 1100×732,
  "What you can connect to here" ran under the status bar with its last row
  cut and no sign there was more. Now, while more of it is below, its foot
  has the shade the small window's request has.
- **Session's title comes first (W5-217).** The line that says what the
  mode does ("Connect, look and act; …") was drawn above "Session", and in
  the record view so were "Back to Do" and the alerts. Now they come under
  the title and its subtitle, as the design draws the screen.
- **Data's inspector draws a variable's name whole (W5-216).** At 1100
  wide it broke `${YAM_SAMPLE_` over `PASSWORD}`. Now the name stays beside
  "Reads" where it fits and moves whole under it where it does not. The
  secret's note draws `data.yaml` in the mono face each time it names it, the
  last one included.
- **An alert and a disclosure keep room around them (W5-215).** Data's
  table caption, "Run data", sat on the foot of the alert above it. Session's
  "Connect an agent" and "Not ready on this computer" ran from their column's
  divider to its far edge. Now an alert has a gap below it as well as above,
  and each disclosure starts on its column's line.
- **A kind Session cannot connect to says why (W5-89).** Session drew
  "A page — not here" with the kind's own sentence beside it, and greyed
  "A page" with the tooltip "Not ready on this computer". The reason was only
  in the closed "Not ready on this computer" list further down. Now the
  kind's line, its tooltip and the line under the kinds say what it needs,
  such as "Needs the browser Yam drives, which is not installed."
- **The command palette fits the window and its names are readable.** A
  command's name, such as "Perform the action", was drawn a word to a line
  beside its long command line, even at 1280×800, and a wrapped command
  broke inside a flag ("--kind text -" over "-ref <ref>"). In a window
  zoomed to 200 % the palette touched both sides and its last rows were
  below the window's foot. Now the name keeps room for a few words, the
  command wraps between its words, and the palette stays inside the window
  with its list scrolling.
- **Session's first sentence fits the status bar on one line.** At 1100
  wide on Linux and Windows, "…and press Connect." wrapped, leaving
  "Connect." alone on a second line. It now reads "Nothing is connected
  yet. Choose a page, an app on this computer, an API or a program, and
  press Connect."
- **The command palette dims the whole window.** In a small or zoomed
  window, where the top bar stays pinned, the bar stayed bright above the
  palette's dimmed backdrop, its buttons looking as if they could be
  pressed. A question Yam asks, and the keys sheet, still come above it.
- **Data no longer offers a Save that saves nothing.** "Save data" was Data's
  main button and always answered "Nothing to save.", because nothing on
  Data edits a value. It is gone from the bar; the command palette lists it
  greyed with why ("Nothing here is edited yet: values change in data.yaml
  itself."), and the inspector says the same beside the chosen key. The
  inspector no longer says a secret's variable name "is edited here".
- **"?" opens the keys sheet the status bar promised.** The status bar said
  "? keys" on every screen, and nothing opened. Now "?", or a click on
  "? keys", opens a list of the keys of the screen in front and the
  window's own, in the system's names; Esc or Close puts it away and focus
  goes back where it was. The status bar's "Yam is running", "Ctrl+K
  commands" and "? keys" also stay on one line at 1100 wide on Linux and
  Windows: a long sentence beside them wraps instead (W5-191).
- **The keys sheet lists no key that does nothing.** The app's key map
  had ⌘B (Compile and lint, on Flows) and ⇧R (Resume, on Run), and
  nothing in the window answered either. Neither is in the design, so both
  are gone from the map; "Compile" is in the palette, and "Resume from
  step" is in the palette and on Run's toolbar (W5-192).
- **S stops a recording on Session.** Session gives S to Refresh while you
  work and to Stop recording while you record, and the window ran Refresh
  either way. S now runs the one for the mode you are in. The keys sheet
  also no longer lists Enter on Runs and Agents, which chooses a row and
  opens nothing, or ⌘S on Data, which has nothing to edit (W5-193).
- **Yam's tray icon is seen on Linux and Windows.** It was macOS's menu-bar
  dot, black, which only macOS tints to suit its bar: on Ubuntu's black top
  bar it was black on black, and the tray's "Stop every agent" had nowhere a
  person could see to click. On Linux and Windows the dot is now Yam's green
  inside a white ring, which reaches 3:1 against a dark panel, a light one
  and a grey one. The macOS icon is unchanged (W5-53).
- **On Linux and Windows the app names the keys those keyboards have.** It
  drew macOS's glyphs everywhere: "Search or run a command ⌘K", "⌘K
  commands", "2 more in ⌘K", "⌘⇧A moves here." and Run's "⌘↵", though
  there is no ⌘ key there and Ctrl is the key that does it. There it now
  says Ctrl+K, Ctrl+Shift+A, Ctrl+Enter and Ctrl+S. macOS is unchanged
  (W3B-44).
- **The app's API saves its request on ⌘S (Ctrl+S).** Save request showed
  the key beside its name, and the key did nothing. It now saves what is in
  the form, as the button does, from a field too (W5-190).
- **On Linux, a window that waits for the keyring names GNOME's first
  prompt too.** After an automatic login, with no keyring yet, GNOME asks
  the person to choose a password for a new keyring, not to unlock one, and
  the window said only "If a window asks for your password to unlock it,
  answer it." It now names both, with each one's button: Unlock, or
  Continue (W5-52).
- **The Linux test build starts on Ubuntu 24.04.** Packaged as "Yam
  Test-linux-arm64/Yam Test", it stopped before it opened a window, even
  with its sandbox helper set up: Chromium starts the helper by a path it
  splits at spaces. On Linux the test build's folder and program are now
  `yam-test` (`out-test/yam-test-linux-<arch>/yam-test`), and its Debian
  package runs that. It still says "Yam Test" on screen and in Access, and
  keeps its data apart under that name. The person's build, "Yam", and the
  test build on macOS and Windows are unchanged (W5-51).
- **The app's command palette says why a command is greyed out.** It
  greyed the commands that cannot run and said nothing. Each greyed row now
  gives the command's own reason, such as "Nothing is stopped." under "Let
  agents act again", or "Not available on this screen.", as the cockpit's
  palette does, and a screen reader reads it after the row's name (W5-164).
- **The app's Heal heals the run the screen shows.** On Flows and Runs, H,
  and on Run opened from the palette, the Heal button, answered "No run is
  selected." though the screen showed a run and offered Heal for it. They
  now heal that run: Flows' newest, the one Runs draws as chosen, and the
  one Run shows, as the cockpit's h does (W5-163).
- **A display is named by its own name as well as "primary".** On Linux,
  Yam calls the first monitor "primary". Where no monitor is RandR's
  primary, that is the one nearest the top left, and its own name was
  refused: `--display p1upleft` answered "There is no display called
  p1upleft here." though xrandr lists it so. Now a screenshot, a display
  point and `point` take either name, and the display's snapshot says what
  each monitor is called (`display=primary (or p1upleft)`) (W5-62).
- **The main display on a Mac or a Windows PC is named by its own id as
  well as "primary".** A Mac's other displays are named by their display
  ids and a Windows PC's by their device names (`\\.\DISPLAY1`), but the
  main one's own was refused: "There is no display called 69734662 here."
  Now a screenshot, a display point and `point` take either name, and on
  Windows "primary" is the primary monitor wherever Windows lists it
  (W5-165).
- **Restoring a full-screen Mac window at a point on its title bar answers
  for that window.** In full screen, macOS shows the title bar as a window
  of its own, which closes when full screen ends. A `restore` at a point on
  it named that strip, so the answer was read back from a window that was
  gone: it said "it is gone" though the window was back at its size. Now a
  window operation at a point on such a strip means the full-screen window
  it belongs to (W5-74).
- **A stop withdraws what the stopped agents asked.** After `yam stop`,
  Access still listed a stopped agent's request under "Waiting for you". Its
  subtitle said "1 request waiting" next to "every agent stopped", and the
  person could still allow the request. The owner chose "Withdraw them
  (Recommended)". A stop now withdraws each stopped agent's pending request,
  whether the broker stopped them or `yam stop` did. The request leaves
  "Waiting for you", and the history says it "had its request withdrawn by
  the stop". Allowing it afterwards does nothing. An agent that is restarted
  asks again (W5-75).
- **`yam surface doctor` says what Access says about who holds the
  permissions on macOS.** In a person's Terminal, against a broker the Yam
  app had started, Access said the permissions were "allowed, for Yam". The
  doctor measured its own process instead, and failed display/holder because
  macOS held Terminal. Computer control runs in the broker. Where a broker
  serves, the doctor's rows are now that broker's, and display/reachable
  names the broker and this terminal's own holder. The doctor never starts a
  broker to check. Its lines also wrap between words at the terminal's
  width; they used to break mid-word ("Ya" / "m refuses") (W5-72).
- **Where macOS names no program for the permissions, Access says Yam
  cannot tell whether it is Yam.** Over SSH, macOS named no program. The
  doctor said Yam could not tell whether it was Yam, but Access's "Given
  to", `yam access os` and the cockpit said "a program macOS did not name,
  not Yam". Now each says "a program macOS did not name: Yam cannot tell
  whether it is Yam" (W5-76).
- **Access says each thing once, and how long in words.** In the cockpit,
  Access's status line said "1 agent connected" twice: the chip and the
  screen's own counts beside it. A permission for a while lasted "until in 2
  hours", and "Known programs · 0 listed" sat over the agents it listed.
  Now the counts leave out what the chip says, a permission lasts "for 2
  hours more", and the known programs are counted as drawn, in the cockpit
  and in the app (W5-73).
- **A request waiting in the app's Access can be answered from its row.**
  The "Waiting for you" card said who asks, what it wants and its risk, and
  offered no answer: Allow and Deny were only in the inspector, below its
  fold in a small window. Each row now has Deny, which denies it once, and
  "Read and allow", which opens the request in the inspector at its answers,
  focus on the request itself. Allow still waits there until the whole
  request has been read (W5-151).
- **`yam access watch` breaks its lines between words.** A request's line
  ran past the terminal's edge and broke mid-word ("in T" / "erminal"). Each
  line is now broken between words at the terminal's width, a continued line
  under its first word, and the keys line between one key and the next. With
  no terminal (a pipe or a file), each line stays whole (W5-154).
- **`yam access watch` leads a request with who asks and what.** Its line
  began with the request's raw id, then the agent's label with an
  unexplained "· ~" (the folder the agent was started in), and "click in
  Terminal" sat unlabelled under an application's risk drawn as the first
  thing the request would do. Now the line starts with the agent's name, as
  the app and the cockpit say it, and the folder only when two agents share
  the name ("in your home folder" for `~`). The id ends the sentence, for
  `yam access allow <id>`, and stays in `--json`. What a batch would do is
  listed under "it would:", a line each, and the risk is said once on its
  own line (W5-155, W5-156, W5-157).
- **The app says the stop chord in words.** The top bar's Stop button drew
  the chord as glyphs, ⌃⌥⇧⎋, which read "^⌥⇧⊘" at that size. The button now
  says "Stop", and its hover and Access's "Stop every agent" say the chord
  in the platform's names for its keys: "Control-Option-Shift-Escape" on a
  Mac, "Ctrl+Alt+Shift+Esc" elsewhere (W5-152).
- **The app's toolbars say in words what is only in the command palette.**
  A screen's bar said "⌘K +3" where three of its actions had no room. It
  now says "3 more in ⌘K", and its hover says they are in the command
  palette (W5-153).
- A call waiting on its request when agents were stopped is told ACCESS_STOPPED
  and not to retry, as one whose request was approved is, instead of
  PERMISSION_REQUIRED and to wait for a person who could no longer answer: the
  stop had withdrawn the request (W5-150).
- A denial or ask kept whose exe: names no program is said under its rule in
  the app's Access and in the cockpit, in the broker's words, with how to change
  it or take it back, as \`yam access grants\` and the doctor say it (W5-160).
- The cockpit's Access offers a key only where it does something. Its footer
  said "R let agents act again" with nothing stopped, and "r take back the
  permission" and "C confirm the agent's configuration" with no permission to
  take back or confirm; and under a waiting request, "WHAT AGENTS MAY DO · 0"
  headed no rows. The keys still work from the help and the palette (W5-158).
- The other screens offer a key only where it does something. Over a project
  with nothing in it, the hint bars offered "Enter open run" and "h heal the
  selected run" on Runs, "r run the same thing again" and "h heal this run" on
  Run, "h heal the selected run" on Heal, "Enter open run" on Agents and "v
  dry-resolve every binding" on Bindings. And where there was a run, `h` on
  Runs, Heal and Run said "No run is selected." over the run drawn as chosen,
  and on Flows "h heal the last run" said the same: it now heals that run.
  Each key is still listed under `?` (W5-161).
- "Let agents act again" is offered only while an agent is stopped. With
  nothing stopped, the palette, in the app and in the cockpit, and the app's
  Access toolbar offered it, and it changed nothing. The palette now lists it
  greyed, saying "Nothing is stopped."; every greyed command there gives its
  own reason where it has one (W5-162).
- On the cockpit's Access, the stopped chip says "R resumes": it said "R on
  Access resumes" to a person already there. Elsewhere it still names Access
  (W5-159).

- **A terminal closed as it starts is gone at once, not five seconds
  later.** Closing a terminal session, or its `quit`, sent `expect` (which
  runs the terminal) SIGTERM and waited five seconds before killing it.
  `expect` misses a SIGTERM that comes in its first few milliseconds, so a
  `yam surface close` straight after `yam surface connect` took five
  seconds in about one try in 25 (W5-131). Yam now sends SIGHUP, which a
  closing terminal sends and `expect` never misses. The program in the
  terminal gets the same SIGHUP as before, and the session's exit state
  names SIGHUP rather than code 143.

- **A broker that is stopped while it answers a call stops once it has
  answered.** Yam keeps an idle connection to its broker open for 15 s, so
  that it hears when an agent's server dies holding a button (W4-77). A
  broker stopped, or idle, while a call was running then waited those 15 s
  after answering it before it went, still listed and listening (W5-130).
  Now each connection closes with its answer once the broker is stopping.

- **A packaged Yam that refuses a debugging switch says why its developer
  setting did not count.** On Linux's packaged test build a setting its rig
  had just checked was refused in some launches, and the refusal said only
  how to write one (W4-144). It now says which check failed: no file,
  another user's, writable by others, not JSON, or not
  `{"allowDebugging": true}`.

- **A screenshot on macOS that its tool would not end no longer leaves the
  tool running unsaid.** Yam told macOS's screenshot tool to end after 10 s
  and answered at once, so a tool deaf to that went on running with nothing
  said (W4-90). Yam now ends it a second later, and the answer says so, or
  that it was still running when Yam answered.

- **A command run by a host with two agents is no longer either one by
  chance.** When one program — an IDE — started two Yam MCP servers, a
  command its shell tool ran was taken for whichever agent Yam met first, so
  one program's calls could go to different agents and half were refused
  "This session was opened by someone else" (W4-101). Such a command is now
  an agent Yam cannot confirm, the same one every time: the sessions it opens
  are its own, it holds neither agent's own grants or sessions, and a refusal
  names both agents and says why.

- **A pattern of application names is refused when it is given.** Yam names
  applications one at a time. A grant or a request for `Term*` was taken: as
  an allowance it let nothing through, and denied for good from an agent's
  request it refused every application of that permission and the screen
  with them. Yam now refuses such a scope when a person grants it or an
  agent asks for it, and says to name each application or use `*`. A denial
  by a pattern already in a policy now refuses all of `app.drive` too, as it
  does the screen and the keyboard and pointer, where it refused nothing
  before and Terminal stayed "ask" (W4-27).

- **A clipboard grant named for one application is refused when it is
  given.** The clipboard, and the shortcuts your operating system keeps for
  itself, belong to the whole computer, so their grants cover every
  application (`*`) or a display. A grant or a request for `clipboard.read`,
  `clipboard.write` or `input.system` naming one application, such as
  `TextEdit`, was taken and shown as given, then never matched: the agent was
  refused with it in force (W4-100). Yam now refuses it when it is given and
  says why.

- **A launch flag that can never take effect stops the server from starting.**
  A clipboard or system-shortcut grant named for one application
  (`--grant clipboard.read=TextEdit`), or a pattern of application names
  (`--allow-app 'Term*'`), was taken when the MCP server started. It then
  never matched, and the agent was refused with it in force. The server now
  says which flag and why, and exits with status 64, over stdio and over
  HTTP. The broker refuses a server that brings such a flag (W5-30).

- **The approval link reaches the person while the agent's call still
  waits.** A client that supports URL-mode elicitation was shown the link to
  approve a request only when the call answered, after the 25 seconds the
  broker holds a call for the person: too late to help that call (W4-99). The
  broker now names the request as the hold begins to a caller that asks
  (`accept: application/x-ndjson` on `/op`), and the MCP server offers the
  link then and names the request in its first progress message.

- **A killed MCP server's held mouse button is let go as it dies.** A
  button an agent held across calls was let go "when the agent's connection
  ends", but a server killed with `SIGKILL` says no goodbye, and the broker
  heard of it only at its thirty-second sweep: the button stayed down for the
  ten-second bound (W4-77). Now a connection's close prompts the broker's
  check of the agent it served, the broker keeps an idle connection open for
  15 seconds (past the bound), and a server that has exited but is not yet
  reaped — a zombie — counts as gone. The owner's choice, (a), 2026-10-30.

- **`SIGUSR2` to a busy broker stops agents at once.** Every other way to
  stop agents writes the stop and tells the screen helpers itself, but
  `SIGUSR2` to the broker waited for the broker: while the broker was busy —
  a slow command it ran, a big screenshot — a batch of keys and clicks it had
  started ran to its end, about two seconds after the signal in wave 4's
  check. The broker now does its work on a thread of its own, and its
  process takes the signal on another that does nothing else: it writes the
  stop and signals the helpers straight away, then tells the broker. The
  broker's pid is the same as before (W4-18).

- **On Linux, another program's keys and clicks pause an agent, as yours
  do.** A program that sends keys or clicks of its own — xdotool, a macro
  tool, a remote-desktop client — was not a person, so it neither paused an
  agent nor counted, and could carry an agent's held drag elsewhere. Yam now
  tells another program's input from its own by the X server's record of
  which program sent it (X RECORD), pauses agents for 3 seconds after it,
  lets go of what an agent held, and says "another program is sending keys
  or clicks", never that a person is. Where the server cannot say which
  program sent it, the screen session says so (W4-51).

- **The mark that an agent is driving the screen is on the screen it
  drives.** With more than one monitor, the mark naming the agent and the
  stop chord was always on the main monitor, however far from where the
  agent was clicking. It now appears on the monitor the agent's first click
  or move lands on, and follows the agent to another one. Keys alone leave
  it where it was (W4-69).

- **On Linux, the mark covers only the monitor the agent drives, when one
  output is split in two.** With an ultrawide monitor split into two
  (`xrandr --setmonitor`), the mark naming the agent covered both halves
  whichever one the agent drove, and its banner sat across the line between
  them. It now covers the half the agent is driving, with its banner in the
  middle of that half, and no edge of it is drawn on the other, nor on a
  monitor beside it (W5-60, W5-167).

- **On Linux, the mark no longer takes a click on the corner of another
  monitor on the same output.** With two monitors on one output, one up and
  to the left of the other, the mark over the lower one put the pixel that
  takes its clicks, and a pixel of its border, on the upper one's
  bottom-right corner, where a click reached the mark instead of the window
  beneath. The broker now tells the app every monitor the agent's screen
  has, and that pixel and the border are on none of them (W5-67).

- **On Linux, the mark lets clicks through after it moves to another
  monitor.** When the agent moved from one monitor to another, the mark
  followed it but then caught every click on the new monitor for the ten
  seconds it stayed: a person's click there did nothing, and the agent's was
  refused. It now lets every click through wherever it moves (W5-66).

- **A click passes through another program's click-through window on
  Linux.** An on-screen display, a key-cast or a desktop widget that lets
  clicks through to the window below it made that spot unusable: every
  click there was refused as stale, and taking a new screenshot did not
  help. Yam now looks through such a window, as the X server does, so the
  click reaches the application below. The window itself is still hidden
  from the agent's screenshot (W4-35).

- **Asking what is at a point on a button names the button.** In Chromium
  on Linux, and wherever a button's label is an element of its own, a point
  on the button named only the label inside it ("static", "Send report"),
  not the button an agent means to press. The answer now names both: the
  element there, and the nearest element at or above it that a click acts
  on, as `actionable`. A label with nothing to press above it is named
  alone (W4-71).

- **On a Mac without the Command Line Tools, a person's terminal can answer
  for them.** The broker read where a process's input and output point
  through the developer tools' `python3`; without it, no terminal was ever a
  person, so `yam access` and the watch could not answer requests there. It
  now reads the same facts from `ps` and `lsof` (W4-10).

- **A request asks only for what you have not already allowed.** Asked to
  let an agent use an application, you were asked again for what you had
  allowed — "see the windows of gedit" after "see everything on the screen" —
  and for typing you had switched off. A request now asks for, and grants,
  only what is missing; what will be granted is still listed (W3B-102).
- **A flow's line in Flows wraps between words, never inside one.** A line
  such as `scenario (onFailure=compensate:cancel booking)` has no space from
  its `(` to `booking`, and where the Read view's edge fell in that run the
  word under it broke — "ca/ncel" at 1100×760. A line may now also break
  after its punctuation (`=`, `:`, `.`, `/`, `,`), so a word breaks only when
  it alone is wider than the pane (W3B-15).
- **A batch's request says why it matters by what it would do.** Every batch
  asks to see, point and type in each application it touches, and its line
  under the risk said the riskiest of those, so a batch that only clicks read
  "It types and presses keys in these apps."; it now says the riskiest of what
  the batch does — the pointer for a click, a drag or a scroll, the keys for
  typing, what you copied for a paste, the reserved shortcuts for those. A
  request to see the whole screen says it sees everything on it, not "these
  windows" (W3B-103).
- **A batch's risk is said once, as Yam's warning.** A batch that would
  touch a terminal, a browser or another application Yam asks about by name
  drew that application's risk as the first line of "It would", in the type
  of what the agent would do, and then said it again in other words. A
  request now carries its risks apart from its lines, and the app and the
  cockpit say each once, as a warning (W3B-54).
- **A request's list of asks ends on a whole line in the main window too.**
  At 200 % and at 1100×732 it ended through the middle of an ask, as the small
  window's did before; and in the small window, what you just allowed ended on
  a half-drawn row and Take it back. Both end between two lines now
  (W3B-108).
- **`C` in the cockpit confirms the configuration of the row the cursor is
  on.** It asked "Which configuration ›" for an id unless Enter had been
  pressed on the row first; and a confirmation, in the cockpit and the app,
  said "Confirmed cfg_…", an id shown nowhere — it now names whose
  configuration it was (W3B-107).
- **In the cockpit, what may still be held down is a notice, not a row to
  choose.** It was the first row of *What agents may do*, the cursor on it as
  on a permission, beside `r take back the permission`; the cursor now passes
  over it and starts on the first permission (W3B-106).
- **The cockpit and the app's service keep listening to Access.** The
  cockpit opened its event stream once, and when it ended heard no request,
  answer or stop until `^r`; it now opens it again, after half a second and
  then less often, up to ten seconds. A read of Access slower than the reads
  after it now lands in the cockpit, as in the app; and a read that could not
  reach the broker no longer takes a waiting request out of sight. The
  service's first subscribe to the broker's events, when the broker was not
  up yet, was never tried again; it now is, up to every fifteen seconds
  (W3B-80).
- **What may still be held down says "each" only of more than one.** With
  Shift alone left down, Access, the cockpit, Recent and `yam access watch`
  said "Press and let go of each."; they now say "Press and let go of it."
  (W3B-104).
- **A click by point in a web page, saved as an automation, names what it
  clicked.** A click on the page's Save button came out as "a pixel action on
  an unlabelled region", with nothing to find it by. Each click, press, scroll
  or drag in a page now records the control under it — its role and name, as
  the page's accessibility gives them, never the point — so it becomes "Click
  the Save button" with an unverified binding for that page. A click on a
  canvas, on plain text or on a control with no name is still a line to write.
  The session's events show the point and the control for each click; the
  agent's answer shows neither.
- **A key pressed in a session you save as an automation is a step.** It was
  written `Press the "Tab" key`, which a flow does not take, so every key came
  out as a line to write; it is now `Press "Tab"` (and `Press "Tab" in the
  username field` for a key pressed on an element). A run of keys in one
  event, such as `ctrl+a Delete` or a key pressed three times, is a line to
  write, a Press step for each.
- **`yam stop` stops at once.** It loaded every adapter Yam has — Playwright,
  Appium and the rest — before it read the word `stop`, so the stop was
  written about 450 ms after the command started, and seconds on a busy
  machine. It now writes the stop before it loads anything else, in about
  80 ms; `yam --version` answers sooner too (W3B-82).
- **The stop chord stops at once.** Pressing Ctrl+Alt+Shift+Esc with Yam's
  app holding it took 100–480 ms to stop an agent's input, while the app's
  own Stop button took a few milliseconds: the app's main process sent the
  stop only when it next woke for something else. It now sends it straight
  away, and so does the tray's Stop, which took the same path (W3B-83).
- **On Linux, the stop chord a screen session holds stops every copy of
  Yam.** With an agent using the screen, Yam's screen helper holds
  Ctrl+Alt+Shift+Esc itself, so the keys work with the app closed and Yam
  busy; pressed, they stopped only the copy of Yam that helper belonged to,
  where `yam stop`, the watch's and the cockpit's `^x` stop them all. The
  helper now stops every copy `yam stop` finds, by itself (W3B-69).
- **Telling the truth about the stop keys, and about who is stopped.** When
  the app could not take Ctrl+Alt+Shift+Esc on Linux, it blamed "another
  application" even when Yam's own screen helper held them, and there they
  still stop agents; it now says either may hold them, and the helper's own
  words say the same of the app. The helper also keeps whether it holds the
  keys where Yam can read it. A stop of everyone stops agents, not you: the
  screen helper no longer refuses your own input from the app during one. And
  a batch a stop cut short says event by event what ran, what was refused
  and what never ran, where it said only that the outcome was unknown
  (W3B-84).
- **Allowing an agent to see your screen no longer lets it click and type
  there.** Approving the request to open the screen also granted the pointer
  and the keyboard on everything on it; it now grants what the request said.
  The agent asks again, application by application, as its input reaches
  each.
- **A copy of Yam renamed and moved elsewhere is Yam from the start.** Before
  Yam's app had connected to the broker, a copy of its program under another
  name could be clicked by an agent with a grant of everything.
- **Yam notices an agent that has gone, however it went.** An agent over MCP
  whose host closed the server's input — as the MCP SDK's own close does —
  left without a word: its screen session and its helper stayed open, what you
  had allowed it until it disconnected stayed allowed, and Yam's window kept
  its answers off for over thirty seconds, naming an agent that had gone. The
  server now says it is leaving before it ends, and ends after a signal too
  rather than running on; and the broker finds a server that has gone without
  a word within thirty seconds (W3B-42).
- **Yam's answers turn off the moment a confirmation lets an agent use Yam.**
  After `yam access confirm` made an agent one that can drive Yam, the request
  panel kept its Allow live for about ten seconds — an Allow Yam already
  refused. A confirmation is now told to Yam's window and the cockpit at once,
  with who may use Yam (W3B-43).
- **A call refused because another agent's call is running says what to do.**
  It named the running operation's id and said "Wait or request handoff",
  which nothing offers; it now says to wait for that call to finish, then try
  again (`CONTROL_BUSY`; the id stays in its details).
- **An agent that goes away mid-action lets go at once.** A batch holding a
  key or a button ran on to its end after its agent's host was killed; it is
  now cancelled and what it held let go of, within moments.
- **A drag an agent builds from a press, moves and a release drops nothing
  when it is stopped halfway (Linux X11).** Stopped by you — the stop keys or
  any other stop — cancelled, its agent gone, or its release refused, it let
  go wherever the pointer was, and a browser took that as a drop there. Now,
  as a single drag already did, the pointer goes back to where the button went
  down, Escape is pressed where the keys may go, and the button is let go of
  there. The stop keys now do the same for a single drag.
- **A click, a drag or a scroll right after a drag in a browser is no longer
  refused (Linux X11).** Chromium holds the pointer for a moment after a
  release, and the next pointer event of the same batch was refused as if a
  menu had taken the pointer. Yam now waits for it, up to two seconds after
  its own press or release, and if the pointer is still held then, says that
  it is most likely the application finishing with it (wait a moment) or a
  menu that press opened (find another way, or ask the person to close it).
- **Denying one application hides it, rather than the whole screen.** After
  you denied a terminal for good, an agent's screenshots of the whole screen
  were refused; now only the terminal's windows are painted over. And an agent
  you refused is told you refused it, rather than that it needs your
  permission.
- **A runner's unattended grant is used when it applies.** An attended grant
  made earlier for another application could outrank it and refuse a CI run
  with "nobody is watching".

- **A request no longer drops out of sight.** The chip and the request panel
  could lose a request that had just arrived, or the receipt of something you
  had just allowed, for up to fifteen seconds, when an older reading of Access
  came back after it. Yam now keeps the newest, and so does `yam ui`, whose
  request overlay could vanish as an agent connected and asked, its `^o` then
  saying that nothing was waiting.
- **The cockpit's Access screen follows what happens.** It showed what it had
  loaded and took no event: a request that arrived while it was on screen was
  not listed — the status line read "1 request waiting" beside "0 requests
  waiting" — and one answered elsewhere stayed listed, with `a` still offered.
  It now lists requests and drops them as they come and go, as the chip does,
  and the counts under its title follow, in Yam's toolbar too.
- **The chip's Stop and Resume take no press as they change.** They are one
  button, and a press that landed as it turned did the other — Resume could
  stop every agent again, and Stop could resume agents someone else had just
  stopped. Like a request's answers, it waits a moment after it changes.
- **Connect an agent stays open.** On Session, with nothing selected, the
  *Connect an agent* disclosure closed itself whenever the inspector drew
  again — an agent connecting, a request, any answer — so it could shut while
  you were pairing an agent. It stays as you left it.
- **The small window shows what a request asks.** Where the desktop has no
  tray, a request in the small window showed who asked and not one of its
  asks, nor any line of what a batch would do, and kept *Allow* waiting until
  that unseen list was scrolled; at its shorter size the line saying why was
  cut. It now reads "Claude Code asks you to" over the first ask, gives what is
  asked four lines, shades its foot while more is below, and says in one line
  how many asks are left to read. The box ends between two lines, so none is
  drawn cut through the middle at its foot: at the shorter size "1 more
  waiting on Access" was (W3B-98).
- **Access that could not load says so.** When the broker or the service did
  not answer, the Access screen, the cockpit and the chip were drawn as if
  there were nothing — "Nothing is waiting for you", "No agent is connected",
  "no agents" — and `yam ui --screen access --json` printed "0 agents · 0
  requests · 0 grants" and exited 0. They now say that Yam could not reach the
  broker or its service, and to run `yam access status` to see why; `yam stop`
  still stops every agent. `yam ui --json` exits 1 for a screen that could not
  load.
- **A copy of Yam that does not answer is not passed over.** Yam's window and
  the cockpit follow every copy of Yam on your account, and one that was gone,
  or busy for more than two seconds, was left out without a word: Access could
  say nothing was waiting while a request waited there. Access now says that
  Yam could not reach it, so a request waiting there does not show here — where
  it keeps its record, and why, a hover away — and so do the cockpit, `^o` and
  `yam access watch`, which now counts only the copies it watches and no
  longer waits for one that never answers.
- **An answer goes to the copy of Yam its request waits on.** Yam's window, the
  cockpit and `yam access watch` knew a request on another copy by its id
  alone, so another copy that gave the id of a request you were reading took
  your answer, and the real request was left waiting. A request is now known
  by its copy and its id, shown once, and answered where it waits.
- **`yam ui --screen access --json` in your own terminal prints your view.** It
  asked through the service, which is never you, so it told you to run `yam ui`
  in a terminal of your own — which you had — and listed none of the requests
  waiting for you. It now asks the broker as you, as the cockpit does; a
  script on pipes still gets the view that is not a person's.
- **The OS permissions say why there are none to show.** With no rows, the
  Access screen put "Computer control is not available here yet:" in front of
  any reason — a view that may not read them, a broker started without the
  doctor's checks — which was not why. It now says the reason and what to run,
  and the cockpit, which showed nothing there, says the same.
- **The cockpit no longer cuts off what to do next.** A pane with nothing in
  it says what would change that, and in `yam ui` the sentence was cut to one
  row, so the part that said what to do was what went: "No agent is
  connected. Choo…" on Access at every size, "Nothing could be listed, be…" on
  Session. It now wraps onto the rows under it, and so does the reason a view
  of Access gives for not being able to decide, with where you can — down to
  the cockpit's smallest size, 60×16, where a bottom pane with nothing in it
  now takes only the rows its sentence needs and the panes above get the rest.
- **The cockpit's Access screen says each permission, and how long it lasts,
  whole.** "What agents may do" cut both at the pane's edge: "use th… until it
  disconne…" and "start g… C confirms it" at 120 columns, and "until it
  disconne…" at every width up to 200 — so `C` confirmed a configuration
  from a row you could not read. Where a row has room it is one line, as
  before; where it does not, the permission wraps and how long it lasts goes
  on the line under it, down to the cockpit's smallest size, 60×16 (W3B-96).
- **The cockpit's status line keeps its title, the stop key and the size,
  whatever an agent calls itself.** An agent names itself, up to 80
  characters, and a long name in the chip — "Visual Studio Code Insiders Agent
  Extension is using Microsoft Excel" — pushed the screen's title, the word
  "stop" and the terminal's size off `yam ui`'s status line, and at 60 columns
  ran onto the next row; at 60 even the ordinary chip cut the title. The
  agent's name is now shortened first, then what it is using.
- **Behind a request, the cockpit's panes show what is in them or give way.**
  With a request open in `yam ui`, the screen behind it was drawn in the rows
  left over, and at sizes such as 80×26 or 100×30 its top panes were their
  borders and nothing else. A pane behind a request now has a row of what is
  in it, or the screen is one line that says it is behind the request.
- **`^o` in a cockpit that cannot see your requests says so.** A cockpit the
  broker does not take for you — its output piped, or started inside an
  agent's tree — is shown nothing that waits for you, and `^o` there said
  "Nothing is waiting for you." while requests waited. It now says that this
  view cannot see or answer them, and to open Yam or run `yam ui` in a
  terminal of your own. A message too long for the terminal wraps onto a
  second and third row rather than being cut.
- **The broker no longer waits on a child.** Probing what is installed,
  launching or quitting an application, opening a terminal and asking macOS
  about its permissions each held the broker for as long as the command ran —
  up to thirty seconds — during which no other client, and no stop, was
  answered. They run alongside it now.
- **An HTTP MCP client stays in the list while it is connected.** Its record
  was written once and dropped by readers thirty seconds later; it now keeps a
  heartbeat, as a stdio client's always has, and is listed under the name its
  client gave, marked ` (MCP)`.
- **An MCP server that used only project tools leaves the broker when it
  closes**, so its name is free for the next client that gives it.
- **Two MCP sessions with the same name are two holders.** Each HTTP MCP session
  is its own agent to the broker, so one cannot act through the other's hold.
- **What the service answered is said in words, never shown as it came.** A
  `yam.config.yaml` that was not valid YAML made Flows read `GET /project
  failed: /project answered 500: {"statusCode":500,…`, and a full disk put
  `…answered 500: {…"ENOSPC"…}` on the status line when a flow was saved. Yam
  now reads the answer: a file that is not valid YAML says which line, and
  which file when the answer names one; a full disk says so; a file Yam may
  not open says which, rather than that the folder is not a project; and
  anything else is "That did not work" with the answer behind *Details*.
  Allowing a request that had expired, or a permission the broker refused,
  says the broker's own sentence instead of "That did not work".
- **Each failure is said for what it is.** Yam gave a failure the first
  sentence it shared a word with: an API that did not answer, and a browser
  download whose site refused, said "Yam's service has stopped" beside "Yam
  is running"; an accessibility check that did not answer, a window too big
  to read in time and a locked screen said macOS had not let Yam, with a
  setting that was already on; a click that timed out and an install with no
  internet said the address did not answer; an agent's program that was not
  installed said a file could not be read; and an app with no window said it
  was not open. Yam now goes by the code a failure came with and the words of
  what raised it, and says each of these for what it is. On Linux, an app
  whose desktop has its accessibility support off said "That did not work";
  it now says so, and how to turn it on.
- **Session says what went wrong with a session in words.** When an action,
  a request or a read failed, Session's alert and the Last action card showed
  what the broker said — `locator.click: Timeout 30000ms exceeded. Call log…`,
  `osascript refused … (-25211)`, `No session s_… here…` — and so did the
  cockpit, in one row that cut off what to do. They now say what happened and
  what to do, with the button that does it in Yam and the command in `yam ui`;
  in Yam, what the broker said is behind *Details*, and so is a picture that
  could not be taken.
- **A screen that could not load says so, in Yam and in `yam ui`.** With its
  service stopped, `yam ui` showed "Nothing connected yet", "no flow files ·
  run `yam init`" and "live"; with a `yam.config.yaml` that was not valid YAML,
  the same empty Flows; and in both, Runs, Bindings, Agents and tools, API,
  Data and Heal read as empty ("No runs yet", "0 elements"). Each now says what
  failed and what to do — "Yam's service has stopped, so nothing new can be
  shown. To fix it: yam ui" — and the cockpit says "live" only once its event
  stream has opened, and "offline · ^r" when it fails or ends. The SDK's
  `subscribe` tells a caller the same, with `onOpen`, and `onError` for a
  stream that ended.
- **A program that cannot start is not connected.** Connecting to a program
  that is not on the computer — in Yam, `yam ui` or `yam surface connect --app
  <name> --adapter process` — succeeded, the session was listed *ready*, and
  its terminal read `couldn't execute "…": no such file or directory` and
  "exited 0". The program is now looked for first, on the `PATH` it is given
  or at the path named, and a name with no program behind it, a path that is
  not there, a folder or a file that is not a program is a connect that failed
  (`CONNECT_FAILED`, exit 23): "This computer has no program called "…". Check
  its name, then connect again." So is a script whose first line (`#!`) names
  a program that is not there, or a name `/usr/bin/env` finds on no folder of
  its `PATH`: ""…" runs with "…", which this computer does not have."

## [0.2.0] — 2026-09-19

### Security

- **An agent over MCP acts under its own name, and cannot force a handoff.**
  `surface_act`, `surface_request` and `surface_control` took a `holder`, and
  `surface_control` a `force`, so an agent could act as `Yam desktop` through a
  hold the person had taken, or take the target from them. Both arguments are
  gone from the MCP tools; the holder is the name the client gave with ` (MCP)`
  after it, so no spelling of a name passes for a person's client, and an agent
  cannot close a session somebody else holds. The desktop and the terminal still
  take a target back.
- **Secrets stay out of what a session is promoted from.** A value typed into a
  password field (web, macOS, iOS, Android), or named in `surface_act`'s new
  `secrets`, is withheld from the trajectory and from the steps "Save as
  automation" compiles; so is the field's own value in a description, a read or
  a check, and a web password field's value in a snapshot. The trajectory
  compiler turns a withheld typed value into a `secret` input and leaves any
  step carrying part of one for a person to write. Before, a password typed with
  an intent reached `trajectory.jsonl`, and the next snapshot read it back.
- **A declared secret is redacted from its own session's answers only**, and a
  secret shorter than three characters only where it is the whole value. The
  broker's redaction replaced until nothing matched, so a secret such as `E`,
  which the placeholder `[REDACTED]` itself contains, never returned and stopped
  the broker every client shares; and one client's secrets blanked words out of
  every other session.
- **Screenshots no longer write where they are told.** `surface_screenshot` took
  any `path` while annotated read-only, and `surface_act` with the `screenshot`
  action did the same; a terminal's screenshot is text, so either could
  overwrite a file. The tool writes into the server's own directory, and the
  action is refused over MCP.

- **An agent starts and drives only what the person configuring the server
  allowed.** Over MCP, `surface_connect` started any program with any arguments,
  drove any running application and opened any URL. It now starts no program
  unless `--allow-program` names it (a terminal's program, or an application
  launched by bundle or path — each one named is checked), drives no running
  application unless `--allow-app` names it, opens `http`, `https` and `about:`
  pages however the URL is passed (and `file:` with `--allow-file-urls`),
  uploads no local file without `--allow-upload`, joins only a browser on
  loopback, and refuses a second session on an application or browser somebody
  else holds (`CONTROL_BUSY`; the rest are `PERMISSION_REQUIRED`). A terminal an
  agent starts gets a shell's environment rather than the broker's, and
  `surface_connect`, `surface_act` and `surface_request` are annotated
  destructive.
- **The HTTP adapter sends a cookie where a browser would.** One jar was sent
  with every request, so a cookie an application set went to any absolute URL a
  caller named. Cookies now keep their `Domain`, `Path`, `Secure` and expiry and
  are matched by one rule shared with the browser adapters — whose own
  Playwright filter had sent host-only cookies to every subdomain. A request to
  a link-local or cloud metadata address — `169.254.0.0/16`, `fe80::/10`,
  `fd00:ec2::/64`, `100.100.100.200`, `168.63.129.16`,
  `metadata.google.internal`, NAT64 forms of them, directly, by a name that
  resolves to one, or by a redirect — is refused unless
  `YAM_HTTP_ALLOW_LINK_LOCAL=1`. Loopback and private networks are unaffected.
- **A project's own code runs only where it is trusted.** Loading a project
  imports the files under `steps/`, so opening a repository somebody else wrote
  — `yam` in it, the desktop, `yam serve`, an MCP server — ran their code; and a
  run started the program its config launches and the Playwright config it
  carries. An untrusted project now loads without its custom steps and warns
  (`W_STEP_UNTRUSTED`), and a run that would start its other code is refused.
  `yam trust` trusts a directory, `yam init` trusts the project it makes, the
  desktop asks when a person opens one, and `CI=true` (or `1`) or
  `YAM_TRUST_PROJECT=1` trust without asking — `CI` not for the MCP server.

### Added

- **Signed, notarized installers, when the owner provides certificates.** The
  desktop build signs and notarizes for macOS and signs for Windows when the
  signing secrets are present (`docs/project/signing.md` names them), and says
  it is unsigned when they are not. macOS gets a DMG beside the ZIP, and the
  release builds an Intel Mac leg as well as Apple silicon.
- **The Surfaces inspector copies what it would do.** "Copy command" and "Copy
  MCP call" copy a `yam surface act` line and an MCP `surface_act` call for the
  action in the form, with the value of a password field read from
  `YAM_SECRET` rather than written into either.
- **A screenshot preview you can click to select.** The session pane can show a
  picture of the target beside its tree; clicking selects the element under the
  pointer, and never clicks the application. The box-to-pixel scale is inferred
  and the preview says how. The service serves the picture at
  `GET /sessions/:session/screenshot.png`.
- **The agent connection test speaks MCP.** "Test the connection" starts the
  server command the panel tells people to configure, performs the MCP handshake
  and lists the tools, and says what it checked (`POST /agents/test`). It used to
  check the broker only.
- **Three nightly CI legs that have never run before:** the Linux AT-SPI desktop
  conformance gate on a virtual display, the Appium adapter's conformance subset
  in Android Chrome on an emulator, and the self-parity gate ("Yam verifies
  Yam"). They run on the schedule and on dispatch, and fail rather than pass when
  their host cannot run them.
- `yam trust [dir]`, with `--revoke`, `--status` and `--list`.
- `waitFor` with no reference waits for the page: `text`, `url` or `title`.
- `launch.inheritEnv` on a session, for a program started with a shell's
  environment only.
- `AgentSurface.cookies(url)`, optional: the cookies a session would send.

### Changed

- An action an adapter can never perform is refused as `UNSUPPORTED_OPERATION`,
  before dispatch when its capability flag is false, and a platform permission
  nobody granted is `PERMISSION_REQUIRED`; `yam surface` exits 22 for both. They
  were `TIMEOUT`, `CONNECT_FAILED` or `OUTCOME_UNKNOWN`, which tell a caller to
  retry or to check whether something happened. Adapters throw the new
  `UnsupportedError` and `PermissionError`. The conformance suite's `throws`
  accepts a list of error names, and `app.no-navigation` accepts
  `UnsupportedError` or `NavigationError`; a runner that implements the suite's
  context itself receives that list.

### Fixed

- `Call the "x" API with the session cookies` sends the run's browser cookies
  for the request's URL. It sent the HTTP adapter's own cookies whether or not
  the phrase was there, and never the browser's, so an API call after a sign-in
  in the browser was not signed in.
- `waitFor` on an element waits for `attached` and `detached` for real; the
  Playwright adapter waited for the element to stop moving, and BiDi's
  `attached` held only for a visible element. And a flow's `Wait for X to be
  hidden` (or present, absent, enabled, disabled) passes that state to the
  adapter at all: every such step waited for visible.
- `Call the "x" API without cookies` sends no cookies, not even the ones an
  earlier API response set.
- The Playwright adapter's snapshot reads a control's value wherever Playwright
  prints it, so a filled field shows its value, and a password field — in a
  shadow root or a child frame too — shows `[REDACTED]`.
- `deselectOption` on macOS and Windows selected the option it was asked to
  deselect; it is refused. On Appium, `hover` and `release` tapped the element,
  and are refused; a web view's `scrollIntoView` scrolled nothing, and a native
  one swiped once whatever the element, and now swipes until it is on screen.
- AT-SPI's `check` answers from the window as it is now rather than the last
  snapshot, and `absent` holds for an element that has gone.
- The AT-SPI readiness probe asked `gdbus --version`, which `gdbus` does not
  have, so every Linux host was told GLib was missing; and the AT-SPI adapter
  acted on the first window of the first application on the bus, whichever it
  was. It acts on the application it read.
- The Appium adapter asks for WebDriver Classic, which WebdriverIO 9 otherwise
  replaces with a BiDi session that UiAutomator2 and Android ChromeDriver can
  refuse.
- `surface_screenshot` returns the image, or a terminal's text, and not only a
  file name an agent over HTTP cannot open; an adapter that reports a screenshot
  and writes none is an error.
- `surface_targets` marks a target ready by the adapter's probe rather than the
  platform table: `appium` and `bidi` said `ready: true` beside a probe, in the
  same answer, that said neither was reachable. A probe that found nothing is
  asked again after ten seconds, so installing what it named is noticed.
- The seven `yam_*` tools are offered only when the MCP server has a project.
  Without one they were listed and could only answer that they needed one.
- A browser that will not launch says `npx playwright@<version> install
  chromium`, pinned to the Playwright that failed, instead of `pnpm exec
  playwright install`, and `yam run` suggests the same command.
- `act`'s `secrets` is in the operation catalogue, so the HTTP API's description
  names it.
- CI fails a desktop conformance or Yam-on-Yam leg that exits 2, "the suite did
  not run". It passed with a warning, from when hosted macOS runners were
  believed unable to grant Accessibility; they grant it.
- CI runs the published `@svatah/yam-mcp` from npm nightly, in an empty
  directory: the README's browser install, `surface doctor`, and one page
  connected and read over the protocol (`scripts/registry-mcp-smoke.mjs`).

## [0.1.0] — 2026-09-15

The first release, and the first under the name **Yam** (Draft 2.18): the
product was renamed before anything was published, so no package has ever
existed under another name. Svatah is the brand and the npm organisation; every
package is `@svatah/yam` or `@svatah/yam-<name>`. **Published to npm on
2026-09-15**, with provenance, by the release workflow's publish job (T8.5):
`node scripts/publish.mjs` prints the 36 exact `npm publish` commands, one per
package of the release set in `scripts/lib/release-packages.mjs`, and stops
unless `--publish`, a GitHub `workflow_dispatch` and a publish identity (trusted
publishing, or `NPM_TOKEN`) all hold. Before that, `pnpm release:dry-run` packed
the tarballs, and `pnpm quick-start:packed` installed the module (a) four into an
empty Playwright project outside this workspace and recorded, ran and healed
there. npm accepts about 25 new packages a day from one organisation, so the
last ten went out a day after the first 25, from the same commit.

**Verifying the publish is one command** (T12.5). `pnpm quick-start:registry`
asks the registry whether the four module (a) packages are there at this
version; when they are, it installs them **by name, with no overrides** into an
empty project and runs the same quick start — which is the last thing nobody can
test beforehand, because a `workspace:*` that escaped into what was uploaded
fails there and nowhere else. Run after the publish, it installed them from the
registry and recorded three bindings in 4.0 s.

The git tag `v0.1.0` marks the published commit, and the GitHub release carries
the installers, the tarballs and the reports.

**What is measured**, and where the number is:

| | |
|---|---|
| Compiler, exact match | 98.0 % overall over **303** pairs; tier 1 100 % (250/250), tier 2 88.0 % (`reports/eval-compiler.md`) |
| macOS Accessibility conformance | conformant — 10 cases across app variants 0, 1 and 2, live against the packaged app; 1017 nodes in 1488 ms, 1.46 ms per node at load average 5.15 over 8 CPUs (`reports/adapter-ax.md`) |
| Yam verifies Yam | 100 % agreement over the 29 checks both sides reach; Yam 30 of 48, external 47 of 48 (`reports/self-parity.md`) |
| Java runtime conformance | artifacts valid, zero mismatches (`reports/runtime-java.md`) |
| Healing, grounding, adapter conformance | `reports/eval-healing.md`, `reports/eval-grounding.md`, `reports/eval-conformance.md` |
| Tier 2 fine-tune | **not met**, and withdrawn — see below (`reports/eval-finetune.md`) |

### Published packages

Every package below is `0.1.0`, Apache-2.0, and ships `dist/`, its type
declarations and its README and nothing else.

| Set | Packages |
|---|---|
| Module (a) — the adoption wedge (REQ-PKG-1) | `@svatah/yam-bindings`, `@svatah/yam-healer`, `@svatah/yam-playwright-test`, `@svatah/yam-bindings-cli`, and their dependencies `@svatah/yam-schema`, `@svatah/yam-surface`, `@svatah/yam-adapter-playwright`, `@svatah/yam-conformance` |
| The command line — module (b) | `@svatah/yam`, whose bin is `yam`, and its workspace dependencies |
| The MCP server (REQ-AGT-1) | `@svatah/yam-mcp`, whose bin is `yam-mcp`. Nothing depends on it, so it is asked for by name rather than reached through a closure |
| The published contract (REQ-STD-1, 2) | `@svatah/yam-schema`, with the generated JSON Schemas under `json/` and the runtime conformance fixture under `conformance/` |

`yam` and `@svatah/yam-desktop` are the two things a person runs, and `yam-mcp`
is the one an agent runs; every other package is a library another package
depends on.

### Added

- **Module (a)** — bindings, model-free relocalization, and `bind()` for plain
  Playwright tests. One dependency and one import: `test` comes from
  `@svatah/yam-playwright-test` instead of `@playwright/test` (REQ-PKG-1, REQ-PKG-2).
- **The flow language and the compiler** — thirty sentence patterns over three
  tiers, a deterministic Tier 1 grammar, and a plan that compiles to the same
  bytes twice (REQ-COMP-7).
- **The runtime** — policies, guards, compensation, checkpoints, resume, and a
  redacted audit log.
- **Behaviors** — one plan run as a test, a workflow, or an agent tool.
- **The agent surface** — one published interface over Playwright, WebDriver
  BiDi, HTTP, Appium, Windows UI Automation and macOS Accessibility, with a
  conformance suite anyone can run against their own adapter (REQ-SURF-3,
  REQ-STD-2).
- **The recorder** — model grounding through a gateway, with every decision
  carrying its provenance and reviewable before anything is written.
- **The app** — an Electron application over the local service, eleven screens,
  installers on three operating systems.
- **A foreign runtime** — `runtimes/java`, conformant against the published
  fixture and writing the published schemas (REQ-STD-3).

### Fixed in Phase 7

The corrections the Phase 6 adversarial verification required, each reproduced
before it was fixed:

- **The macOS Accessibility bridge could not read a window inside the surface's
  deadline.** It asked for one attribute per Apple event — 650 ms per node — so
  the app's smallest window took ten seconds and the live gate failed 0 of 7. It
  reads in bulk now: 10.4 ms per node, measured (LLD §7.5).
- **The Java runtime's artifacts were not in the published schemas.** Every line
  of `results.jsonl` lacked `startedAt`, `endedAt` and `durationMs`, and the
  conformance suite never looked. The runtime writes full records and the suite
  validates before it compares (LLD §14).
- **`Dismiss the dialog` accepted the dialog.** The grammar emitted
  `args.action` and the adapters read `args.accept`, which nothing carried, and
  defaulted to accept. Both read `action` now, and refuse a step without one
  (LLD §3.2).
- **The desktop healing cases** T6.1 asked for and Phase 6 dropped: the app
  gains `YAM_A11Y_VARIANT=1|2`, and a binding recorded against the real
  interface relocalizes against both (LLD §16).
- **`pnpm -r typecheck` was red** in three packages and outside the verification
  contract. Both fixed (LLD §16).
- **The Windows UI Automation bridge never bound its request.**
  `powershell.exe -Command <script> -Request <json>` appends the argument to the
  script as text; every call would have died with a parser error. Four defects
  found by running the scripts through a real PowerShell.
- **The desktop gate script** resolved `--report` against the wrong directory
  and waited a fixed eight seconds for a window that takes fifteen.

### Fixed in Phase 8

The corrections the Phase 7 adversarial verification required — it scored 7.9 and
found that the *packaged* product could not open a project — each reproduced
before it was fixed:

- **The packaged app could not open a project.** It spawned `process.execPath` to
  run `yam serve`; packaged, with the `RunAsNode` fuse off, that is the app
  itself, so the child was a second app that printed no handshake. The runtime is
  resolved from `YAM_NODE`, then a `node` on `PATH` of Node 22 or newer, then
  a Node beside the CLI under `resources/`, and the Project screen's alert names
  all three when none is found (LLD §13.6). The packager now ships the CLI, which
  it never did; `YAM_APP_PROJECT=<dir>` opens a project on ready; and the
  smoke check runs against the packaged application.
- **The macOS Accessibility bridge missed its budget on the screen the budget is
  about.** Phase 7's 10.4 ms per node was measured on the menu-bar tree; the
  app's project screen cost 51–55 ms per node, about 25 s for one snapshot. The
  window read is a native helper now — `AXUIElement` directly, no Apple events —
  at **1.5–1.7 ms per node for 588 nodes** (LLD §7.5).
- **The macOS desktop conformance gate is green**: 7 of 7 flow cases and both
  healing cases, live, against the packaged app. `reports/adapter-ax.md`.
- **A `dialog` step arms the *next* dialog**, and the reference now says so.
  `W_DIALOG_UNARMED` and `W_DIALOG_NEVER_OPENED` in lint, and an audit line when
  a dialog is answered with nothing armed (LLD §3.2, §4.2).
- **The bridge honoured its own deadline rather than the caller's**, a case with
  no checks was not reported as having none, and healing cases were scored at a
  variant they cannot mean anything at. All three fixed.

### Withdrawn from 0.1.0

- **The Tier 2 fine-tune.** ADR-4's five-point target is **not met** — measured
  86.8 % → 13.2 % — the tuned adapter is not used, and no package depends on
  one. Every published compiler number is the base model's. The diagnosis is the
  training set: 83 pairs, all of them sentences the grammar *accepts*, against a
  tier that exists for the ones it refuses. `evals/compiler/refused.jsonl` — 184
  reviewed pairs of a refused sentence and the step it means — is the corpus that
  would make another attempt worth making, and `yam eval finetune corpus`
  reports it. `reports/eval-finetune.md`.

### Known gaps

Recorded rather than closed, with the command that closes each in
`docs/spec/progress/phase-8.md`:

- No screenshot was taken through the macOS adapter on this host: `screencapture`
  needs the Screen Recording grant, which is separate from Accessibility.
  `yam surface doctor` reports it as an advisory check.
- The desktop installers are not signed or notarized, so macOS and Windows warn
  before opening them.
- The Python and Java clients are not on PyPI or Maven Central.

Closed since this entry was written: the Windows UI Automation gate runs on a
hosted Windows runner in CI and is conformant, 10 cases across variants 0, 1
and 2, and so is the macOS one on a hosted macOS runner. The reports attached to
the release, and `reports/adapter-uia.md`, predate those runs.

[0.2.15]: https://github.com/SvatahLabs/Yam/releases/tag/v0.2.15
[0.2.14]: https://github.com/SvatahLabs/Yam/releases/tag/v0.2.14
[0.2.1]: https://github.com/SvatahLabs/Yam/releases/tag/v0.2.1
[0.2.0]: https://github.com/SvatahLabs/Yam/releases/tag/v0.2.0
[0.1.0]: https://github.com/SvatahLabs/Yam/releases/tag/v0.1.0
