/**
 * No coordinate in a flow (computer-control CC-13, design §15; CA-K07).
 *
 * "No coordinate ever enters a flow": *Save as automation* writes what was
 * acted on, never where on a screen, and replay never dispatches display input
 * from a flow. This is the repository half of it: no committed proposal or
 * plan — nor anything a compile makes of the committed trajectories — holds a
 * coordinate.
 *
 * What it reads, every file `git` tracks, so a fixture added tomorrow is read
 * without anybody adding it here:
 *
 * - every `.json` file, and every line of every `.jsonl` file, that parses as
 *   a plan (`planSchema`, packages/schema/src/ir.ts), a story (`storySchema`)
 *   or a proposal (`proposalSchema`, packages/schema/src/proposal.ts) — today
 *   packages/host-playwright/test/project/plan.json, the plan the fixture
 *   compile writes (scripts/compile-fixtures.mjs, held to the compiler by
 *   fixture-plans.test.ts);
 * - every line that pairs a sentence with the step it compiles to
 *   (`{ text, step: { action } }`): the compiler's goldens,
 *   evals/compiler/golden.jsonl, which are the plan a gate compares a compile
 *   with;
 * - the schema's own fixtures, packages/schema/test/fixtures.ts: its `plan`,
 *   `story` and `proposal`, which the round-trip tests publish as the shape of
 *   each;
 * - the proposal the compiler makes of every committed trajectory (a `.jsonl`
 *   whose every line is a `trajectoryLineSchema` line, today
 *   docs/spec/surface-first/evidence/trajectory.jsonl): what `yam explore` and
 *   *Save as automation* would write under `proposals/` from it. Nothing
 *   commits a proposal a gate writes — `yam explore`'s goes to a temporary
 *   project — so compiling the committed trajectories is how what a gate
 *   writes is read here.
 *
 * What a coordinate is, is `coordinatesIn` (packages/schema/src/coordinates.ts),
 * one definition the broker's promotion test and the CLI's scenario 7 read
 * too: a `{ x, y }` without a width or height, anything in display space, a
 * pair of numbers or a "412,86" under a key that names a place (`at`, `point`,
 * `from`, `to`, `origin`, `position`, …), a `by: "coords"` binding candidate,
 * and in a sentence a pair of whole numbers after `at`, `to` or `from` or in
 * brackets. A fingerprint's `box`, a context's `viewport`, and numbers under
 * any other key — timeouts, counts, indexes, scores — are not.
 *
 * Shown to bite in the last two tests, on copies with a coordinate put in: the
 * committed plan with a step argument `at: "412,86"`, and the schema's
 * proposal with a `coords` candidate and a "Click at 412, 86" line; the check
 * names each file. The same was shown on the committed files themselves (the
 * CA-K07 commit says how).
 */
import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { coordinatesIn, planSchema, proposalSchema, storySchema, type CoordinateFinding } from "@svatah/yam-schema";
import { compileTrajectory, trajectoryLineSchema } from "@svatah/yam-trajectory";
import * as schemaFixtures from "../../../packages/schema/test/fixtures.js";
import { REPO_ROOT, fromRoot } from "../src/repo.js";

