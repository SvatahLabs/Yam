/**
 * Heal review's run row says what the run was, or leaves out what is not
 * known (W5-606; c57's frames heal-proposals-*).
 *
 * A run begun with `yam run --story <name>` writes one "(selected)" entry in
 * its summary's flows, so Heal, which reads no results, knew no flow or story
 * for it, and its row read "— · 12 h ago": a dash where a person reads what
 * was run.
 */
import { describe, expect, it } from "vitest";
import { fakeService, screenById, type HealState } from "../src/index.js";

const loaded = async (runs: unknown[]): Promise<HealState> => (await screenById("heal").load(fakeService({ runs } as never))) as HealState;
const failed = (runId: string, flows: Record<string, unknown>): unknown => ({ runId, behavior: "test", flows, totals: { passed: 6, failed: 1 }, endedAt: "2026-09-09T06:35:15.135Z" });

describe("Heal review's run row (W5-606)", () => {
  it("leaves out what the run was when its summary does not say, rather than a dash", async () => {
    const state = await loaded([failed("comp", { "(selected)": { failed: 1, passed: 6 } })]);
    expect(state.candidates.map((one) => one.subject)).toEqual([""]);
  });

  it("names the flows a run's summary does say", async () => {
    const state = await loaded([failed("r2", { "flows/checkout.flow": { failed: 1 } })]);
    expect(state.candidates.map((one) => one.subject)).toEqual(["checkout.flow"]);
  });
});
