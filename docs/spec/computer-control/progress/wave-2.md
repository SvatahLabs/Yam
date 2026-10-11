# Wave 2 — progress record

The evidence the [wave 2 prompt](../wave-2-implementation.md) asks for, in [wave 1b's](wave-1b.md) format: per task, its status and commit, the commands that demonstrate each item, what they showed, how "shown failing" was done, deviations and known gaps. A verifier re-runs the commands; nothing here is a claim without one.

**Owner decisions (asked once, at the start, 2026-10-10).** Each was put with its options in this session; none was chosen silently.

| Question | Answer (2026-10-10) | Where it is done |
|---|---|---|
| W1B-17: how a person names Yam for a script | **A time-boxed grant** to `unattributed` that the suite asks for, and reports `blocked` without | `694806a` |
| W1B-18: may a person take back a share | **Yes, add it** (a route, a command and an action) | `7757b3b` |
| W1B-26: what stops an agent flooding the audit | **A rate limit** on what one writer adds **and a floor** of days size retention never cuts | `72bbee3` |
| W1B-28: a nested `yam mcp` inside an agent's tree | **Shares its parent's configuration** (quotas, approvals, stops) | `9553da1` |
| W1B-31: how `yam eval self` runs off a person channel | **A throwaway profile**, as every other harness | `5bc64cd` |
| Driving the packaged app on this Mac's screen | **Yes, when the display is unlocked** | not reached: the display stayed locked throughout (gaps below) |

**Where it was done.** This Mac: an Apple M3 Ultra (`Mac15,14`, 28 cores, 96 GB), macOS 26.6.2 (25G83), Node 22.23.2 through mise, pnpm 10.30.2. Branch `computer-control-wave-2`, cut from `computer-experiment` at `37d4c36`, local only: nothing was pushed, merged, tagged or published, and `computer-experiment` was not moved. The machine was shared with other sessions throughout — iOS simulators, an Android emulator and a virtual machine among them — and the load average on 28 cores ran from 6 to 36, once 101.9 from those other users (`uptime`); every measurement below names its own. The display was locked for the whole wave, so every e2e run is the packaged app driven headless over CDP, and nothing needing the window server's accessibility tree on screen was run.

**How "shown failing" was done.** Two ways, and each row says which:

- *At the base.* The test run against the commit before the task — the files the task changed replaced by `git show <base>:<path>` — then restored.
- *Mutation.* One guard removed in the source (the hunk named in the row), the guarding test run and seen to fail, the file restored and the test run again.

**Every test broker and stop had a registry of its own** (`--registry`, `YAM_STOP_REGISTRY`), and every app a throwaway profile; the owner's broker state, policy, developer setting and registry were not touched. `developer.json` in the owner's profile was absent before and after.

## Carried findings

### W1B-31 — every harness is refused by D11 — `5bc64cd`

**Status: done, with one gap** (the AX side of `yam eval self`).

| Item | Demonstrated by | Observed |
|---|---|---|
| A throwaway profile with the setting on, never the person's | `scripts/lib/app-profile.mjs` `throwawayProfile()`; `cd tools/repo-checks && npx vitest run test/app-profile.test.ts` | 14 passed. **At `37d4c36`:** 8 fail. Used by `shell.spec.ts`, yam-on-yam's `launch.mjs` (removed in `quit()`), `shoot-app`, `tree-agreement`, `record-desktop-tree`, `desktop-grounding-cases`, and `eval-self.ts`, which seeds the fixtures project. |
| `shell.spec.ts` against a packaged build of the head | `pnpm --filter @svatah/yam-desktop package:test` (28 s); `cd apps/desktop && npx playwright test test/shell.spec.ts` | 44 passed in 23.6 s at load 22–25, headless over CDP (display locked). **At `37d4c36`:** `beforeAll` timed out at 30 s, the app saying `Yam was started with --remote-debugging-port … write {"allowDebugging": true} to /Users/atulsharma/Library/Application Support/Yam/developer.json` — the test build named the person's own profile. By the end of the wave the file has 55 cases, all passing (CA-U07). |
| yam-on-yam's launch | the product package and a launch-and-quit script | `launched: true`, `--user-data-dir=/var/folders/…/yam-on-yam-profile-*`, the profile removed after `quit()`. |
| `yam eval self` off a person channel | the owner's answer: a throwaway profile | The `person` gate and `provenPerson` are gone; the run gets a seeded throwaway profile. |

**Gap.** The AX side of `yam eval self` still launches the app through `evals/self/yam.config.yaml`'s `app.launch`, on the person's profile (with no debugging port, so it is not refused). Not run: the display was locked. Recorded as W2-06.

### W1B-33 — an upload judged where its symlink lies — `cb882ae`

| Item | Demonstrated by | Observed |
|---|---|---|
| An existing path judged by its real path, the scope by its own | `cd packages/surface-control && npx vitest run test/decide.test.ts -t W1B-33` | Passes. **At `5bc64cd`:** 4 fail. `surface-control` 416 passed (load 15–20). |

### W1B-32 — `connect` kept secrets in the audit — `831e502`

| Item | Demonstrated by | Observed |
|---|---|---|
| `connect` takes `secrets` (contract, MCP tool, command line) | `packages/surface-control/test/connect-secrets.test.ts`; `packages/mcp/test/audit.test.ts -t W1B-32`; `packages/cli/test/connect-secret.test.ts` | All pass. The contract case fails at `cb882ae`. Mutation (the tool not passing `secrets`, then the CLI without the `--secret` mapping): both fail with "the audit kept the token". `clients:check` (71 routes, 30 kinds) and `docs:check` current; load 15–18. |

### W1B-18 — a share could not be taken back — `7757b3b`

| Item | Demonstrated by | Observed |
|---|---|---|
| `yam access shares`, `yam access unshare`, `DELETE /access/shares/:session/:agent`, `access.unshare` | `packages/surface-control/test/ownership.test.ts -t W1B-18` | Passes. **At `831e502`:** fails (no list route). Mutation (the sharee's hold not released): fails, `expected sharee (MCP) to be undefined`. The route takes path parameters because the generated clients send no query. |

### W1B-26 — an agent could flood the audit — `72bbee3`

| Item | Demonstrated by | Observed |
|---|---|---|
| A floor of 7 days that size never cuts (`auditFloorDays`) | `packages/surface-control/test/audit.test.ts` floor case | Fails at `7757b3b`; passes. |
| A writer budget: 8 MB an hour, 32 MB a day per writer; every unattributed caller shares one; refused 429 before dispatch; `audit.limited` once per window; stop, status and goodbye exempt; the stop entry no longer copies every stopped agent | `test/audit-limit.test.ts` | 3 pass. **At `7757b3b`:** 3 fail (never refused, twice; the stop entry grew by 824 bytes and more). |
| Recent and `yam access log` say when retention cut a day, and why | `packages/cli/test/access-log-sentence.test.ts` | Passes; mutation fails 2 of 3. `surface-control` 424, `cli` 452 (+2 skipped), `mcp` 113; load 11–17. |

**Residual.** The stop route is exempt, so a caller can still write about 400 bytes a call through it, uncharged (W2-07).

### W1B-28 — a nested server escaped its parent's stop — `9553da1`

| Item | Demonstrated by | Observed |
|---|---|---|
| A nested server's configuration is its parent's | `packages/surface-control/test/access-point.test.ts -t W1B-28` | Passes. **At `72bbee3`:** fails, the configurations differ. Design §3.5. |

### W1B-27 — a stop did not cancel a running `yam_run` — `39ad51a`

| Item | Demonstrated by | Observed |
|---|---|---|
| The MCP server registers as a helper while a run is going, hears `SIGUSR2` and the stop file, aborts the run, and answers `OUTCOME_UNKNOWN` | `packages/mcp/test/run-stop.test.ts` | 2 ms from the stop to the answer. **At the base:** the run finished 7,941 ms after the stop. `mcp` 114; load 12–18. |

**Gap.** `yam_record` and `yam_heal` take no signal (W2-05).

### W1B-17 — the yam-on-yam CLI AX pass refused — `694806a`, `bb3e0cc`

| Item | Demonstrated by | Observed |
|---|---|---|
| `status` shows an unattributed caller the live grants to `unattributed`; the suite reports `blocked` without the grant | `packages/surface-control/test/ownership.test.ts -t W1B-17`; `evals/self/yam-on-yam/drivers.mjs` `namedForScripts()` | Passes: refused before the grant, succeeds with it, refused after 16 minutes and with `*`. At the base the script saw `[]`. Live: `namedForScripts()` false, then (a person's grant in a terminal) true; the temporary broker killed and the registry clean. |
| `bb3e0cc` | `tools/repo-checks/test/yam.test.ts` | The name rule flagged the bundle id spelled with escaped dots in `drivers.mjs`; now a comparison with the three names. Passes. |

**Not run:** the CLI AX pass itself (display locked).

### W1A-11 and W1B-16

Closed by CA-U05 and CA-U07 respectively, below.

## The wave 2 tasks

### CA-U01 — artboards — `27b4b9c`

**Status: done.** Seven artboards labelled "Proposal · TV-20": `Access.html` (1440×1000), `Access-1280.html`, `Access-Chip.html` (the five chip states), `Access-Request.html` (over Session), `Access-Tray.html` (tray menu and the small window), `Access-First-Use.html`, `TUI-Access.html` (80×24 and 120×40). The sidebar macro draws Access first under Settings, with the waiting dot. `pnpm artboards`: 35/35; `tools/repo-checks` boundary and artboards, 25 passed.

### CA-U02 — Access in the shared model — `cb99c19`

**Status: done.**

| Item | Demonstrated by | Observed |
|---|---|---|
| `yam ui --screen access --json` equals the model's load; `you`, views, brokers (canonical or not), shares, holds | `packages/screens/test/access.test.ts`, `packages/cli/test/access-agents.test.ts`, `fixtures/access-person.json` | Pass. Mutation (the inert gate removed): fails. |
| Where agents are listed follows D3 | `clients` moved off Agents; Access lists who is connected | `screens` 188. |
| Action parity, palette parity, the empty-state rule | `tools/repo-checks` action-parity, palette-parity, words, every-feature, screen-ids, boundary, tui-pty, client-drift, access-openapi, action-modes | 121 passed after the GOOD_NEWS sentence ("nothing is waiting for you."). |
| The cockpit pane, jump key `c` | `packages/tui` goldens regenerated (`UPDATE_GOLDEN=1`) | `tui` 256; load 6–13. |

### CA-U03 — the app's Access screen — `09e51fc`

**Status: done, except the screenshot for the AX flows** (display locked).

| Item | Demonstrated by | Observed |
|---|---|---|
| Approve, deny, revoke, stop and resume from Session without navigating; every control named and id'd; Stop in one key | seven `shell.spec.ts` cases, each with an `evals/self/checks.yaml` row | 52/52 in 32 s at load 10–16. Mutations: the 750 ms guard at 0 → `Expected pending, Received approved`; the inert gate off → Allow enabled. |
| Inert while an agent may drive Yam | the case with an agent holding an `app.drive` grant naming Yam | Answers inert, pointing to `yam access approve <id>`. |
| `screen-rule.test.ts`, deterministic fixtures, the app client, the screenshots | `node scripts/record-screen-fixtures.mjs --check`; `pnpm app:shoot:update` | Fixtures kept their timestamps; only the `access` key was added. Screenshots regenerated except `app-flows-ax.png` (AX shot, display locked). |

### CA-U04 — the main process: chord, residency, tray — `52b1960`

**Status: done, with gaps that need a screen.**

| Item | Demonstrated by | Observed |
|---|---|---|
| `security.test.ts`'s bridge assertion unchanged | `cd apps/desktop && pnpm test` | Unchanged; `desktop` 174. |
| The chord against a running agent sequence, ten times | `node scripts/chord-latency.mjs --runs 10` | Refused after 7, 4, 8, 8, 7, 19, 8, 23, 31, 8 ms (load 24–27) against PA-08's 200 ms. In 5 runs one action that had started 2–4 ms after the stop was sent completed. |
| Residency rules (Linux keeps the app while an attended grant exists) | `apps/desktop/test/residency.test.ts` | 8 pass; 2 fail with `09e51fc`'s `index.ts`. |
| Registering the chord, and its failure, on the Access screen | e2e "the Access screen says whether the stop chord is registered (CA-U04)" | Passes. |

**Gaps.** The key's delivery (operating system to `globalShortcut`) is not measured: that needs an unlocked desktop, and is the CI desktop runner's to report. Linux residency is tested as a rule only. The tray and notifications were not seen on a screen.

### CA-U05 — the cockpit, and W1A-11 — `0438313`

**Status: done.** W1A-11 is closed.

| Item | Demonstrated by | Observed |
|---|---|---|
| `force` and an app or agent holder refused to unattributed connections | `packages/cli/test/escape-force.test.ts`; `ownership.test.ts` W1A-11 | Pass. **With `52b1960`'s gate:** `env -u YAM_PRINCIPAL setsid -f yam surface control --take --force …` succeeded, holder `yam cli`. |
| A request raised elsewhere appears with no key pressed | `packages/cli/test/cockpit-request.test.ts` (a pty, an agent in another process) | About 4 s; fails without the person stream. Ink draws only the last frame when the environment looks like CI, so the test sets `CI=false`. |
| Decision keys only on a person channel; `^x`; the chip | `packages/tui/test/access-cockpit.test.tsx` | 5 pass; the person-channel mutation fails. keys-reach 34 (it now follows every input; the app now keeps earlier answers). |
| Goldens regenerated | `UPDATE_GOLDEN=1` in `packages/tui` | `tui` 274; load 33–36. |

**Deviation.** The cockpit opens the broker's stream as a person view itself (`withPersonAccess`, `?view=cockpit`), as the prompt suggested; the service still passes access events only to the app.

### CA-U06 — OS permissions in one place — `a5a7fda`

**Status: done, with gaps that need a screen.**

The broker's `GET /access/os` answers the doctor's own checks as rows, measured in the broker's process — the one that injects (`yam surface broker` hands it `brokerOsHooks()`). `POST /access/os/:permission` asks macOS only when the holder is Yam, and otherwise refuses `PERMISSION_REQUIRED` (`kind: "os"`), naming the holder and `yam access adopt-broker`; with `open: true` it answers the setting's address, and the caller opens it — the service for the app, the command for a terminal, never the renderer, and only a system-settings address. `yam access adopt-broker` is refused while a session is open; otherwise the broker leaves its registries and its descriptor before answering, and closes.

Three things found on the way:

- **The doctor's Accessibility check can prompt.** It scripts System Events, and macOS asks for Automation the first time a program does that. The Access rows are read at every agent event, for the chip, so they use the checks' prompt-free form (`surfaceChecks(adapter, {quiet: true})`): `AXIsProcessTrusted`, and no login-session row.
- **Under the app's responsibility, `osascript`'s bridged `AXIsProcessTrustedWithOptions` ended with no status in 59 ms**, while the same C call from the developer tools' Python answered `False` in 47 ms (measured inside the app's broker). `accessibilityGranted` asks Python first.
- **macOS hands responsibility down only from an application launchd started.** Launched through LaunchServices (`open -n`), the app (pid 24375), its service (24393) and its broker (24395) were all held by "Yam Test". Spawned directly — as `shell.spec.ts` does — the app was its own and its broker was its own Node. In this session every process is its own (Node 22 and 24 alike).

| Item | Demonstrated by | Observed |
|---|---|---|
| The doctor and Access agree row for row | `cd packages/cli && npx vitest run test/access-os.test.ts` (live; `yam surface doctor --adapter ax --json` against `yam access os --json` in a terminal) | 3 passed. **Without `brokerOsHooks()`** (the base's empty rows): the agreement case fails. |
| The holder differs: a terminal's broker against the app's | `node scripts/os-holder.mjs` (load 13.4) | App's broker, launched through LaunchServices: Accessibility *denied*, Screen Recording *denied*, held by **Yam Test (Yam)**, may ask. Terminal's broker: both *granted*, held by **node (not Yam)**, may not ask. Exit 0. Nothing asked of macOS. |
| The screen says what macOS says of the broker | e2e "the OS permissions are measured where the app's broker runs (CA-U06)" | Passes: the row's holder equals `responsibleProgram({pid: broker})`. |
| Request only for Yam, with the once-only warning | `packages/surface-control/test/os-permissions.test.ts`; `packages/screens/test/access.test.ts` | 7 and 8 pass. Mutation (the `holder.isYam` condition removed): 2 fail, "the broker asked macOS on the terminal's behalf". The confirmation says macOS asks once. |
| Open setting by the service, not the renderer | `packages/cli/test/open-setting.test.ts` | 3 pass. Mutations (no scheme check; no service branch): 2 fail. |
| `yam access adopt-broker` exists | `access-os.test.ts` "adopt-broker sends the broker away…" | The broker and its descriptor are gone; refused with a session open (unit). |
| The cockpit shows the rows | `packages/tui/test/access-cockpit.test.tsx` | 6 pass; mutation (rows removed) fails. |
| Cost | `yam access os` timed (load 15.7) | 1.38 s with the broker's start, 0.60 s after; 4.25–4.90 s each before the prompt-free checks and the 30-second cache, which timed out `tui-pty` and `cockpit-request` under the full suite. |

**Gaps.** No real `--request` was made: it spends macOS's once-per-program prompt on the owner's Yam Test. Request and Open were not pressed on a screen. The terminal refusal of `--request` ran only in the unit test, because both permissions are granted to node here. The doctor and Access can disagree where Accessibility is granted but Automation of System Events is refused (W2-01); `requestAccessibility` still goes through `osascript`, which failed under the app for the preflight (W2-03).

### CA-U07 — pairing, and W1B-16 — `c3fd23c`

**Status: done.** W1B-16 is closed for paired agents.

A paired agent is a record in `policy.json`: an `a_…` id, the name a person gave, the SHA-256 of its credential, the profile, who paired it and when. `POST /access/agents` (`yam access agents --pair <name> [--profile computer]`, or *Pair an agent* in Session's *Connect an agent*) answers the credential once, with a configuration carrying it as `env.YAM_AGENT_KEY`. An MCP server presents it at `hello`: over stdio from its environment (read once and removed), over HTTP from each MCP session's `x-yam-agent-key` header. The principal then carries `agent`, its label is the paired name, and its configuration hash is keyed by the record, not the declared name.

| Item | Demonstrated by | Observed |
|---|---|---|
| PA-16: a paired agent's persistent grant applies after a restart; an unpaired client with the same declared name receives none of it | `cd packages/surface-control && npx vitest run test/pairing.test.ts` | 9 passed. *Always* approved for the paired agent is a policy grant to its `a_` id; after the broker is closed and started again on the same state, a new server process under another host, declaring another name, is allowed; `claude-code` and `Claude Code` without the credential, or with a forged one, are not. |
| *Always* for paired agents only | same | Refused on approval for an unpaired asker, and on `yam access grant --until always` for `unattributed`, `*` and a `cfg_`. Mutation (the base's rule, refusing only `p_`): 3 fail. |
| W1B-16 over HTTP: two sessions of one name told apart | same, "over HTTP…"; `packages/mcp/test/http.test.ts -t pairing` | Deny-always on the paired session follows it through a change of name and does not refuse the unpaired session; timed approvals do not cross either way. Mutation (configuration keyed by the declared name): 2 fail. Over the real HTTP server, the session that sent the header holds as "the reviewer (MCP)", the other as "same-name (MCP)"; mutation (header not read): fails. |
| Stdio | `packages/mcp/test/server.test.ts -t "paired agent over stdio"` | With `YAM_AGENT_KEY` the holder is the paired name; without, the declared one. Mutation (environment not read): fails. |
| A credential that is not recognised pairs nothing | `pairing.test.ts` | Mutation (no credential recognised): 6 fail. |
| A stop naming the record reaches it under any name | `pairing.test.ts` | Passes; mutation (decide without the paired check): fails. |
| Rename and forget | `pairing.test.ts`; `packages/cli/test/access-agents.test.ts` (in a terminal) | Rename relabels every connection; forget removes the record, the credential and its grants, and the credential then pairs nothing. `--pair` prints the configuration. 2 passed. |
| *Connect an agent* pairs | e2e "a person pairs an agent from Session, and its configuration carries the agent's credential (CA-U07)" | Passes: the copied credential introduces a paired principal, and the policy holds only its hash. |
| The credential is never on disk in clear | `pairing.test.ts`, e2e | `policy.json` does not contain it. |

**What an unpaired HTTP client still gets.** Its declared name: two unpaired sessions giving one name are one configuration, and share timed approvals, deny-always and quota (`pairing.test.ts`, "what an unpaired HTTP client still is"). Said in `docs/mcp.md` and `docs/project/security.md`.

**Residual.** The credential is in the agent's configuration file, which any program running as the user can read (design §17, T1).

## Regenerated artefacts

`pnpm clients` and `clients:check`, `node scripts/generate-app-client.mjs`, `pnpm --filter @svatah/yam-service generate` (OpenAPI), `pnpm docs:build` and `docs:check`, `node scripts/record-screen-fixtures.mjs --check`, `UPDATE_GOLDEN=1` in `packages/tui`, and `pnpm artboards` — each regenerated in the commit whose code changed it.

**Not regenerated: the app screenshots after CA-U03.** `pnpm app:shoot:update` on the final code rendered every screen at another window height (1594 against 1656 px, with the display locked), and its AX shot failed with `no-window`; the committed baselines were kept. The Session panel (CA-U07) and the Access OS rows (CA-U06) have changed since (W2-04).

## The gate

From a clean clone of the branch (`git clone --branch computer-control-wave-2`), with no credential in the environment (`CLAUDE_CODE_MESSAGING_TOKEN`, `ANTHROPIC_API_KEY` and `OPENAI_API_KEY` unset): `CI=true pnpm install --frozen-lockfile && pnpm browsers && pnpm -r build && pnpm -r typecheck && pnpm -r test && pnpm lint`, then `git status --short` and `pnpm docs:check`, each exit code captured on its own.

| Head | When (local) and load | Result |
|---|---|---|
| `b2f4722` | 19:00–19:08, load 8–106 (the typecheck and the first test minutes met another session's burst) | Every step exit 0; tree clean (0 lines); `docs:check` 0. |
| **`9f6891f`** | 19:28–19:36, load 7–24 | **Every step exit 0**: 5,828 tests passed, 58 skipped, none failed; tree clean (0 lines); `docs:check` 0. |

What skips: `apps/desktop`'s 55 e2e cases, by design, with the reason "no packaged build" — a clean clone has none. They ran against a packaged build of the code: 55/55 at load 15–18 (CA-U07), headless over CDP. The rest are platform skips (`adapter-ax` 1, `cli` 2).

## The Linux leg

Docker under colima, image `yam-verify-linux-full`, 8 CPUs, the run script of the wave 1b verification (`linux-run.sh`: install, browsers, build, typecheck, `xvfb-run -a pnpm -r --no-bail test`, `git status`), on a clean clone of the head with its `.git`, tarred with `COPYFILE_DISABLE=1 tar --no-mac-metadata --no-xattrs` and put in with `docker cp`.

| Head | Result |
|---|---|
| `b2f4722` | install, browsers, build, typecheck 0; **test 1**: every test passed, and `packages/mcp/test/launch-refusals.test.ts` failed in its `afterAll` — `rmSync` of a scratch directory threw `ENOTEMPTY` on `Default`, a Chromium profile a browser the broker opened was still writing (W2-08). |
| **`9f6891f`** | **install, browsers, build, typecheck, test 0**: 5,816 passed, 70 skipped, none failed; `git status` clean (0 lines). 02:19–02:28 UTC. |

The commit after `9f6891f` changes this document only.

## Known gaps

Everything the display being locked kept from running: the AX journeys, the first-use path (design §16.5) end to end through the app's panel, the CLI AX pass of yam-on-yam, `app-flows-ax.png`, the chord's key delivery, and the tray and notifications on a screen.

## New findings

| Id | Severity | Finding |
|---|---|---|
| W2-01 | low | The Access screen's Accessibility row is `AXIsProcessTrusted`; the doctor's scripts System Events. Where Accessibility is granted and Automation of System Events refused, they disagree. |
| W2-02 | low | macOS hands responsibility down only from an application launchd started. Yam started by its executable's path (a harness, a terminal) runs a broker held by its own Node, not by Yam; only a launch through LaunchServices makes Yam the holder. |
| W2-03 | med | `requestAccessibility` still calls `AXIsProcessTrustedWithOptions` through `osascript`, which failed with no status under the app's responsibility for the preflight. Asking from the app may then answer "unknown" without showing the prompt. Not tried: a real ask spends the prompt. |
| W2-04 | test | App screenshot baselines predate CA-U06 and CA-U07, and `app-flows-ax.png` predates CA-U03: regenerate on an unlocked display. |
| W2-05 | med | `yam_record` and `yam_heal` take no stop signal (W1B-27's fix covers `yam_run`). |
| W2-06 | low | The AX side of `yam eval self` launches the app on the person's profile (`evals/self/yam.config.yaml`). |
| W2-07 | low | The stop route is exempt from the writer budget; a caller can add about 400 bytes a call to the audit through it. |
| W2-08 | test | `launch-refusals.test.ts`' cleanup raced a browser still writing its profile (Linux leg on `b2f4722`). **Fixed in `9f6891f`**: the removal retries. |
