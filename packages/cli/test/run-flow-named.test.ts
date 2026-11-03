/**
 * W5-179 — `yam run --flow <name>` that names no flow of the project.
 *
 * The plan keys its runs by the flow's path in the project (`flows/a.flow`).
 * A `--flow` that matched none of them ran nothing, said "0 passed, 0 failed,
 * 0 skipped", exited 0, and wrote a run the app lists as passed: a typo in a
 * CI job's flow name was a green build. It is refused now, before anything is
 * written, with the flows it could have named.
 */
import { describe, expect, it } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EXIT } from "@svatah/yam-bindings-cli";
import { main } from "../src/index.js";

async function cli(...argv: string[]): Promise<{ code: number; out: string; err: string }> {
  let out = "";
  let err = "";
  const code = await main(argv, {
    out: (text) => (out += `${text}\n`),
    err: (text) => (err += `${text}\n`),
  });
  return { code, out, err };
}

function project(): string {
  const dir = mkdtempSync(join(tmpdir(), "yam-run-flow-"));
  mkdirSync(join(dir, "flows"), { recursive: true });
  writeFileSync(join(dir, "yam.config.yaml"), 'schemaVersion: "1.0.0"\napp: { baseUrl: "about:blank" }\n', "utf8");
  writeFileSync(join(dir, "flows", "a.flow"), 'story: One\n  Go to "about:blank"\n\ntest: One\n', "utf8");
  writeFileSync(join(dir, "flows", "b.flow"), 'story: Two\n  Go to "about:blank"\n\ntest: Two\n', "utf8");
  return dir;
}

describe("yam run --flow names a flow of the project (W5-179)", () => {
  it("a --flow that is no flow is refused, before a run is written, with the flows it could name", async () => {
    const dir = project();
    const { code, out, err } = await cli("run", dir, "--host", "none", "--flow", "b.flow");
    expect(code).toBe(EXIT.usage);
    expect(err).toContain("There is no flow b.flow in this project, so nothing would run.");
    expect(err).toContain("flows/a.flow, flows/b.flow");
    // The command it offers runs the flow whose file has the name given.
    expect(err).toContain(`→ yam run ${dir} --flow flows/b.flow`);
    expect(`${out}${err}`).not.toMatch(/0 passed/);
    expect(existsSync(join(dir, "runs"))).toBe(false);
  });

  it("one wrong name among right ones is refused too, by its name", async () => {
    const dir = project();
    const { code, err } = await cli("run", dir, "--host", "playwright", "--flow", "flows/a.flow", "--flow", "flows/c.flow");
    expect(code).toBe(EXIT.usage);
    expect(err).toContain("There is no flow flows/c.flow in this project");
    expect(err).not.toContain("no flow flows/a.flow");
    expect(existsSync(join(dir, "runs"))).toBe(false);
  });
});
