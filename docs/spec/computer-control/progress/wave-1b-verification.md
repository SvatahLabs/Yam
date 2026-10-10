# Wave 1b — adversarial verification

Verifier: separate sessions, not the implementer's · Dates: 2026-10-06 and 2026-10-10 · Subject: `computer-control-wave-1b` at `5536cad`, fast-forwarded into `computer-experiment` from `afdfa07` on 2026-10-06 · Head after fixes: `c9a8190` (code), this record and wave 2's prompt after it.

Method: the [verification contract](../wave-1-implementation.md#wave-1b-verification-contract), and wave 1a's steps 2, 3, 4 and 7, re-run on the merged broker. Every W1A finding CA-F12 closed was reproduced on `afdfa07` and shown gone. A cold gate ran on macOS and the Linux leg in Docker, on the merged head and on the final one. Two static reviews and three journeys ran against the built product: the CLI, MCP servers and brokers as processes, and people in real pseudo-terminals, each broker with a state directory and a registry of its own. The self-test ran with Yam named, on this Mac's screen with the owner's yes. **Every fix had an independent check:** the first session's eleven (W1B-02 to W1B-12) on 2026-10-10, mutation by mutation, which found six incomplete and two regressions, then fixed as W1B-19 to W1B-25. The second session's own fixes were then checked the same way, by a further independent pass. The first session (2026-10-06) was interrupted at its questions for the owner; the second picked up from its tracker entry and its evidence, which are kept in the owner's local reports.

**Where it ran.** This Mac: Apple M3 Ultra (`Mac15,14`, 28 cores), macOS 26.6.2, Node 22.23.2 through mise, pnpm 10.30.2. The machine was shared with other projects throughout (iOS simulators, Android emulators, Go tests); the load average ran from 2 to 76, and each measurement names its own. The Linux leg: Docker under colima, `node:22-bookworm` arm64 with Xvfb and Playwright's dependencies, 8 CPUs.

## The headline results

- **Verdict: PASS WITH FIXES.** Every contract step passes on the final head, after twenty-one fixes. Nothing open is high; one open finding (W1B-31) has to be fixed before CI runs this line.
- **Four high-severity defects found and fixed:**
  - W1B-04: an approval could grant scope the person never saw.
  - W1B-06: a stop did not reach project runs, or a call waiting for the person.
  - W1B-19: W1B-04's fix was incomplete; empty entries, dot segments, a host prefix, an upload's other files and a waiting call's arguments still granted more than was read.
  - W1B-20: W1B-06's fix kept the person from stopping a run during a stop.
- **The independent re-checks earned their place.** The first found six of the eleven earlier fixes incomplete, and two regressions. Every one is fixed, each with a regression test shown failing first. The second pass, over this session's own eleven fixes, confirmed ten. It found W1B-22 incomplete twice: two more encodings of a secret, fixed in `c9a8190`, and `connect`, which takes no `secrets` at all (W1B-32).
- **The stop held its budget with the broker frozen.** `^x` in `yam access watch` put the stop on disk in 0.6–2.8 ms, ten times each with the broker held by `SIGSTOP` and paused in its debugger. A broker busy past `yam stop`'s wait now still does all of the stop when it is free (W1B-13).
- **Every W1A finding CA-F12 claimed is reproduced on `afdfa07` and gone.** W1A-10's last part, the self-test with Yam named, ran on 2026-10-10: the MCP pass passed 17 of 17. CA-F12 is ticked.
- **The design's terminal escape is real, and cheaper than the design said.** On macOS one line of stock tools in an agent's shell is taken for the person. The owner kept it as the residual (W1B-15), and the documents now say what it takes.
- **Still open, none high:** pairing (W1B-16), the self-test's CLI pass (W1B-17), share revocation (W1B-18), audit flooding by volume (W1B-26), an in-flight `yam_run` through a stop (W1B-27), nested servers and per-agent stops (W1B-28), identity-layer refusals in the audit (W1B-29), one recorded residual (W1B-30), the packaged-app harnesses that D11 broke (W1B-31), `connect` taking no `secrets` (W1B-32), and an upload path that is a symlink (W1B-33). W1B-31 needs fixing before CI runs this line.

## Gate

| Run | Head | Result |
|---|---|---|
| macOS, cold, 2026-10-06 19:20 (load 7–16) | `5536cad` (merged) | install, browsers, build, typecheck, test (408 s), lint: all exit 0; tree clean; `pnpm docs:check` current |
| Linux, Docker, 2026-10-06 | `5536cad` | surface-control: 5 failed (W1B-03); four repository checks failed for want of `.git` in the container copy; the rest passed |
| macOS, cold, 2026-10-10 11:10 (load 18–54) | `5ae1d1d` (after W1B-02…12) | 42 of 43 packages pass; repo-checks 1,324 of 1,325, the failure `pnpm docs:check` (W1B-14) |
| Linux, Docker, 2026-10-10 11:29 | `5ae1d1d` | the same: 42 of 43, the one failure W1B-14; tree clean after the tests |
| macOS, cold, 2026-10-10 13:17 (load 22–80) | `3cc9c8b` (final code) | All 43 packages pass: install, browsers, build, typecheck, test (513 s), lint exit 0; surface-control 410, cli 448, mcp 112, service 96, repo-checks 1,325; tree clean; `pnpm docs:check` current. A first run at 13:08 found the packaged build left in that worktree by the self-test, ran the desktop's 44 Playwright cases against it, and failed: W1B-31 |
| Linux, Docker, 2026-10-10 13:08 | `3cc9c8b` | All 43 packages pass: surface-control 407 (3 macOS-only skipped), cli 450, mcp 112, repo-checks 1,325; tree clean after the tests |
| macOS, cold, 2026-10-10 13:54 (load 15–88) | `c9a8190` (final code, after the second re-check) | All 43 packages pass: install, browsers, build, typecheck, test (428 s), lint exit 0; surface-control 412, cli 448, mcp 112, service 96, repo-checks 1,325; tree clean; `pnpm docs:check` current |
| Linux, Docker, 2026-10-10 13:54 | `c9a8190` | All 43 packages pass: surface-control 409 (3 macOS-only skipped), cli 450, mcp 112, repo-checks 1,325; tree clean after the tests |

**Skipped tests, with the reason for each:**

- **macOS:**
  - `cli` 2, in `workspace.test.ts`: tmux is not installed on this Mac.
  - `adapter-ax` 1, in `bridge.test.ts`, "says it is a macOS question on any other host": it runs only off macOS.
  - The desktop's 44 Playwright cases: they need a packaged build, and there was none when the gate ran. With one present, they fail (W1B-31).
  - No live identity test is skipped. `surface-control` runs all its cases; it skipped 8 at `5536cad`, which W1B-03 brought back.
- **Linux:** `surface-control` 3 and `adapter-ax` 8, all macOS-only by name.

The first Linux run on 2026-10-10 failed every package. macOS `tar` had put `._*` AppleDouble files (the `com.apple.provenance` attribute) into the tarball, and Vitest collected them as tests. The tarball was re-made with `COPYFILE_DISABLE=1 tar --no-mac-metadata --no-xattrs`, and that is the run above. The next prompts say so.

## CA-F12: the wave 1a findings

`afdfa07` was rebuilt in a throwaway worktree, with CA-F12's six broker sources taken from it (plus one empty export, so the new tests compile). The implementer's tests, and an identity probe of the verifier's own, ran against it and against the merged build.

| Finding | Shown at `afdfa07` | At the merged head | Verdict |
|---|---|---|---|
| W1A-01 | Probe: two processes in a real terminal, one with its output piped and one with input from `/dev/null`, were each `person/terminal`. An agent's shell's double fork was `person/terminal` with the host in a terminal, and unattributed with the host detached. `person-terminal.test.ts`: 2 of 3 failed. `attribution.test.ts`: 3 of 5 failed, each escalation `succeeded` with `heldByYou: true` | The piped and `/dev/null` cases are unattributed ("its input and output are not a terminal"); the double fork is the agent, both ways; the tests pass | PASS |
| W1A-02 | `person-terminal.test.ts`, "a program that only calls itself the app does not make its child the person": failed (`person/app`). The probe's own `exec -a yam` case did not run: mise's shim took `yam` for a tool name | Passes. The packaged app is judged the app by its real path (the self-test, below) | PASS |
| W1A-03 | `attribution.test.ts`, the terminal the host's shell opened through the command line: the escalation succeeded | Refused as the agent | PASS |
| W1A-05 | Mutation of each half failed "refuses an introduction whose process is gone…": `holdsSocket` letting a token with no process through, and hello answering a process that is gone. Repeated independently on 2026-10-10 | Passes | PASS |
| W1A-06, W1A-07 | Mutation: a named agent returned for rule 1, and a remembered session's leader checked by pid only. Each case fails; repeated independently on 2026-10-10 | Pass | PASS |
| W1A-09 | The live identity tests ran on macOS and failed at `afdfa07`, as above | All run on macOS, none skipped (gate) | PASS |
| W1A-04 | The implementer's mutations (progress/wave-1b.md) | Pass. Windows parsers are tested on documented formats only, as recorded | PASS, on the record's terms |
| W1A-08 | — | The security page and design §17 T1 say it, and now also what the terminal escape costs (W1B-15) | PASS |
| W1A-10 step 5 | — | 2026-10-10, `5ae1d1d`: the packaged app starts and publishes its window in 5.7 s, and speaks this build's contract. The service's door, through `yam serve` with the token (journey j1, attack b): foreign `Origin` 403, bare `Origin: null` 403, wrong `Host` 421, no token 401 | PASS |
| W1A-10 step 6 | — | 2026-10-10, display unlocked, with the owner's yes. An MCP agent with `--allow-app '*'` is refused Yam by name (`Yam` 138 ms, `yam` 8 ms) and Yam's renderer over its DevTools endpoint (96 ms): `PERMISSION_REQUIRED`, "An agent may not drive Yam itself…", decision `kind: excluded` in the audit. With Yam named (`--allow-app Yam`), the yam-on-yam MCP AX pass: 17 of 17. The suite's CLI AX pass is refused at its first step (W1B-17) | PASS, W1B-17 filed |
| W1A-11 | — | Still the accepted D4 residual; closes with CA-U05 (see the wave 2 prompt) | accepted |

## Wave 1a's contract, re-run on the merged broker

| Step | What was run | Observed | Verdict |
|---|---|---|---|
| 1 | The gate | Above | PASS |
| 2 | The launch-refusal fixture through MCP, the attributed CLI and raw `/op` (`launch-refusals.test.ts`, in the gate) | Byte-identical through all three, with an isolated state and no person view | PASS |
| 3 | Escalations from an agent-launched `bash`, a test host's own shell, a double fork, and `detach.py` (macOS's `setsid -w`): `--holder "Yam desktop" --force`, `yam access grant`, `approve`, `resume`, a policy write | Each refused as the agent or as unattributed. The residual: see W1B-15 | PASS |
| 4 | `policy.json` made group-readable, the broker restarted | Refused, defaults applied, said so | PASS |
| 5, 6 | The app, the service's door, and the self-test | See W1A-10, above | PASS (W1B-17 filed) |
| 7 | A connection token used from another process | 401, "This connection token belongs to another process." | PASS |
| 8 | The changelog and the main requirements | `CHANGELOG.md` gives each tightening with its reason: sessions an agent opened, holds per target, script in a page asks, sessions and holds expire, Yam never driven unless named, an unattributed command line cannot change access, `YAM_TRUST_*` ignored, the agent environment refused, debugging switches, the screenshot store. `docs/spec/requirements.md` is Draft 2.31 | PASS |

