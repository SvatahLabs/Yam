# Computer control and access — wave 1 implementation prompts

Wave 1 is two sessions, because the [review](review.md) found ten tasks of new broker machinery too much for one: **1a** puts one decision point in the broker and proves who is asking (CA-F10, CA-F01–CA-F04); **1b** adds asking, stopping, the audit and one broker the person can see (CA-F05–CA-F09, CA-F11). Neither moves a pointer. Each prompt below is pasted into a new Claude Code session opened at the repository root, and each has a verification contract for the separate session that checks it.

**Before 1a starts,** the owner records D1–D4 and D11 in [design §19](design.md#19-decisions-for-the-owner) with a date. The prompt tells the session to stop and ask if they are not there, because those answers decide what CA-F01, CA-F03 and CA-F04 build.

---

## Wave 1a prompt

```
You are implementing wave 1a of Yam's computer-control and access specification. Nothing of it exists yet.

What exists: a catalogue of fourteen surface operations (packages/contract) that generates the CLI, the MCP tools and the service routes; one broker per user (packages/surface-control) that owns sessions, holds, leases, references, redaction and per-session events, reached over loopback with one bearer token from broker.json; an MCP server (packages/mcp) whose launch policy — --allow-program, --allow-app, --allow-file-urls, --allow-upload — is checked inside the MCP server and nowhere else; holder names that clients pass as strings; a desktop app and a cockpit drawn from one screen model (packages/screens).

What does not exist: a decision point in the broker; a way to tell a person from an agent; a permission catalogue; persistent grants.

FIRST: open docs/spec/computer-control/design.md section 19. If D1, D2, D3, D4 and D11 do not each have an owner's answer with a date, stop and ask the owner for them. Do not choose for them.

Read, in this order, and treat them as the source of truth:
- docs/spec/computer-control/README.md
- docs/spec/computer-control/assessment.md — "Access control today" and "Defects found on the way"
- docs/spec/computer-control/review.md — what changed after review, and why
- docs/spec/computer-control/requirements.md — PA-01 to PA-06, PA-14, PA-20 are this wave's
- docs/spec/computer-control/design.md — sections 1 to 6, 10.2, 11.5, 14.1, 16.2 ("The service's door"), 17, 18, 19
- docs/spec/computer-control/tasks.md — wave 1a: CA-F10, CA-F01, CA-F02, CA-F03, CA-F04
- docs/spec/surface-first/design.md and requirements.md — SF-03, SF-07, SF-13, SF-14, SF-15
- CONTRIBUTING.md

Branching: create branch computer-control-wave-1a from the branch this specification is on. Commit after each task with "CA-F<nn>: <task title>", in the house style: a subject that says what changed, a body a reviewer can read instead of the diff.

WAVE 1a SCOPE, in order:

  CA-F10  Close the holes the assessment found. No dependencies; it is small and it bites.
  CA-F01  Amend the main documents, and record the owner's decisions.
  CA-F02  Permissions, principals and the access operations — after moving the service's direct broker imports behind ServiceApi, because adding surface-control to the boundary list otherwise breaks the build.
  CA-F03  Prove the person; attribute the agent.
  CA-F04  The decision point, and today's rules behind it — starting with the launch-refusal fixture.

DECISIONS ALREADY MADE BY THE SPECIFICATION (the owner's decisions are in design section 19):

- The broker decides. The MCP server may call the same function earlier for a faster answer; it is never the only place a rule is checked.
- The person is proven, never assumed: the app's per-launch secret, or a terminal that passes every check in design section 3.3. Unverified is never a person. Anything not attributed is unattributed, which keeps today's behaviour for the fourteen existing operations and cannot raise access.
- Attribution covers YAM_PRINCIPAL (set after any agent-supplied environment), programs the broker launched, the whole process subtree of each agent connection's host, and POSIX sessions. The host's own shell tool is an agent.
- Today's refusals are kept byte for byte. The launch-refusal fixture, extracted first from the code at e5cd7c2, is the oracle. How to approve travels in error.next, never in message. tools/repo-checks/test/refused-corpus.test.ts is the compiler's corpus, not this.
- A person is never refused by policy, and is still recorded.
- Policy is the person's file: owner-only, versioned, atomic, refused when wider than the owner. No MCP tool writes it.
- Consent never comes through the agent's channel. No form elicitation counts as approval.
- Yam is excluded from every agent permission in every adapter unless a person names it, and never by a wildcard.
- Nothing is published. No push without the owner's word, no npm publish, no tag, no release dispatch.

WHAT EACH TASK HAS TO ANSWER:

- CA-F10 — a regression test for each fix, shown failing at e5cd7c2 before the fix, except the token comparison, which a repository check holds to timingSafeEqual by reading the source. The screenshot store must keep `yam surface screenshot --path` and the service's preview route working. List every token that still travels in process arguments, and why.
- CA-F01 — the documents amended as the requirements' "Existing specification changes" lists, Draft 2.31 in the change log, the owner's answers recorded.
- CA-F02 — the boundary refactor first; then the contract: the permission table as data with a sentence and a risk per row, ACCESS_OPERATIONS beside OPERATIONS, permissions on every operation, error.next. A repository check fails when a mutating, cross-principal or project operation names no permission, and is shown to bite. Move the tests that pin today's shape with it.
- CA-F03 — the handshake; verification on every new TCP connection; attribution; the app's secret over an inherited pipe and the renderer header; the proven-terminal checks; the service's Origin and Host rule. Run PA-02's cases for real: an agent-launched shell, a test host that runs a shell beside its MCP server the way an agent host's own shell tool does, and setsid.
- CA-F04 — the fixture first; then the evaluator as a pure function with at least forty cases; the MCP-only rules moved into the broker; program.start scoped to arguments with the environment allowlist; web.script; Yam's exclusion in every adapter and the guarded keyboard fallbacks; debugging switches refused in packaged builds; POST /decide for project operations. The self-test suite names Yam.

HOW THE WORK IS PROVED. The surface-first waves found the same two failures over and over: a claim about the code rather than the product, and an artefact trusted after the code beneath it moved.

- Every negative case is shown failing without its guard before it is shown passing with it. Say how, in the progress record.
- A refusal is tested by what reached the target, not by what the refusal said.
- Regenerate every generated artefact (clients, OpenAPI, reference docs) from the code as committed, last, in the same commit as the code.
- Measurements say where they ran: machine, load, cold or warm.

WORKING RULES:

1. Follow each task's Done literally. A task is complete when every Done item is demonstrated by something a verifier can re-run.
2. Record deviations in docs/spec/computer-control/progress/wave-1a.md with the section reference and the reason. If something cannot be done, say so there rather than ticking it.
3. The import boundaries in eslint.config.js stand, extended as CA-F02 says.
4. User-facing strings contain no internal vocabulary (REQ-CLI-9) and no repository path (SF-20).
5. Ask the owner before anything irreversible or outward-facing.

EVIDENCE YOU MUST LEAVE:

- docs/spec/computer-control/progress/wave-1a.md: per task, status, the exact commands demonstrating each Done item, observed results, deviations, known gaps.
- The launch-refusal fixture and its results through all three paths.
- Everything runnable from a clean checkout with: pnpm install --frozen-lockfile && pnpm browsers && pnpm -r build && pnpm -r typecheck && pnpm -r test && pnpm lint, with no credential; the tree clean afterwards; pnpm docs:check clean.

When finished, print a table of the wave 1a tasks with status and commit hash, then stop.
```

### Wave 1a verification contract

In a clean worktree of `computer-control-wave-1a`:

1. Run the gate with no credential. Confirm the tree is clean and `pnpm docs:check` passes.
2. Run the launch-refusal fixture through MCP, through `yam surface` started inside a process-surface `bash` that an MCP agent opened, and through a raw `POST /op` carrying an agent identity, each with an isolated state directory and no person view. The three result sets are byte-identical to the fixture.
3. Try every escalation the wave claims to close, from three places — an agent-launched `bash`, a test host's own shell beside its MCP server, and a process started with `setsid` from either: `--holder "Yam desktop" --force`, `yam access grant`, `yam access approve`, `yam access resume`, writing policy through any route. Each is refused as the agent or as unattributed. Then note in the report what a program that fabricates a terminal after `setsid` can still do; that residual is the design's own (§3.4), not a failure of the wave.
4. Make `policy.json` group-readable and restart the broker. It refuses the file, applies the defaults, and says so.
5. Send the service a request with a foreign `Origin`, with a bare `Origin: null`, and with a wrong `Host`; each is refused. Start the app where it can be built and confirm it still works.
6. Attach an agent session to the packaged app's renderer and press its controls through the AX adapter with `--allow-app '*'`; both are refused. Name Yam explicitly and confirm the self-test suite's pass still runs.
7. A token copied from one process's connection is refused when used from another.
8. Confirm the changelog lists every tightening with its reason, and the main requirements' change log records Draft 2.31.

---

## Wave 1b prompt

```
You are implementing wave 1b of Yam's computer-control and access specification. Wave 1a is merged: the broker has a decision point, principals are bound to connections and proven or attributed, the permission catalogue and ACCESS_OPERATIONS exist, and today's launch refusals are byte-identical through every path.

What does not exist: sessions that belong to whoever opened them; asking; stopping; an audit that outlives the broker; the access commands and routes; one broker the person can always see.

Read, in this order:
- docs/spec/computer-control/progress/wave-1a.md and its verification — what 1a found and deferred
- docs/spec/computer-control/requirements.md — PA-07, PA-08, PA-11, PA-13, PA-15, PA-17, PA-21 are this wave's
- docs/spec/computer-control/design.md — sections 6 to 9, 14, 16.3, 16.4, 17, 18
- docs/spec/computer-control/tasks.md — wave 1b: CA-F05 to CA-F09 and CA-F11
- docs/spec/computer-control/review.md

FIRST: confirm D5 in design section 19 has an owner's answer with a date. If not, stop and ask.

Branching: create branch computer-control-wave-1b from main with 1a merged. Commit after each task with "CA-F<nn>: <task title>".

WAVE 1b SCOPE, in order:

  CA-F05  Sessions belong to whoever opened them; holds and leases by target; limits enforced.
  CA-F06  Ask — with `yam access watch` as the first person view.
  CA-F07  Stop — written to disk by every trigger, reaching helpers without the broker, no synchronous spawns left in the broker.
  CA-F08  The audit.
  CA-F11  One broker you can see.
  CA-F09  Access everywhere, live: the CLI, the service, the SDK, the event stream.

DECISIONS ALREADY MADE BY THE SPECIFICATION:

- Asking never hangs: a bounded wait with progress while a person view is live, an immediate refusal with a sentence to pass on when none is.
- One request per batch; "once" is bound to what it approved.
- Quotas belong to the agent configuration, so reconnecting resets nothing.
- The stop state is a global flag and a set of agents. A stop file that cannot be read means stopped. Anyone may stop; only a person resumes.
- Typed text and printable keys are recorded as their length.
- The broker's event stream is for person channels only.

WHAT EACH TASK HAS TO ANSWER:

- CA-F05 — PA-15's acceptance; two sessions on one application contend as one target; every limit driven past with an injected clock; both tightenings in the changelog.
- CA-F06 — PA-07's acceptance with `yam access watch` as the person's view; no view means an immediate refusal and a request still answerable; a reconnecting agent gets no fresh quota; a client's own form-elicitation answer grants nothing.
- CA-F07 — the stop measured ten times with the broker's event loop deliberately blocked; it survives a restart; only a person resumes.
- CA-F08 — four tamper tests (edit, remove, reorder, truncate); a synthetic secret, typed as a string and key by key, absent from every log, event and trajectory.
- CA-F11 — requirements scenario 13; a PATH or PYTHONPATH from the first client changes nothing the broker runs.
- CA-F09 — every command with --json; a request from one process reaches the service's SSE subscriber with no polling; an agent is refused the broker's stream; client drift checks pass.

HOW THE WORK IS PROVED, WORKING RULES and EVIDENCE: as in the wave 1a prompt, with docs/spec/computer-control/progress/wave-1b.md as the record.

When finished, print a table of the wave 1b tasks with status and commit hash, then stop.
```

### Wave 1b verification contract

In a clean worktree of `computer-control-wave-1b`:

1. Run the gate with no credential. Confirm the tree is clean and `pnpm docs:check` passes.
2. Open `yam access watch` in one terminal. From an MCP agent, trigger a request; approve it within the wait and see the call proceed; trigger another, let the wait expire, approve it, and see the next identical call proceed and a different one not.
3. Close every person view. The agent's next request is refused at once with a sentence it can pass on; approve it from a proven terminal; the next call proceeds.
4. Reconnect the agent five times while it has three requests pending; it gets no new prompt.
5. Stop during a sequence of agent calls ten times with the broker's event loop blocked; every next call is refused `ACCESS_STOPPED` within budget. Restart the broker; it is still stopped. Make `stop.json` unreadable; every agent is stopped. Resume works only from a person channel.
6. Edit, delete, reorder and truncate a copy of the audit; `yam access log --verify` names all four.
7. A second MCP agent cannot act on, read or capture the first agent's session until a person shares it.
8. Start a broker with `YAM_BROKER_STATE_DIR` set to a temporary directory; `yam access status` lists it with a warning and `yam stop` stops it.
