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
import { actionById, argsFor, fakeService, screenById, type FakeResponses, type ScreenStateBase, type SessionState } from "../src/index.js";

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
    expect(outcome.message).toBe("Yam is already recording what you do (session cap-9), and it records one thing at a time. Stop recording on Record ends it; then press Bind targets again.");
    expect(outcome.goTo).toBe("session");
    expect(outcome.params).toMatchObject({ mode: "record", sessionId: "cap-9", capturing: true });
  });
});
