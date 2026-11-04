/**
 * A recording that is open, however it started, is on Session with its Stop
 * (W5-563; REQ-REC-13).
 *
 * p2c+2's macOS runs 9 and 10: a capture started over the API showed on
 * Session as "recording · 0", then "recording · 1", and no Stop was offered
 * anywhere. Stop recording was Record mode's alone, and Record was reached
 * only through Bind targets, which then said in red "A recording session is
 * already open. Stop it before starting another." with nothing on screen that
 * showed or stopped that session. So the person could not end the capture
 * from the app, and Bind targets stayed refused while it ran.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { actionById, applySessionEvent, argsFor, fakeService, screenById, type FakeResponses, type ScreenStateBase, type SessionState } from "../src/index.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURES = JSON.parse(readFileSync(join(HERE, "fixtures", "fixtures-project.json"), "utf8")) as FakeResponses;

type Raw = Record<string, unknown>;
/** The fixture project, with these recordings open in the service (`GET /project`'s `recording.open`). */
const withOpen = (...open: Array<{ sessionId: string; kind: "capture" | "record" }>): FakeResponses => ({
  ...FIXTURES,
  project: { ...(FIXTURES.project as Raw), recording: { open, ended: [] } },
} as FakeResponses);

const stopIn = (state: ScreenStateBase): string | undefined =>
  ["surface.record-stop", "capture.stop"].find((id) => {
    const action = actionById(id)!;
    return (action.modes === undefined || action.modes.includes((state as unknown as SessionState).mode)) && action.availableWhen(state) === true;
  });

describe("an open recording on Session, with its Stop (W5-563)", () => {
  it("a capture started elsewhere is Session's recording after a load, in Do, with Stop recording that ends it", async () => {
    const fake = fakeService(withOpen({ sessionId: "cap-9", kind: "capture" }));
    const session = (await screenById("session").load(fake, { mode: "do" })) as SessionState;
    expect(session.record.sessionId).toBe("cap-9");
    expect(session.record.capturing).toBe(true);
    expect(stopIn(session), "a Stop is offered in Do").toBe("surface.record-stop");

    const stop = actionById("surface.record-stop")!;
    const outcome = await stop.run(fake, argsFor(stop, session, {}));
    expect(outcome.ok).toBe(true);
    expect(fake.calls.filter((one) => one.method === "postCaptureByIdStop").map((one) => one.args[0])).toEqual(["cap-9"]);
    expect(outcome.message).toBe("Stopping; the flow and its bindings are being written.");
  });

  it("in Record, the same capture's Stop recording ends it", async () => {
    const fake = fakeService(withOpen({ sessionId: "cap-9", kind: "capture" }));
    const session = (await screenById("session").load(fake, { mode: "record" })) as SessionState;
    expect(stopIn(session)).toBe("capture.stop");
    const stop = actionById("capture.stop")!;
    await stop.run(fake, argsFor(stop, session, {}));
    expect(fake.calls.filter((one) => one.method === "postCaptureByIdStop").map((one) => one.args[0])).toEqual(["cap-9"]);
  });

  it("with nothing open, Session offers no Stop in Do", async () => {
    const session = (await screenById("session").load(fakeService(withOpen()), { mode: "do" })) as SessionState;
    expect(session.record.sessionId).toBeUndefined();
    expect(stopIn(session)).toBeUndefined();
  });

  it("Bind targets refused while a capture is open names it and opens Record on it, where its Stop is", async () => {
    const fake = fakeService(withOpen({ sessionId: "cap-9", kind: "capture" }));
    Object.assign(fake, {
      postRecord: async () => {
        throw Object.assign(new Error(`/record answered 409: {"error":"already-recording"}`), {
          status: 409,
          body: JSON.stringify({ error: "already-recording", message: "A recording session is already open. Stop it before starting another." }),
        });
      },
    });
    const outcome = await actionById("record.start")!.run(fake, { file: "flows/checkout.flow" });
    expect(outcome.ok).toBe(false);
    // Said with no id a person cannot use (W5-703): "(session 00mw1cllx1ubjzv0)" stood in the sentence.
    expect(outcome.message).toBe("Yam is already recording what you do, and it records one thing at a time. Stop recording on Record ends it; then press Bind targets again.");
    expect(outcome.message).not.toContain("cap-9");
    expect(outcome.goTo).toBe("session");
    expect(outcome.params).toMatchObject({ mode: "record", sessionId: "cap-9", capturing: true });
  });

  it("Bind targets refused while a bind is open says so by the bind's Stop, with no id (W5-703)", async () => {
    const fake = fakeService(withOpen({ sessionId: "rec-7", kind: "record" }));
    Object.assign(fake, {
      postRecord: async () => {
        throw Object.assign(new Error(`/record answered 409: {"error":"already-recording"}`), {
          status: 409,
          body: JSON.stringify({ error: "already-recording", message: "A recording session is already open. Stop it before starting another." }),
        });
      },
    });
    const outcome = await actionById("record.start")!.run(fake, { file: "flows/checkout.flow" });
    expect(outcome.message).toBe("Yam is already binding targets, and it records one thing at a time. Stop binding targets on Record ends it; then press Bind targets again.");
    expect(outcome.message).not.toContain("rec-7");
    expect(outcome.params).toMatchObject({ mode: "record", sessionId: "rec-7" });
  });
});

