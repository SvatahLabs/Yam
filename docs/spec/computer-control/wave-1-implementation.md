# Computer control and access — wave 1 implementation prompt

Paste the block below into a new Claude Code session opened at the repository root, on `computer-experiment` (or a branch the owner names) with this specification merged. It is wave 1 of [tasks.md](tasks.md) — **CA-F01 to CA-F10** — and it moves no pointer: it puts one decision point in the broker, binds principals to connections, and makes ask, stop and audit work from the command line, so that waves 2 and 3 have something to show and something to refuse with.

Read the [review](review.md) before starting. Its findings are folded into the requirements and the design, and two of them change what this wave must prove: refusals must be byte-identical across transports, and every escalation path that exists before wave 3 needs a test that is shown failing without its guard.

---

## Prompt

```
You are implementing wave 1 of Yam's computer-control and access specification. Nothing of it exists yet.

What exists: a catalogue of fourteen surface operations (packages/contract) that generates the CLI, the MCP tools and the service routes; one broker per user (packages/surface-control) that owns sessions, holds, leases, references, redaction and per-session events, reached over loopback with one bearer token from broker.json; an MCP server (packages/mcp) whose launch policy — --allow-program, --allow-app, --allow-file-urls, --allow-upload — is checked inside the MCP server and nowhere else; holder names that clients pass as strings; a desktop app and a cockpit drawn from one screen model (packages/screens).

What does not exist: a decision point in the broker; principals bound to connections; a capability catalogue; persistent grants; asking; stopping; an audit that outlives the broker.

Read, in this order, and treat them as the source of truth:
- docs/spec/computer-control/README.md
- docs/spec/computer-control/assessment.md — especially "Access control today" and "Defects found on the way"
- docs/spec/computer-control/requirements.md — PA-01 to PA-08, PA-11, PA-13 to PA-15, PA-17, PA-20 are this wave's
- docs/spec/computer-control/design.md — sections 1 to 9, 14.1 and 17
- docs/spec/computer-control/tasks.md — CA-F01 to CA-F10
- docs/spec/computer-control/review.md
- docs/spec/surface-first/design.md and requirements.md — SF-03, SF-07, SF-13, SF-14, SF-15
- CONTRIBUTING.md

Branching: create branch computer-control-wave-1 from the branch this specification is on. Commit after each task with "CA-F<nn>: <task title>", in the house style: a subject that says what changed, a body a reviewer can read instead of the diff.

WAVE 1 SCOPE, in order:

  CA-F10  Close the holes the assessment found (no dependencies; do it first, it is small and it bites).
  CA-F01  Amend the main documents.
  CA-F02  Capabilities, principals, grants and the access operations, in the contract.
  CA-F03  Bind principals to connections.
  CA-F04  The decision point, and today's policy behind it.
  CA-F05  Sessions belong to whoever opened them.
  CA-F06  Ask.
  CA-F07  Stop.
  CA-F08  The audit.
  CA-F09  Access everywhere, live: the CLI, the service, the SDK, the event stream.

DECISIONS ALREADY MADE (do not re-open):

- The broker decides. The MCP server may call the same function earlier for a faster answer; it is never the only place a rule is checked.
- Today's refusals are kept byte for byte. The refusal corpus is the oracle: same code, same message, through every transport.
- A principal is a connection. An agent connection's holder argument is ignored and force is refused. An MCP server is always an agent.
- A person is never refused by policy, and is still recorded.
- Policy is the person's file: owner-only, versioned, atomic, refused when wider than the owner. No MCP tool writes it.
- Consent never comes through the agent's channel. No form elicitation counts as approval.
- ask falls back to deny when no person can be asked, with today's message plus one sentence on how to approve.
- Defaults keep today's behaviour for existing capabilities. web.script (evaluate) asks — a deliberate tightening, listed in the changelog.
- Sessions belong to whoever opened them — a deliberate tightening, listed in the changelog.
- Nothing is published. No push without the owner's word, no npm publish, no tag, no release dispatch.

WHAT EACH TASK HAS TO ANSWER:

- CA-F10 — four regression tests, each shown failing at e5cd7c2 before the fix: constant-time token comparison in the broker, the MCP transport and the service; the broker's screenshot route ignoring a caller's path; the service refusing a foreign Origin and Host as the MCP transport does. List every token that still travels in process arguments and why.
- CA-F02 — the capability table is data with a sentence per row that every view will render; every operation names its capabilities; a repository check fails when a mutating or cross-principal operation names none, and is shown to bite. Add contract, surface-control and mcp to the import-boundary list.
- CA-F03 — the handshake, pid verification where the platform allows (unverified is a state, not a failure), attribution by YAM_PRINCIPAL and by ancestry. The PA-02 acceptance case, run for real: start an agent's bash through the process surface and run `yam surface control --take --force --holder "Yam desktop"` inside it.
- CA-F04 — the evaluator as a pure function with at least forty table cases covering every ordering rule; the refusal corpus through MCP, the attributed CLI and a raw /op with an agent identity, identical results; launch grants forwarded at the handshake.
- CA-F05 — ownership, sharing, session.observe, and session and hold limits driven past with an injected clock.
- CA-F06 — the request queue, watchers, the bounded wait with MCP progress, the refusal with the request id, deduplication and the per-principal limits. With no watcher, an immediate refusal and a request still answerable from a terminal.
- CA-F07 — stop and resume, persisted; ACCESS_STOPPED with exit 24 (confirm no flow exit code uses 24 first); measured from trigger to the next refused call, ten times.
- CA-F08 — the hash chain, retention, verify and export; three tamper tests; a synthetic secret absent from every log, event and trajectory.
- CA-F09 — every yam access command with --json; routes, OpenAPI, the three generated clients; the broker's event stream reaching an SSE subscriber of the service with no polling.

HOW THE WORK IS PROVED. The surface-first waves found the same two failures over and over: a claim about the code rather than the product, and an artefact trusted after the code beneath it moved.

- Every negative case is shown failing without its guard before it is shown passing with it. Say how, in the progress record.
- Regenerate every generated artefact (clients, OpenAPI, reference docs) from the code as committed, last, in the same commit as the code.
- A refusal is tested by what reached the target, not by what the refusal said.
- Measurements say where they ran: machine, load, cold or warm.

WORKING RULES:

1. Follow each task's Done literally. A task is complete when every Done item is demonstrated by something a verifier can re-run.
2. Record deviations in docs/spec/computer-control/progress/wave-1.md with the section reference and the reason. If something cannot be done, say so there rather than ticking it.
3. The import boundaries in eslint.config.js stand, extended as CA-F02 says.
4. User-facing strings contain no internal vocabulary (REQ-CLI-9) and no repository path (SF-20).
5. Ask the owner before anything irreversible or outward-facing.

EVIDENCE YOU MUST LEAVE:

- docs/spec/computer-control/progress/wave-1.md: per task, status, the exact commands demonstrating each Done item, observed results, deviations, known gaps.
- The refusal corpus results through all three paths.
- The stop timings and the audit tamper tests, with their environment.
- Everything runnable from a clean checkout with: pnpm install --frozen-lockfile && pnpm browsers && pnpm -r build && pnpm -r typecheck && pnpm -r test && pnpm lint, with no credential; the tree clean afterwards; pnpm docs:check clean.

When finished, print a table of the wave 1 tasks with status and commit hash, then stop.
```

