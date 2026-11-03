/**
 * An action takes what its screen shows, by one rule both renderers call
 * (W5-374).
 *
 * Record's one Stop recording chose a capture's route, and said the flow was
 * being written, only when `args.capturing` was true, and stopped
 * `args.sessionId`. The app and the cockpit passed the screen's parameters,
 * and a capture begun at a terminal reaches Record as `capture.started`, which
 * the model folds into the state. So the button was offered — `availableWhen`
 * reads the state — and answered "No recording session is open.", or, given
 * the capture's id alone, "Stopped the recording session.", a binding
 * session's words. `argsFor` is what both renderers call now; these cases go
 * through it, with the state the event made, and never pass `capturing`.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { actionById, applyRecordEvent, argsFor, fakeService, screenById, type FakeResponses, type ScreenParams, type SessionState } from "../src/index.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURES = JSON.parse(readFileSync(join(HERE, "fixtures", "fixtures-project.json"), "utf8")) as FakeResponses;

const stops = (service: ReturnType<typeof fakeService>): unknown[][] =>
  service.calls.filter((one) => one.method === "postCaptureByIdStop" || one.method === "postRecordByIdStop").map((one) => [one.method, one.args[0]]);

async function stopIn(params: ScreenParams, event?: { kind: string; sessionId: string }): Promise<{ message: string; stops: unknown[][] }> {
  const service = fakeService(FIXTURES);
  const loaded = (await screenById("session").load(service, params)) as SessionState;
  const state = event === undefined ? loaded : { ...loaded, record: applyRecordEvent(loaded.record, event) };
  const action = actionById("capture.stop")!;
  expect(action.availableWhen(state), "Stop recording is offered").toBe(true);
  const outcome = await action.run(service, argsFor(action, state, { ...params }));
  return { message: outcome.message, stops: stops(service) };
}

describe("Stop recording takes the session Record shows (W5-374)", () => {
  it("stops a capture begun at a terminal, on the capture's route, and says its flow is being written", async () => {
    expect(await stopIn({ mode: "record" }, { kind: "capture.started", sessionId: "cap-1" })).toEqual({
      message: "Stopping; the flow and its bindings are being written.",
      stops: [["postCaptureByIdStop", "cap-1"]],
    });
  });

  it("says the capture's words when Record was opened on the capture's id, `capturing` not passed", async () => {
    expect(await stopIn({ mode: "record", sessionId: "cap-1" }, { kind: "capture.started", sessionId: "cap-1" })).toEqual({
      message: "Stopping; the flow and its bindings are being written.",
      stops: [["postCaptureByIdStop", "cap-1"]],
    });
  });

  it("stops a binding session on its own route, which answers the grounding it waits on", async () => {
    expect(await stopIn({ mode: "record", sessionId: "rec-1" })).toEqual({
      message: "Stopped the recording session.",
      stops: [["postRecordByIdStop", "rec-1"]],
    });
  });

  it("leaves what it is given alone for an action that takes nothing from its screen", async () => {
    const state = await screenById("flows").load(fakeService(FIXTURES), {});
    expect(argsFor(actionById("run.flow")!, state, { file: "flows/a.flow" })).toEqual({ file: "flows/a.flow" });
  });
});
