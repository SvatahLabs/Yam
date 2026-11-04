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
    expect(state.subtitle).toBe("Nothing recording here · ready to record");
  });

  it("says it is recording once the capture starts, and while its steps arrive", async () => {
    const started = applySessionEvent(await emptyRecord(), { kind: "capture.started", sessionId: "cap-1" });
    expect(started.record.capturing).toBe(true);
    expect(started.subtitle).toBe("Recording what you do");
    // Named as a person knows it, never by its id (W5-333).
    expect(started.subtitle).not.toContain("cap-1");
    const stepped = applySessionEvent(started, { kind: "capture.step", sessionId: "cap-1", sentence: "Click the Search box" });
    expect(stepped.subtitle).toBe("Recording what you do");
    // The mode row says what Record does; the status, once, where it is (W5-523).
    expect(stepped.status).toBe("Recording on 127.0.0.1:4173. 1 step written down.");
  });

  it("says the flow is written once it stops, and never what Bind targets does", async () => {
    const started = applySessionEvent(await emptyRecord(), { kind: "capture.started", sessionId: "cap-1" });
    const finished = applySessionEvent(started, { kind: "capture.finished", sessionId: "cap-1", captured: { file: "flows/boots.flow", story: "Find boots", steps: ["Click the Search box"], bound: [], unbound: [] } });
    expect(finished.record.capturing).toBe(false);
    expect(finished.subtitle).toBe("Recording finished · flow written");
    expect(finished.status).not.toContain("binds each step");
  });

  // What failed, as the app says it (W5-1079): "Recording stopped" was said of any session that failed and nobody stopped.
  it("says the recording failed when the capture fails", async () => {
    const started = applySessionEvent(await emptyRecord(), { kind: "capture.started", sessionId: "cap-1" });
    const failed = applySessionEvent(started, { kind: "capture.failed", sessionId: "cap-1", message: "The browser closed." });
    expect(failed.subtitle).toBe("Recording failed");
    expect(failed.status).not.toContain("binds each step");
  });

  /* Do's status is the surface's own sentence, but not under a capture (W5-550): it said "Nothing is connected yet" while one recorded. */
  it("says the capture in Do's status while it records", async () => {
    const doing = (await screenById("session").load(fakeService(FIXTURES), { mode: "do" })) as SessionState;
    const after = applySessionEvent(doing, { kind: "capture.step", sentence: "Click the Search box" });
    expect(after.status).toBe("Yam is recording what you do on 127.0.0.1:4173. 1 step so far.");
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

/*
 * After Bind targets, a capture begun at a terminal (W5-336). Bind targets
 * opens Record on its own session (rec-1); once that session had ended, the
 * fold still dropped every event naming another session, so `yam record` at a
 * terminal drew nothing: the bar, the mode row and the list stayed on rec-1.
 * A session that has ended gives way to the next one; one still running does
 * not, so Record follows one session at a time.
 */
describe("Record follows a terminal capture after Bind targets has ended (W5-336)", () => {
  async function binding(): Promise<SessionState> {
    return (await screenById("session").load(fakeService(FIXTURES), { mode: "record", sessionId: "rec-1", file: "flows/checkout.flow" })) as SessionState;
  }
  async function bound(): Promise<SessionState> {
    const stepped = applySessionEvent(await binding(), { kind: "record.step", sessionId: "rec-1", step: { text: "Click Checkout", status: "passed" } });
    return applySessionEvent(stepped, { kind: "record.finished", sessionId: "rec-1", report: { flows: [] } });
  }

  it("says Bind targets has finished once its session ends, not that it is still binding", async () => {
    const state = await binding();
    expect(state.subtitle).toBe("Binding targets");
    const finished = await bound();
    expect(finished.record.ended).toBe(true);
    expect(finished.subtitle).toBe("Binding finished");
    expect(finished.status).not.toContain("binds each step");
  });

  it("follows the capture: its bar, its mode row and its list", async () => {
    const started = applySessionEvent(await bound(), { kind: "capture.started", sessionId: "cap-1" });
    expect(started.record.sessionId).toBe("cap-1");
    expect(started.record.capturing).toBe(true);
    expect(started.record.ended).toBe(false);
    expect(started.subtitle).toBe("Recording what you do");
    expect(started.status).toBe("Recording on 127.0.0.1:4173. No step written down yet.");
    // Bind targets' steps were rec-1's, not this capture's.
    expect(started.record.steps).toEqual([]);
    const stepped = applySessionEvent(started, { kind: "capture.step", sessionId: "cap-1", sentence: "Click the Search box" });
    expect(stepped.record.sentences).toEqual(["Click the Search box"]);
    const finished = applySessionEvent(stepped, { kind: "capture.finished", sessionId: "cap-1", captured: { file: "flows/boots.flow", story: "Find boots", steps: ["Click the Search box"], bound: [], unbound: [] } });
    expect(finished.subtitle).toBe("Recording finished · flow written");
    expect(finished.record.captured?.file).toBe("flows/boots.flow");
  });

  it("drops a late event of the session that ended", async () => {
    const started = applySessionEvent(await bound(), { kind: "capture.started", sessionId: "cap-1" });
    const late = applySessionEvent(started, { kind: "record.step", sessionId: "rec-1", step: { text: "Click Pay", status: "passed" } });
    expect(late).toBe(started);
  });

  it("keeps a running Bind targets session: one session at a time", async () => {
    const running = await binding();
    const other = applySessionEvent(running, { kind: "capture.started", sessionId: "cap-1" });
    expect(other).toBe(running);
  });
});

/* The heading names the mode Session is in (W5-337): "Session" stood over Record, and nothing said Record. */
describe("Session's heading names its mode (W5-337)", () => {
  it("is Record in Record and Session in Do", async () => {
    expect((await emptyRecord()).title).toBe("Record");
    const doing = (await screenById("session").load(fakeService(FIXTURES), { mode: "do" })) as SessionState;
    expect(doing.title).toBe("Session");
  });
});
