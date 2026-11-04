/**
 * One capture, one count (W5-713; g4+1 on GNOME, rec1 and rec6).
 *
 * Session's line read "Recording on 127.0.0.1:4199 · 1 step" while Record read
 * "No step yet" (rec1); after a bind, Session read "· No step yet" while the
 * bar read "1 step written down" (rec6). Each load of Session's record half
 * began its count at zero, and each window counted the `capture.step` events
 * it had heard itself. The count is the service's: `GET /project` names the
 * open capture's steps, and each step says which it is.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { applySessionEvent, fakeService, screenById, type FakeResponses, type SessionState } from "../src/index.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURES = JSON.parse(readFileSync(join(HERE, "fixtures", "fixtures-project.json"), "utf8")) as FakeResponses;
type Raw = Record<string, unknown>;
const capturing = (steps: string[]): FakeResponses =>
  ({ ...FIXTURES, project: { ...(FIXTURES.project as Raw), recording: { open: [{ sessionId: "cap-9", kind: "capture", steps }], ended: [] } } }) as FakeResponses;

describe("a capture's count is the service's (W5-713)", () => {
  it("Record loaded mid-capture counts the steps taken before it, as Do does", async () => {
    const fake = fakeService(capturing(["Click the Send button"]));
    const record = (await screenById("session").load(fake, { mode: "record" })) as SessionState;
    const doing = (await screenById("session").load(fake, { mode: "do" })) as SessionState;
    expect(record.record.sentences).toEqual(["Click the Send button"]);
    expect(doing.record.sentences).toEqual(["Click the Send button"]);
    expect(record.status).toBe("Recording on 127.0.0.1:4173. 1 step written down.");
    expect(doing.status).toBe("Yam is recording what you do on 127.0.0.1:4173. 1 step so far.");
  });

  it("a step heard again after the load is not counted twice, and the next one is counted", async () => {
    const fake = fakeService(capturing(["Click the Send button"]));
    let session = (await screenById("session").load(fake, { mode: "record" })) as SessionState;
    session = applySessionEvent(session, { kind: "capture.step", sessionId: "cap-9", sentence: "Click the Send button", at: 0 });
    expect(session.record.sentences).toHaveLength(1);
    session = applySessionEvent(session, { kind: "capture.step", sessionId: "cap-9", sentence: "Type Ada into Your name", at: 1 });
    expect(session.record.sentences).toEqual(["Click the Send button", "Type Ada into Your name"]);
    expect(session.status).toBe("Recording on 127.0.0.1:4173. 2 steps written down.");
  });

  it("a step from a service that does not number them is added, as before", async () => {
    const fake = fakeService(capturing([]));
    let session = (await screenById("session").load(fake, { mode: "do" })) as SessionState;
    session = applySessionEvent(session, { kind: "capture.step", sessionId: "cap-9", sentence: "Click the Send button" });
    expect(session.record.sentences).toHaveLength(1);
  });
});
