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
