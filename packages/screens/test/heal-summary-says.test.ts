/**
 * Heal's summary says what the healer found, as a person would (W5-600).
 *
 * The service ends a heal with `heal.finished`, its counts in `report.totals`
 * (repaired, regrounded, unrepaired) and whether they were written in
 * `report.applied`. The fold read `repaired` and `unrepaired` off the event
 * itself, where they never are, so every heal ended "0 bindings repaired, 0
 * still failing." under the proposals it had just listed; and a proposal is
 * not a repair until it is applied.
 */
import { describe, expect, it } from "vitest";
import { applyHealEvent, fakeService, screenById, type HealState } from "../src/index.js";

const loaded = async (): Promise<HealState> => (await screenById("heal").load(fakeService())) as HealState;
const finished = (totals: { repaired: number; regrounded: number; unrepaired: number }, applied = false) =>
  ({ kind: "heal.finished", healId: "h_1", report: { applied, inputs: totals.repaired + totals.regrounded + totals.unrepaired, totals, results: [] } }) as never;

describe("Heal's summary (W5-600)", () => {
  it("reads the counts off heal.finished's report, a re-grounded binding among the repaired", async () => {
    const state = applyHealEvent(await loaded(), finished({ repaired: 2, regrounded: 1, unrepaired: 2 }));
    expect(state.report).toMatchObject({ repaired: 3, unrepaired: 2 });
  });

  it("says a proposal is not yet written, and how many it found no repair for", async () => {
    expect(applyHealEvent(await loaded(), finished({ repaired: 2, regrounded: 1, unrepaired: 2 })).report?.message).toBe(
      "Yam found a repair for 3 bindings and none for 2. Nothing is written until you apply a proposal.",
    );
    expect(applyHealEvent(await loaded(), finished({ repaired: 1, regrounded: 0, unrepaired: 0 })).report?.message).toBe(
      "Yam found a repair for 1 binding. Nothing is written until you apply a proposal.",
    );
  });

  it("says what was written once applied", async () => {
    expect(applyHealEvent(await loaded(), finished({ repaired: 2, regrounded: 0, unrepaired: 0 }, true)).report?.message).toBe("Yam repaired 2 bindings and saved them.");
    expect(applyHealEvent(await loaded(), finished({ repaired: 1, regrounded: 0, unrepaired: 1 }, true)).report?.message).toBe(
      "Yam repaired 1 binding and saved it, and found no repair for 1.",
    );
  });

  it("says when there was nothing to repair, or no repair was found", async () => {
    expect(applyHealEvent(await loaded(), finished({ repaired: 0, regrounded: 0, unrepaired: 0 })).report?.message).toBe(
      "Nothing to repair: no step of this run failed to find its control.",
    );
    expect(applyHealEvent(await loaded(), finished({ repaired: 0, regrounded: 0, unrepaired: 2 })).report?.message).toBe("Yam found no repair for 2 bindings.");
  });

  it("keeps a sentence the event brings, and says a re-run's result in words", async () => {
    const said = applyHealEvent(await loaded(), { kind: "heal.summary", repaired: 3, unrepaired: 1, message: "Said by the service." } as never);
    expect(said.report).toEqual({ repaired: 3, unrepaired: 1, message: "Said by the service." });
    const proposed = (verified: boolean) =>
      applyHealEvent(said, { kind: "heal.proposal", proposal: { id: "checkout.pay", method: "relocalize", before: [], after: [], verified } } as never).proposal?.verified?.label;
    expect([proposed(true), proposed(false)]).toEqual(["passed", "failed"]);
  });
});
