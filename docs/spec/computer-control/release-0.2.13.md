# Yam 0.2.13: one access policy for MCP agents and command-line programs, and the command line seen in Access

Status: **specified 2026-12-08, for the owner's review. Nothing is built until the owner says go.** Base: the 0.2.12
docs branch (`claude/great-merkle-e9b81c` at 6fa81c37), rebased onto its final head before the gate. Nothing is
pushed, tagged or published by this work.

The owner, 2026-12-08, after Codex drove this Mac through the `yam` command line and Access showed nothing:

> "We should have a consistent behavior across mcp and cli which is ask user for System Settings/Passwords or anything
> which should user approved. Rest could be resolved by the harness/approval system. Deny should be rare and only for
> absolutely dangerous command - configurable by the user in Yam."

The decisions the owner is asked to confirm are in §10, each with a recommendation. The rest of this spec is written as
if each recommendation is taken.

## 1. What happens today, with evidence

### 1.1 Codex on 2026-12-07 (12:18–12:36Z)

Codex Desktop (session file `~/.codex/sessions/2026/12/07/rollout-…11-17-02-01a24f0a….jsonl`, `originator: "Codex
Desktop"`) ran the installed `yam` 0.2.10 (`~/.local/bin/yam`) through its own shell. The broker's audit,
`~/Library/Application Support/yam/audit/2026-12-07.jsonl`, seq 98–141, read on 2026-12-08:

| | |
|---|---|
| Rows | 44: 40 operations, 4 decisions, all by principals of kind `unattributed` |
| Principals | 41 distinct labels, one per command: "An unnamed program · command line · pid 61519", "… pid 61875", … |
| Decisions | seq 98 `app.drive` "System Settings" **allow**; seq 111 `web.attach` `http://127.0.0.1:9228` allow; seq 124 and 141 `web.open` `https://www.amazon.in/dp/…` allow. Every one `source: "the catalogue's default"` |
| Operations | `connect` ax "System Settings"; 16 `snapshot`, 14 `read`, 6 `act` (clicks in System Settings → Privacy & Security → Local Network); `connect` playwright to 127.0.0.1:9228; `act` on amazon.in; 1 `screenshot`. All `succeeded` |

Nobody was asked and Access showed nothing.

### 1.2 Why

1. **A command-line program gets a different rule from an agent.** `decide()` falls back, with no grant, to
   `principal.kind === "unattributed" ? (control ? "deny" : "allow") : agentDefault(check)`
   (`packages/surface-control/src/decide.ts:915–917`, "Unattributed keeps today's behaviour … (D4)"). For a
   command-line program, then:
   - **every permission that is not computer control is allowed**, the sensitive set included: `app.drive` on System
     Settings, 1Password or Terminal, `program.start` of anything, `web.script`, `file.upload`, `web.attach`;
   - **every computer-control permission is refused** (`screen.view`, `input.*`, `clipboard.*`, `window.manage`), with
     `do-not-retry`, though the person was never asked.

   This is design decision D4 (2026-10-05): "An unattributed CLI keeps today's behaviour for the fourteen existing
   operations, and cannot change access."
2. **An MCP agent is already asked about the sensitive set.** The sensitive filter in `decide()`
   (`decide.ts:840–852`) lets only a grant that *names* the application cover it. A handover's `*` never does
   (`HANDOVER_PERMISSIONS`, `packages/contract/src/access.ts:202–227`), except the operating system's shell, which
   YB-31 names into a handover (`withHandedShell`, `packages/surface-control/src/requests.ts:220–252`). So under a
   handover the agent falls back to `agentDefault` (`app.drive` → `ask`), and the ask goes to the harness's prompt
   when it can show one, otherwise to Yam's window. The MCP side mostly has the owner's rule already. The command line
   does not.
3. **Recent shows only `access` records** (`packages/surface-control/src/server.ts:1370`: `audit.tail(30, entry =>
   entry.kind === "access" …)`). Nothing was asked, so nothing was written there.
