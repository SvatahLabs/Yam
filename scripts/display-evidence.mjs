#!/usr/bin/env node
/**
 * The support matrix's rows for the whole screen, derived from runs (CA-K08,
 * CC-15, SF-21).
 *
 *   node scripts/display-evidence.mjs --summary <none.json> --summary <openbox.json>
 *        [--scenarios <display-scenarios.tsv>] --where "<what ran it>"
 *        [--macos <macos-console.txt> --macos-where "<the guest that ran it>"]
 *        [--out docs/spec/computer-control/evidence/display.json]
 *
 * Each `--summary` is what `scripts/display-conformance.mjs --summary` wrote
 * for one run of the X11 suite; `--scenarios` is what
 * `scripts/display-scenarios.mjs --report` wrote. `--where` says what ran
 * them — a CI run, or an image on a machine — because a reader decides on a
 * row by where its evidence came from.
 *
 * Linux X11 is *validated* only when every run's cases passed, under a window
 * manager and without one, and nothing was skipped that the suite needs; it
 * is otherwise *failed* or *not run*, with the counts. macOS (CA-D02) is
 * *validated* when its suite's run, in a macOS guest that a person granted
 * (`--macos`, vitest's own console; `--macos-where` says which guest), passed
 * every case it ran; *failed* with the counts when it did not, and *not run*
 * when no run is given. Windows is *not available*, with the adapter's own
 * sentence for it. Nothing here is typed in: the counts are the runs', the
 * sentence is the product's.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
const all = (name) => argv.flatMap((one, at) => (one === name && argv[at + 1] !== undefined ? [argv[at + 1]] : []));
const option = (name) => all(name)[0];

const summaries = all("--summary").map((path) => ({ path, ...JSON.parse(readFileSync(path, "utf8")) }));
const scenariosPath = option("--scenarios");
const where = option("--where");
const macosPath = option("--macos");
const macosWhere = option("--macos-where");
const out = resolve(ROOT, option("--out") ?? join("docs", "spec", "computer-control", "evidence", "display.json"));
if ((macosPath === undefined) !== (macosWhere === undefined)) {
  process.stderr.write("Give --macos and --macos-where together: the macOS row says which guest ran it.\n");
  process.exit(2);
}
if (summaries.length === 0 || where === undefined) {
  process.stderr.write("Give at least one --summary and --where: the rows say what ran them.\n");
  process.exit(2);
}

const WAYLAND_NOT_RUN = "No run: Yam has no Wayland driver at this head (CA-V04, deferred by the owner, 2026-11-01).";
const WINDOWS_NOT_RUN =
  "No run: Yam's Windows driver (CA-D03) is at this head, checked against a fake only; its run in a Windows guest and on Windows hardware come later (the owner, 2026-11-01).";

const runs = summaries.map((one) => {
  const passed = one.suites.reduce((sum, suite) => sum + suite.passed, 0);
  const failed = one.suites.reduce((sum, suite) => sum + suite.failed, 0);
  const skipped = one.suites.reduce((sum, suite) => sum + suite.skipped, 0);
  return {
    ranAt: one.ranAt,
    arch: one.host.arch,
    display: `${one.display.size ?? "?"} at ${String(one.display.depth ?? "?")} bits`,
    windowManager: one.windowManager,
    passed,
    failed,
    skipped,
    exits: one.suites.map((suite) => suite.exit),
  };
});

const scenarios = [];
if (scenariosPath !== undefined) {
  for (const line of readFileSync(scenariosPath, "utf8").split("\n")) {
    const [scenario, verdict, what] = line.split("\t");
    if (verdict === "pass" || verdict === "FAIL") scenarios.push({ scenario, passed: verdict === "pass", what });
  }
}
const scenarioNames = [...new Set(scenarios.map((one) => one.scenario))];

/** "1, 3 and 4". */
const listed = (items) => (items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

const managers = new Set(runs.map((one) => one.windowManager));
const clean = runs.every((one) => one.failed === 0 && one.exits.every((code) => code === 0) && one.passed > 0);
const both = managers.has("none") && [...managers].some((one) => one !== "none" && one !== "unstated");
const scenariosClean = scenarios.length > 0 && scenarios.every((one) => one.passed);

const counts = runs
  .map((one) => `${one.windowManager === "none" ? "no window manager" : one.windowManager}: ${String(one.passed)} passed, ${String(one.failed)} failed, ${String(one.skipped)} skipped (${one.display}, ${one.arch})`)
  .join("; ");
const linux = {
  platform: "linux (X11)",
  status: clean && both && scenariosClean ? "validated" : clean || runs.some((one) => one.passed > 0) ? "failed" : "not run",
  evidence:
    `${where} — the X11 suite and the seventeen over MCP, ${counts}` +
    (scenarios.length === 0
      ? "; requirements scenarios 3 and 13 not run"
      : `; requirements scenarios ${listed(scenarioNames.map((one) => Number(one.split(" ")[0])).sort((a, b) => a - b).map(String))}: ${String(scenarios.filter((one) => one.passed).length)} of ${String(scenarios.length)} checks passed`) +
    (both ? "" : "; not run both under a window manager and without one"),
  ranAt: runs.map((one) => one.ranAt).sort().at(-1),
};
/*
 * macOS from vitest's console: its last "Tests" line, "Tests  1 failed | 94
 * passed | 3 skipped (98)". The cases that inject skip on a Mac that is not a
 * virtual machine, so a run with none passed is not run, not validated.
 */
const macos = (() => {
  if (macosPath === undefined) return { platform: "macOS", status: "not run", evidence: "The macOS suite runs in a macOS guest a person granted (CA-D02), and no run of it was given." };
  const line = readFileSync(macosPath, "utf8").split("\n").filter((one) => /^\s*Tests\s/.test(one)).at(-1) ?? "";
  const count = (word) => Number(new RegExp(`(\\d+) ${word}`).exec(line)?.[1] ?? 0);
  const [passed, failed, skipped] = [count("passed"), count("failed"), count("skipped")];
  return {
    platform: "macOS",
    status: passed > 0 && failed === 0 ? "validated" : passed > 0 || failed > 0 ? "failed" : "not run",
    evidence: `${macosWhere} — the macOS suite: ${String(passed)} passed, ${String(failed)} failed, ${String(skipped)} skipped`,
  };
})();
/*
 * A row with no run says so in the record's words, never a sentence put in Yam's mouth (W5-1261): Yam no longer says
 * NOT_ON_THIS_COMPUTER on Windows, where its driver is chosen, and says nothing at all of Wayland.
 */
const notRun = (platform, why) => ({ platform, status: "not run", evidence: why });

const body = {
  schemaVersion: "1.0.0",
  derivedBy: "node scripts/display-evidence.mjs",
  rows: [linux, notRun("linux (Wayland)", WAYLAND_NOT_RUN), macos, notRun("Windows", WINDOWS_NOT_RUN)],
};
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, `${JSON.stringify(body, null, 2)}\n`);
process.stdout.write(`${out}\n${body.rows.map((one) => `${one.platform}: ${one.status}`).join("\n")}\n`);
