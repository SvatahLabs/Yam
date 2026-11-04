/**
 * A bind a person stopped says it was stopped, and what was written (W5-820;
 * g4+1 on GNOME, R/g4/out/rec6: after Stop binding targets, Record's subtitle
 * said "Binding finished" over "Binding targets stopped before every step
 * passed, so nothing was written.").
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { applySessionEvent, fakeService, screenById, type FakeResponses, type SessionState } from "../src/index.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURES = JSON.parse(readFileSync(join(HERE, "fixtures", "fixtures-project.json"), "utf8")) as FakeResponses;
type Raw = Record<string, unknown>;
const STOPPED = "Binding targets stopped before every step passed, so nothing was written.";

describe("a stopped bind says it was stopped (W5-820)", () => {
  it("after the stop's record.finished, Record's bar says stopped and that nothing was written", async () => {
    const fake = fakeService({ ...FIXTURES, project: { ...(FIXTURES.project as Raw), recording: { open: [{ sessionId: "rec-1", kind: "record" }], ended: [] } } } as FakeResponses);
    let session = (await screenById("session").load(fake, { mode: "record", sessionId: "rec-1" })) as SessionState;
    expect(session.subtitle).toBe("Binding targets");
    session = applySessionEvent(session, { kind: "record.finished", sessionId: "rec-1", report: { complete: false, written: [] }, said: STOPPED });
    expect(session.subtitle).toBe("Binding stopped · nothing written");
    expect(session.status).toBe(STOPPED);
  });

  it("loaded after the stop, from the service's ended list, it says the same", async () => {
    const ended = [{ sessionId: "rec-1", kind: "record", outcome: "finished", stopped: true, at: "2026-11-03T00:00:00.000Z", said: STOPPED }];
    const fake = fakeService({ ...FIXTURES, project: { ...(FIXTURES.project as Raw), recording: { open: [], ended } } } as FakeResponses);
    const session = (await screenById("session").load(fake, { mode: "record", sessionId: "rec-1" })) as SessionState;
    expect(session.subtitle).toBe("Binding stopped · nothing written");
  });

  it("a bind that finished still says finished", async () => {
    const fake = fakeService({ ...FIXTURES, project: { ...(FIXTURES.project as Raw), recording: { open: [{ sessionId: "rec-1", kind: "record" }], ended: [] } } } as FakeResponses);
    let session = (await screenById("session").load(fake, { mode: "record", sessionId: "rec-1" })) as SessionState;
    session = applySessionEvent(session, { kind: "record.finished", sessionId: "rec-1", report: { complete: true, written: ["a"] }, said: "Binding targets finished: it bound 1 target." });
    expect(session.subtitle).toBe("Binding finished");
  });
});
