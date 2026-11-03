/**
 * Session's list of sessions follows the agents (W5-531; p2c+1's run 3).
 *
 * Session said "No session is open yet. One appears here when you connect…"
 * while the cockpit listed two: its list is `GET /sessions`, read once per
 * load, and no session event read it again, so a session an agent or a
 * terminal opened after Session loaded was not listed until the person
 * navigated. After the broker's session events (`agent.connected`,
 * `agent.left`, `control.changed`) the list is read again, and the record
 * half is kept as it stands.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { applySessionEvent, fakeService, screenById, sessionListReadAgain, withSessionsReadAgain, type FakeResponses, type SessionState } from "../src/index.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURES = JSON.parse(readFileSync(join(HERE, "fixtures", "fixtures-project.json"), "utf8")) as FakeResponses;
const ok = (result: unknown): unknown => ({ schemaVersion: "1.0", requestId: "req_test", status: "succeeded", result });
const sessions = (...ids: string[]): unknown => ok({ sessions: ids.map((sessionId) => ({ sessionId, adapter: "playwright", kind: "web", status: "ready" })) });

describe("Session's list of sessions, after the broker's session events (W5-531)", () => {
  it("reads the list again on agent.connected, agent.left and control.changed, and on nothing else", () => {
    for (const kind of ["agent.connected", "agent.left", "control.changed"]) expect(sessionListReadAgain({ kind }), kind).toBe(true);
    for (const kind of ["capture.step", "access.requested", "step.result"]) expect(sessionListReadAgain({ kind }), kind).toBe(false);
  });

  it("lists the two sessions an agent opened after Session loaded, and keeps the capture it was drawing", async () => {
    const responses = { ...FIXTURES, surface: { ...(FIXTURES.surface ?? {}), sessions: sessions() } } as FakeResponses;
    const fake = fakeService(responses);
    const loaded = (await screenById("session").load(fake, { mode: "do" })) as SessionState;
    expect(loaded.surface.sessions).toHaveLength(0);
    const capturing = applySessionEvent(applySessionEvent(loaded, { kind: "capture.started", sessionId: "cap-1" }), { kind: "capture.step", sessionId: "cap-1", sentence: "Click the Search box" });

    (responses as { surface: Record<string, unknown> }).surface["sessions"] = sessions("s_1", "s_2");
    const fold = await withSessionsReadAgain(fake, { mode: "do" });
    const after = fold(capturing);
    expect(after.surface.sessions.map((one) => one.sessionId)).toEqual(["s_1", "s_2"]);
    expect(after.record.sentences).toEqual(capturing.record.sentences);
    expect(after.record.capturing).toBe(true);
    expect(after.subtitle).not.toBe(loaded.subtitle);
  });
});
