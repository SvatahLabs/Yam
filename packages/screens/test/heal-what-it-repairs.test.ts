/**
 * Heal says what it can do (W5-407, W5-408): a run whose only failure is a
 * missing input ("data": `needs an input "email"`) was offered "Heal run
 * <id>", and Heal review then had nothing to propose: healing repairs the
 * controls a run could not find, not an input it was not given. And the
 * status kept "Healing run <id>." after the healer had finished.
 */
import { describe, expect, it } from "vitest";
import { actionById, endsAnswer, fakeService, screenById, type ScreenStateBase } from "../src/index.js";

type Stepped = ScreenStateBase & { readonly steps: ReadonlyArray<{ readonly failureClass?: { readonly tone: string; readonly label: string } }> };

describe("Heal is offered for what it can repair (W5-407)", () => {
  it("offers Heal run for a run that could not find a control, and not for one that failed on a missing input", async () => {
    const loaded = (await screenById("run").load(fakeService())) as Stepped;
    // A run in view, its failed step one that could not find its control.
    const run = { ...loaded, runId: "01k4h9m2ptw3", steps: [{}, { failureClass: { tone: "fail", label: "locator" } }] } as Stepped;
    const heal = actionById("heal.run")!;
    expect(heal.availableWhen(run)).toBe(true);
    const data: Stepped = { ...run, steps: run.steps.map((one) => (one.failureClass === undefined ? one : { ...one, failureClass: { tone: "fail", label: "data" } })) };
    expect(heal.availableWhen(data)).toBe(false);
    expect(heal.unavailable?.(data)).toBe("Healing repairs controls a run could not find. This run failed on something else (data), which healing cannot repair.");
  });
});

describe("the healer's end ends \"Healing run …\" (W5-408)", () => {
  it("ends the heal's answer when the healer says it has finished", () => {
    const shown = { screen: "heal", status: "1 proposal" } as unknown as ScreenStateBase;
    expect(endsAnswer({ ok: true, from: "heal.run" }, { kind: "heal.summary" }, shown, shown)).toBe(true);
    expect(endsAnswer({ ok: true, from: "heal.run" }, { kind: "heal.finished" }, shown, shown)).toBe(true);
    expect(endsAnswer({ ok: true, from: "heal.run" }, { kind: "heal.proposal" }, shown, shown)).toBe(false);
  });
});
