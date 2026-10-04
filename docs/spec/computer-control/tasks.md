# Yam computer control and access — implementation tasks

Status: **not started.** Unchecked tasks are not implemented. Each wave is sized for one implementation session (or a short series of them) and ends with a verification by a separate session against the wave's contract, as surface-first's five waves did. The [wave 1 prompt](wave-1-implementation.md) starts the first; later prompts are written after the previous wave's verification, so they can carry what it found.

The order is deliberate: **nothing that can move the pointer is built before the decision point that would refuse it.** Waves 1 and 2 change no input path; they make today's access control real, central and visible. Wave 3 adds computer control on the one platform CI can drive end to end.

Task ids use `CA-` (control and access) and a letter for the wave's subject: **F** foundation, **U** user interface, **K** computer-control core, **D** desktop platforms, **V** verification and release.

## Wave 1 — One decision point

Requirements in scope: PA-01–PA-08 (cores), PA-11, PA-13–PA-15, PA-17 (session expiry), PA-20. No screen input exists yet; the stop and the audit are built against today's operations and gain input in wave 3.

- [ ] **CA-F01 · P0 · Specification — Amend the main documents.** Requirements: all. Add the HLD ADR and cross-reference ADR-3, ADR-15 and §8's rejected row; amend `SF-07`, `SF-13`, `SF-15`, `SF-16`, Draft 2.28's split, `REQ-ADE-13`, `REQ-NFR-6` and `REQ-AUTO-6` as [requirements](requirements.md#existing-specification-changes) lists; record Draft 2.31 in the change log; link this specification from `docs/spec/requirements.md`'s companion line. **Done:** no active acceptance criterion contradicts this specification, and the change log says what was superseded. Depends: none.
- [ ] **CA-F02 · P0 · Contract — Capabilities, principals, grants and the access operations.** Requirements: PA-03, PA-04, PA-11, PA-20. In `@svatah/yam-contract`: the capability table (§4 of the design) with scope type, default, risk and sentence; the sensitive set and hard-exclusion tables as data; `Principal`, `Grant`, `AccessRequest` schemas; the `access` operation descriptors with `mcp` optional; `ACCESS_STOPPED` and `PERMISSION_REQUIRED.details.kind`; `capabilities` on every existing descriptor; `contract`, `surface-control` and `mcp` added to the import-boundary package list in `eslint.config.js`, so the imports this work adds are checked rather than tolerated. **Done:** a repository check fails when a mutating or cross-principal operation names no capability (shown to bite); the fingerprint changes and the mismatch path reports it; `pnpm clients:check` and the OpenAPI check pass after regeneration. Depends: CA-F01.
- [ ] **CA-F03 · P0 · Broker — Bind principals to connections.** Requirements: PA-02, PA-14. `POST /hello`, connection tokens, pid verification on Linux and macOS (Windows reports `verified: false` until CA-D03), attribution by `YAM_PRINCIPAL` and by ancestry, holder derived from the principal for agents. Migrate every client: both MCP transports, the CLI and the service. The client record finally carries the client's own name, its protocol and what it `holds`, which nothing writes today. **Done:** the PA-02 acceptance case passes; an MCP client named "Yam desktop" is listed as "Yam desktop (MCP)"; a client that skips the handshake is refused with a message naming the version mismatch. Depends: CA-F02.
- [ ] **CA-F04 · P0 · Broker — The decision point, and today's policy behind it.** Requirements: PA-01, PA-04, PA-05, PA-06, PA-14, PA-20. The evaluator as a pure function with the forty-case table; the policy store (owner-only, versioned, atomic, refused when wider than the owner); launch grants forwarded by the MCP server at the handshake; `launchRefusal` and the upload check moved behind `decide` with identical codes and messages; `web.script` gating `evaluate`; person-only routes refusing agent connections. **Done:** `refused-corpus.test.ts` runs through MCP, the attributed CLI and raw `/op` with identical results; a group-readable policy file is refused; every escalation path in PA-14 that exists before wave 3 has a test shown failing without its guard. Depends: CA-F03.
- [ ] **CA-F05 · P0 · Broker — Sessions belong to whoever opened them.** Requirements: PA-15, PA-17. Record the owning principal on every session; agents act on, read and capture only their own and shared sessions; `session.observe`; a person's *share with agent* action; `surface_sessions` filtered for agents; session idle and absolute limits and hold limits enforced (`expireSessions` has no caller today, `packages/surface-control/src/sessions.ts:113`). **Done:** the PA-15 acceptance case passes; each limit is driven past with an injected clock; the tightening is in the changelog with its reason. Depends: CA-F04.
- [ ] **CA-F06 · P0 · Broker — Ask.** Requirement: PA-07. The request queue, persisted under `<state>/access/requests/`; watcher registration with heartbeat; the bounded wait with MCP progress notifications; the refusal carrying the request id; deduplication, three pending per principal, deny-always and the cool-down; `yam access requests`, `approve`, `deny`. **Done:** the three PA-07 acceptance cases pass; with no watcher the refusal is immediate and the request stays answerable from a terminal; a test shows a form-elicitation answer from the client grants nothing. Depends: CA-F04.
- [ ] **CA-F07 · P0 · Broker — Stop.** Requirement: PA-08. The stop state, persisted; `yam stop` (all, or `--agent`), `yam access resume`, `SIGUSR2`; `ACCESS_STOPPED` with CLI exit 24; cancellation through `AbortSignal` where adapters accept it and `unknown` where they do not; revocation of temporary grants, suspension of persistent ones, release of agents' holds. **Done:** a stop during a running agent `act` sequence refuses the next call within 200 ms on the reference machine, survives a broker restart, and only a person can resume. Depends: CA-F04.
- [ ] **CA-F08 · P0 · Broker — The audit.** Requirement: PA-13. Hash-chained daily files, owner-only; retention by age and size with `retention-cut` entries; typed text as length unless opted in; `yam access log`, `--verify`, `--export`; every decision and every agent operation recorded, reads included. **Done:** `--verify` reports an edited, a removed and a reordered entry (three tests); a synthetic secret appears in no log line, event or trajectory. Depends: CA-F04.
- [ ] **CA-F09 · P0 · Service/CLI/SDK — Access everywhere, live.** Requirement: PA-11. The full `yam access` family and `yam stop` generated from the catalogue; `/access` service routes and OpenAPI; regenerated TypeScript, Python and Java clients; the broker's event stream and the service's rebroadcast; the ten new event kinds. **Done:** every command has `--json` with the result alone on stdout; a request raised by one process reaches an SSE subscriber of the service with no polling; client drift checks pass. Depends: CA-F06, CA-F07, CA-F08.
- [ ] **CA-F10 · P0 · Security — Close the holes the assessment found.** Requirement: PA-20. Constant-time token comparison in the broker, the MCP transport and the service; the broker's screenshot route refuses a caller's path; the service checks `Origin` and `Host` as the MCP transport does; tokens leave process arguments where a file or standard input will carry them, and the remaining cases are listed. **Done:** each fix has a regression test shown failing at `e5cd7c2`. Depends: none.

**Wave 1 gate:** every client goes through one decision point; today's refusals are unchanged; an agent cannot raise its own access through any path that exists; stop, ask and audit work from the command line. No pointer has moved.

## Wave 2 — Access you can see

Requirements in scope: PA-09, PA-10, PA-12, PA-16, and CC-15's readiness rows for the existing adapters.

- [ ] **CA-U01 · P0 · Design — Draw it first.** Requirements: PA-09, PA-10. Artboards, labelled proposals (`TV-20`), for the Access screen at 1280×800 and 1440×1000, the four chip states, the request panel over Session, the tray menu, and the cockpit's Access screen at 80×24 and 120×40. **Done:** `pnpm artboards` passes; the boundary check's sidebar rule passes with Access under Settings. Depends: CA-F02.
- [ ] **CA-U02 · P0 · Model — The `access` screen.** Requirements: PA-10, PA-11. State, actions with CLI equivalents and `availableWhen` reasons, `applyAccessEvent`, the move of `clients` from the Agents state, palette fixture rows, fake-service fixtures. **Done:** action parity, palette parity and the empty-state rule pass; `yam ui --screen access --json` equals the model's load. Depends: CA-F09.
- [ ] **CA-U03 · P0 · App — The screen, the chip and the request panel.** Requirements: PA-09, PA-10. The Access body and inspector; the top-bar chip on every screen; the non-modal request panel on every screen with focus moved and returned; a confirmation dialog and a switch in `@svatah/yam-ui`; `AskOverlay`'s label as a parameter. **Done:** e2e cases for approve, deny, revoke, stop and resume from Session without navigating; every control named and id'd; keyboard-only reaches Stop in one step. Depends: CA-U01, CA-U02.
- [ ] **CA-U04 · P0 · App main — Tray and the stop chord.** Requirements: PA-08, PA-09. `Tray` with state and Stop/Resume, the global chord with its registration reported to the Access screen, both calling the service from the main process. The preload bridge does not change. **Done:** `security.test.ts`'s bridge assertion is unchanged; the chord stops a running agent sequence within the PA-08 budget on the CI desktop runner. Depends: CA-F07, CA-U03.
- [ ] **CA-U05 · P0 · Cockpit — The screen and the status line.** Requirements: PA-09, PA-10. Regions, keys from the key table (`S` and `R` capitalised), the chip's state in the status line on every screen, golden frames at three sizes. **Done:** golden and keys-reach checks pass; a request raised elsewhere appears with no key pressed. Depends: CA-U02.
- [ ] **CA-U06 · P0 · Broker/service — OS permissions in one place.** Requirements: PA-12, CC-15. Readiness rows measured in the broker's process tree, sharing code with `yam surface doctor` and `yam surface grant`; the program that holds each; Recheck, Request (with the once-only warning) and Open setting, the last spawned by the service, not the renderer. **Done:** the doctor and the Access screen agree row for row; on macOS the holder differs correctly between a broker started by a terminal and one started by the app. Depends: CA-F09.
- [ ] **CA-U07 · P1 · Pairing.** Requirement: PA-16. *Connect an agent* creates an agent record and copies a configuration bound to it, with the chosen profile; `always` approvals become persistent grants for paired agents only; rename and forget. **Done:** the PA-16 acceptance case passes. Depends: CA-U03.

**Wave 2 gate:** a person can see, from the app and the cockpit, every agent, every grant, every pending request and every OS permission, approve or refuse without leaving the screen they are on, and stop everything from anywhere.

## Wave 3 — Computer control on Linux X11

Requirements in scope: CC-01–CC-09, CC-13–CC-15, CC-17 (synthetic), CC-19, and PA-06's confirmation for computer-control flags.

- [ ] **CA-K01 · P0 · Contract — The screen surface and its operations.** Requirements: CC-01, CC-02, CC-05, CC-14. `SurfaceKind` `screen`; capability flags `pointer`, `keyboard`, `capture`, `clipboard`, `hitTest`; `connect.screen`; `capture` and `input` descriptors with their schemas; the `computer` tool map; `@svatah/yam-adapter-screen` registered in the import-boundary list with the adapters' constraints, so it cannot reach the gateway (CC-19). **Done:** the boundary check fails on a deliberately added gateway import (shown to bite); schemas published under `packages/schema/json/`; the fingerprint changes; transport-parity tests cover the two operations. Depends: CA-F02.
- [ ] **CA-K02 · P0 · Core — Frames, scaling, masking, PNG.** Requirements: CC-02, CC-08, CC-09, CC-17. Pure TypeScript: transforms, staleness rules, area-averaging scaler, PNG encode and decode on `node:zlib`, masking over raw pixels. **Done:** the CC-02 property test at four scales; a masked canary contributes zero pixels; no new dependency outside the licence policy. Depends: CA-K01.
- [ ] **CA-K03 · P0 · QA — The driver contract and its oracle.** Requirements: CC-03–CC-06. The `ScreenDriver` interface; a fake driver for unit tests; a driver conformance suite any driver must pass; an oracle page in `apps/sample-web` that records trusted pointer, wheel and key events with screen coordinates; a fault-injection harness that kills the helper or the broker mid-press. **Done:** the suite runs against the fake driver; each case is shown failing against a deliberately broken fake. Depends: CA-K01.
- [ ] **CA-K04 · P0 · Driver — Linux X11.** Requirements: CC-03, CC-04, CC-06, CC-15. From [the spike](spikes/x11-xtest.md) to a product: a long-lived Python `ctypes` helper; displays; windows from EWMH or the root's children; `XGetImage` capture; the guard inside the helper; the pressed set and release on standard-input close; keysym typing with a spare-keycode remap for missing characters; readiness rows. **Done:** the conformance suite passes on Xvfb with a window manager and without one; the Unicode sample types exactly; fault injection leaves nothing pressed. Depends: CA-K03.
- [ ] **CA-K05 · P0 · Broker — The `screen` adapter in the broker.** Requirements: CC-01, CC-05–CC-09, PA-06, PA-08, PA-13. Connect, snapshot, capture, input and close through the dispatcher; guard sets from the decision point; exclusions and the sensitive set; frame staleness; `--grant` with one-time confirmation per configuration fingerprint; stop releasing driver input; audit and ask on every input batch. **Done:** CC-05–CC-09's acceptance cases pass on Xvfb; requirements scenarios 1, 4, 5, 9 and 10 pass with the cockpit as the person's view. Depends: CA-K02, CA-K04, CA-F06, CA-F07, CA-F08.
- [ ] **CA-K06 · P0 · MCP — Profiles, the generic tools and the seventeen.** Requirements: CC-14, PA-07. Tools registered by profile; `surface_capture` and `surface_input`; the seventeen `computer_*` tools generated from the map, bound to one screen session per connection; `access_status` and `access_request`; annotations. **Done:** an unmodified generic MCP SDK client drives the oracle through `computer_*` alone over stdio and over HTTP; no `computer_*` tool is listed without the profile. Depends: CA-K05.
- [ ] **CA-K07 · P0 · Promotion — Pixels never become a binding.** Requirement: CC-13. Input events with hit-test evidence; re-grounding to sentences with unverified bindings or unbound lines; a repository check that no proposal contains a coordinate. **Done:** requirements scenario 7 passes; the check is shown to bite. Depends: CA-K05.
- [ ] **CA-K08 · P0 · CI — The X11 leg.** Requirements: CC-15, `SF-21`. A CI leg on Xvfb running the driver conformance, the MCP end-to-end, fault injection and scenario 3 with grants provisioned by setup; support-matrix rows for the screen surface per platform, derived from runs. **Done:** the leg is required on pull requests; blocked platforms carry the host's sentence. Depends: CA-K06, CA-K07.
- [ ] **CA-K09 · P1 · Web — Points inside a page.** Requirement: CC-12 (web). Viewport frames for web sessions and point input through the page's own mouse and keyboard, governed by `web.open` and needing no OS grant. **Done:** a canvas click by point reaches the canvas; the same call on a native session without an input grant is refused. Depends: CA-K05.

**Wave 3 gate:** on Linux X11, an agent controls the computer through MCP only where granted, is refused everywhere else, can be stopped within budget with nothing left pressed, and leaves an audit that verifies — all shown by CI, not asserted.

## Wave 4 — macOS, Windows, and a person's hand

- [ ] **CA-D01 · P0 · Spike — The macOS helper.** Requirement: CC-15. Answer §13.3's questions with measurements; record the decision and its evidence under `spikes/`. **Done:** the owner has decided between the JXA helper and a signed helper, on evidence. Depends: CA-K03.
- [ ] **CA-D02 · P0 · Driver — macOS.** Requirements: CC-03, CC-04, CC-06, CC-09, CC-15, CC-17. The chosen helper; TCC rows and the responsible process; `adopt-broker`; Secure Event Input refusal; masking from the window list. **Done:** the conformance suite passes on a provisioned macOS runner at 2.0 scale; scenario 8 passes. Depends: CA-D01, CA-U06.
- [ ] **CA-D03 · P1 · Driver — Windows.** Requirements: CC-03, CC-04, CC-06, CC-15, CC-17, PA-02. The PowerShell helper; per-monitor DPI awareness; integrity refusals; pid verification for the handshake. **Done:** conformance on a Windows runner at 1.5 scale; an elevated window is refused with that reason. Depends: CA-K03.
- [ ] **CA-D04 · P1 · Presence — A person's hand wins.** Requirement: CC-16. Physical-input detection per platform, pause and grace, `CONTROL_BUSY` naming the person, and "not detectable here" where it is not. **Done:** CC-16's acceptance on each platform that claims it. Depends: CA-K04, CA-D02.
- [ ] **CA-D05 · P1 · App — Overlay and notifications.** Requirement: PA-19. **Done:** PA-19's acceptance on macOS and Linux. Depends: CA-U04, CA-D02.
- [ ] **CA-D06 · P1 · Operations — Clipboard, windows, points.** Requirements: CC-10, CC-11, CC-12. **Done:** each acceptance on Linux and macOS, Windows when CA-D03 lands. Depends: CA-K05.
- [ ] **CA-D07 · P1 · Displays — More than one.** Requirement: CC-18. **Done:** CC-18's acceptance on a virtual two-display X server and a real one where provisioned. Depends: CA-K04.
- [ ] **CA-D08 · P1 · MCP — Consent the protocol can carry.** Requirement: PA-18. **Done:** PA-18's acceptance. Depends: CA-F06.

## Wave 5 — Prove it, then say so

- [ ] **CA-V01 · P0 · Security — Review against the threat model.** Requirements: PA-14, PA-20. Each row of the design's threat model has a test or a stated residual; an external review of the diff. **Done:** no row without one or the other. Depends: waves 1–3.
- [ ] **CA-V02 · P0 · QA — Yam controls Yam's access.** Requirements: CC-14, PA-10, `SF-21`. The public-interface suite drives scenarios 1–10 where a runner can, including the packaged app's request panel through the AX adapter. **Done:** five consecutive unattended runs with the same attempted count and no failure. Depends: waves 1–4.
- [ ] **CA-V03 · P0 · Docs — Say what shipped.** Requirements: PA-20, CC-14. [Yam and MCP](../../mcp.md), the security page, the app guide, a getting-started page for computer control, the support matrix, and a release review naming what is measured and what is not. **Done:** the active-docs check passes and no page claims a platform the matrix does not back. Depends: CA-V02.
- [ ] **CA-V04 · P2 · Driver — Wayland through the portals.** Requirement: CC-20. Spike, then driver. **Done:** CC-20's acceptance or a row naming the failing portal call. Depends: CA-K03.

## Requirement coverage

| Requirements | Tasks |
|---|---|
| CC-01, CC-02 | CA-K01, CA-K02, CA-K05 |
| CC-03, CC-04 | CA-K03, CA-K04, CA-D02, CA-D03 |
| CC-05 | CA-K01, CA-K03, CA-K04, CA-K05 |
| CC-06, CC-07, CC-08, CC-09 | CA-K02, CA-K04, CA-K05, CA-D02 |
| CC-10, CC-11, CC-12 | CA-K09, CA-D06 |
| CC-13 | CA-K07 |
| CC-14 | CA-K01, CA-K06, CA-V02, CA-V03 |
| CC-15 | CA-U06, CA-K04, CA-K08, CA-D01–CA-D03 |
| CC-16 | CA-D04 |
| CC-17, CC-18 | CA-K02, CA-D02, CA-D03, CA-D07 |
| CC-19 | CA-F02, CA-K01 |
| CC-20 | CA-V04 |
| PA-01, PA-02 | CA-F03, CA-F04 |
| PA-03, PA-04, PA-05 | CA-F02, CA-F04 |
| PA-06 | CA-F04, CA-K05 |
| PA-07 | CA-F06, CA-K06 |
| PA-08 | CA-F07, CA-U04, CA-K05 |
| PA-09, PA-10 | CA-U01–CA-U05 |
| PA-11 | CA-F02, CA-F09, CA-U02 |
| PA-12 | CA-U06 |
| PA-13 | CA-F08, CA-K05 |
| PA-14 | CA-F03, CA-F04, CA-V01 |
| PA-15, PA-17 | CA-F05 |
| PA-16 | CA-U07 |
| PA-18 | CA-D08 |
| PA-19 | CA-D05 |
| PA-20 | CA-F02, CA-F04, CA-F10, CA-V01, CA-V03 |
