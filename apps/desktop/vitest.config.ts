import { defineConfig } from "vitest/config";

/**
 * The app's own tests: the parts that are checkable without launching Electron.
 *
 * The renderer's isolation, the bridge's surface and the screen rule are all
 * *configuration*, and reading a configuration is how you check one. What needs
 * a real service — that an app run writes the same files a CLI run does — lives
 * in `test/parity.test.ts` and starts one.
 */
export default defineConfig({
  test: {
    /*
     * `.tsx` as well as `.ts`.
     *
     * The pattern was `*.test.ts` alone, so a test file written in JSX was
     * silently not collected — vitest reports "no test files found" only when
     * *every* file is filtered out, and here there were nine others to hide it.
     */
    include: ["test/**/*.test.ts", "test/**/*.test.tsx"],
    testTimeout: 120_000,
    /*
     * The fit and in-view files launch Chromium in `beforeAll`. Hooks kept
     * vitest's 10 s default while tests had two minutes, so a slow launch on a
     * busy Windows runner failed nine whole files with "Hook timed out in
     * 10000ms" (CI run 48336109862). A hook gets the time a test gets.
     */
    hookTimeout: 120_000,
    /*
     * CI's calm mode on the Windows runner (scripts/test-workspace.mjs): this
     * package's `test` ends in Playwright, so the retry count and the reporter
     * that names a retried test arrive here, not as Vitest's arguments.
     */
    ...(process.env["YAM_TEST_RETRY"] === undefined
      ? {}
      : {
          retry: Number(process.env["YAM_TEST_RETRY"]),
          reporters: ["default", ...(process.env["YAM_TEST_RETRY_REPORTER"] === undefined ? [] : [process.env["YAM_TEST_RETRY_REPORTER"]])],
        }),
  },
});
