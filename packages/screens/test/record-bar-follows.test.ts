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
import { applySessionEvent, fakeService, screenById, type FakeResponses, type SessionState } from "../src/index.js";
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
    expect(started.subtitle).toBe("Session cap-1 · recording");
    const stepped = applySessionEvent(started, { kind: "capture.step", sessionId: "cap-1", sentence: "Click the Search box" });
    expect(stepped.subtitle).toBe("Session cap-1 · recording");
    expect(stepped.status).toBe("Yam writes down what you do, as steps you can run again.");
  });

  it("says the flow is written once it stops, and never what Bind targets does", async () => {
    const started = applySessionEvent(await emptyRecord(), { kind: "capture.started", sessionId: "cap-1" });
    const finished = applySessionEvent(started, { kind: "capture.finished", sessionId: "cap-1", captured: { file: "flows/boots.flow", story: "Find boots", steps: ["Click the Search box"], bound: [], unbound: [] } });
    expect(finished.record.capturing).toBe(false);
    expect(finished.subtitle).toBe("Session cap-1 · flow written");
    expect(finished.status).not.toContain("binds each step");
  });

  it("says the recording stopped when the capture fails", async () => {
    const started = applySessionEvent(await emptyRecord(), { kind: "capture.started", sessionId: "cap-1" });
    const failed = applySessionEvent(started, { kind: "capture.failed", sessionId: "cap-1", message: "The browser closed." });
    expect(failed.subtitle).toBe("Session cap-1 · recording stopped");
    expect(failed.status).not.toContain("binds each step");
  });

  it("leaves Do's bar as it is: Do's status is the surface's own sentence", async () => {
    const doing = (await screenById("session").load(fakeService(FIXTURES), { mode: "do" })) as SessionState;
    const after = applySessionEvent(doing, { kind: "capture.step", sentence: "Click the Search box" });
    expect(after.status).toBe(doing.status);
  });
});