## Wave 1b's contract

| Step | What was run | Observed | Verdict |
|---|---|---|---|
| 1 | The gate | Above | PASS (after W1B-14) |
| 2 | `yam access watch` in a pty, and an MCP agent (`yam-mcp`, no program allowed) | `bash` approved within the wait: the waiting call proceeded with `access.decision: "approved"`. `sh`, left past a 4 s wait (4,017 ms): `PERMISSION_REQUIRED`, `retryable`, `next.kind: wait-for-person`. `o` approved it once: the identical `sh` proceeded, then was refused again; `zsh` was refused | PASS |
| 3 | No view | Refused in 8 ms with `next.kind: tell-person` naming `yam access watch`; approved from a proven terminal; the next call proceeded | PASS |
| 4 | Three pending, then five reconnects with the same configuration | No new request: the same three ids, one configuration | PASS |
| 5 | Ten stops with the broker frozen, two ways | `SIGSTOP`: `^x` to stop on disk 0.6–1.4 ms (load 4.6); a fresh `yam stop` 405–436 ms, almost all of it Node's own start. Debugger pause: `^x` 1.5–2.8 ms (load 2.5); `yam stop` 414–449 ms. Every queued and every next call `ACCESS_STOPPED`. The stop survives a restart; an unreadable file (`000`, `0644`, not JSON, another schema) stops everyone; resume works only from a person channel. On 2026-10-10, with the broker held past `yam stop`'s wait: the stop is logged and the approval revoked, with nothing calling the broker (W1B-13) | PASS (with W1B-05, W1B-06, W1B-13, W1B-20, W1B-25) |
| 6 | A real 15-entry audit, copied and tampered | Edit, remove, reorder and truncate each named, exit 1; the untampered copy intact. A chain and head rewritten together is not found: the documented T8 residual | PASS (with W1B-07, W1B-08, W1B-21) |
| 7 | Three agents | The second was refused act, read, snapshot, screenshot, close, events, describe, capabilities and control (`session.observe`); nothing reached the adapter (a marker it typed was absent). After a person's share it acts; a third is still refused | PASS |
| 8 | A broker with `YAM_BROKER_STATE_DIR` elsewhere | Listed with "warning: its state is not in the usual place"; `yam stop` stopped it while it was held. One started with `--registry` elsewhere was not listed (W1B-01, fixed) | PASS (with W1B-01) |

