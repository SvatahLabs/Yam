/**
 * `llms.txt` and `llms-full.txt` are generated from the docs and committed, so
 * the site can serve them as they are (release-0.2.12 § 5); this keeps them
 * current, as `pnpm docs:check` does in the gate.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { fromRoot, REPO_ROOT } from "../src/repo.js";

describe("llms.txt and llms-full.txt (release-0.2.12 § 5)", () => {
  it("are what the docs make now (`pnpm llms:build`)", () => {
    const said = execFileSync(process.execPath, [fromRoot("scripts", "llms.mjs"), "--check"], { cwd: REPO_ROOT, encoding: "utf8" });
    expect(said).toContain("are current");
  });

  it("lead an agent to the Agent guide", () => {
    const index = readFileSync(fromRoot("llms.txt"), "utf8");
    expect(index).toMatch(/^# Yam\n\n> /);
    expect(index).toContain("docs/agents/guide.md");
    const full = readFileSync(fromRoot("llms-full.txt"), "utf8");
    expect(full.indexOf("# Agent guide")).toBeGreaterThan(-1);
    expect(full.indexOf("# Agent guide")).toBeLessThan(full.indexOf("# MCP tools, by profile"));
    // Every link stands alone wherever the file is served.
    expect([...full.matchAll(/\]\((?![a-z]+:|#)([^)]+)\)/g)].map((one) => one[1])).toEqual([]);
  });
});