/*
 * W5-550: with a capture open and nothing connected, Do's status line said
 * "Nothing is connected yet. Choose a page, … and press Connect." and the bar
 * "Nothing connected yet". Only a small "recording · 1" said anything was
 * recording, and nothing said what.
 */
describe("Session in Do says that Yam is recording, where, and how far (W5-550)", () => {
  it("says what it records, on which page, and how many steps so far, and stops saying it once the capture ends", async () => {
    const fake = fakeService(withOpen({ sessionId: "cap-9", kind: "capture" }));
    const session = (await screenById("session").load(fake, { mode: "do" })) as SessionState;
    expect(session.status).toBe("Yam is recording what you do on 127.0.0.1:4173. No step yet.");
    expect(session.subtitle).toBe("Recording what you do");
    expect(session.status).not.toContain("Nothing is connected yet");

    const one = applySessionEvent(session, { kind: "capture.step", sessionId: "cap-9", sentence: "Click the Search box" });
    expect(one.status).toBe("Yam is recording what you do on 127.0.0.1:4173. 1 step so far.");
    const two = applySessionEvent(one, { kind: "capture.step", sessionId: "cap-9", sentence: "Type boots" });
    expect(two.status).toBe("Yam is recording what you do on 127.0.0.1:4173. 2 steps so far.");

    const finished = applySessionEvent(two, { kind: "capture.finished", sessionId: "cap-9", said: "Recording finished: 2 steps written to flows/boots.flow.", captured: { file: "flows/boots.flow", story: "Find boots", steps: ["Click the Search box", "Type boots"], bound: [], unbound: [] } });
    expect(finished.status).toBe("Recording finished: 2 steps written to flows/boots.flow.");
    expect(finished.status).not.toContain("is recording");
  });

  it("names the page it records on in Record's status too", async () => {
    const session = (await screenById("session").load(fakeService(withOpen({ sessionId: "cap-9", kind: "capture" })), { mode: "record" })) as SessionState;
    expect(session.status).toBe("Recording on 127.0.0.1:4173. No step written down yet.");
  });
});

/* W5-564: a capture's id is not a session Disconnect can close; Stop recording ends it. */
describe("Disconnect only with something to disconnect (W5-564)", () => {
  it("is unavailable in Do and Record while a capture records and nothing is connected", async () => {
    for (const mode of ["do", "record"] as const) {
      const session = (await screenById("session").load(fakeService(withOpen({ sessionId: "cap-9", kind: "capture" })), { mode })) as SessionState;
      expect(session.surface.sessions).toHaveLength(0);
      expect(actionById("surface.disconnect")!.availableWhen(session), mode).toBe(false);
    }
  });
});
