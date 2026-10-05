# Wave 1a — progress record

The evidence the [wave 1a prompt](../wave-1-implementation.md#wave-1a-prompt) asks for: per task, its status, the commands that demonstrate each *Done* item, what they showed, deviations, and known gaps. A verifier re-runs the commands; nothing here is a claim without one.

**Owner decisions.** Recorded 2026-10-05 in [design §19](../design.md#19-decisions-for-the-owner): D1 ask, D2 ask, D3 both with different jobs, D4 yes, D5 yes, D11 yes — every recommendation accepted.

**Where it was done.** The container the assessment ran in (Linux, Node 22.22.0, pnpm 10.30.2, Xvfb), on branch `computer-experiment` rather than `computer-control-wave-1a`: the session's own rules name that branch, and the owner asked for the specification to stay local. The desktop app's Electron dependencies cannot be installed here (assessment, *Setup*); the app's tests that need no Electron run, the rest are named where they matter.

**How "shown failing" was done.** For each regression test, the file it guards was replaced by its `e5cd7c2` version (`git show e5cd7c2:<path> > <path>`), the test was run and failed, and the file was restored. Where the old file could not compile against the new test, the smallest addition that lets it compile was made (named below). The failure each run printed is quoted.

## CA-F10 — Close the holes the assessment found

**Status: done.**

| Done item | Demonstrated by | Observed |
|---|---|---|
| Tokens compared in constant time, held by a repository check | `npx vitest run --root tools/repo-checks test/secrets.test.ts` | 5 passed. With the three servers at `e5cd7c2`: 3 failed, one per server (`a token compared with an equality operator`). The rule's own bite cases are the three lines the servers had. |
| The broker writes screenshots only into its store — `screenshot` and `act screenshot` | `pnpm --filter @svatah/yam-surface-control exec vitest run test/screenshot-store.test.ts` | 5 passed. With `dispatcher.ts` at `e5cd7c2` (plus one field, `screenshots?: unknown`, so the test compiles): 4 failed — the caller's file was written, a relative path landed in the broker's working directory (the run left `packages/surface-control/screenshot-<ms>.png` behind, which is the defect itself), and the store's modes were not set. |
| `yam surface screenshot --path` still works, relative to where it was typed | `pnpm --filter @svatah/yam exec vitest run test/surface-screenshot.test.ts` | 1 passed. With the CLI and dispatcher at `e5cd7c2`: failed, `Expected: "/tmp/yam-shot-cli-…/shot.txt" Received: "shot.txt"`. |
| The service's preview route still works, and reads the stored file | `pnpm --filter @svatah/yam-service exec vitest run test/surface-preview-and-agent.test.ts` | 23 passed. With the route at `e5cd7c2`: 2 failed — it named a path for the broker to write. |
| MCP's `surface_screenshot` keeps working, with the store when there is no trajectory | `pnpm --filter @svatah/yam-mcp exec vitest run test/server.test.ts -t screenshot` (browser directory set) | 3 passed, one new. |
| The MCP server ignores `YAM_TRUST_*` | `pnpm --filter @svatah/yam exec vitest run test/trust.test.ts` | 7 passed. With `trust.ts` and `project.ts` at `e5cd7c2`: the new case failed, `expected { runsCode: true … } to match object { runsCode: false … }`. Beyond the task's wording: `YAM_TRUST_STORE` and `XDG_STATE_HOME` are ignored too, because either points the trust store at a file the configuration chose. |
| `yam ui --tmux` stops exporting the service token | `pnpm --filter @svatah/yam exec vitest run test/workspace.test.ts` | 9 passed. The case reads the shell pane's own environment from `/proc/<pid>/environ`: URL present, token absent; the cockpit's process has the token; the token file is `0600` in a `0700` directory. With `workspace.ts` at `e5cd7c2`: failed, the session environment carried `YAM_SERVICE_TOKEN`. |
| The app's lock file is `0600` in a `0700` directory | `cd apps/desktop && npx vitest run test/service-lifecycle.test.ts -t owner-only` | 1 passed. With `service.ts` at `e5cd7c2`: failed, `expected 420 to be 384` (`0644` against `0600`). |
| HTTP MCP client records keep a heartbeat | `pnpm --filter @svatah/yam-mcp exec vitest run test/http.test.ts -t "stays listed"` | 1 passed. With `http.ts` at `e5cd7c2`: failed, the record's `at` did not move. |

**Tokens that still travel in process arguments, and why.** None that the product passes itself. What remains: `yam ui`, `yam runs tail` and `yam workspace` accept `--token` for a person who types one, and `yam serve --token` lets a script fix one; four development scripts pass a fixed test token to `yam serve` or `yam ui` (`scripts/record-screen-fixtures.mjs`, `capture-tui.mjs`, `smoke-clients.mjs`, `self-sdk.mjs`), which is a test credential for a throwaway service. The service and the HTTP MCP transport print their token on standard output once, by design: that is the handshake. The desktop app starts `yam serve` without one and reads the handshake.

**Deviations.** Screenshots are kept until read or for ten minutes, not deleted "as soon as they have been returned" (design §11.5): the broker returns a path that another process reads afterwards, so it cannot know when that has happened. Each reader in the product removes the file it consumed (the CLI after copying, the preview route after sending, the MCP server after copying into a trajectory); the sweep takes the rest. D8's retention setting is wave 3a's.

**Known gaps.** The desktop app was not run; the lock change is tested through its exported function only.

## CA-F01 — Amend the main documents, and record the owner's decisions

**Status: done.**

| Done item | Where | How to check |
|---|---|---|
| HLD ADR beside ADR-3 and ADR-15, cross-referenced, §8's rejected row kept | `docs/spec/hld.md`: ADR-18; ADR-3, ADR-15, ADR-13 and the §8 desktop row point to it | Read §8 and §9. |
| HLD §12 gains `adapter-display` | §12's layout, marked `planned: wave 3a` | `npx vitest run --root tools/repo-checks test/layout.test.ts`: passes. The check's planned-package rule now also accepts `planned: wave <n>`; with the marker removed it fails three ways (count, missing directory, unlisted package), so it still bites. |
| §1's "human-in-the-loop UI" sentence | `docs/spec/requirements.md` §1 and §5; HLD ADR-13 | Read them. |
| `SF-07`, `SF-13`, `SF-15`, `SF-16` | `docs/spec/surface-first/requirements.md` | Each row ends with the Draft 2.31 sentence. |
| Draft 2.28's split | refined by D3 in the Draft 2.31 change-log entry and the surface-first design's Settings line | Read both. |
| `REQ-ADE-13`, `REQ-NFR-6`, `REQ-AUTO-6` (and `REQ-TUI-2`, changed by CA-F10) | `docs/spec/requirements.md` | Each row ends with the Draft 2.31 sentence. |
| Draft 2.31 in the change log; status line | `docs/spec/requirements.md` §7 and the header | Read them. |
| Owner's answers to D1–D5 and D11, dated | design §19's new column | Read it. |
| This specification linked from the companion line | `docs/spec/requirements.md` header | `npx vitest run --root tools/repo-checks test/docs.test.ts`: links resolve. |

**Deviations.** D5 is recorded now rather than before wave 1b: the owner answered all six at once.

## CA-F02 — Permissions, principals and the access operations

**Status: done.**

| Done item | Demonstrated by | Observed |
|---|---|---|
| The service's direct broker import moved behind `ServiceApi` first | `GET /agents/clients` answers `api.agentClients()`; `pnpm --filter @svatah/yam-service exec vitest run test/agent-clients.test.ts` | 2 passed. `@svatah/yam-service` no longer declares `@svatah/yam-surface-control`; `pnpm install --frozen-lockfile --offline` accepts the edited lockfile. |
| `contract`, `surface-control` and `mcp` on the boundary list; adapters may not import the service; `surface-control` model-free | `eslint.config.js`; `npx vitest run --root tools/repo-checks test/import-boundaries.test.ts` | 55 passed, four new: the service importing the broker (the import it had until this task), the broker importing the gateway (CC-19), an adapter importing the service, and the screen model importing the catalogue or MCP are each rejected; the workspace as committed has no boundary error. |
| The permission table as data, with scope, default, risk and sentence; the sensitive and exclusion tables | `packages/contract/src/access.ts`; `packages/contract/test/access.test.ts` | 17 permissions; every sentence is a sentence with no internal id; exactly seven are computer control and all seven ask by default. |
| `Principal`, `Grant`, `AccessRequest` schemas; `error.next`; `ACCESS_STOPPED` (exit 24); `PERMISSION_REQUIRED.details.kind` values | `access.ts`, `catalogue.ts`; the contract tests | An envelope with a `next` of an unknown kind is rejected; a *once* grant without its batch is rejected. |
| `ACCESS_OPERATIONS` beside `OPERATIONS`, `mcp` optional, `PATCH` allowed | `packages/contract/src/access-operations.ts` | Two MCP tools (`access_status`, `access_request`), both about the caller itself; no person-only operation has a tool. |
| Permissions on every operation, and a repository check that fails without them — shown to bite | `npx vitest run --root tools/repo-checks test/permissions.test.ts` | 11 passed. The check reads the service's mutating routes and the MCP server's `yam_*` tools from source and requires each to be in `DECIDED_ELSEWHERE`; its bite cases catch a mutating operation and a session read with no permission, an access operation with no caller, and a new route and a new tool nobody listed. Its first draft read the routes through a comment stripper and lost `PUT /flows/*` and `POST /compile` — the path opens a block comment — which the "names nothing that no longer exists" case caught. |
| The fingerprint changes and the mismatch path reports it | `access.test.ts` adds an access operation and sees the fingerprint move, then restores it; the existing `one-broker` and `started-by` tests drive the mismatch path | Both pass. |
| The tests that pin today's shape moved with it | `catalogue.test.ts` counts sixteen error codes | Passes. |
| `pnpm lint`, the import-boundary tests, `pnpm clients:check`, the OpenAPI check | as named | Clean; "3 client(s) match the description: 51 route(s)" — the access operations are not routed until CA-F09, so no client changed. |

**Deviations.** Approve and deny are two routes, `POST /access/requests/:id/approve` and `/deny`, rather than one `POST /access/requests/:id` (design §14.1): one operation per route keeps every lookup the catalogue already does unambiguous. `DECIDED_ELSEWHERE` also lists `POST /agents/test`, which starts a program (`program.start`) rather than running a project; the design's list of project operations did not name it, and the check found it.
