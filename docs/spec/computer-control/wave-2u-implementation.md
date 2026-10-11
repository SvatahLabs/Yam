# Computer control and access — wave 2U implementation prompt

Wave 2U makes what waves 1a to 2 built **usable**: what a person sees can be read, says things in their words, and tells them what to do when something fails. The owner inserted it on 2026-10-10, after [wave 2's verification](progress/wave-2-verification.md) and before wave 3a, having looked at the app: *"The Yam UI is not at all user friendly. The UX is confusing, the buttons overlap. The computer use UX also suffers from these issues."* Like the waves before it, it moves no pointer. Wave 3b puts computer control on these screens; it should land on screens a person can use.

The requirements are the [experience requirements](../experience/README.md), with EX-03 to EX-08 added for this wave; the tasks are [wave 2U](tasks.md#wave-2u--make-it-usable). The prompt below is pasted into a new Claude Code session opened at the repository root; the verification contract after it is for the separate session that checks it.

---

## Wave 2U prompt

```
You are implementing wave 2U of Yam's computer-control and access specification, "Make it usable". Waves 1a, 1b and 2 are merged and verified (docs/spec/computer-control/progress/wave-2-verification.md). Nothing in this wave adds a permission, a route or an input path; it changes what a person sees, reads and can do about a failure.

Why: the owner looked at the app on 2026-10-10 and said "The Yam UI is not at all user friendly. The UX is confusing, the buttons overlap. The computer use UX also suffers from these issues." Every usability check Yam has reads the accessibility tree — whether a control exists, is named, is in order and works — and none looks at what a person sees. Wave 2's verification found, among others:
- Session: the address field runs under the Adapter menu at the default window size (in every committed screenshot since September); the breadcrumb reads "Session / Session"; the header says "nothing connected · do"; "playwright, http, ax, appium, process — enter a target above"; two sessions shown "ready" whose browser never started; the status line printing a raw exception with a cache path, cut off.
- Access: a request named AR_45D98AD0EFC6DB0A91ED306C, an expiry 2026-10-10T23:52:34.903Z, a broker "67187 · this one" in /var/folders/…, "program.start", "Yam, 0 cockpit, 0 watch", agents labelled with their working directory.
- The chip drawn as a dot; the notification saying only "An agent is asking" and the first line of the request.
- The cockpit cutting its zero states mid-word and showing one ask of three (fixed in the verification as W2-25 and W2-14; keep them fixed).
Look at the screenshots yourself before you start: reports/app-*.png (app-session.png shows the overlap), and read "What the owner saw" in progress/wave-2-verification.md.

FIRST, ask the owner, in one message, with your recommendation for each, and record the answers with their date in progress/wave-2u.md:
1. Visual direction: keep the current palette and components and fix layout, structure and words (recommended: the experience spec's "not in scope" says a new component library is not needed, and the defects are arrangement and words), or a visual refresh too.
2. The words: draft the glossary first (surface, adapter, session, broker, grant, share, pair, Record/Say/Do, holder, "unattributed") with the word a person would see for each, and ask which renames they want. Do not rename without their answer.
3. People for CA-X08: the owner and at least three others, and when. If no one else is available, say so and run the owner's round alone; record it as a gap.
4. The carried decisions listed under CARRIED below.

Read, in this order, and treat them as the source of truth:
- docs/spec/experience/README.md (the four properties, AX-01–AX-18, CX-01–CX-05, EX-01–EX-08, EX-N1–EX-N3) and walkthrough.md
- docs/spec/computer-control/progress/wave-2.md and wave-2-verification.md
- docs/spec/computer-control/design.md §7.1 (the request), §8 (stop, being seen), §16 (the views, zero states, first use) and §19
- docs/spec/computer-control/tasks.md, wave 2U: CA-X01 to CA-X08
- evals/self/yam-on-yam/app-walk.mjs and ux-review.mjs (what is measured today)
- CONTRIBUTING.md

Branching: create branch computer-control-wave-2u from computer-experiment. Commit after each task with "CA-X<nn>: <what changed>", in the house style: a subject that says what changed, a body a reviewer can read instead of the diff.

WAVE 2U SCOPE, in order:
  CA-X01  Measure what a person sees: the geometry and words passes, in the gate, shown failing on today's app first.
  CA-X02  Shapes that cannot overlap: layout pieces in @svatah/yam-ui, every screen moved onto them.
  CA-X03  Session, task first.
  CA-X04  Access, the request, the chip, the tray and the notification, in a person's words — the app and the cockpit.
  CA-X05  Errors: what happened, and what to do.
  CA-X06  One word for one thing: the glossary, as the owner decides.
  CA-X07  The contact sheet, looked at and signed off.
  CA-X08  Tried by people, twice.

DECISIONS ALREADY MADE:
- D1–D8 and D11 are recorded in design §19 (D6: attended-only computer control by default, unattended a person's explicit bounded choice; D8: screenshots kept for none by default, a person may keep them up to 30 days). D9 and D10 are later waves'.
- The broker decides; the app and the cockpit display and ask. Every action keeps its command (REQ-ADE-10); the CLI, the palette and both renderers' key tables move together.
- A request never takes focus, never defaults to Allow, ignores clicks for 750 ms after it appears, and while an agent may drive Yam its answers are inert and point to a terminal. Redesigning the panel keeps every one of these.
- What a person approves is what they read (design §7.1): every ask is shown whole, in every renderer, at every size.
- Nothing is published. No push, no npm publish, no tag, no release dispatch.

WHAT EACH TASK HAS TO ANSWER:
- CA-X01: which screens and states the fixtures produce (list them), and how the geometry pass reaches each on the packaged app (CDP against a throwaway profile, as shell.spec.ts does). Overlap is between the boxes of interactive elements and of text; clipping is a text box narrower than its content where the overflow is hidden, with the allowed exception of a value whose whole is a hover or a focus away. Run every rule on the app as wave 2 left it and on yours (EX-N3), and show each rule failing on a deliberately broken fixture.
- CA-X02: the pieces, their props, and which screens use them. No screen may position a control absolutely against a sibling.
- CA-X03: the connect form's words and order; what "Advanced" holds; how the open-sessions list names a session; what a session whose browser did not start shows.
- CA-X04: the request panel's text for a single ask, many asks, a long ask, a paired and an unpaired agent, and an agent whose name looks like another's; the chip's five states in words; what the Access screen shows by default and what it keeps under a disclosure; the cockpit's frames at 80×24 for each.
- CA-X05: the catalogue (failure → sentence → action), and the e2e case that injects each.
- CA-X06: the glossary as the owner answered, and the check.
- CA-X07: the sheet's path, its count of images, and the owner's sign-off with its date.
- CA-X08: who took part (no names, just roles), the tasks, each person's result and time, the findings and what was done about each, and the second round against the first.

CARRIED FROM WAVE 2'S VERIFICATION (progress/wave-2-verification.md). Ask the owner about the decisions; the rest belong to this wave's tasks:
- W2-15 (med, decision): a request raised on a broker other than the app's reaches neither the app's panel nor the cockpit; only `yam access watch` follows every broker. Recommend: both follow every broker on the account, as watch does, and answer through the broker that asked.
- W2-16 (low-med, decision): design §7.4's "ten new requests a minute across all agents" lets one agent's requests crowd out another's. Recommend: keep ten a minute overall and cap any one configuration at four of them.
- W2-17 (med, decision; W1B-26's remainder): the writer budget is per configuration, and an unpaired client's configuration is the name it gives itself, so rotating names gets fresh budgets; and every unattributed caller shares one budget, so an agent that drops its attribution can spend it and the person's own scripts are refused. Recommend: charge an unpaired server's writes to its process as well, and give scripts started from a person's terminal a budget of their own.
- W2-35 (low, decision): the time-boxed grant that names Yam for scripts (W1B-17) refuses only "always"; `--until 3650d` is taken. Recommend: no grant naming Yam to anything but a paired agent lasts longer than an hour.
- W2-38 (low-med, decision): `yam cli` is the default holder of both the person's terminal and every script (D4), so a script can act on a target the person's terminal holds. Recommend: a person's terminal holds under a name of its own ("You (terminal)", which W2-32 already keeps from scripts).
- To this wave's tasks: W2-33 (Session's address field under the Adapter menu) → CA-X02/X03; W2-36 (the notification says only "An agent is asking" and was never shown on this Mac — ask macOS for permission to notify, and say on Access when it is off) → CA-X04; W2-40, W2-41, W2-43 (the cockpit's overlay re-aimed by `^o`, its panes cut to a border at 80×24, the status line cutting the size) and W2-47 (the model's per-agent counts by label) → CA-X04; W2-04 (the app's screenshots, never regenerated on an unlocked display) → CA-X07.
- W2-52 (test): one e2e run in eight lost the just-allowed receipt in "a person revokes what they just allowed"; not reproduced. If CA-X01's checks or the redesign touch the panel, run the suite five times and say whether it recurs.
- Still open from wave 2's own record: W2-01 (the doctor and the Access screen read Accessibility differently), W2-02 (documented), W2-03 (asking macOS for Accessibility from the app goes through osascript, which failed under the app's responsibility), W2-06 (the AX side of `yam eval self` launches the app on the person's profile — and broker), W2-07 (residual). Fix W2-06 here if the harness work makes it cheap; leave the others recorded.
- Not this wave's: W2-39 (Yam's exclusion must cover wave 3's input permissions) goes to wave 3b.

HOW THE WORK IS PROVED:
- EX-N1: every requirement is checked by driving the packaged app and the cockpit, not by reading source. EX-N3: every rule is run on the app as wave 2 left it, and a rule that cannot tell the two apart is marked so, not counted.
- A screen is tested by what a person sees and can press: geometry, words, the e2e, the goldens, the contact sheet — and people.
- Every regenerated artefact (screenshots, goldens, screen fixtures, the app client) from the code as committed, last, in the same commit as the code.
- The Linux leg before you finish (Docker from a clean clone, `COPYFILE_DISABLE=1 tar --no-mac-metadata`): the geometry pass must hold under Xvfb's fonts too, or say why not.
- Measurements say where they ran: machine, load, cold or warm.

WORKING RULES:
1. Follow each task's Done literally. If something cannot be done, say so in the record rather than ticking it.
2. Record deviations in docs/spec/computer-control/progress/wave-2u.md with the section reference and the reason.
3. The import boundaries in eslint.config.js stand. The renderer never holds the person's secret.
4. User-facing strings carry no internal vocabulary (EX-04, REQ-CLI-9) and no repository path (SF-20) — template literals included.
5. Never use the owner's real broker state, policy, developer setting, profile or registry. Every app a harness starts gets throwawayProfile() from scripts/lib/app-profile.mjs, whose `env`/`openEnv` give it a broker state and a stop registry of its own (W2-10); `open` passes the app none of your environment; the MCP SDK's stdio transport passes the server none of Yam's variables (W2-18); never `pkill` brokers or services machine-wide. Before and after anything that drives the packaged app, list ~/Library/Application Support/Yam (and md5 its audit if one exists) and show they are unchanged.
6. Ask the owner before anything irreversible or outward-facing, and before driving the packaged app on this Mac's screen; check the display is unlocked first.

EVIDENCE YOU MUST LEAVE:
- docs/spec/computer-control/progress/wave-2u.md: per task, status, the exact commands for each Done item, what they showed, how "shown failing" was done, deviations, known gaps, and the owner's answers with dates.
- Everything runnable from a clean checkout with: pnpm install --frozen-lockfile && pnpm browsers && pnpm -r build && pnpm -r typecheck && pnpm -r test && pnpm lint, with no credential; the tree clean afterwards; pnpm docs:check clean; the Linux leg's result.

When finished, print a table of the wave 2U tasks with status and commit hash, then stop.
```

### Wave 2U verification contract

In a clean worktree of `computer-control-wave-2u`, after a fast-forward of `computer-experiment` to it:

1. Run the gate with no credential, cold, then again with a packaged build of the head present so `shell.spec.ts` runs. Confirm the tree is clean and `pnpm docs:check` passes. Count skipped tests per package with the reason for each. Run the Linux leg and compare.
2. Re-verify every fix wave 2's verification made (W2-05, W2-09 to W2-51 in its record), the way the 2026-10-10 re-checks did: revert each fix's source, show its tests failing, restore, and try one variant its tests do not cover. That session found, fixed and checked them itself; nobody else has.
3. CA-X01: run the geometry and words passes yourself on `computer-experiment` as wave 2 left it (the pre-2U head) and on the merged head. They fail on the first, naming Session's address field and the Access screen's ids, paths and timestamps, and pass on the second. Break one fixture per rule and see the rule fail. Resize the window to 1100×760 and to the app's minimum and record what the passes say there.
4. Look at the contact sheet yourself, every image, and list anything a person would find wrong that the passes did not catch. Each is a finding.
5. Session: connect a page, an application and an API from the connect form without opening *Advanced*; a browser that cannot start is said in words with an action, and no session shows *ready* without one.
6. The request: raise from MCP agents a single ask, five asks, an ask longer than the window, one from a paired agent and one from an unpaired client using the paired agent's name, and one from a name made of lookalike letters. In the app and in the cockpit at 80×24, every ask is shown whole, the unpaired client is marked, *always* is offered only to the paired agent, and the 750 ms guard, the inert rule and "no focus taken" still hold (the e2e cases from CA-U03 pass unchanged or strengthened).
7. Errors: inject each failure in CA-X05's catalogue and confirm the sentence, the action, and no raw text.
8. Words: put back one retired term and one internal identifier in a rendered string; the checks fail.
9. People: read CA-X08's record; confirm two rounds, the numbers, and that each failure became a task or a fix.
10. The owner's answers on the glossary, the visual direction, the people and W2-15, W2-16, W2-17, W2-35 and W2-38 are recorded with their dates, and each is done or filed where the answer said.
11. Try to break it: a person misled by what is drawn — a request whose scope is hidden by width, wrapping, a disclosure, a lookalike name or a theme; a control drawn over another so a click lands on the wrong one; a zero state that hides that something failed; and the 200% zoom, keyboard-only and screen-reader paths through the first-use tasks.
