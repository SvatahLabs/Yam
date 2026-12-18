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
 * Calm mode (`YAM_TEST_CALM=1`, set by CI on the Windows and macOS runners): every
 * package runs one at a time, and Vitest retries a failed test up to twice,
 * naming each test that passed only on a retry (`scripts/lib/retried-reporter.mjs`).
 * On that 4-CPU runner each run of main made a different timed test miss its
 * deadline (runs 48717517199 and 48771789770), though each passed on the others;
 * the 3-CPU macOS runner did the same in 4 of 9 runs to 2026-12-14.
 * The retry arguments go only to packages whose `test` ends in `vitest run`;
 * apps/desktop's ends in Playwright, so its Vitest config reads them from
 * `YAM_TEST_RETRY` and `YAM_TEST_RETRY_REPORTER` instead.
 *
 *   node scripts/test-workspace.mjs [--dry-run]
 */
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawnPnpmSync } from "./lib/pnpm.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/** How many times calm mode retries a failed test. */
export const RETRIES = 2;

/** The reporter that names a retried test, from a package's own folder (every package is two folders down). */
export const RETRY_REPORTER = "../../scripts/lib/retried-reporter.mjs";

/**
 * What calm mode adds after the script's name for a package whose `test` ends in `vitest run`.
 *
 * Not after `--`. pnpm 10 passes the `--` on, and Vitest 2 takes what follows it
 * for something other than options: `vitest run -- --retry=2` retried nothing. A
 * test that failed only on its first try still failed, from 576bf3df (Windows) to
 * 2026-12-14, when `broker-frozen-said` failed three runs in a row on macOS with
 * calm mode on. Options after the script's name reach the script unchanged.
 */
export const RETRY_ARGS = [`--retry=${RETRIES}`, "--reporter=default", `--reporter=${RETRY_REPORTER}`];

/** What calm mode sets for every package, for configs that read it (apps/desktop's). */
export const RETRY_ENV = { YAM_TEST_RETRY: String(RETRIES), YAM_TEST_RETRY_REPORTER: RETRY_REPORTER };

/** Whether a `test` script's last command is Vitest, so options after the script's name reach it. */
export function endsInVitest(script) {
  return (script ?? "").split("&&").pop().trim().startsWith("vitest run");
}

/** The workspace's packages (not its root), by name, with their `test` scripts. */
export function workspacePackages(root = ROOT) {
  const found = [];
  const add = (folder) => {
    const manifest = join(folder, "package.json");
    if (!existsSync(manifest)) return;
    const parsed = JSON.parse(readFileSync(manifest, "utf8"));
    found.push({ name: parsed.name, test: parsed.scripts?.test });
  };
  for (const parent of ["packages", "apps", "tools", "examples"]) {
    const dir = join(root, parent);
    if (!existsSync(dir)) continue;
    for (const entry of readdirSync(dir, { withFileTypes: true })) if (entry.isDirectory()) add(join(dir, entry.name));
  }
  add(join(root, "evals", "fixtures"));
  return found;
}

/** The packages whose tests time what they start, run after the rest and one at a time. */
export const TIMED_PACKAGES = ["@svatah/yam-mcp", "@svatah/yam-desktop", "@svatah/yam-repo-checks"];

/**
 * Leaves out the workspace's root (W5-68). A filter that only excludes selects
 * the root too, and the root's own `test` is `pnpm -r test`: the first part
 * would then run every package again, the timed ones among them, at once.
 */
export const NOT_THE_ROOT = "!{.}";

/** pnpm's arguments for each part, in order; in calm mode, one package at a time with retries. */
export function testSteps({ calm = false, packages = calm ? workspacePackages() : [] } = {}) {
  if (calm) return calmSteps(packages);
  return [
    ["-r", "--no-bail", ...TIMED_PACKAGES.flatMap((name) => ["--filter", `!${name}`]), "--filter", NOT_THE_ROOT, "test"],
    ["-r", "--no-bail", "--workspace-concurrency=1", ...TIMED_PACKAGES.flatMap((name) => ["--filter", name]), "test"],
  ];
}

function calmSteps(packages) {
  const timed = new Set(TIMED_PACKAGES);
  const plain = packages.filter((one) => one.test !== undefined && !endsInVitest(one.test)).map((one) => one.name);
  const notThese = (names) => names.flatMap((name) => ["--filter", `!${name}`]);
  const these = (names) => names.flatMap((name) => ["--filter", name]);
  const one = ["-r", "--no-bail", "--workspace-concurrency=1"];
  const steps = [
    [...one, ...notThese([...new Set([...TIMED_PACKAGES, ...plain])]), "--filter", NOT_THE_ROOT, "test", ...RETRY_ARGS],
  ];
  const plainRest = plain.filter((name) => !timed.has(name));
  if (plainRest.length > 0) steps.push([...one, ...these(plainRest), "test"]);
  const timedVitest = TIMED_PACKAGES.filter((name) => !plain.includes(name));
  const timedPlain = TIMED_PACKAGES.filter((name) => plain.includes(name));
  if (timedVitest.length > 0) steps.push([...one, ...these(timedVitest), "test", ...RETRY_ARGS]);
  if (timedPlain.length > 0) steps.push([...one, ...these(timedPlain), "test"]);
  return steps;
}

/** Runs every part, the next though one failed, and answers 1 if any did. */
export function runSteps(steps, run) {
  let failed = false;
  for (const args of steps) if (run(args) !== 0) failed = true;
  return failed ? 1 : 0;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const calm = process.env["YAM_TEST_CALM"] === "1";
  const steps = testSteps({ calm });
  if (process.argv.includes("--dry-run")) {
    for (const args of steps) console.log(`pnpm ${args.join(" ")}`);
    process.exit(0);
  }
  process.exit(runSteps(steps, (args) => {
    console.log(`\n> pnpm ${args.join(" ")}\n`);
    const ran = spawnPnpmSync(args, { stdio: "inherit", ...(calm ? { env: { ...process.env, ...RETRY_ENV } } : {}) });
    return ran.status ?? 1;
  }));
}
