/**
 * `scripts/rerun-unacquired.mjs` re-runs only the jobs GitHub never gave a runner. A re-run that
 * also caught a job which ran and failed would hide a real failure or a flaky test, so most of
 * these cases are about what it must leave alone.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { decide, MAX_ATTEMPTS } from "../../../scripts/rerun-unacquired.mjs";
import { fromRoot } from "../src/repo.js";

/** The annotation GitHub wrote on 155260664012 (run 50331671888, PR #8). */
const NOT_ACQUIRED = "The job was not acquired by Runner of type hosted even after multiple attempts";
const CAPACITY = "Due to capacity constraints, jobs targeting macOS arm64 runners may experience longer queue times.";

const job = (name: string, conclusion: string | null, ...messages: string[]) => ({ name, conclusion, messages });

describe("re-running jobs no runner took", () => {
  it("re-runs a run whose only bad jobs were never acquired", () => {
    const verdict = decide({
      attempt: 1,
      jobs: [job("workspace (ubuntu-latest)", "success"), job("Yam drives the packaged Yam", "cancelled", NOT_ACQUIRED, CAPACITY), job("model evals (real gateway)", "skipped")],
    });
    expect(verdict.rerun).toBe(true);
    expect(verdict.why).toContain("Yam drives the packaged Yam");
  });

  it("leaves a run alone when one job ran and failed, even beside an unacquired one (run 50374454421)", () => {
    const verdict = decide({
      attempt: 1,
      jobs: [job("display conformance (ubuntu, x11)", "failure", "Process completed with exit code 1."), job("workspace (macos-latest)", "cancelled", NOT_ACQUIRED)],
    });
    expect(verdict).toEqual({ rerun: false, why: expect.stringContaining('"display conformance (ubuntu, x11)" (failure)') });
  });

  it("leaves a run that a newer run of its ref cancelled", () => {
    const verdict = decide({ attempt: 1, jobs: [job("workspace (macos-latest)", "cancelled", "Canceling since a higher priority waiting request for ci-refs/heads/main exists")] });
    expect(verdict.rerun).toBe(false);
  });

  it("stops at the last attempt", () => {
    expect(decide({ attempt: MAX_ATTEMPTS - 1, jobs: [job("app installers (macos-latest)", "cancelled", NOT_ACQUIRED)] }).rerun).toBe(true);
    expect(decide({ attempt: MAX_ATTEMPTS, jobs: [job("app installers (macos-latest)", "cancelled", NOT_ACQUIRED)] })).toEqual({
      rerun: false,
      why: expect.stringContaining(`attempt ${MAX_ATTEMPTS} is the last`),
    });
  });

  it("has nothing to do for a run with no bad job", () => {
    expect(decide({ attempt: 1, jobs: [job("workspace (macos-latest)", "success"), job("model evals (real gateway)", "skipped")] }).rerun).toBe(false);
  });

  it("the workflow watches CI and Monitors, may re-run, and runs main's script on a pinned image", () => {
    const wf = parse(readFileSync(fromRoot(".github", "workflows", "rerun-unacquired.yml"), "utf8")) as {
      on: { workflow_run: { workflows: string[]; types: string[] } };
      permissions: Record<string, string>;
      jobs: Record<string, { "runs-on": string; steps: { run?: string }[] }>;
    };
    const names = ["ci.yml", "monitors.yml"].map((file) => (parse(readFileSync(fromRoot(".github", "workflows", file), "utf8")) as { name: string }).name);
    expect(wf.on.workflow_run.workflows.sort()).toEqual(names.sort());
    expect(wf.on.workflow_run.types).toEqual(["completed"]);
    expect(wf.permissions["actions"]).toBe("write");
    const only = Object.values(wf.jobs)[0]!;
    expect(only["runs-on"]).not.toMatch(/-latest$/);
    expect(only.steps.some((step) => step.run === "node scripts/rerun-unacquired.mjs")).toBe(true);
  });
});
