/**
 * One label, one thing it does (W5-342).
 *
 * Record mode's bar showed "Stop recording" twice, side by side: `capture.stop`
 * (with S) and `record.stop`. Both were offered for the same session, so a
 * person had two buttons with one name and no way to tell which to press —
 * and the one with the key called the capture's route on a binding session,
 * which left its pending grounding unanswered.
 *
 * The rule, rather than the instance: on no screen, in no mode, are two
 * available actions called the same.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SCREENS, actionById, fakeService, screenById, type Action, type FakeResponses, type ScreenParams, type ScreenStateBase } from "../src/index.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURES = JSON.parse(readFileSync(join(HERE, "fixtures", "fixtures-project.json"), "utf8")) as FakeResponses;

/** The states worth asking about: Session's modes, with a recording running and without. */
const PARAMS: Readonly<Record<string, readonly ScreenParams[]>> = {
  session: [
    { mode: "do" },
    { mode: "record" },
    { mode: "record", sessionId: "rec-1" },
    { mode: "record", sessionId: "rec-1", capturing: true },
    { mode: "say" },
  ],
};

const offered = (actions: readonly Action[], state: ScreenStateBase, mode: unknown): Action[] =>
  actions.filter(
    (one) => (typeof mode !== "string" || one.modes === undefined || one.modes.includes(mode as never)) && one.availableWhen(state),
  );

const twins = (actions: readonly Action[]): string[] => {
  const by = new Map<string, string[]>();
  for (const one of actions) by.set(one.label, [...(by.get(one.label) ?? []), one.id]);
  return [...by.entries()].filter(([, ids]) => ids.length > 1).map(([label, ids]) => `"${label}": ${ids.join(", ")}`);
};

describe("one label, one action (W5-342)", () => {
  it("offers no two available actions with one label, on any screen in any mode", async () => {
    const found: string[] = [];
    for (const screen of SCREENS) {
      for (const params of PARAMS[screen.id] ?? [{}]) {
        const state = await screen.load(fakeService(FIXTURES), params);
        for (const twin of twins(offered(screen.actions, state, params["mode"]))) {
          found.push(`${screen.id} ${JSON.stringify(params)}: ${twin}`);
        }
      }
    }
    expect(found).toEqual([]);
  });

  it("offers one Stop recording in Record, whichever kind of session runs", async () => {
    for (const params of [{ mode: "record", sessionId: "rec-1" }, { mode: "record", sessionId: "rec-1", capturing: true }] as const) {
      const state = await screenById("session").load(fakeService(FIXTURES), params);
      const stops = offered(screenById("session").actions, state, "record").filter((one) => one.label === "Stop recording");
      expect(stops.map((one) => one.id), JSON.stringify(params)).toEqual(["capture.stop"]);
    }
  });

  it("stops a binding session by its own route, which answers the grounding it was waiting on", async () => {
    const binding = fakeService(FIXTURES);
    await actionById("capture.stop")!.run(binding, { sessionId: "rec-1" });
    expect(binding.calls.map((one) => one.method)).toContain("postRecordByIdStop");
    expect(binding.calls.map((one) => one.method)).not.toContain("postCaptureByIdStop");

    const capture = fakeService(FIXTURES);
    await actionById("capture.stop")!.run(capture, { sessionId: "cap-1", capturing: true });
    expect(capture.calls.map((one) => one.method)).toContain("postCaptureByIdStop");
  });

  it("offers Disconnect only when something is connected", async () => {
    const nothing = fakeService({
      ...FIXTURES,
      surface: { ...FIXTURES.surface, sessions: { schemaVersion: "1.0", requestId: "r", status: "succeeded", result: { sessions: [] } } },
    });
    for (const mode of ["do", "record", "say"]) {
      const state = await screenById("session").load(nothing, { mode });
      expect(actionById("surface.disconnect")!.availableWhen(state), `${mode}, nothing connected`).toBe(false);
    }
    const recording = await screenById("session").load(nothing, { mode: "record", sessionId: "rec-1" });
    // A recording's own session is the service's browser, which Stop ends; Disconnect has nothing of the broker's to close (W5-564).
    expect(actionById("surface.disconnect")!.availableWhen(recording), "record, rec-1 running").toBe(false);
  });
});
