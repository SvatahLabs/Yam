/**
 * Record's bar says what Record is doing (W5-331).
 *
 * A capture begun at a terminal (`yam record`) reaches an open, empty Record
 * as `capture.started`, then `capture.step` and `capture.finished`. Both
 * renderers folded those into the record half alone, so the mode row said
 * "recording · 2" while the bar kept the subtitle Record loaded with —
 * "Nothing connected yet · ready to record" — through the capture and after
 * it. `applySessionEvent` folds the event and says the bar again from the
 * same state the row reads.
 */
import { describe, expect, it } from "vitest";
import { ACTIONS, applySessionEvent, fakeService, screenById, type FakeResponses, type SessionState } from "../src/index.js";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURES = JSON.parse(readFileSync(join(HERE, "fixtures", "fixtures-project.json"), "utf8")) as FakeResponses;

async function emptyRecord(): Promise<SessionState> {
  return (await screenById("session").load(fakeService(FIXTURES), { mode: "record" })) as SessionState;
}

describe("Record's bar follows a capture begun at a terminal (W5-331)", () => {
  it("loads saying it is ready, with no session", async () => {
    const state = await emptyRecord();
    expect(state.record.sessionId).toBeUndefined();
    expect(state.subtitle).toBe("Nothing connected yet · ready to record");
  });

  it("says it is recording once the capture starts, and while its steps arrive", async () => {
    const started = applySessionEvent(await emptyRecord(), { kind: "capture.started", sessionId: "cap-1" });
    expect(started.record.capturing).toBe(true);
    expect(started.subtitle).toBe("Recording what you do");
    // Named as a person knows it, never by its id (W5-333).
    expect(started.subtitle).not.toContain("cap-1");
    const stepped = applySessionEvent(started, { kind: "capture.step", sessionId: "cap-1", sentence: "Click the Search box" });
    expect(stepped.subtitle).toBe("Recording what you do");
    expect(stepped.status).toBe("Yam writes down what you do, as steps you can run again.");
  });

  it("says the flow is written once it stops, and never what Bind targets does", async () => {
    const started = applySessionEvent(await emptyRecord(), { kind: "capture.started", sessionId: "cap-1" });
    const finished = applySessionEvent(started, { kind: "capture.finished", sessionId: "cap-1", captured: { file: "flows/boots.flow", story: "Find boots", steps: ["Click the Search box"], bound: [], unbound: [] } });
    expect(finished.record.capturing).toBe(false);
    expect(finished.subtitle).toBe("Recording finished · flow written");
    expect(finished.status).not.toContain("binds each step");
  });

  it("says the recording stopped when the capture fails", async () => {
    const started = applySessionEvent(await emptyRecord(), { kind: "capture.started", sessionId: "cap-1" });
    const failed = applySessionEvent(started, { kind: "capture.failed", sessionId: "cap-1", message: "The browser closed." });
    expect(failed.subtitle).toBe("Recording stopped");
    expect(failed.status).not.toContain("binds each step");
  });

  it("leaves Do's bar as it is: Do's status is the surface's own sentence", async () => {
    const doing = (await screenById("session").load(fakeService(FIXTURES), { mode: "do" })) as SessionState;
    const after = applySessionEvent(doing, { kind: "capture.step", sentence: "Click the Search box" });
    expect(after.status).toBe(doing.status);
  });
});

/* Bind targets' status names what it binds, never the session's id or a "?" (W5-333). */
describe("Bind targets says what started in words (W5-333)", () => {
  const bind = ACTIONS.find((one) => one.id === "record.start")!;
  it("names the flow it binds, not the session", async () => {
    const outcome = await bind.run(fakeService(FIXTURES), { file: "flows/checkout.flow" });
    expect(outcome.message).toBe("Binding the targets in checkout.flow.");
    expect(outcome.message).not.toContain("rec-1");
  });
  it("says nothing is being bound where the service named no session", async () => {
    const service = fakeService(FIXTURES);
    (service as unknown as { postRecord: () => Promise<unknown> }).postRecord = async () => ({});
    const outcome = await bind.run(service, {});
    expect(outcome.message).toBe("The service named no recording session, so nothing is being bound.");
  });
});
