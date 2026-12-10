#!/usr/bin/env node
/**
 * The workspace's tests, the timed packages after the rest (W5-63).
 *
 * `pnpm -r --no-bail test` runs four packages' suites at once, and each runs
 * its files on a worker per core. In an 8-CPU VM that put the load average at
 * 60, and 15 to 16 timed tests in mcp, apps/desktop and repo-checks ran out of
 * time: they start brokers, pseudo-terminals and the app, and wait for them.
 * Nothing was killed for memory, and each of the three passed alone. So the
 * rest of the workspace runs first, as before, and then those three, one
 * package at a time, so their timings do not depend on what else is running.
 *
 * Both parts run whatever the first did (`--no-bail` in each), so one run
 * reports every failing package, and the exit code is non-zero if either
 * part failed. Every CI leg runs it (`pnpm test:workspace`; Linux's under
 * xvfb-run, and Windows' since CI run 48601060336, where its timed tests ran
 * out of time beside every other suite); the Mac gate's `pnpm -r test` is
 * unchanged.
 *
 *   node scripts/test-workspace.mjs [--dry-run]
 */
import { pathToFileURL } from "node:url";
import { spawnPnpmSync } from "./lib/pnpm.mjs";

/** The packages whose tests time what they start, run after the rest and one at a time. */
export const TIMED_PACKAGES = ["@svatah/yam-mcp", "@svatah/yam-desktop", "@svatah/yam-repo-checks"];

/**
 * Leaves out the workspace's root (W5-68). A filter that only excludes selects
 * the root too, and the root's own `test` is `pnpm -r test`: the first part
 * would then run every package again, the timed ones among them, at once.
 */
export const NOT_THE_ROOT = "!{.}";

/** pnpm's arguments for each part, in order. */
export function testSteps() {
  return [
    ["-r", "--no-bail", ...TIMED_PACKAGES.flatMap((name) => ["--filter", `!${name}`]), "--filter", NOT_THE_ROOT, "test"],
    ["-r", "--no-bail", "--workspace-concurrency=1", ...TIMED_PACKAGES.flatMap((name) => ["--filter", name]), "test"],
  ];
}

/** Runs every part, the next though one failed, and answers 1 if any did. */
export function runSteps(steps, run) {
  let failed = false;
  for (const args of steps) if (run(args) !== 0) failed = true;
  return failed ? 1 : 0;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const steps = testSteps();
  if (process.argv.includes("--dry-run")) {
    for (const args of steps) console.log(`pnpm ${args.join(" ")}`);
    process.exit(0);
  }
  process.exit(runSteps(steps, (args) => {
    console.log(`\n> pnpm ${args.join(" ")}\n`);
    const ran = spawnPnpmSync(args, { stdio: "inherit" });
    return ran.status ?? 1;
  }));
}