---

## Verification contract (used by the verifying session)

In a clean worktree of `computer-control-wave-1`:

1. Run the gate with no credential. Confirm the tree is clean and `pnpm docs:check` passes.
2. Run the refusal corpus through MCP, through `yam surface` started inside a process-surface `bash` that an MCP agent opened, and through a raw `POST /op` carrying an agent identity. The three result sets are identical.
3. From an agent-launched `bash`, try every escalation the wave claims to close: `--holder "Yam desktop" --force`, `yam access grant`, `yam access approve`, `yam access resume`, writing `policy.json` through any route. Each is refused as the agent. Then read the policy file directly with a shell and note it in the report: that residual is the design's own (§3.3), not a failure of the wave.
4. Make `policy.json` group-readable and restart the broker. It refuses the file and falls back to defaults, and the Access status says so.
5. Raise a request with no watcher, approve it from a second terminal, and confirm the agent's next identical call proceeds and the one after a `deny always` is refused without a new request.
6. Stop during a sequence of agent `act` calls ten times; every next call is refused `ACCESS_STOPPED` within budget; restart the broker and confirm it is still stopped; resume from a person's terminal only.
7. Edit, delete and reorder one line each in a copy of the audit; `yam access log --verify` names all three.
8. A second MCP agent cannot act on, read or capture the first agent's session until a person shares it.
9. Confirm the changelog lists every tightening with its reason, and that the main requirements' change log records Draft 2.31.
