/**
 * A stop ends a recording (W2-05, computer-control design §8 step 3).
 *
 * An agent's `yam_record` is in the MCP server's process, and its signal
 * stopped the session only while it waited on a person's click or a
 * reviewer: a stop left it grounding with a model and acting on the page to
 * its end. The session now hears a stop between steps, as the executor does
 * (the MCP server's test shows that, `packages/mcp/test/run-stop.test.ts`),
 * and also before a step acts, because grounding its targets can take a model
 * seconds.
 *
 * Here the stop comes while the model grounds the step's target, on a
 * recorded page that throws if it is ever asked to act: the step must not
 * act, and what was grounded for it must not be written.
 */
import { describe, expect, it } from "vitest";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BindingsStore } from "@svatah/yam-bindings";
import { fakeGateway } from "@svatah/yam-gateway";
import { SCHEMA_VERSION, planHash, type Plan, type Step } from "@svatah/yam-schema";
import { record } from "../src/index.js";
import { RecordedSurface, recordedPage } from "./recorded-surface.js";

/** One story of one step that types into the username field, which has no binding yet. */
function typingPlan(): Plan {
  const step = {
    id: "s1",
    storyName: "Sign in",
    line: 2,
    text: 'Type "someone" into the username field',
    action: "type",
    target: { ref: "login.username-field", phrase: "the username field", status: "unbound" },
    args: { text: "someone" },
    timeoutMs: 5_000,
    origin: { tier: 1, rule: "type", confidence: 1 },
  } as unknown as Step;
  const withoutHash = {
    schemaVersion: SCHEMA_VERSION,
    generatedAt: "1970-01-01T00:00:00.000Z",
    project: "test",
    stories: [{ name: "Sign in", kind: "story", file: "flows/a.flow", meta: { enabled: true, onFailure: "stop", tags: [] }, steps: [step] }],
    compositions: {},
    runs: { "flows/a.flow": ["Sign in"] },
    targets: {},
    apis: [],
    customSteps: [],
  };
  return { ...withoutHash, hash: planHash(withoutHash as unknown as Omit<Plan, "hash">) } as unknown as Plan;
}

describe("a stop ends a recording (W2-05)", () => {
  it("does not act on a step whose target was grounded as the stop came, and writes nothing for it", async () => {
    const dir = mkdtempSync(join(tmpdir(), "yam-record-stop-"));
    try {
      const person = new AbortController();
      // The model answers as the person stops.
      const gateway = fakeGateway({
        answer: () => {
          person.abort();
          return { ref: "r10", why: "the recorded fixture says so", confidence: 0.95 };
        },
      });
      const report = await record({
        plan: typingPlan(),
        surface: new RecordedSurface(recordedPage("/login")),
        store: BindingsStore.load(dir),
        gateway,
        signal: person.signal,
      });
      expect(report.stoppedBecause, JSON.stringify(report.steps)).toBe('The session was stopped before Sign in · Type "someone" into the username field acted.');
      expect(report.steps, "the step acted after the stop").toEqual([]);
      expect(report.written).toEqual([]);
      expect(readdirSync(dir), "a binding no step proved was written").toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