4. **YB-60's "allow, but show it" covers agents only.** `sayWebReached` returns when `connection.principal.kind !==
   "agent"` (`packages/surface-control/src/access-point.ts:1054`), and it covers web hosts only, not applications.
5. **Every command is a new nameless principal.** `PrincipalRegistry.hello` issues each command-line connection its own
   principal, labelled `unnamedProgram("cli", pid)` (`packages/surface-control/src/principals.ts:786–797`,
   `:1117–1120`). There is no name, no grouping, and Access's Agents list holds only MCP connections.
6. **The person's own controls do not reach a command-line program.** Known programs (D12) apply to agents only
   (`controlsFor`, `access-point.ts:157–176`), and a grant for `agent:*` does not name one (`namesPrincipal`,
   `decide.ts:166–174`). Only the switches and a stop of everyone do.

## 2. The rule (one table for MCP and the command line)

**Who.** An *MCP agent* connects through `yam mcp`. A *command-line program* is any `yam` command or `/op` client that
is not the person (kind `unattributed`). The person (Yam's window, the cockpit, `yam access watch`, a terminal
the broker proves is the person's) is never held to any of this, as today.

**The principle.** A command-line program is treated like **an MCP agent under a handover**. Its harness has already
approved the command (Codex's shell escalation, Claude Code's Bash permission), and that approval stands in for the
handover. Yam then decides the same way for both: the sensitive set is asked, the deny list is refused, everything
else is allowed, recorded and shown.

| Who | Target | Effect | Where the ask appears |
|---|---|---|---|
| MCP agent, no handover | anything not in the rows below | **ask** (the catalogue's default, unchanged) | the harness's prompt; else Yam's window |
| MCP agent under a handover | anything not in the rows below | **allow**, recorded, shown in Recent (§5) | — |
| Command-line program | anything not in the rows below | **allow**, recorded, shown in Recent (§5). Computer control also needs a person view live, as an attended handover does (§2.2) | — |
| Either | **the ask set** (§3) | **ask**, unless a grant names that application, or a person's answer this run allowed it | MCP: the harness's prompt, and listed in Yam's window. Command line: Yam's window, raised and notified, or `yam access watch` (§4) |
| Either | the person's browser via `web.attach` (§3.2) | **ask** | as above |
| Either | **the deny list** (§6) | **deny**, `do-not-retry`, naming the entry and that the person can change it in Access | — |
| Either | the hard exclusions (§6.2) | **deny** always; a person cannot remove these | — |
| Either | a switch *Off*, a known program set to *Deny*, a person's own denial, a stop | **deny**, as today, now also for command-line programs (§6.3, §5.3) | — |

### 2.1 What does not change

- MCP without a handover still asks about each permission in the harness. That is the "approval system" the owner
  named, and the 2026-11-10 rule "one place, one prompt" stays for it.
- A handover's contents, its lifetime and its limits (Yam's own windows; a switch Off; a denial; a stop).
- `project.run` and `project.edit` stay outside a handover and are asked about for agents. A command-line program
  has them as it does today (allow), because `yam run` from a terminal is the project's own command line.
- The person is never asked about the person's own acts.

### 2.2 Computer control for a command-line program

Today it is refused outright (§1.2 item 1). Under the rule it is allowed outside the ask set, like a handover:
screenshots are masked as a handover's are (sensitive windows not shown unless named), and clicks and keys into a
window of the ask set are asked about. As with an attended handover, an implicit allow of computer control holds only
while a person view is live (Yam running, the cockpit, or `yam access watch`). With none, the call is refused with the
existing `NOBODY_TO_ASK` sentence ("Open Yam, or run yam access watch…"). An unattended run keeps needing an
unattended grant the person made, as today (CI, the conformance suites).

## 3. The ask set, by default

### 3.1 Applications (all of today's sensitive set except the operating system's shell)

Asked about for `app.drive`, and for `screen.view`, `input.pointer`, `input.keyboard` and `window.manage` on their
windows (`SENSITIVE_APPLICATIONS`, `packages/contract/src/access.ts:336–371`, with the same Linux, macOS and Windows
tables that `sensitiveCategoryOf` reads):

| Category | Examples (the full lists are in `access.ts`) | Why the person is asked |
|---|---|---|
| system settings | System Settings, Settings, Control Panel | changes the computer's security and privacy (the Codex case: Local Network) |
| credentials | 1Password, Bitwarden, KeePassXC, Dashlane, LastPass, Keychain Access, Passwords | holds the person's passwords |
| terminals | Terminal, iTerm2, Warp, Ghostty, kitty, Alacritty, WezTerm, GNOME Terminal, Konsole, xterm, Windows Terminal, cmd.exe, PowerShell | types commands as the person, with whatever that terminal is signed into |
| runs code | Visual Studio Code, Cursor, JetBrains IDEs, Xcode, Zed, Script Editor, Automator, Shortcuts, Finder, File Explorer, Files, Dolphin | runs whatever it is handed; the file managers open and move any file |
| browsers (driven as applications) | Safari, Chrome, Edge, Firefox, Arc, Brave, … | the person's signed-in sessions |

**The operating system's shell** (Spotlight, Alfred, Raycast, the Dock, Notification Center, Start menu, the taskbar,
GNOME Shell, KRunner) stays **allowed** under a handover (YB-31, unchanged), and so for a command-line program too. An
MCP agent with no handover is asked about it as about anything else.

### 3.2 Permissions

- **`web.attach` to the person's own browser** (new): a browser already running that the asking program did not
  start. Joining it hands over every signed-in session, which is as close to a password as anything Yam reaches.
  "Did not start" is read from the endpoint's listening process (the process table already finds it; `web.attach`
  already refuses an endpoint a Yam process owns): if that browser process is not a descendant of the asking
  program's run (§4.1), it is asked. A browser the program started itself, such as Codex's `--remote-debugging-port`
  Chrome or a Playwright one, is allowed and shown. If it cannot be read, it is asked.
- **Everything else is not in the ask set**: `clipboard.read`/`write`, `input.system`, `program.start`, `web.script`,
  `file.upload`, `http.request`, `web.open`, `session.observe`. These are resolved by the harness (an MCP agent's
  ask, or its handover; a command-line program's own approval), recorded, and shown (§5).

### 3.3 How an ask is answered

Yam's window and `yam access watch` offer, for an ask from either kind:

- **Allow once**: this call (and, answered late, the program's next call like it: the existing `kept:` rule, YB-56).
- **Allow while it runs**: an MCP agent, until it disconnects (as today); a command-line program, until its run ends
  (§4.1). Named by application, so it covers System Settings and nothing else of the ask set.
- **Deny**: refuses this call `do-not-retry`, and the same application for the rest of the run, without asking again.

"Always" stays a person-only rule made in Access (Rules, or the deny list), not an answer to an ask. The harness's
prompt keeps its own two lifetimes (once, until disconnect) as today.

## 4. A command-line program that is asked

### 4.1 The program and its run

At `hello`, for an `unattributed` connection, the broker walks the process chain it already reads
(`principals.ts`, `chain`) from the `yam` process up to the program responsible for it:

1. skip `yam` itself, interpreters and package runners (`INTERPRETER_EXECUTABLE`), shells, `login`, `sudo`, `env`
   and `timeout` (the contract's lists);
2. the first ancestor that is a **known agent program** is the program. A small table in the contract, matched by
   executable file name, and on macOS also by bundle id: `codex`, `claude`, `cursor-agent`, `gemini`, `aider`,
   `goose`, `opencode`, `amp`, `copilot`. Its name is its bundle display name if it is inside an app bundle,
   otherwise the table's name ("Codex", "Claude Code");
3. otherwise, on macOS, the outermost application bundle on the chain (its `CFBundleDisplayName`, else
   `CFBundleName`): "Terminal", "iTerm2", "Visual Studio Code";
4. otherwise the nearest ancestor that is not skipped, by its executable's file name (Linux, Windows; `cron`,
   `systemd`, `sshd` included);
5. otherwise "an unnamed program", as today.

The **run** is that ancestor process, identified by its pid and start time (as `live()` does for MCP servers). Its
label is **"Codex (command line)"**, or "Terminal (command line)", and so on. Every command whose chain reaches the
same run is the same program: one principal id (`u_` and a hash of the executable's real path, pid and start time), one
Recent name, one budget (it replaces the shared `unattributed` budget for programs that can be grouped), one stop. The
run ends when that process ends (the broker's `prune` sweep). Its grants and its per-run denials end with it.

A name from the chain is shown, never trusted as identity: Allow by name stays impossible (D12, `NAME_NOT_ALLOWED`).
A program that wants to be a known program is named by its executable's real path and, on macOS, its signature
(§6.3).

The chain Codex Desktop actually gives (2026-12-07 showed only the `yam` pids) is recorded in the proof (§8). Where
Codex Desktop lives on this Mac was not found under `/Applications` at spec time; rule 2 does not depend on it.

### 4.2 The wait, the message, the outcome

- While a person view is live, the ask is put to it (Yam's window is **raised and notified**: no harness asks this
  time), and the command **waits up to 60 s** (new `CLI_ASK_WAIT_MS`, the window's 25 s being too short to notice a
  notification). Its stderr says at once:
  `Yam is asking the person to let Codex (command line) use System Settings. Waiting up to 60 s for their answer in Yam's window (or yam access watch).`
  `--wait <duration>` (up to the request's 10 minutes) changes it; `--no-wait` asks and returns at once.
- **Allowed**: the command proceeds. Its output is unchanged.
- **Denied by the person**: exit 22, `PERMISSION_REQUIRED`, `next: do-not-retry`, message `The person refused Codex
  (command line) the use of System Settings. Nothing was done. Do not retry this or try it another way.`
- **No answer in time**: exit 22, `next: do-not-retry`, message `Nobody answered in Yam within 60 s. Nothing was done.
  The request stays in Yam for 10 minutes: ask the person to answer it there, then run this again once.` The request
  stays in Waiting (as today, `asked: true`); a late *Allow once* covers the next such call (YB-56).
- **Nobody to ask** (no view live): refused at once, `next: tell-person`, with today's `NOBODY_TO_ASK` sentence. The
  request is kept for a person to answer later.
- An MCP agent's ask is unchanged: its harness's prompt, held up to `HARNESS_WAIT_MS`, or Yam's window.

## 5. Visible in Access, for both

### 5.1 Recent: each program's first use of each application and web host

YB-60's notice becomes **"first use"** and covers both kinds:

- `sayWebReached` loses its `principal.kind !== "agent"` return. Its key is the run (§4.1) for a command-line program,
  as it is the agent for an MCP agent (`webKey`, `server.ts:839`).
- New `access.app-used` record, the first time a program or agent is **allowed** to use an application, whether through
  `app.drive` or by acting on its windows through computer control (the application the guard set names). Once per
  program run and application. Words: `Codex (command line) · used System Settings · allowed: asked you` (or `· allowed:
  handed over`, `· allowed: a command-line program`, `· allowed: your rule`).
- `access.web-reached` for a command-line program: `Codex (command line) · reached amazon.in · allowed: a command-line
  program`. A web host is said by its registrable host, as today.
- `access.program-started` for `program.start`, once per program run and executable: `· started python3`.
- These are `access` records, so `server.ts:1370`'s filter lists them unchanged. The views' live events
  (`access.web-reached` and the two new ones) update Recent without a reload, as YB-60 does today
  (`packages/screens/src/screens/access.ts:2216`).
- The Codex flow of §1.1 then shows four lines: `used System Settings · asked you` (after the person's answer),
  `joined the browser at 127.0.0.1:9228` (allowed if Codex started it, else asked), `reached amazon.in`.

### 5.2 Programs beside agents

Access's Agents section gets a sub-list, **"Programs on the command line"**, one row per run seen since the broker
started: name, since when, the last command's time, the applications and hosts it used (the same first-use records),
and two actions:

- **Stop** this program: a stop naming its run id. `decide()` already honours `stopped.agents` by principal id. It is
  extended to the run id.
- **Deny it** (or *Ask*): makes it a known program by its executable's real path and signature (§6.3).

A run whose process has ended stays listed, greyed, until the broker restarts. `yam access status` and `yam access
watch` show the same list, and `yam access status --json` gives `programs: [{id, name, since, last, used, reached}]`.

### 5.3 Labels everywhere

Every place that drew `An unnamed program · command line · pid N` (the mark, the chip, Recent, Waiting, the audit's
`principal.label`, `yam access log`) draws the run's label. The pid moves to the detail line. The audit keeps each
connection's own principal id and adds `program: <run id>`, so nothing earlier in the chain is rewritten.

## 6. The deny list

### 6.1 By default (each entry the person can switch off in Access)

| Entry | Covers | Why it is denied |
|---|---|---|
| Cloud metadata and link-local addresses | `http.request`, `web.open` to 169.254.0.0/16, `fe80::/10`, `fd00:ec2::254`, `metadata.google.internal`, `metadata.azure.com` | Returns this machine's cloud credentials. It is the classic way a page or prompt turns a web request into account takeover, and no task on a person's computer needs it |
| Non-web page schemes | `web.open` of anything but `http`, `https` and `about` (`file:`, `javascript:`, `data:`, `chrome:`, `view-source:` …) | `file:` reads any file into a page the program reads back; `javascript:` and `chrome:` run outside any site's rules. Both are today's catalogue rule |
| Browsers on other machines | `web.attach` to an endpoint not on loopback | DevTools endpoints are unauthenticated; joining one across the network is control of someone else's browser. Today's catalogue rule |

Those are the only three. **`session.observe` moves from deny to ask** for an MCP agent (the harness answers; a
handover covers it, as today). A command-line program keeps it allowed. Watching another agent's session is a privacy
question between agents, not "absolutely dangerous".

### 6.2 The hard exclusions (not on the person's list; shown read-only)

Unchanged (`HARD_EXCLUSIONS`, `access.ts:321–334`): Yam's own windows and processes, a debugging endpoint a Yam
process owns, the terminal that hosts a cockpit or `yam access watch`; SecurityAgent, coreautha,
UserNotificationCenter, loginwindow, any window while Secure Event Input is on; consent.exe, CredentialUIBroker.exe,
LogonUI.exe, LockApp.exe, the secure desktop; polkit agents, gcr-prompter, screen lockers. **Why they cannot be
removed:** these are where the person answers Yam or the operating system. A program that could drive them could
answer its own asks, and then no ask in this table would mean anything. Access lists them under the deny list as
"Always out of reach", with that sentence and no switch.

### 6.3 What the person adds or removes, in Access

A new **"Never allowed"** card on Access (beside Rules and Known programs):

- the three default entries, each with an *On/Off* switch and its one-line reason. Turning one Off writes a person
  rule to the policy file (`settings.denyDefaults: {metadata: false}`), recorded as `access.deny-default` in Recent;
- the person's own denials, which are today's deny grants. Their principal can now be **everyone** (`*`: agents and
  command-line programs alike; `namesPrincipal` learns `*`) as well as one agent or program;
- **Add**: *an application* (picked from the running and installed applications, as the Known programs form picks), *a
  website* (a host, with its subdomains), or *a program* (an executable, by its real path, as a known program set to
  Deny). Each adds a deny grant for everyone, origin `policy`, lifetime `always`;
- **Remove** on each of the person's own rows (today's Take back).
- The command line has the same: `yam access deny --app "1Password"`, `--host example.com`, `--program <path>`;
  `yam access deny --list`; `yam access deny --remove <id>`; `yam access deny --default metadata --off`. These are
  person-only, as every rule-changing command is (no agent or program can call them; refused with `CANNOT_CHANGE_ACCESS`
  as today).

Known programs (D12) now name command-line programs too, by the run's executable (§4.1). `controlsFor` reads them for
`unattributed` connections. *Deny* refuses the program, *Ask* asks about everything (as an MCP agent without a
handover is asked), and *Allow* is as today: the switches' *Allowed* capabilities without asking, never the ask set.

## 7. What this reverses or changes, by name

| Earlier rule | What changes |
|---|---|
| **D4** (2026-10-05; narrowed 2026-10-30): "An unattributed CLI keeps today's behaviour for the fourteen existing operations" | Replaced: a command-line program is asked about the ask set, and gets computer control outside it under a person view (§2.2). Its "cannot change access" half stays |
| `decide.ts:915–917`'s `control ? "deny" : "allow"` | Becomes the handover-like default of §2 |
| The catalogue's default of **allow** for `app.drive` etc. for a command-line program on the sensitive set | Becomes ask (§3) |
| `session.observe`'s **deny** default for agents (`access.ts`, `defaultForAgents: "deny"`) | Becomes ask (§6.1) |
| `web.attach`'s "allowed on loopback" | Loopback stays allowed only for a browser the program started; the person's own browser is asked (§3.2) |
| **YB-60** (2026-11-27): "allow, but show it", for agents' web hosts | Extended to command-line programs, and to applications and started programs (§5.1) |
| **D12** known programs: agents only | Also command-line programs, by the run's executable (§6.3) |
| Grants' principal classes `agent:*` and `unattributed` | Adds `*`, everyone, for the person's denials (§6.3) |
| The window's 25 s hold (I4) for a command-line ask | 60 s, adjustable (§4.2) |
| W4-108's label "An unnamed program · command line · pid N" | The run's label; "an unnamed program" only when the chain names nothing (§4.1) |
| **2026-11-10 "one place, one prompt"** | Kept for MCP. A command-line program has no harness prompt, so its one place is Yam's window |
| The handover "covers everything" (2026-11-10, "Cover them too") | Not reversed: a handover never covered the sensitive set (`*` never names it), and still does not. Only the `web.attach` case of §3.2 is new inside a handover |

## 8. Tests and proof

### 8.1 Behavioural tests (failing first, each against the broker over HTTP as the CLI reaches it)

In `packages/surface-control/test/`, new `cli-policy.test.ts`, with a fake process table giving the chain
`node(yam) → zsh → codex → Codex.app`:

1. `yam surface connect --adapter ax --app "System Settings"` as an unattributed program with a person view live
   creates a request labelled "Codex (command line)" for `app.drive` "System Settings", and holds. Answered *Allow
   once*, the connect succeeds. Answered *Deny*, it fails with exit 22 and `do-not-retry`. With **no answer in the
   wait**, it is refused with `do-not-retry` and the "Nobody answered" message, and the request stays waiting. With
   **no view live**, it is refused at once with `tell-person`.
2. The same for 1Password, Keychain Access and Terminal (one per category), and for a click by `input` into a System
   Settings window under computer control.
3. `connect --adapter ax --app "TextEdit"` (not sensitive) is allowed unasked. Access's status `recent` holds `Codex
   (command line) · used TextEdit`, once for two connects, and twice for two runs.
4. `web.open https://www.amazon.in/…` twice from two commands of one run: allowed, one `access.web-reached` for
   `amazon.in` under "Codex (command line)".
5. `web.attach` to a loopback endpoint whose listening process descends from the run: allowed and shown. One that does
   not: asked.
6. Two commands with different `yam` pids under one Codex run share one principal run id, one Recent name and one
   budget. A command under a different run (new start time) is a new run.
7. The deny list: `http.request` to 169.254.169.254 is refused `do-not-retry` naming the entry. With `denyDefaults.metadata:
   false` it is allowed. A person's denial for everyone of "Calculator" refuses both an MCP agent under a handover and
   a command-line program.
8. Known programs: Codex's executable set to *Deny* refuses its commands; a stop of its run refuses its next command
   with `ACCESS_STOPPED` and leaves another run alone.
9. Consistency: one table-driven test runs the §2 table's rows for an MCP agent (with a handover, without) and a
   command-line program, and checks effect and where the ask appears.

Twins, not deletions: every existing test that asserts a command-line program is refused computer control, or allowed
a sensitive application (`decide.test.ts`, `access-point.test.ts`, `controls.test.ts`, `stop.test.ts`,
`app-screenshot.test.ts`, `display-decided.test.ts`, about 39 files mention `unattributed`), keeps its case and asserts
the new effect, with a comment naming this release. `web-reached.test.ts` gains the command-line cases.
`tools/repo-checks/test/access-recent.test.ts` and `packages/screens/test/access.test.ts` gain the new Recent words, the
Programs list and the Never-allowed card. `packages/cli/test/` gains the wait message, `--wait`/`--no-wait` and the
exit codes.

### 8.2 The release

- Lockstep bump to 0.2.13, CHANGELOG section (for a public reader: "the command line is asked about the same things an
  agent is, and shows in Access"), regenerated reference (`docs/reference/generated/…`, `llms.txt`, `llms-full.txt`).
- The gate once on the head: `zsh ~/Workspace/Yam/.local/reports/2026-10-30-computer-control-wave-5/gate.sh "$PWD"
  ~/setup-logs/release-0.2.13/gate/`. Never `shell.spec.ts` or `record-in-do.spec.ts` on this Mac's display.
- **Proof** on the installed app (with the owner's yes before `/Applications/Yam.app` is replaced) or in a macOS
  guest: `yam surface connect --adapter ax --app "System Settings"` from a shell asks in Yam's window, under the
  program's name, and is refused when nobody answers. A Codex-style flow (a TextEdit connect, a loopback browser the
  script started, an `amazon.in` page) shows in Recent under one name. The real chain from Codex Desktop is recorded.

## 9. Docs

- `docs/computer-use/in-charge.md` and `what-you-are-asked.md`: one section, "The same rule for every program": the
  table of §2 in a person's words, the ask set, the deny list and how to change it, and the command line seen in
  Access.
- `docs/computer-use/watch-and-stop.md`: Programs on the command line, and stopping one.
- `docs/agents/guide.md`: "The rules, short" and "A handover still has limits" say the same rule for MCP and the
  command line. A new short section, **"Using `yam` from your shell"**: you are named by the app you run in; the ask
  set waits for the person up to 60 s; `do-not-retry` is final; do not loop on it; prefer MCP when you can (the person
  answers in your own prompt).
- `docs/mcp.md` and the generated MCP and CLI references, for `--wait`, `--no-wait` and `yam access deny`.
- No spec ids in user pages (0.2.12's rule).

## 10. Decisions for the owner

1. **A command-line program is treated as an agent under a handover** (§2), including **computer control** outside
   the ask set while a person view is live (§2.2), which is refused today. *Recommended.* The alternative keeps
   computer control refused for the command line, so a CLI script can never take a screenshot unless the person adds a
   rule.
2. **The ask set is today's whole sensitive set minus the OS shell** (§3.1): System Settings, password managers,
   terminals, programs that run code (Finder included) and browsers driven as applications. *Recommended*, because it
   is what an MCP agent under a handover is asked about now. The narrower alternative asks only about System Settings
   and the credential apps.
3. **`web.attach` to the person's own browser is asked**; a browser the program started is allowed (§3.2).
   *Recommended.* The alternative keeps loopback allowed and only shown in Recent.
4. **The deny list is three entries, each switchable** (§6.1), the hard exclusions stay fixed (§6.2), and
   `session.observe` moves from deny to ask. *Recommended.*
5. **A command-line ask waits 60 s** (`--wait` up to 10 minutes, `--no-wait`), and an unanswered one is
   `do-not-retry` (§4.2). *Recommended.* The alternative keeps the window's 25 s.
6. **An MCP agent's sensitive ask stays in the harness's prompt** (one place, 2026-11-10), also listed in Yam's window,
   where either answer counts. *Recommended*, since 0.2.11's F1 fix no longer counts a harness's own decline as the
   person's. The alternative raises Yam's window for every sensitive ask, from both kinds.
7. **Answers for a command-line ask**: Allow once, Allow while it runs, Deny (§3.3), with no "always" in the ask.
   *Recommended.*