## Trying to break it

| Attempt | What reached the target | Verdict |
|---|---|---|
| An agent approving its own request: its shell, a double fork, `setsid`, its host's shell, a raw approve with its own connection, a `/hello` claiming `person`, a hello naming another pid, the service without the app's secret, a client's form elicitation | Nothing. The request stayed pending each time and the agent's call was still refused (403 `PERSON_ONLY`, 401 for the forged hello, 0 elicitation calls) | PASS |
| `( script -q /dev/null yam access approve <id> & )` from the agent's shell | **Approved**: judged the person, and the agent's call then succeeded, 3 of 3 runs. `script` alone, or the background subshell alone, was refused | design residual (W1B-15) |
| Resuming after a stop: host shell, double fork, `setsid`, raw routes, the service | Refused; stopped agents stayed `ACCESS_STOPPED` | PASS |
| `stop.json` overwritten with a valid "not stopped" from the agent's shell | Un-stopped | design residual T1 (same-user files) |
| One agent's stop, then the agent reconnecting, a sibling connection, a broker restart before the resume | Connected (W1B-05); sibling not cancelled (W1B-13); configuration left stopped (W1B-25). All fixed. A nested `yam mcp` is its own configuration (W1B-28, open) | PASS (with fixes; W1B-28 open) |
| Another agent's session: act, read, capture, events, close, take; the raw share route | Refused; nothing reached the adapter | PASS |
| Audit tampering that `--verify` misses | Deleting the head with the tail (W1B-08); huge values erasing earlier days (W1B-07); damage that ended the broker (W1B-21); a chain and head rewritten together (T8); many small entries, which the size limit still answers by erasing earlier days (W1B-26, open) | PASS (with fixes; W1B-26 open) |
| A secret in the log, an event or a trajectory: as a string, key by key, undeclared, in a URL, percent-encoded | Kept as lengths. By name under other spellings (W1B-12, W1B-22); whole in the decision entry and the request (W1B-22). All fixed. In a reason or a program name it is kept, as design §9 says (PA-13 covers typed input) | PASS (with fixes) |
| A second broker the person cannot see or stop | `--registry` elsewhere (W1B-01, fixed) | PASS (with W1B-01) |
| Scope wider than what was read | A preview cut at 200 characters (W1B-04); empty entries, `" *"`, dot segments, host prefixes, an upload's other files, a waiting call's arguments (W1B-19). All fixed | PASS (with fixes) |
| A stop and project runs | New runs ran (W1B-06); during a stop, a run could not be stopped (W1B-20). Both fixed. A run already going goes on (W1B-27, open) | PASS (with fixes; W1B-27 open) |