/** Every path `git` tracks, repository-relative. */
function trackedFiles(): string[] {
  return execFileSync("git", ["ls-files", "-z"], { cwd: REPO_ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
    .split("\0")
    .filter((line) => line !== "");
}

/** What a value is, when it is one of the things a flow is made of. */
function kindOf(value: unknown): string | undefined {
  if (planSchema.safeParse(value).success) return "a plan";
  if (proposalSchema.safeParse(value).success) return "a proposal";
  if (storySchema.safeParse(value).success) return "a story";
  if (typeof value === "object" && value !== null) {
    const pair = value as { text?: unknown; step?: { action?: unknown } };
    if (typeof pair.text === "string" && typeof pair.step?.action === "string") return "a compiled step";
  }
  return undefined;
}

interface Read {
  /** Each file read, and what was in it. */
  readonly files: ReadonlyMap<string, readonly string[]>;
  /** Each coordinate, by file. */
  readonly findings: ReadonlyArray<{ readonly file: string } & CoordinateFinding>;
}

/**
 * Read `paths` (repository-relative, or absolute for a copy): every plan,
 * story, proposal and compiled step in them, and every committed trajectory
 * compiled to the proposal it makes.
 */
function readFlows(paths: readonly string[]): Read {
  const files = new Map<string, string[]>();
  const findings: Array<{ file: string } & CoordinateFinding> = [];
  const note = (file: string, kind: string, value: unknown, where: string): void => {
    files.set(file, [...(files.get(file) ?? []), kind]);
    for (const found of coordinatesIn(value, where)) findings.push({ file, ...found });
  };

  for (const path of paths) {
    if (!path.endsWith(".json") && !path.endsWith(".jsonl")) continue;
    let text: string;
    try {
      text = readFileSync(path.startsWith("/") ? path : fromRoot(path), "utf8");
    } catch {
      continue;
    }
    if (path.endsWith(".json")) {
      let value: unknown;
      try {
        value = JSON.parse(text);
      } catch {
        continue;
      }
      const kind = kindOf(value);
      if (kind !== undefined) note(path, kind, value, "$");
      continue;
    }
    const lines = text.split("\n").filter((line) => line.trim() !== "");
    const values: unknown[] = [];
    for (const line of lines) {
      try {
        values.push(JSON.parse(line));
      } catch {
        values.push(undefined);
      }
    }
    values.forEach((value, index) => {
      const kind = kindOf(value);
      if (kind !== undefined) note(path, kind, value, `line ${String(index + 1)}`);
    });
    // A trajectory: what a compile of it writes under proposals/.
    const parsed = values.map((value) => trajectoryLineSchema.safeParse(value));
    if (values.length > 0 && parsed.every((one) => one.success)) {
      const compiled = compileTrajectory(parsed.map((one) => one.data!), { now: "2026-10-14T00:00:00.000Z" });
      note(path, "a trajectory's compiled proposal", compiled.proposal, "compiled proposal");
    }
  }
  return { files, findings };
}

const tracked = trackedFiles();

describe("no coordinate in a flow (CC-13, CA-K07)", () => {
  const read = readFlows(tracked);

  it("reads the fixtures it says it reads, so it is not vacuously green", () => {
    expect(tracked.length).toBeGreaterThan(100);
    expect(read.files.get("packages/host-playwright/test/project/plan.json")).toContain("a plan");
    expect(read.files.get("evals/compiler/golden.jsonl")?.length).toBeGreaterThan(100);
    expect(read.files.get("docs/spec/surface-first/evidence/trajectory.jsonl")).toContain("a trajectory's compiled proposal");
  });

  it("finds no coordinate in any committed plan, story, proposal, compiled step or compiled trajectory", () => {
    expect(read.findings.map((one) => `${one.file} ${one.path}: ${one.what}`)).toEqual([]);
  });

  it("finds none in the schema's own plan, story and proposal fixtures", () => {
    for (const [name, value] of [
      ["plan", schemaFixtures.plan],
      ["story", schemaFixtures.story],
      ["proposal", schemaFixtures.proposal],
    ] as const) {
      expect(coordinatesIn(value, `packages/schema/test/fixtures.ts#${name}`)).toEqual([]);
    }
  });

  /*
   * The check, biting. Copies of a committed plan and of the schema's proposal,
   * each with a coordinate put in the way a promoted pixel action would put
   * one, read alongside everything committed: the check names each copy, and
   * only them.
   */
  it("fails on a plan and a proposal with a coordinate put in, naming each file", () => {
    const dir = mkdtempSync(join(tmpdir(), "yam-no-coordinate-"));
    try {
      const plan = JSON.parse(readFileSync(fromRoot("packages/host-playwright/test/project/plan.json"), "utf8")) as {
        stories: Array<{ steps: Array<{ args: Record<string, unknown> }> }>;
      };
      // A step argument is a value reference, and a literal's value a string: where a plan could hold a point.
      plan.stories[0]!.steps[0]!.args["at"] = { kind: "literal", value: "412,86" };
      expect(planSchema.safeParse(plan).success, "the mutated plan is still a plan, so it is read as one").toBe(true);
      const planCopy = join(dir, "plan-with-a-point.json");
      writeFileSync(planCopy, JSON.stringify(plan));

      const proposal = structuredClone(schemaFixtures.proposal);
      proposal.flow = `${proposal.flow}  Click at 412, 86\n`;
      proposal.bindings[0]!.entries[0]!.candidates.push({ by: "coords", value: "412,86", score: 0.1 });
      const proposalCopy = join(dir, "proposal-with-a-point.json");
      writeFileSync(proposalCopy, JSON.stringify(proposal));

      const bitten = readFlows([...tracked, planCopy, proposalCopy]);
      expect(bitten.files.get(planCopy)).toEqual(["a plan"]);
      expect(bitten.files.get(proposalCopy)).toEqual(["a proposal"]);
      expect([...new Set(bitten.findings.map((one) => one.file))].sort()).toEqual([planCopy, proposalCopy].sort());
      expect(bitten.findings.filter((one) => one.file === planCopy).map((one) => one.path)).toEqual(["$.stories[0].steps[0].args.at.value"]);
      expect(bitten.findings.filter((one) => one.file === proposalCopy).map((one) => one.what)).toEqual([
        'a point in words: "at 412, 86"',
        'a binding candidate by coordinates: "412,86"',
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("counts what is a coordinate and leaves what is not", () => {
    // A coordinate, every way a flow could hold one.
    expect(coordinatesIn({ at: { x: 1, y: 2 } })).toHaveLength(1);
    expect(coordinatesIn({ at: { x: 1, y: 2, space: "display", display: ":99" } })).toHaveLength(2);
    expect(coordinatesIn({ from: [10, 20] })).toHaveLength(1);
    expect(coordinatesIn({ point: "10,20" })).toHaveLength(1);
    expect(coordinatesIn({ by: "coords", value: "10,20", score: 0.1 })).toHaveLength(1);
    expect(coordinatesIn("story: s\n  Drag the card to (300, 40)\n")).toHaveLength(1);
    // Not one: an element's geometry, a viewport, a timeout, a count, a size, a sentence with one number.
    expect(coordinatesIn({ fingerprint: { box: [40, 120, 240, 32] }, context: { viewport: [1280, 720] } })).toEqual([]);
    expect(coordinatesIn({ timeoutMs: 5000, count: 2, retries: [1, 2], region: { x: 0, y: 0, width: 10, height: 10 } })).toEqual([]);
    expect(coordinatesIn("story: s\n  Wait 3 seconds\n  Click the 2nd row\n")).toEqual([]);
    // The grammar's expectation of where a named element is, and a script's own brackets (evals/compiler/golden.jsonl).
    expect(coordinatesIn({ text: "The sign in button should be at 40, 180", step: { expect: { predicate: { kind: "location", numbers: [40, 180] } } } })).toEqual([]);
    expect(coordinatesIn('Run the script "window.scrollTo(0, 0)"')).toEqual([]);
  });
});
