/**
 * A stop ends a heal (W2-05, computer-control design §8 step 3).
 *
 * An agent's `yam_heal` is in the MCP server's process, and nothing there
 * heard a person's stop: the heal opened a session for every failure,
 * replayed and relocalized each, and applied its repairs after the stop. The
 * job now takes a signal. The failure under way is finished; none after it is
 * begun, and no repair is written, whatever was found before the stop.
 *
 * Here the stop comes while the first of two failures is replayed — the
 * replayer stands in for the runtime's and the regrounder for a model, so the
 * first failure is repaired in memory — and the job is asked to apply. The
 * replay's own steps hearing the stop is the runtime replayer's, and the MCP
 * server's test shows it (`packages/mcp/test/run-stop.test.ts`).
 */
import { afterEach, describe, expect, it } from "vitest";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { AgentSurface } from "@svatah/yam-surface";
import { clearRegrounder, clearReplayer, heal, registerRegrounder, registerReplayer, type HealInput } from "../src/index.js";

const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "evals", "fixtures", "bindings", "home", "sign-in-button.yaml");

afterEach(() => {
  clearReplayer();
  clearRegrounder();
});

const failure = (stepId: string): HealInput => ({
  id: "home.sign-in-button",
  phrase: "the sign in button",
  source: "run",
  url: "http://app.test/",
  tried: ["testid"],
  contextDrift: false,
  story: "Sign in",
  stepId,
});

describe("a stop ends a heal (W2-05)", () => {
  it("begins no failure after the stop, and writes no repair", async () => {
    const bindings = mkdtempSync(join(tmpdir(), "yam-heal-stop-"));
    try {
      mkdirSync(join(bindings, "home"), { recursive: true });
      cpSync(FIXTURE, join(bindings, "home", "sign-in-button.yaml"));
      const before = readFileSync(join(bindings, "home", "sign-in-button.yaml"), "utf8");
      const person = new AbortController();
      // The person stops while the first failure is replayed; the replay itself gets there.
      registerReplayer({
        name: "stand-in",
        toFailure: async () => {
          person.abort();
          return "reached";
        },
      });
      // Relocalization finds nothing on an empty page, and the stand-in for a model repairs it.
      registerRegrounder({
        name: "stand-in",
        ground: async (request) => ({ ...request.entry, candidates: [{ by: "testid", attribute: "data-testid", value: "sign-in-moved", score: 0.98 }] }),
      });
      let opened = 0;
      const surface = { snapshot: async () => ({ nodes: [] }), close: async () => undefined } as unknown as AgentSurface;

      const report = await heal({
        bindingsDir: bindings,
        inputs: [failure("s1"), failure("s2")],
        apply: true,
        open: async () => {
          opened += 1;
          return surface;
        },
        signal: person.signal,
      });

      expect(opened, "a session was opened for a failure after the stop").toBe(1);
      expect(report.results.map((one) => one.outcome)).toEqual(["regrounded"]);
      expect(report.applied, "the heal applied its repair after the stop").toBe(false);
      expect(readFileSync(join(bindings, "home", "sign-in-button.yaml"), "utf8")).toBe(before);
    } finally {
      rmSync(bindings, { recursive: true, force: true });
    }
  });
});
