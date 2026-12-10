/**
 * The workspace's tests as the Linux leg runs them (W5-63; CA-K08's gate).
 *
 * `pnpm -r --no-bail test` in an 8-CPU VM failed 15 tests in one image and 16
 * in the other, all in mcp, apps/desktop and repo-checks: their timed tests
 * ran out of time while four packages' suites, each with its own workers, ran
 * at once (load average 60). Each package passed alone in both images. So the
 * Linux leg runs the rest of the workspace first, as before, and then those
 * three one at a time, and the step fails if either part did.
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { NOT_THE_ROOT, runSteps, TIMED_PACKAGES, testSteps } from "../../../scripts/test-workspace.mjs";
import { fromRoot } from "../src/repo.js";

const SCRIPT = fromRoot("scripts", "test-workspace.mjs");

/** The packages pnpm selects for these arguments, by name. */
function selected(args: readonly string[]): string[] {
  const listed = spawnSync("pnpm", [...args.filter((one) => one !== "test" && one !== "--no-bail" && !one.startsWith("--workspace-concurrency")), "ls", "--depth", "-1", "--json"], { cwd: fromRoot(), encoding: "utf8", shell: process.platform === "win32" });
  if (listed.status !== 0) throw new Error(`pnpm ls failed: ${String(listed.stderr)}`);
  return (JSON.parse(String(listed.stdout)) as Array<{ name: string }>).map((one) => one.name).sort();
}

describe("the workspace's tests, the timed packages after the rest (W5-63)", () => {
  it("runs the rest first, then mcp, apps/desktop and repo-checks one at a time, each part with --no-bail", () => {
    expect([...TIMED_PACKAGES].sort()).toEqual(["@svatah/yam-desktop", "@svatah/yam-mcp", "@svatah/yam-repo-checks"]);
    const [rest, timed] = testSteps();
    expect(rest).toEqual(["-r", "--no-bail", ...TIMED_PACKAGES.flatMap((name) => ["--filter", `!${name}`]), "--filter", NOT_THE_ROOT, "test"]);
    expect(timed).toEqual(["-r", "--no-bail", "--workspace-concurrency=1", ...TIMED_PACKAGES.flatMap((name) => ["--filter", name]), "test"]);
  });

  it("selects, between its two parts, every package of the workspace once, and not the workspace's root (W5-68)", () => {
    const [rest, timed] = testSteps();
    const root = (JSON.parse(readFileSync(fromRoot("package.json"), "utf8")) as { name: string }).name;
    // `pnpm -r ls` lists the root as well; `pnpm -r test` alone leaves it out, but a filter that only excludes keeps it.
    const all = selected(["-r"]).filter((name) => name !== root);
    const first = selected(rest!);
    const second = selected(timed!);
    // The root's own `test` is `pnpm -r test`: selected, it would run every package again, the timed ones with the rest.
    expect(first).not.toContain(root);
    expect(second).not.toContain(root);
    expect(second).toEqual([...TIMED_PACKAGES].sort());
    expect(first.filter((name) => (TIMED_PACKAGES as readonly string[]).includes(name))).toEqual([]);
    expect([...first, ...second].sort()).toEqual(all);
  }, 60_000);

  it("runs the second part though the first failed, and fails if either did", () => {
    const ran: string[][] = [];
    const exits = (codes: number[]) => (args: readonly string[]): number => {
      ran.push([...args]);
      return codes[ran.length - 1]!;
    };
    expect(runSteps(testSteps(), exits([1, 0]))).toBe(1);
    expect(ran).toHaveLength(2);
    ran.length = 0;
    expect(runSteps(testSteps(), exits([0, 1]))).toBe(1);
    ran.length = 0;
    expect(runSteps(testSteps(), exits([0, 0]))).toBe(0);
  });

  it("says what it would run with --dry-run, and runs nothing", () => {
    const dry = spawnSync(process.execPath, [SCRIPT, "--dry-run"], { cwd: fromRoot(), encoding: "utf8" });
    expect(dry.status, dry.stderr).toBe(0);
    const lines = dry.stdout.trim().split("\n");
    expect(lines).toEqual(testSteps().map((args) => `pnpm ${args.join(" ")}`));
  });

  it("is what every system's test step runs, Linux's under a virtual display", () => {
    const workflow = parse(readFileSync(fromRoot(".github", "workflows", "ci.yml"), "utf8")) as { jobs: Record<string, { steps: Array<{ name?: string; if?: string; run?: string }> }> };
    const steps = workflow.jobs["workspace"]!.steps;
    const linux = steps.find((one) => one.if === "runner.os == 'Linux'" && /\btest\b/.test(one.run ?? ""));
    const others = steps.find((one) => one.if === "runner.os != 'Linux'" && /\btest\b/.test(one.run ?? ""));
    expect(linux?.run?.trim()).toBe("xvfb-run --auto-servernum pnpm test:workspace");
    // Windows' too (CI run 48601060336): its timed tests ran out of time beside every other suite.
    expect(others?.run?.trim()).toBe("pnpm test:workspace");
    const manifest = JSON.parse(readFileSync(fromRoot("package.json"), "utf8")) as { scripts: Record<string, string> };
    expect(manifest.scripts["test:workspace"]).toBe("node scripts/test-workspace.mjs");
    // The Mac gate's `pnpm -r test` is unchanged.
    expect(manifest.scripts["test"]).toBe("pnpm -r test");
  });
});