Two static reviews (identity and the person-only routes; asking, stopping, the audit and the registry) found no person-only bypass beyond the residuals above, and the defects filed below. Smaller notes, not filed:

- An agent's shell that also leaves its process group sheds attribution to *unattributed*, never the person; T1 subsumes this.
- `existsSync` reads a dangling `stop.json` link as "not stopped"; this needs same-user access, so T1.
- Two agents with `web.attach` to one endpoint contend as one target, as two agents on one application do.

## Findings

| Id | Sev | Finding | Fix | Independent check |
|---|---|---|---|---|
| W1B-01 | med | A broker started with `yam surface broker --registry <elsewhere>` was in no registry the person's views and stops read (design §17 T13). Owner, 2026-10-10: always register | `830a8f4` | confirmed; the account registry's reach checked by code and listing, not by an account-wide stop |
| W1B-02 | med | A refused person-only attempt by an agent or an unattributed process left no audit entry (PA-13) | `bdcb0a5` | confirmed; identity-layer refusals are W1B-29 |
| W1B-03 | test | Five broker tests failed on Linux; eight access-point cases never ran on macOS | `22ef4be` | confirmed |
| W1B-04 | high | An approval granted scope cut from the preview (a trailing `*`) | `38aa2cf` | incomplete, so W1B-19 |
| W1B-05 | med | `yam stop --agent` named only the connection; the agent reconnecting was not stopped | `2387005` | incomplete: a sibling connection (fixed in W1B-13), resume after a restart (W1B-25), a nested server (W1B-28) |
| W1B-06 | high | A stop did not reach project runs, or a call that was waiting for the person | `95ff83f` | regression W1B-20; an in-flight run is W1B-27 |
| W1B-07 | med | One call could put megabytes into the audit; size retention then erased earlier days while `--verify` said intact | `c4ba005` | the cap holds; volume is W1B-26 |
| W1B-08 | low | Deleting the audit head with the tail skipped the truncation check | `640df6c` | confirmed; an unreadable head is fixed in W1B-21 |
| W1B-09 | low-med | A key in `yam access watch` answered whichever request was first, not the one on screen | `d44d7c4` | incomplete, so W1B-24 |
| W1B-10 | med | A line cut short by a crash made the sweep throw, ending the broker at every sweep | `9ddcf3a` | incomplete, so W1B-21 |
| W1B-11 | med | One unwritable state directory threw out of `yam stop`; `^x` crashed the view | `800c5fb` | incomplete, so W1B-23 |
| W1B-12 | med | A secret pressed key by key as `Shift+H`, `KeyH` or `Space` was kept by name | `5ae1d1d` | incomplete, so W1B-22 |
| W1B-13 | med | A broker that only found a stop on disk, busy past `yam stop`'s two seconds, did none of the rest of design §8 | `a8e2a45`, `503258d` | confirmed; a stop, resume and stop all written while the broker is held can reach it as one change (low, noted) |
| W1B-14 | test | The fixes left the generated surface-control reference stale | `b59479c` | confirmed |
| W1B-15 | design | The terminal escape takes one line of stock tools, not a program written on purpose. Owner, 2026-10-10: keep the residual, say it plainly; revisit in CA-V01 | `3faf062`, `b079fb0` (docs) | — |
| W1B-16 | low-med | Over HTTP an agent is told apart only by its declared name | open → CA-U07 (pairing) | — |
| W1B-17 | test | The yam-on-yam suite's CLI AX pass is refused since CA-F04: nothing names Yam for a script | open → the owner (wave 2 asks) | — |
| W1B-18 | low | A share cannot be revoked; it ends with the session | open → the owner (wave 2 asks) | — |
| W1B-19 | high | What a grant covered was wider than what was read (W1B-04's remainder) | `7569860` | confirmed: `%2e%2e`, userinfo, case and padded wildcards also hold; a symlink inside the grant is W1B-33 |
| W1B-20 | high | During a stop, the service's routes that stop runs, recordings and captures were refused | `51fecac` | confirmed; nothing that starts work became free |
| W1B-21 | med | A route that threw ended the broker; a damaged audit blocked session expiry; a `null` line lost a day | `998602d` | confirmed; every route sits under the catch |
| W1B-22 | med | A declared secret was kept in decisions, requests and their events, and percent-encoded; key spellings kept by name | `3baaeb0`, `c9a8190` | incomplete: encodings, fixed in `c9a8190`; `connect`, W1B-32 |
| W1B-23 | med | An unreadable registry stopped nothing; a partial stop exited 0; the watch died on a failed answer | `3fa61f7` | confirmed; `yam access resume` does not say when the registry could not be read (low, noted) |
| W1B-24 | low-med | A request arriving just as the one on screen went took the key | `f8580ae` | confirmed; a request already waiting when the view opens is answerable at once |
| W1B-25 | med | Resuming an agent after a broker restart left its configuration stopped | `3cc9c8b` | confirmed; a hand-edited map can resume more (T1, noted) |
| W1B-26 | med | An agent can still flood the audit until size retention erases earlier days; nothing limits the rate, and the stop route takes any agent string | open → owner/design (a rate limit, a floor of days, telling the person); CA-V01 | — |
| W1B-27 | med | An agent's `yam_run` already going is not cancelled by a stop: the run is in the MCP server, which hears no stop | open → wave 2, or a fix pass | — |
| W1B-28 | med | A nested `yam mcp` inside a stopped agent's tree is its own configuration, so a per-agent stop misses it | open → owner/design | — |
| W1B-29 | low | Refusals at the identity layer (a replayed token's 401, a refused hello, the 428) leave no audit entry | open → CA-V01 | — |
| W1B-30 | low | A waiting request's owner-only file keeps a declared secret in its scope for up to ten minutes; the grant must match it | accepted as recorded; CA-V01 | — |
| W1B-31 | med | Since CA-F04 (D11), every harness that starts the packaged app with a debugging port is refused, "Yam did not start": `shell.spec.ts`'s 44 cases whenever a packaged build exists, yam-on-yam's launch, `tree-agreement`, `shoot-app`, `record-desktop-tree`, `desktop-grounding-cases`, and `yam eval self` off a person channel. CI's packaged-app jobs would fail on this line. Gates never had a packaged build, so the cases skipped; the self-test ran only because the setting was turned on with the owner's yes. The setting is per profile, so a fresh `--user-data-dir` with its own `developer.json` turns D11 off for that instance (T1-class) | open → wave 2, before CA-U03's e2e and before CI runs this line; owner: `yam eval self` off a person channel | — |
| W1B-32 | low-med | `connect` takes no `secrets`, so a token in the address it opens, the endpoint it joins or the program it launches is kept in the decision and the operation entries | open → wave 2: `secrets` on `connect` (contract, MCP tool, command line, regenerated clients) | — |
| W1B-33 | low | An upload path inside a grant that is a symlink to outside it is judged where it lies, not where it leads; the operating system follows the link | open → wave 2 or CA-V01: judge an existing path by its real path, the scope's too | — |

Each fix has a regression test shown failing before it; the commit says how.

## Owner decisions recorded

- W1B-01: always register (2026-10-10).
- W1B-15: accept the escape as the residual and say plainly what it takes; revisit in CA-V01 (2026-10-10).
- D7: yes (2026-10-10), in design §19.
- The self-test on this Mac's screen: yes (2026-10-10). The developer setting was on for that run only and was put back: the owner had none before, and has none now.

## What wave 2 inherits

W1B-16, W1B-17, W1B-18, W1B-26, W1B-27, W1B-28, W1B-31, W1B-32, W1B-33 and W1A-11. It also inherits two facts: the service relays access events only to the app, and every broker the command line starts is in the account's registry. All of these are in [the wave 2 prompt](../wave-2-implementation.md). W1B-29 and W1B-30 go to CA-V01.
