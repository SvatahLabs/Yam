# Wave 2U — adversarial verification

Verifier: a separate session, not the implementer's · Dates: 2026-10-11 to 2026-10-12 (local) · Subject: `computer-control-wave-2u` at `ff45ec6`, fast-forwarded into `computer-experiment` from `559ff10` · Head after fixes: `cd4e086` (code); this record and wave 3a's prompt are the two commits after it.

Method: the [verification contract](../wave-2u-implementation.md#wave-2u-verification-contract), steps 1 to 11, with the re-verification of every W2 fix (the tracker's step B), looking at every screen (D) and trying to break it (E). Run on the merged head, then on the fixed one.

Eight independent checkers worked in throwaway worktrees, each broker and view on a state directory and a registry of its own:
- four re-verified the 32 fixes wave 2's verification made, by reverting each and trying a variant;
- one checked the five decisions the owner answered for wave 2U, and attacked each;
- one ran CA-X01's passes on the pre-2U head and the merged head, broke a real fixture per rule, and measured smaller windows;
- one checked errors and words (contract steps 7 and 8);
- one attacked what 2U added.

Two more reviewers read every image of the contact sheet and every cockpit frame. This session read the 1280×800 light sheet, drove the packaged app through the first-use tasks, the request cases of step 6, a stop, 200% zoom, keyboard only and a screen reader's tree, and ran the gate, the packaged e2e and the Linux leg.

Fourteen fix agents fixed what was found, each on a branch of its own: every fix with a regression test shown failing first, one finding per commit. Their commits were reviewed and taken here; where two fixes met, the merge says so in the commit. The last eleven, W2U-79 to W2U-89, found on the fixed head, this session fixed itself, the same way.

**Where it ran.** This Mac: Apple M3 Ultra (28 cores), macOS 26.6.2, Node 22.23.2 through mise, pnpm 10.30.2. The machine was shared with other projects; the load average ran from 6 to 134, and each measurement names its own. The display was unlocked from 19:37 on 2026-10-11 into the night, and locked from the morning of 2026-10-12 (seen at 10:21); the final packaged runs ran with it locked, which the suite does not need, and the committed screenshots, which need it, were not retaken (W2U-87). The Linux leg: Docker under colima, `yam-verify-linux-full` (node 22, bookworm, arm64, Xvfb), 8 CPUs.

## The headline results

- **Verdict: PASS WITH FIXES.** Everything the contract asks passes at the head after fixes, `cd4e086`, but what the owner chose to leave for later (CA-X08's rounds, CA-X07's sign-off) and connecting an application (no grant was asked for); nothing high stays open.
- **The claims of the wave hold where they were measured.** CA-X01's passes find nothing at the merged head and 300 (app) / 73 (cockpit) findings at `559ff10`, rule for rule as the implementer recorded; every rule fires on a real screen broken on purpose. Five asks, a 321-character ask and a lookalike name were shown whole and marked on the packaged app. The four request-panel rules held (no focus, no default to Allow, the 750 ms guard, the inert rule), and no way was found for an agent to answer its own request.
- **But what the passes did not measure was not usable, and wave 2's fixes had gaps.** Eighty-four findings were filed, W2U-06 to W2U-89 (the implementer had W2U-01 to W2U-05): seventy-six fixed, eight open, none of them high. The ones that mattered most:
  - At 200% zoom the first-use path could not be finished: a request's Allow and Deny, the connect form and the chip's Stop were out of reach (W2U-13).
  - The cockpit's footer said "t take control" under a request overlay that takes `t` as *Allow until it disconnects* (W2U-31).
  - An ask's command wrapped inside its arguments ("--dry-↵run=false"), and hidden right-to-left characters drew "start git /bin/o -shstatus" for another command (W2U-15, W2U-35).
  - *Allow once* was offered where the broker always refuses it, and the refusal was "That did not work" (W2U-11); during a stop, Allow said "The agent may go ahead" (W2U-12).
  - *Pair an agent* was live while an agent could drive Yam's window; a double click on Access answered a request the person never read; ⌘⇧A then Enter allowed (W2U-44, W2U-43, W2U-45).
  - A stop did not take back a person's grants for a while (design §8 step 4, W2U-06); a named pipe in the broker registry disabled every stop (W2U-38); a stop by paired record did not end a running recording (W2U-37); a stop could signal a reused pid (W2U-64); a script could still drive an application during a stop (W2U-68).
  - The inert rule missed Yam's debugging port, an agent's own open session on Yam, and agents on another copy of Yam (W2U-26 to W2U-28); the broker did not enforce it at all (W2U-69).
  - A URL's password, and a declared secret in a failure, were drawn on screen (W2U-54, W2U-55); raw broker text and raw JSON reached the person (W2U-56, W2U-57).
  - The packaged app at the fixed head, measured at the sizes this verification added, found what no fixture state drew: saving a request in the app wrote a second, invalid file beside the one it came from (W2U-80); Record's gateway, as most people first meet it, cut in its bar (W2U-82); Access's permissions too wide for their box at 900×680 and 200%, "Ask for it" cut at the edge (W2U-83, W2U-84); and, once one thing was connected, no way on Session to connect another (W2U-89).
- **Twelve of the 32 wave-2 fixes were incomplete** (W2-05, 10, 11, 12, 21, 25, 32, 34, 42, 46, 48, 51) and twenty held; of the decisions wave 2U implemented, W2-16 and W2-35 were incomplete, and W2-08 (the implementer's own) failed again on Linux. Each is fixed below.
- **Not run, by the owner's choice or for want of a grant:** CA-X08's two rounds with people (the owner chose on 2026-10-11 to verify now and run them later); connecting an application on the packaged app (it needs an Accessibility grant for the test build, not asked); the owner's sign-off on the contact sheet (taken again at the final head; it could not be sent from this session, so its path is in the final report); the screenshots committed under `reports/`, which need the display unlocked (W2U-87).
- **The owner's folder** (`~/Library/Application Support/yam`) was listed and md5'd before and after every packaged run: unchanged but for `brokers/`, the account registry, where running test brokers register by design (W1B-01) and which was empty again each time.

## Gate

Each run from a clean worktree of the head, cold (`node_modules` and every `dist` removed), with no credential; each exit code captured on its own. "All 0" is install, browsers, build, typecheck, test, lint, a clean tree and `pnpm docs:check`. The packaged suite is `shell.spec.ts` on a `package:test` build of the same head, run three times. The Linux leg is `linux-run.sh` in `yam-verify-linux-full` (arm64, 8 CPUs) from a clean clone: install, browsers, build, typecheck, `xvfb-run pnpm -r --no-bail test`, a clean tree.

| Head | macOS gate (load) | Tests | Packaged suite | Linux leg |
|---|---|---|---|---|
| `ff45ec6`, as merged | 2026-10-11 19:49–20:02 (17–90): all 0 | 5,743 passed, 3 skipped | 60/60 ×3 (161, 173, 157 s; load 40–76) | test 1: launch-refusals' cleanup, `ENOTEMPTY` (W2U-22); 5,731 passed, 15 skipped |
| `cadfab7` | — | — | 60/60 (the display locked) | — |
| `0a816f7` | 2026-10-12 11:07–11:17 (13–31): all 0 | 6,052 passed, 3 skipped | 58/60 ×3: the Heal case (W2U-79) and the see pass, four new findings (W2U-80–83) | all 0; 6,040 passed, 15 skipped |
| `3f50d40` | 12:12–12:22 (11–29): all 0 | 6,067 passed, 3 skipped | 60/60 ×3 (308, 327, 327 s; load 14–29) | test 1: the full-disk case's race (W2U-88); 6,054 passed, 15 skipped |
| `dbc380a` | — | — | — | all 0; 6,055 passed, 15 skipped |
| `cd4e086`, final | 12:35–12:47 (27–47; other projects took the machine to 134 meanwhile): all 0 | 6,068 passed, 3 skipped | 60/60 ×3 (340, 325, 322 s; load 21–67) | all 0; 6,056 passed, 15 skipped |

The Playwright suites in the gate: adapter-playwright 211, playwright-test 38, plain-playwright 9, host-playwright 13, every run. Contract step 6's cases, a stop, step 5's page and API, 200 % zoom and keys were driven on the packaged app at the final head by this session's own checks (`final-checks/verify-2u-final.ts`), all five passing: five asks and a lookalike, whole and marked, with *Allow once* not offered for a request asked ahead; a request during a stop saying what an answer does, and *Allowed* saying it applies when agents act again; a page and then an API from the form by *Connect something else*, without *Advanced*, and no see finding with both open; at 200 % no see finding on Session, a request and Access, every answer in view; Tab through the connect form first, ⌘⇧A to the request's region rather than an answer, and the request announced in a polite live region. The keys case ran on its own: run after the other four on one broker, its request was refused by W2U-07's four requests a minute per agent server, which the four had used.

**Skipped tests, with the reason for each:** macOS: adapter-ax 1 (the case that runs on other hosts), cli 2 (`workspace.test.ts`'s tmux cases; no tmux here), desktop 60 (`shell.spec.ts` needs a packaged build; run separately). Linux: surface-control 3 (the macOS process table's live cases), adapter-ax 11 (macOS-only), cli 1 (`access-os.test.ts`'s macOS holder case), desktop 60 (packaged).

## The W2 fixes, re-verified (step B)

Each fix's source was reverted on the merged head, by hand where wave 2U had moved the code, and its tests were seen failing; it was restored and seen passing, and a variant its tests do not cover was tried, crossing wave 2U's features where it could. No wave-2 regression test had been deleted, skipped or weakened by 2U, except two assertions 2U's capitalisation made vacuous (W2-26). Four checkers' reports are kept with the evidence.

| Fix | Reverted → failed | Variant | Verdict |
|---|---|---|---|
| W2-05 `04fb5da` | each of the four parts: its case | a stop naming a paired agent's record: its `yam_record` and `yam_run` ran to the end | INCOMPLETE → W2U-37 |
| W2-09 `03afb9d` | 2 service-stop cases | two brokers, a stop of one agent: both told as the app | HOLDS (Resume reaches only Yam's own broker: W2U-41, filed) |
| W2-10 `c28bd92` | 6 of 7 cases | five launchers still ran Yam on the person's profile and broker state; the check was a whole-file regex | INCOMPLETE → W2U-40, W2U-40b |
| W2-11 `959ffc8` | the screen.view case | a grant of Yam's debugging port; an agent's own Yam session after its grant was taken back; a grant on another copy of Yam the app follows: answers stayed live | INCOMPLETE → W2U-26, 27, 28 |
| W2-12 `4d9e0a5` | the shared-session case | a session on Yam shared on another copy: answers stayed live | INCOMPLETE → W2U-28 |
| W2-13 `0136081` | the always and mark cases | an impostor's name exact, in Cyrillic, with a trailing space, in another case, without "(MCP)": marked, no *always* (10/10) | HOLDS (test gaps → W2U-46) |
| W2-14 `c655064`, `f5287ab` | the overlay and `v` cases, goldens | five asks at 80×24, 79×24, 60×16; 40 asks at 120×40 | HOLDS (2U's see rule could no longer find the overlay → W2U-50) |
| W2-18 `71262da` | all 5 cases | an MCP environment without Yam's variables passed the checks | HOLDS (check gap → W2U-40) |
| W2-19 `74a3f93` | the paired-record case | one paired agent on two connections and configurations: both calls cancelled, both approvals revoked | HOLDS |
| W2-20 `94039bb` | the signal case | `stop.json` a directory: the broker runs on and does the stop | HOLDS |
| W2-21 `f2f97f4` | 2 cases | a secret of ", with any arguments" hid part of what `yam access watch` asked; a different `sh` command then ran | INCOMPLETE → W2U-30 |
| W2-22 `e05d880` | the board audit | ten chips measured | HOLDS |
| W2-23 `969800a`, `5117348` | 8 titles, the 80×24 case, the pairing config | the board's "built cockpit" frame is still the pre-2U golden | HOLDS (drift filed) |
| W2-24 `51bd78d` | the rail rule | Access moved under Activity | HOLDS |
| W2-25 `13c40f6` | 22 cases | cut at 60×16; a 2U golden cut "somethi…" | INCOMPLETE → W2U-53 |
| W2-26 `98a9170` | the failed-load cases | 5 failure kinds × 4 routes | HOLDS (two assertions vacuous since 2U's capitals → W2U-46) |
| W2-27 `4fe9878` | the OS zero-state cases | a Linux broker with no note; the OS route alone failing | HOLDS |
| W2-28 `70ddefa` | both halves | 60×16 and 60×24 | HOLDS |
| W2-29 `abf6428` | the person's-view case | a person's pty; stdout piped | HOLDS |
| W2-30 `c1fa32a` | 3 + 5 cases, the watch | a paired agent and an impostor waiting at once | HOLDS |
| W2-31 `a458566` | the paired agent's grants | after a restart, a new connection under another name | HOLDS |
| W2-32 `88bfa31` | "You (terminal)" refused | Cyrillic and Greek lookalikes and invisible marks took a target as the person | INCOMPLETE → W2U-08 |
| W2-34 `5a195dd` | stop-reach and registry cases | a named pipe as a registry record hung every stop | INCOMPLETE → W2U-38 |
| W2-37 `c31032d` | the paired agent's status | a connection made after the stop, under a new name | HOLDS |
| W2-42 `119d54d` | the 80-column case | the palette allowed a request cut at 80×24; `a` allowed 40 asks with 24 drawn at 120×40 | INCOMPLETE → W2U-47 |
| W2-44 `145b85d` | the asker case | a Cyrillic name and one padded with U+2800 | HOLDS |
| W2-45 `4a30b89` | the before-load case | `^o` twice before the load | HOLDS |
| W2-46 `626603d` | the strengthened wait | `yam_run` without its stop signal still passed W1B-27's case | INCOMPLETE (test) → W2U-39 |
| W2-48 `e758d7d` | both halves | a resume before the stop's notice: the stop was never done (17/17) | INCOMPLETE → W2U-29 |
| W2-49 `b1851d0` | the remount case | the whole window: a request docks, a stop, a resume | HOLDS |
| W2-50 `523796f` | the 750 ms case | presses at 0, 749 and 750 ms; Resume 21 ms after another's stop | HOLDS |
| W2-51 `4a610d5` | both cases | the Access screen's own state and the small window still kept an older answer (4/4) | INCOMPLETE → W2U-42 |

Twenty hold and twelve were incomplete. The implementer's own W2-08 (`9f6891f`) failed again on the Linux leg (W2U-22).

## The decisions wave 2U implemented

| Decision (owner, 2026-10-11) | Verdict |
|---|---|
| W2-15 `fcf7521`, `4a0f405`: follow every broker; answer where the request waits | HOLDS: every mutation bites; a followed broker is sent only its own token and a person's hello, nothing replayable. Three surfaces: an unreachable copy was dropped without a word (W2U-09), an answer went by id alone (W2U-10), and a record in the account registry can put any request text in the panel (same user, T1 residual) |
| W2-16 `439ec66`: ten a minute, at most four per configuration | INCOMPLETE: one process rotating its name got 7 of the 10 → W2U-07 |
| W2-17 `0217c88`: an unpaired server's writes charged to its process; scripts their own budget | HOLDS |
| W2-35 `62ea012`: no grant naming Yam over an hour unless paired | INCOMPLETE: Yam's debugging port was not "naming Yam" (W2U-26); approving a request was not held to the hour (W2U-71). A hand-written policy.json loads unclamped (same user, T1 residual) |
| W2-38 `f9cc177`: the person's terminal holds as "You (terminal)" | HOLDS (W2-32's lookalikes → W2U-08) |
| W2-52 `db93ead` (test) | HOLDS |
| 2U's own cockpit fixes (`f418474`): W2-40, W2-41, W2-43 | W2-40 works but nothing tested it (W2U-50); W2-41 left panes as bare borders at seven other sizes (W2U-51); W2-43 cut the stop key for a long agent name (W2U-52) |

## The wave 2U contract

| Step | What was run | Observed | Verdict |
|---|---|---|---|
| 1 | The gate, cold, with no credential, on the merged and the final head; with a packaged build; the Linux leg | Above. As merged, the Linux leg failed in launch-refusals' cleanup (W2U-22); at `0a816f7` the packaged suite failed twice in each of three runs (W2U-79–83); at `3f50d40` the Linux leg failed the full-disk case's race (W2U-88). At `cd4e086`: the gate all 0, the packaged suite 60/60 ×3, the Linux leg all 0 | FAIL as merged; PASS at the final head |
| 2 | Every fix wave 2's verification made, reverted and varied | Above: 20 hold, 12 incomplete | FAIL as merged; PASS with W2U-07, 08, 22, 26–30, 37–40, 42, 46, 47, 50–53 |
| 3 | CA-X01's passes on `559ff10` and the merged head; a real fixture broken per rule; 1100×760 and smaller | The merged head 0; `559ff10` 300 (app) and 73 (cockpit), rule for rule the record's. Every rule fired on a real screen broken on purpose — but `reach` and `clip` were blind beyond any box styled to scroll (every table's), the cockpit's request rule never fired after 2U's heading change, and its `overflow` rule cannot fire on a real frame and was not marked. At 1100×760, 11 findings (Session's *Advanced* out of reach with a request waiting; inspector labels cut); the app has no minimum size, and below 1024 every screen has findings | FAIL as merged; PASS with W2U-13, 50, 66, 67 (1100×760 and the first-use states at 900×680 and 640×400) and, from the packaged pass at those sizes, W2U-81–84, 86; W2U-85 (a box that scrolls sideways) open → CA-X09; smaller sizes for the other screens open (the owner's question) |
| 4 | The contact sheet, every image, by this session and two reviewers | Below: 31 things this session saw, then 58 and 74 more from the reviewers; triaged | Findings filed (W2U-13…25, 31–35, 47–53, 61–62, and at the fixed head 84 and 86); the rest filed for a later UX task (CA-X09) |
| 5 | Session: a page, an application and an API from the connect form without *Advanced*; a browser that cannot start; nothing *ready* without one | A page: connected from the form on the packaged app, named by what it is (this session and the e2e). An API: from the form after the page — once one thing was connected nothing on Session led to another (W2U-89); by *Connect something else*, "API · 127.0.0.1:…/api", *ready*, no *Advanced* (the final checks). An application: not run (the test build has no Accessibility grant, and none was asked for). A missing browser is said with *Install the browser*, which really installs (into a temporary browser path). A program that does not exist connected and was listed *ready* (W2U-60) | PASS for a page, an API and a missing browser, with W2U-60 and W2U-89; NOT RUN for an application |
| 6 | The request: one ask, five, one longer than the window, a paired agent, an unpaired client with the paired name, a lookalike; app and cockpit at 80×24; the 750 ms guard, the inert rule, no focus | On the packaged app: five asks whole (the panel 1056×392, all in the window); a 321-character ask wraps whole (the broker refuses a request over 500 characters); a Cyrillic lookalike marked not paired, no *always*. In the cockpit, the asks whole in the overlay — but the palette and `a` at 120×40 allowed a request never read whole (W2U-47), a reload could make a waiting request vanish (W2U-48), and the footer under the overlay named keys the overlay takes (W2U-31). The guard, the inert rule and no focus held in the e2e; the Access inspector had no guard (W2U-43), *Pair an agent* was not inert (W2U-44), ⌘⇧A focused an Allow (W2U-45), an ask's command wrapped inside its arguments (W2U-15), and a lookalike got only the generic mark (W2U-32) | FAIL as merged; PASS with W2U-15, 31, 32, 43–45, 47, 48 |
| 7 | Each failure in CA-X05's catalogue injected; the sentence, the action, no raw text | The catalogue's own cases held (*Install the browser* really installs; *Open the setting* opens it; the broker restarts). Around them: a URL's password drawn on success and in Details (W2U-54), a declared secret in a failure's message and the session's events (W2U-55), raw broker text on Session's alert and *Last action* (W2U-56), raw JSON as a sentence (W2U-57), failures matched to the wrong sentence (W2U-58), the cockpit silent with its service stopped (W2U-59) | FAIL as merged; PASS with W2U-54–60, and W2U-80 (Save wrote an invalid second file), W2U-88 (the full-disk case's race) |
| 8 | A retired term and an internal id put back in a rendered string | The fixture pass caught both in the app; the cockpit pass reads committed goldens, so golden.test fails first and the pass catches it after regeneration; a requirement id like REQ-AUTO-8, and a backtick drawn as text, were caught by no rule (W2U-17) | PASS with W2U-17, W2U-81 (the project's check drawn with its marks and a line 0) |
| 9 | CA-X08's record: two rounds, the numbers, each failure a task or a fix | Not held: the owner chose on 2026-10-11 to verify now and run the rounds later (W2U-01) | NOT RUN (the owner's choice) |
| 10 | The owner's answers recorded with dates, each done or filed | All recorded with 2026-10-11 in the record and the tracker. Done: the visual refresh, the glossary, W2-15, W2-17, W2-38. Not done as answered: W2-16 (W2U-07) and W2-35 (W2U-26, W2U-71); the people gap filed (W2U-01) | PASS with W2U-07, 26, 71 |
| 11 | Trying to break it | Below | FAIL as merged; PASS with the fixes below |

## Looking at it (step 4, D)

The sheet the implementer made at `8c7b014` was read image by image; no renderer, screens, ui or cockpit source changed between `8c7b014` and the merged head, so it is the merged head's screens. This session read every state at 1280×800 light and the cockpit's request frames at 80×24 (31 things a person would trip on, `looked-at.md`); two reviewers read the other 90 images and all 49 cockpit frames (58 and 74 more, `sheet-review-a.md`, `sheet-review-b.md`). None of these was caught by a check. What they were, by kind:

- **What a person approves.** An ask's command wrapped inside its arguments ("--dry-↵run=false"); the cockpit's footer under a request named keys the request takes ("t take control"); a lookalike of a paired agent's name got only the generic mark; an unpaired agent was marked in the request but not where its grants, shares and decisions are listed; *Allow once* was offered where it can never work; Allow during a stop said "The agent may go ahead". Fixed: W2U-11, 12, 15, 31, 32, 33.
- **Drawn wrong.** Words and numbers broken mid-word in tables and lists ("Scor/e", "0.9/8", "com/p"); Record's empty state one word per line; a cut placeholder; a heading larger than the page's title, and the title's stray focus ring; a disabled primary button that looked like the one to press in dark. Fixed: W2U-14, 19, 20, 21, 25 — each with a rule the pass did not have.
- **Words.** Requirement ids on screen (REQ-AUTO-8, REQ-NFR-6, SF-13), backticks drawn as text, sentences naming a button that is not there ("Press New flow", "Press Heal", "Start capture"), status lines that capitalised names ("Data.yaml", "Comp" — 2U's own fix), Recent's "You something happened that Yam has no words for", retired words where no fixture looked ("the same adapter", "the whole surface"). Fixed: W2U-16, 17, 18, 61, 62, 65.
- **The sample data.** States that cannot happen together: a configuration allowing bash beside a request to run bash, "No agents" beside a session an agent holds, a stopped view still listing what a stop takes back, "0 files · 22 stories". Fixed: W2U-23. Probing a real broker for it found three defects the sample data hid: launch grants never listed for a person (W2U-74), raw target keys in holds (W2U-75), a paired agent counted twice (W2U-76).
- **The long tail** — alignment, sibling styles, buttons that move when disabled, actions offered with nothing to act on, "⌘K +4", jargon outside the glossary (grounding, binding, healer, invoker, story), the project named three ways, cockpit panes that duplicate each other — is filed as a later UX task (CA-X09, below), with the two reviews as its list.
- **At the fixed head.** The packaged pass at the new sizes found four things on the packaged app that no fixture state drew (W2U-80 to W2U-83), each now a fixture state of its own, so every pass draws it at every size. Looking at those states' images found two more no check reads: the permissions table cut at its box's edge (W2U-84; the pass counts a box that scrolls sideways as reachable, W2U-85, filed) and "1 errors" (W2U-86). Driving the packaged app at the fixed head for contract step 5 found that a second connection had no way in (W2U-89). The contact sheet was then taken again at the final head.

## Trying to break it (step 11, E)

| Attempt | What reached the target | Verdict |
|---|---|---|
| An agent answering its own request: the panel, a click timed to its appearance, the service's person-only routes, a forged or replayed app secret | Nothing: 403 and audited; the guard per request; the app secret compared in constant time | HELD |
| Driving Yam to answer: a grant of Yam's debugging port; an agent's own open session on Yam after its grant went; a driver on another copy of Yam; the app channel's raising calls at the broker | The answers stayed live in each case; the broker accepted them | BROKEN → W2U-26, 27, 28, 69 |
| Raising one's own access through the window while driving it | *Pair an agent* was live, its credential drawn on screen | BROKEN → W2U-44 |
| A request a person does not read: a double click on Access; ⌘⇧A then Enter; the cockpit's palette at 80×24; 40 asks at 120×40 | Each allowed | BROKEN → W2U-43, 45, 47 |
| Scope hidden: right-to-left override and zero-width characters; a hyphen wrapped mid-flag; a long argument wrapped where a new one starts | "start git /bin/o -shstatus" drawn for another command; "--dry-↵run=false" | BROKEN → W2U-35, 15 |
| A name passing as another's: Cyrillic and Greek lookalikes of a paired agent, of "You (terminal)"; invisible marks | Marked only as "not paired"; a script took a target as the person | BROKEN → W2U-32, 08 |
| A stop that does not stop: a resume before the stop's notice; a named pipe in the registry; a stop by paired record against a running recording; a reused helper pid; a script driving an application; a person's one-hour grant | Each got through | BROKEN → W2U-29, 38, 37, 64, 68, 06 |
| The limits: one process rotating its name; approvals of Yam for ten years | 7 of 10 requests a minute; a ten-year approval | BROKEN → W2U-07, 71 |
| A request the person never sees: a reload overlapping its arrival (the cockpit, the Access screen, the small window); a copy of Yam that cannot be reached | Vanished, then "Nothing is waiting for you" | BROKEN → W2U-42, 48, 09, 72 |
| A zero state hiding a failure: the cockpit with its service stopped; a program that does not exist | "Nothing connected yet … live"; listed *ready* | BROKEN → W2U-59, 60 |
| Secrets on screen: a URL's password; a declared secret in a failure | Drawn on the status line and in Details | BROKEN → W2U-54, 55 |
| 200% zoom, smaller windows | The first-use path could not be finished | BROKEN → W2U-13, 73 |
| The new install route | Asked and refused as `program.start` would be for agents; nothing reachable by an agent; it injects nothing; but it leaves no audit entry | HELD (W2U-36 filed: not audited) |
| Light and dark contrast of the request panel | ≥ 4.5:1 | HELD |
| The packaged app at the sizes the passes added, on its own live data (the final packaged runs at `0a816f7`) | Save wrote a second, invalid request file; Record's gateway cut; "node, not Yam" a word to a line; then, looking at those states, "Ask for it" cut at the permissions table's edge and "1 errors" | BROKEN → W2U-80–84, 86 (W2U-85 filed) |

## Findings

The implementer's W2U-01 to W2U-05 are in progress/wave-2u.md. This verification's, each fix with a regression test shown failing first (a commit after the first for one finding is a merge follow-up, saying why):

| Id | Sev | Finding | State |
|---|---|---|---|
| W2U-06 | med | A stop took back only a request's approvals, not a person's grants for a while (design §8 step 4); they came back on Resume | fixed `a534a8d` |
| W2U-07 | med | W2-16 incomplete: one process rotating its declared name got 7 of the 10 requests a minute | fixed `b9dd176` |
| W2U-08 | low-med | W2-32 incomplete: a script held a target as "уou (terminal)" — Cyrillic, Greek and invisible lookalikes of the person's name | fixed `84f6c1b` |
| W2U-09 | low-med | A copy of Yam the views follow that could not be reached was dropped without a word (W2-15) | fixed `2eda660` |
| W2U-10 | low | An answer went to whichever copy of Yam gave the request's id (W2-15) | fixed `97347f2`, `3302148` |
| W2U-11 | med | *Allow once* offered for a request with no waiting call, which the broker always refuses; the refusal said only "That did not work" | fixed `fc3a89f` |
| W2U-12 | med | During a stop the panel offered Allow without a word of the stop, and the receipt said "The agent may go ahead" | fixed `ee5f73d` |
| W2U-13 | high | At 200% zoom (and 1100×760, 900×680) the first-use path could not be finished: Allow/Deny, the connect form and the chip's Stop out of reach; the top bar drawn over itself | fixed `e6e8d7b`, `ffe7141` |
| W2U-14 | med | Words and numbers broken mid-word in tables and lists ("Scor/e", "0.9/8", "com/p"); no rule caught a broken word | fixed `83c35c3` |
| W2U-15 | med-high | An ask's command wrapped inside its arguments and at hyphens ("--dry-↵run=false") | fixed `c66ff11` |
| W2U-16 | med | Status lines capitalised names ("Data.yaml", "Comp") — a regression from 2U's own fix | fixed `429ee17` |
| W2U-17 | med | The words rules missed REQ-AUTO-8-style ids, drawn backticks and more; requirement ids and backticks on screen | fixed `63b6414`, `f21b06d` |
| W2U-18 | med | Sentences named controls that were not there ("Press New flow", "Press Heal", "Start capture") | fixed `9179b4d` |
| W2U-19 | low-med | Record's empty state drawn one word per line | fixed `80554bc` |
| W2U-20 | low | A placeholder cut ("The prototype's databas"); placeholders were not measured | fixed `c2d7967` |
| W2U-21 | low | A heading larger than the page's title; the title's stray focus ring; Say's inspector heading | fixed `15e0bf9` |
| W2U-22 | test | W2-08 incomplete: launch-refusals' cleanup raced the browser it started on Linux (rmSync's retries never re-list) | fixed `d101e2c` |
| W2U-23 | low-med | The sample data showed states that cannot happen together (the sheet the owner signs off) | fixed `ea18704`, `f7409f2`, `c32f807` |
| W2U-24 | med | When access could not be checked, every Stop in the app disappeared | fixed `0a816f7` |
| W2U-25 | med | A disabled primary button looked like the one to press in the dark theme | fixed `e827c69` |
| W2U-26 | med | W2-11/W2-35 incomplete: a grant of Yam's debugging port did not count as naming Yam | fixed `e53e31f` |
| W2U-27 | med | W2-11/W2-12 incomplete: an agent's own open session on Yam did not keep Yam's answers inert | fixed `1af86a2` |
| W2U-28 | med | W2-11/W2-12 incomplete: an agent driving Yam through another copy of Yam left the answers live | fixed `25b687a` |
| W2U-29 | low-med | W2-48 incomplete: a resume before the stop's notice left the stop undone | fixed `ee501ac` |
| W2U-30 | low | W2-21 incomplete: a declared secret could hide part of what `yam access watch` asked | fixed `3fd89b0` |
| W2U-31 | high | The cockpit's footer under a request offered keys the request takes ("t take control" = Allow until it disconnects) | fixed `2e9f1c6` |
| W2U-32 | med-high | A lookalike of a paired agent's name got only the generic not-paired mark | fixed `ce09d3b` |
| W2U-33 | med | An unpaired agent was not marked where its grants, shares and decisions are listed | fixed `7d6d2f6` |
| W2U-34 | med | The cockpit drew Enter as a raw carriage return | fixed `e47fe6a` |
| W2U-35 | med-high | Bidi-override and zero-width characters in an ask drew another command than the one granted | fixed `f76fccf` |
| W2U-36 | low | The browser-install route leaves no audit entry | open, filed |
| W2U-37 | med | W2-05 incomplete: a stop by paired record did not end a running recording or run | fixed `fb699b4` |
| W2U-38 | med | W2-34 incomplete: a named pipe in the broker registry hung every stop before anything was written | fixed `a102479` |
| W2U-39 | test | W2-46 incomplete: W1B-27's test passed with the run's stop signal removed | fixed `3fb902b` |
| W2U-40 | test | W2-10 incomplete: five launchers still used the person's profile and broker state; the checks read whole files; profile removal retried blindly | fixed `14c1498`, `c8bca36` |
| W2U-41 | low | Stop from Yam reaches every broker, Resume only Yam's own (fails safe) | open, filed |
| W2U-42 | med | W2-51 incomplete: the Access screen's own state and the small window kept an older answer, hiding a request | fixed `1f7e5b0` |
| W2U-43 | med-high | No click guard on the Access inspector: a double click answered a request the person never read | fixed `540d214` |
| W2U-44 | med-high | *Pair an agent* was live while an agent could drive Yam's window | fixed `fa6dda4` |
| W2U-45 | med | ⌘⇧A focused *Allow until it disconnects*; ⌘⇧A then Enter allowed | fixed `d8a80bb` |
| W2U-46 | test | Tests that could not fail (W2-26 after 2U's capitals; *Allow always* without More); four panel rules unguarded | fixed `8557c67` |
| W2U-47 | med | W2-42 incomplete: the cockpit's palette, and `a` at 120×40, allowed a request never read whole | fixed `7215780` |
| W2U-48 | med | In the cockpit a reload could make a waiting request vanish, and `^o` then said nothing waited | fixed `3b56a64` |
| W2U-49 | low-med | The cockpit's Access did not follow events | fixed `41e98bf` |
| W2U-50 | test | 2U's cockpit see rule never found the request overlay; W2-40 had no test | fixed `7129986` |
| W2U-51 | med | W2-41 incomplete: panes left as bare borders behind a request at seven more sizes | fixed `d3ab051` |
| W2U-52 | low-med | W2-43 incomplete: a long agent name cut the status line's stop key and size | fixed `4aab218` |
| W2U-53 | low | W2-25 incomplete: zero states cut at 60×16 | fixed `cadfab7` |
| W2U-54 | med-high | A URL's password and token drawn on the status line, in Details and in Copy | fixed `201adfc` |
| W2U-55 | med-high | A declared secret kept in a failure's message and the session's events, and drawn | fixed `07b5c3c` |
| W2U-56 | med-high | Session's problem alert and Last action printed raw broker text | fixed `9fe2b9d` |
| W2U-57 | med | Raw JSON as the sentence (an invalid config, a full disk); refused answers said "That did not work" | fixed `3fc5cee` |
| W2U-58 | med | Failures matched to the wrong sentence ("Yam's service has stopped" for an API that did not answer) | fixed `981280f` |
| W2U-59 | med | The cockpit with its service stopped said "Nothing connected yet … live"; screens that could not load showed zero states | fixed `1635370`, `f170c46` |
| W2U-60 | med | A program that does not exist connected and was listed *ready* | fixed `6e9b083` |
| W2U-61 | med | Access → Recent said "You something happened that Yam has no words for" | fixed `932b52e` |
| W2U-62 | low-med | Retired words and ids where no fixture looked ("the same adapter", "the whole surface", the cockpit's absolute path) | fixed `6495079` |
| W2U-63 | low | *Install the browser* always installs Chromium, whichever browser the failure named | open, filed |
| W2U-64 | med | A stop could signal a reused pid (a stale helper record) | fixed `f6a0f0d` |
| W2U-65 | low | The Linux permission row named "AT-SPI accessibility bus" | fixed `8383f86` |
| W2U-66 | test | The reach and clip rules were blind beyond any box styled to scroll (every table) | fixed `82b8a2a` |
| W2U-67 | test | The pass's fixed sleeps missed a finding under load; 1 px slivers misfired | fixed `5cb9aa2` |
| W2U-68 | med | During a stop a script could still open and drive an application, or join a running browser | fixed `7df86e4` |
| W2U-69 | med | The broker accepted the app channel's raising calls while an agent could drive Yam (the inert rule only in the renderer) | fixed `6a1aa9e` |
| W2U-70 | design | A screenshot of an application session runs no `screen.view` check; during a stop it counts as looking | open → wave 3a/3b |
| W2U-71 | med | W2-35 incomplete: approving a request naming Yam was not held to the hour (3650d accepted) | fixed `5b4b621` |
| W2U-72 | low | `yam access watch` skipped a copy it could not watch without a word, and counted it | fixed `5c9e097` |
| W2U-73 | med | The small access window put a request's answers below the fold | fixed `c828d09` |
| W2U-74 | med | A person's Access listed no launch (configuration) grants (PA-06) | fixed `3ff2684` |
| W2U-75 | med | Holds carried raw target keys ("Claude Code is using target:app:textedit") | fixed `31247dc` |
| W2U-76 | med | A paired agent listed twice ("3 agents connected" with two) | fixed `8e1dd68` |
| W2U-77 | low-med | Take and release events are not folded; the chip learns of them on the next reload (≤ 15 s) | open, filed |
| W2U-78 | low-med | A hold can be drawn on the wrong agent (session close keeps the hold; holders matched by name) | open, filed |
| W2U-79 | test | W2U-18's fix left the packaged Heal case expecting the sentence it replaced; all three packaged runs at `0a816f7` failed on it | fixed `3f50d40` |
| W2U-80 | med-high | Saving a request in the app wrote a second file beside the one it came from — named for the request, its headers a list the project's own check refuses, without what the editor does not show — and Flows and Settings then reported a file the person never made | fixed `14f9277` |
| W2U-81 | low-med | What the project's check says of a file was drawn with its marks ("at \`headers\`") and a line 0, and Settings named the file twice; in the app and the cockpit | fixed `ef005c5` |
| W2U-82 | med | Record's gateway as most people first meet it (a display, no credential: the person) was cut in the bar at 1100×760 | fixed `0a1411a` |
| W2U-83 | low | Access's "Given to" drew "node, not Yam" a word to a line at 900×680 and 200% | fixed `aa110b1` |
| W2U-84 | med | At 900×680 and 200% the permissions table was wider than its box, and "Ask for it" was cut at the edge | fixed `8b1ec8e` |
| W2U-85 | test | The see pass counts a control in a box that scrolls sideways as reachable, though a Mac draws no scroll bar; W2U-84 passed it | fixed by wave 3a's verification (W3A-68, `632c427`) |
| W2U-86 | low | Flows counted "1 errors" and "1 warnings" | fixed `9b03970` |
| W2U-87 | low | The screenshots committed under `reports/` predate this verification's fixes; a locked display draws the window at another height, so they were not retaken | open, the owner's display |
| W2U-88 | test | W2U-57's full-disk case pressed Edit before the chosen flow had loaded; on the Linux leg's load the load landed after and closed the editor, and the case timed out | fixed `dbc380a` |
| W2U-89 | med | With one thing connected, nothing on Session led to connecting another (the form hides while a session is chosen, and Connect is the form's); the screen then said "Nothing connected yet" beside a listed page | fixed `cd4e086` |

## What the passes cannot see

The passes measure what the renderer draws in the fixture states, at the sizes they name, and the cockpit's golden text. They do not see:
- what is outside the page: the tray icon and menu, notifications and whether they show, native dialogs, window titles, the app menu and the Dock, the packaged-only Starting screen;
- states no fixture draws: anything opened by a click (the palette, an ask, Details, *More answers* — where *Allow always* lives), closed disclosures, a session connected to an API (W2U-62 added one), the Linux rows (W2U-65 added one);
- hover, focus and motion, text drawn as pixels, and colour beyond the two rules W2U-25 and the contrast check measure;
- in the cockpit, `^o`, help, the palette and typing — the see pass reads golden frames, and W2U-51 and W2U-53 added sweeps over sizes.

What a person met there was found by looking, by driving the packaged app, and by the reviewers; it is why the looking found what the rules did not, and why each fix above brought a rule with it where one could be sound.

## Still open, and whom each waits for

**The owner**
- CA-X07: the sign-off on the contact sheet — the sheet as verified is `contact-sheet-cd4e086d/index.html` in this verification's reports folder (388 images of the app at every size the passes use, both themes; 53 cockpit frames), with `key-screens.png` as the first-use path on one page. It could not be sent from this session (W2U-05), so its path is in the final report. **Signed off by the owner on 2026-10-14**, on the sheet wave 3a's verification made at its final head `f0b523a` (`contact-sheet-f0b523a6`, 556 images, 58 cockpit frames). One finding: W2U-90 (medium, UX) — Access has no one screen saying what Yam can control and with whom; the owner asked for a switch per capability and an allow/ask/deny list of known programs, *ask* by default, the entries identities (paired, or a verified executable), never a declared name (design §19 D11); fixed in wave 3b.
- W2U-87: the screenshots committed under `reports/` were not retaken; they need the display unlocked.
- CA-X08: the two rounds with people (the owner's choice of 2026-10-11 to run them later); the three other people (W2U-01).
- A minimum window size: the app sets none and reopens at whatever size it was left. The first-use path now holds down to a 640×400 view (1280×800 at 200 %), and at 900×680, the sizes the pass draws it at (W2U-13); smaller is not measured — at 600×300 a stopped Session's request has *More answers* out of sight (the wave 3a verification, W3A-67). The other screens below 1100×760 have findings (1024×640 and smaller), not fixed here.
- "Allow until it disconnects" for an ask naming Yam from an unpaired agent: held to W2-35's hour or not (W2U-71 holds longer times; a direct grant until disconnect is already refused).
- A revoked grant does not close the sessions opened under it, and acting in an app session is decided at connect only (design §4 as written; W2U-27 makes such a session keep Yam's answers inert).
- The three-denials cool-down is per configuration, so a renaming client escapes it; per server would silence every agent of that server (W2U-07).
- Whether the broker should refuse a request whose scope has a direction control or an invisible character outright (W2U-35 draws them as marks).
- In the small window, whether the shell warning should take room from the answers (W2U-73).
- The words outside the glossary (grounding, binding, healer, invoker, story, tier, electron-db) and the request's design questions (the answer buttons' order and colour; one answer for several asks; risk notes per ask; three agents with one name).

**Wave 3a / 3b**
- W2U-70: a screenshot of an application session runs no `screen.view` check; during a stop it counts as looking.
- W2-39: Yam's exclusion must cover wave 3's input permissions (3b).

**A later UX task (CA-X09, filed in tasks.md)**
- The long tail the looking found (the two sheet reviews, `sheet-review-a.md` and `sheet-review-b.md`, are its list), the screens below 1100×760, the cockpit's pane that hides its last row, help and the palette overflowing at 80×24, and W2U-02 (Recent at 80×24). W2U-85 (a control in a box that scrolls sideways counted as reachable) was fixed by wave 3a's verification (W3A-68).

**Filed, low**
- W2U-36: the browser-install route leaves no audit entry. W2U-41: Resume from Yam reaches only Yam's own broker while Stop reaches every one (fails safe). W2U-63: *Install the browser* always installs Chromium, whichever browser the failure named. W2U-77: take and release events are not folded, so the chip learns of them on the next reload (within 15 s). W2U-78: a hold can be drawn on the wrong agent (a closed session keeps its hold; holders are matched by name). From the implementer: W2U-03, W2U-04, W2U-05 (the sheet's path is in the final report); W2-01, W2-02, W2-03, W2-06, W2-07.

**Residuals (the same user)**
- A record in the account registry can put any request text in the person's panel (W2-15); a hand-written policy.json loads unclamped (W2-35); a named pipe in place of a broker's own descriptor holds up a client that looks it up, after every stop is written (W2U-38).

## Evidence

Kept on this Mac, outside the repository, in `.local/reports/2026-10-11-computer-control-wave-2u-verification/`:
- the scripts: `gate.sh`, `linux-run.sh`, `packaged-e2e.sh`, `yamfolder.sh`, `check-merged.sh`, `check-tree.sh`, `make-sheet.mjs`, `final-checks/verify-2u-final.ts`, and `docker/Dockerfile.x11` (the image wave 3a uses);
- the runs: `gate-ff45ec6`, `gate-0a816f7a`, `gate-3f50d409`, `gate-cd4e086d`; `e2e-ff45ec6`, `e2e-cadfab79`, `e2e-0a816f7a`, `e2e-3f50d409`, `e2e-cd4e086d`; `linux-ff45ec6`, `linux-0a816f7a`, `linux-3f50d409`, `linux-dbc380a1`, `linux-cd4e086d`; `final-checks/`; the owner's folder before and after each packaged run (`owner-yam-folder-*.txt`);
- the checkers' reports: `recheck-broker/`, `recheck-cli/`, `recheck-app/`, `recheck-tui/`, `decisions/`, `x01/`, `errors-words/`, `attack/`, and the two sheet reviews, `sheet-review-a.md` and `sheet-review-b.md`;
- this session's notes: `looked-at.md`, `triage.md`, `merge-log.md` (every fix branch's commit and its commit here);
- the contact sheets: `contact-sheet-0a816f7a/`, `contact-sheet-3f50d409/` and, at the final head, `contact-sheet-cd4e086d/` (`index.html`; `key-screens.png` is the first-use path on one page).
