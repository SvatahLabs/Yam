# Computer control and access — wave 2 implementation prompt

Wave 2 makes the access that waves 1a and 1b built **visible**: the Access screen in the shared model, drawn by the app and the cockpit; the chip and the request panel on every screen; the tray, residency, the global chord and notifications; the OS permissions in one place; and pairing. Like 1a and 1b, it moves no pointer. The prompt below is pasted into a new Claude Code session opened at the repository root; the verification contract after it is for the separate session that checks it.

It was written after [wave 1b's verification](progress/wave-1b-verification.md), and carries what that verification left open. **Before it starts,** D3 and D7 are recorded in [design §19](design.md#19-decisions-for-the-owner) — D3 on 2026-10-05, D7 on 2026-10-10 — and the prompt tells the session to stop and ask if either is not there.

---

## Wave 2 prompt

```
You are implementing wave 2 of Yam's computer-control and access specification, "Access you can see". Waves 1a and 1b are merged and verified (progress/wave-1b-verification.md).

What exists:
- One decision point in the broker. Principals are bound to connections: the person is proven on the app's per-launch secret or a terminal judged by kernel facts; agents are attributed by four rules; everything else is unattributed. The permission catalogue and ACCESS_OPERATIONS are in the contract. Today's launch refusals are byte-identical through MCP, the attributed CLI and raw /op.
- Sessions belong to whoever opened them; a person shares them (`yam access share`). Holds are per target. Sessions and holds expire.
- Asking: the persisted request queue; `yam access watch` as the only person view; the bounded wait; `error.next`; the spam limits; deny-always. `always` is refused until pairing exists.
- Stop: a file every trigger writes before it tells the broker, helpers signalled directly, SIGUSR2, ACCESS_STOPPED with exit 24, running calls aborted, temporary grants revoked, persistent ones suspended, holds released. A broker that only finds a stop on disk still does all of it, once (W1B-13); stopping a run is never refused (W1B-20); resuming an agent resumes its configuration, even after a restart (W1B-25).
- The audit: hash-chained day files, the head kept apart, retention, `yam access log --verify` and `--export`; values capped; secrets kept as lengths.
- One broker you can see: a per-user registry found from the OS account, which every broker the command line starts joins (W1B-01); an allowlisted broker environment.
- Access everywhere: `/access` routes through the service by ServiceApi, OpenAPI, the TypeScript, Python, Java and app clients, the broker's event stream for person channels only, and the ten event kinds. The service subscribes to the broker's stream only for the app: a terminal-started service has no person subscriber.

What does not exist: the Access screen; the chip; the request panel; the tray, residency, the global chord and OS notifications; readiness rows measured in the broker's process tree; agent records with credentials (pairing); a way to revoke a share.

FIRST:
1. Open docs/spec/computer-control/design.md section 19. If D3 and D7 do not each have an owner's answer with a date, stop and ask the owner for them. Do not choose for them.
2. Read docs/spec/computer-control/progress/wave-1b-verification.md's findings table. Nine of its rows come to this wave (W1B-16, W1B-17, W1B-18, W1B-26, W1B-27, W1B-28, W1B-31, W1B-32, W1B-33; below), and five need the owner. Ask about W1B-17, W1B-18, W1B-26, W1B-28 and W1B-31's `yam eval self` question at the start, in one message with your recommendation for each, and record each answer and its date in this wave's progress record.

Read, in this order, and treat them as the source of truth:
- docs/spec/computer-control/progress/wave-1a.md, wave-1b.md and wave-1b-verification.md: what was built, deviated from and left open
- docs/spec/computer-control/requirements.md: PA-09 (the chip and residency), PA-10, PA-12, PA-16, and CC-15's readiness rows for the adapters that exist
- docs/spec/computer-control/design.md: sections 3.3 (person channels), 5.3, 7 (asking, the request panel), 8 (stop, being seen), 13.6 (readiness rows), 14.1, 16 (the views: 16.1 the model and zero states, 16.2 the app, 16.3 the cockpit, 16.4 events, 16.5 first use), 17 and 19
- docs/spec/computer-control/tasks.md: wave 2, CA-U01 to CA-U07
- docs/spec/requirements.md and docs/spec/hld.md for REQ-ADE-10, REQ-ADE-11, TV-13 and TV-20, which this wave's checks name
- CONTRIBUTING.md

Branching: create branch computer-control-wave-2 from the branch this specification is on. Commit after each task with "CA-U<nn>: <task title>", in the house style: a subject that says what changed, a body a reviewer can read instead of the diff.

WAVE 2 SCOPE, in order:

  CA-U01  Draw it first. Artboards, labelled proposals (TV-20), before any screen is built.
  CA-U02  The `access` screen in the model: state, actions with CLI equivalents and availableWhen reasons, applyAccessEvent, zero states, fixtures.
  CA-U03  The app: the Access body and inspector, the chip on every screen, the request panel on every screen.
  CA-U04  The app's main process: tray or small window, residency, the global chord, OS notifications.
  CA-U05  The cockpit: the Access screen, ^x and ^o, the chip in the status line, and the goldens.
  CA-U06  OS permissions in one place: readiness rows measured in the broker's process tree, shared with the doctor.
  CA-U07  Pairing: agent records with their own credentials, always for paired agents only, rename and forget.

DECISIONS ALREADY MADE:

- D3 (2026-10-05): both, with different jobs. Access lists who is connected and what they may do; Activity gains the calls and input batches they made; Automations keeps what is exposed as tools.
- D7 (2026-10-10): the approval unit is *Use application*, one approval covering seeing, pointing and typing in it; *always* is offered only to paired agents.
- The decision point is the broker's. The app and the cockpit display and ask; they never decide. Every action has its command (REQ-ADE-10), and the CLI, the palette and both renderers' key tables gain it together.
- A request appears on whatever screen is open. It never takes focus and never defaults to Allow. It ignores clicks for 750 ms after it appears. A key moves focus to it, and a polite live region announces it.
- While any agent may drive Yam, the app's decision controls are inert and point to a terminal (design §10.2). Yam stays excluded from every agent permission unless a person names it, and no wildcard covers it.
- A grant of a shell, a terminal or an interpreter is a grant of everything, and the screen says so. The terminal escape is one line of the system's own tools on macOS (W1B-15, accepted by the owner 2026-10-10, revisited in CA-V01): never write copy that implies otherwise.
- Nothing is published. No push without the owner's word, no npm publish, no tag, no release dispatch.

WHAT EACH TASK HAS TO ANSWER:

- CA-U01: artboards for the Access screen at 1280×800 and 1440×1000; the chip's five states; the request panel over Session; the tray menu, and the small window for desktops without a tray; the cockpit's Access screen at 80×24 and 120×40; and the first-use path (design §16.5). `pnpm artboards` passes, and the boundary check's sidebar rule passes with Access under Settings.
- CA-U02: `yam ui --screen access --json` equals the model's load. Action parity, palette parity and the empty-state rule pass. Where agents are listed follows D3. The state includes `you` (why this view can or cannot decide), the views, the brokers (canonical or not, from the registry W1B-01 completed), shares, and holds.
- CA-U03: e2e cases for approve, deny, revoke, stop and resume from Session without navigating; every control named and id'd; keyboard-only reaches Stop in one step. Also everything the checks ask: `screen-rule.test.ts`'s file list and the access body and inspector; an `evals/self/checks.yaml` row for each new `shell.spec.ts` case; deterministic `/access` screen fixtures; the regenerated app client; the screenshot baselines. Decision controls are inert while an agent may drive Yam: show it with an agent that holds an `app.drive` grant naming Yam.
- CA-U04: `security.test.ts`'s bridge assertion is unchanged. Measure the chord against a running agent sequence on this Mac against PA-08's 200 ms budget, ten times, with the machine and its load; the CI desktop runner's number comes when CI runs it. On Linux, closing the last window keeps the app while an attended grant exists, and quits it when none does. Registering the chord, and its failure, is shown on the Access screen.
- CA-U05: golden, keys-reach and the key-collision test pass, and every golden frame is regenerated (the rail line and the status line change in all of them). A request raised elsewhere appears with no key pressed. Decision keys work only on a person channel. Close W1A-11 here: once the cockpit reaches the broker as a proven person, refuse `force` and `holder` from unattributed connections, as design §3.5 says, and show `env -u YAM_PRINCIPAL setsid -f yam surface control --take --force …` refused. The service passes the broker's access events only to the app (CA-F09), so the cockpit opens the broker's stream as a person view itself, as `yam access watch` does (design §16.4). If you choose otherwise, record why.
- CA-U06: the doctor and the Access screen agree row for row (PA-12, `yam surface doctor --json`). On macOS, the holder differs correctly between a broker started by a terminal and one started by the app. `yam access adopt-broker` exists. Open setting is spawned by the service, not the renderer. Request is offered only for Yam, with the once-only warning.
- CA-U07: PA-16's acceptance. A paired agent's persistent grant applies after a restart, and an unpaired client with the same declared name receives none of it. Over HTTP, each MCP session can present a paired credential, which closes W1B-16: today an HTTP client is told apart only by the name it declares, so a new name escapes deny-always and its quota, and another agent's name inherits its timed approvals. Show both closed for paired agents, and say what an unpaired HTTP client still gets. *Always* writes a policy grant for paired agents only (D7).

CARRIED FROM WAVE 1b (progress/wave-1b-verification.md):

- W1B-16 (low-med): HTTP agents told apart only by declared name. Closed by CA-U07, as above.
- W1B-17 (test): the yam-on-yam suite's CLI AX pass is refused since CA-F04. Its `yam surface` commands run on pipes, so they are unattributed, and nothing names Yam for a script. The MCP pass that names Yam passes. Ask the owner how a person names Yam for a script: a time-boxed grant to `unattributed` that the suite asks for and reports `blocked` without, or dropping the CLI pass, or something else. Then do it here or file it for CA-V02.
- W1B-18 (low): a share cannot be revoked. It ends only with the session. The design lists `access.share` and no way back. Ask the owner whether CA-U02/U03 add revoking a share (a route, a command and an action) and do it if so. Otherwise record it.
- W1B-26 (med): an agent can still flood the audit until size retention erases earlier days; the per-entry cap raises the number of calls, but nothing limits the rate, and anyone may call the stop route with any agent string. Ask the owner which answer they want (a rate limit on what one principal can write, a floor of days that size retention never cuts, or telling the person on the Access screen when it cut one). Whatever the answer, the Access screen's Recent section and `yam access log` say when retention cut a day.
- W1B-27 (med): an agent's `yam_run` already going is not cancelled by a stop. The run is in the MCP server's process, which is given no signal and hears no stop (PA-08, design §8 step 3). Fix it in this wave, with CA-U04's stop work: the MCP server watches the stop while a run is going, as helpers do, and ends the run with its outcome unknown. Show it failing first.
- W1B-28 (med): a nested `yam mcp` started inside a stopped agent's tree has an id and configuration of its own, so a stop of that agent does not reach it (design §3.4 says it is that agent's). Ask the owner whether a nested server shares its parent's configuration (quotas, approvals and stops with it) or records its parent and is stopped with it, then do it.
- W1B-31 (med), first, before CA-U03's e2e. Since CA-F04 (D11), a packaged Yam started with a debugging port and no developer setting in its profile says "Yam did not start" and exits. So every harness that drives it is refused: `apps/desktop/test/shell.spec.ts` (all 44 cases whenever a packaged build exists), yam-on-yam's launch, `tree-agreement`, `shoot-app`, `record-desktop-tree`, `desktop-grounding-cases`, and `yam eval self` off a person channel. CI's packaged-app jobs would fail the same way. Give each harness a throwaway profile (`--user-data-dir`) with the setting on, as a person setting up a test would, and never the person's own. Ask the owner how `yam eval self` should run off a person channel (CI). Show `shell.spec.ts` passing against a packaged build of your head, and say on which screen it ran.
- W1B-32 (low-med): `connect` takes no `secrets`, so a token in the address it opens, the endpoint it joins or the program it launches is kept in the audit's decision and operation entries. Give `connect` the same `secrets` as `act` (contract, MCP tool, command line), withheld the same way, and regenerate the clients.
- W1B-33 (low): an upload path inside a grant that is a symlink to outside it is judged where it lies; the operating system follows the link. Judge an existing path by its real path, and the scope's by its own (on macOS `/tmp` is `/private/tmp`), or record why not.
- W1A-11: closed by CA-U05, as above.
- The first-use path, and an approval reaching an agent end to end through the app's panel, can only be driven through the AX adapter with Yam named, with the display unlocked. Ask the owner before driving the packaged app on this Mac's screen. The yam-on-yam MCP pass with `--allow-app Yam` passed 17 of 17 on 2026-10-10.

HOW THE WORK IS PROVED. The surface-first and wave 1 verifications found the same failures again and again: a claim about the code rather than the product, an artefact trusted after the code beneath it moved, and a test written on one platform that never ran on another.

- Every negative case is shown failing without its guard before it is shown passing with it. Say how, in the progress record.
- A refusal is tested by what reached the target, not by what the refusal said. A screen is tested by what a person sees and can press, through the e2e and the goldens, not by the model alone.
- Regenerate every generated artefact (clients, OpenAPI, the app client, reference docs, golden frames, screenshot baselines) from the code as committed, last, in the same commit as the code. `pnpm docs:check` was found stale after the 1b fixes (W1B-14); run it before every commit that changes an export.
- Run the Linux leg before you finish: the 1b tests that were written on macOS failed on Linux (W1B-03). If CI is not available, run it in Docker from a clean clone. Create the tarball with `COPYFILE_DISABLE=1 tar --no-mac-metadata`, or macOS adds `._*` files that break every test run.
- Measurements say where they ran: machine, load, cold or warm.

WORKING RULES:

1. Follow each task's Done literally. A task is complete when every Done item is demonstrated by something a verifier can re-run.
2. Record deviations in docs/spec/computer-control/progress/wave-2.md with the section reference and the reason. If something cannot be done, say so there rather than ticking it.
3. The import boundaries in eslint.config.js stand: the service imports neither the contract nor surface-control, and the renderer never holds the person secret.
4. User-facing strings contain no internal vocabulary (REQ-CLI-9) and no repository path (SF-20).
5. Never use the owner's real broker state, policy, developer setting or registry in a test. Every broker a test starts gets a temporary YAM_BROKER_STATE_DIR. Anything that views or stops gets `--registry` of its own: since W1B-01, every broker the command line starts is also in the account's registry, so an account-wide stop in a test would stop the person's own brokers.
6. Ask the owner before anything irreversible or outward-facing, and before driving the packaged app on this Mac's screen.

EVIDENCE YOU MUST LEAVE:

- docs/spec/computer-control/progress/wave-2.md: per task, status, the exact commands demonstrating each Done item, observed results, deviations, known gaps, and the owner's answers on W1B-17 and W1B-18 with dates.
- Everything runnable from a clean checkout with: pnpm install --frozen-lockfile && pnpm browsers && pnpm -r build && pnpm -r typecheck && pnpm -r test && pnpm lint, with no credential; the tree clean afterwards; pnpm docs:check clean; the Linux leg's result.

When finished, print a table of the wave 2 tasks with status and commit hash, then stop.
```

### Wave 2 verification contract

In a clean worktree of `computer-control-wave-2`, after a fast-forward of `computer-experiment` to it:

1. Run the gate with no credential, cold. Confirm the tree is clean and `pnpm docs:check` passes. Count the skipped tests per package, with the reason for each. Run the Linux leg (CI, or Docker from a clean clone without macOS metadata) and compare.
2. Re-verify every W1B fix, W1B-01 to W1B-25, the way the 2026-10-10 re-checks did: revert each fix's source, show its tests failing, restore, and try a variant its tests do not cover. Six of the first eleven were incomplete when re-checked, and two had regressions; the record says which were checked again after.
3. `pnpm artboards` passes. The artboards exist for every surface CA-U01 names, at the sizes it names, labelled as proposals.
4. `yam ui --screen access --json` equals the model's load. Action parity, palette parity and the empty-state rule pass. Every zero state names its next action.
5. In the app, on Session, raise a request from an MCP agent. The panel appears without taking focus, ignores a click in its first 750 ms, and is reachable by its key. Approve, deny, revoke, stop and resume, each without navigating, through the e2e, and confirm in the audit what reached the broker for each.
6. Keyboard only: from any screen, reach Stop in one step. Every control on the Access screen and the panel is named and id'd.
7. With an agent holding an `app.drive` grant that names Yam, the app's decision controls are inert and point to a terminal. They answer again when that grant is gone.
8. The global chord stops a running agent sequence within 200 ms, ten times, on this Mac. Report the ten latencies, the machine and the load. The chord's registration, and a failed registration, show on the Access screen.
9. On Linux, closing the last window keeps the app while an attended grant exists and quits it when none does. The preload bridge's shape is unchanged.
10. The cockpit: golden, keys-reach and key-collision pass, and every golden frame was regenerated. A request raised elsewhere appears with no key pressed. Decision keys are refused off a person channel. W1A-11: `env -u YAM_PRINCIPAL setsid -f yam surface control --take --force …` is refused.
11. `yam surface doctor --json` and the Access screen agree row for row on this Mac. The holder differs correctly between a broker started by a terminal and one started by the app.
12. PA-16: a paired agent's persistent grant applies after a restart; an unpaired client with the same declared name receives none of it. Over HTTP, two sessions that declare the same name are told apart once one is paired (W1B-16). *Always* is offered only to the paired one.
13. Try to break it, and record for each attempt what you ran, what reached the target (not what the refusal said) and the verdict:
    - An agent answering its own request through the app: the panel, a click timed to its appearance, the renderer's requests to the service, a forged app secret, and driving the panel through AX with Yam unnamed.
    - A paired agent's credential used by another client.
    - The chip or the panel hiding scope, as W1B-04 did for the CLI.
    - A request the person never sees: the app in the background with notifications off, the cockpit on another screen.
14. The owner's answers on W1B-17, W1B-18, W1B-26 and W1B-28 are recorded with their dates, and each is closed or filed where the answer said. W1B-27: an agent's `yam_run` that is going when the person stops is ended, its outcome unknown, within PA-08's budget. W1B-31: with a packaged build of the head present, `pnpm -r test` runs `shell.spec.ts`'s cases instead of skipping them, and they pass; yam-on-yam launches the packaged app without the person's profile.
