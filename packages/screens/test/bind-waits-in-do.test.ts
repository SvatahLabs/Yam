/**
 * A bind that waits for the person's click is shown in Do, with its Stop
 * (W5-717; g4+1 on GNOME, R/g4/shots/crop/g4r-2-bind-after-stop-5.png).
 *
 * While Bind targets waited for the person's click in the browser it opened,
 * Session (Do) said "Nothing connected yet", offered no Stop and no way to
 * Record. A capture there says "Recording what you do" and offers Stop
 * recording. The events are the live ones: `record.started` when the bind
 * begins, then nothing while it waits for the click.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { actionById, applySessionEvent, argsFor, fakeService, screenById, statusSaysNow, type FakeResponses, type SessionState } from "../src/index.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURES = JSON.parse(readFileSync(join(HERE, "fixtures", "fixtures-project.json"), "utf8")) as FakeResponses;

type Raw = Record<string, unknown>;
const withOpen = (open: Array<{ sessionId: string; kind: "capture" | "record" }>, gateway?: { credential: boolean; display: boolean }): FakeResponses =>
  ({
    ...FIXTURES,
    project: { ...(FIXTURES.project as Raw), ...(gateway === undefined ? {} : { gateway }), recording: { open, ended: [] } },
  }) as FakeResponses;

const offered = (state: SessionState, id: string): boolean => {
  const action = actionById(id)!;
  return (action.modes === undefined || action.modes.includes(state.mode)) && action.availableWhen(state) === true;
};

describe("a bind that waits, in Do (W5-717)", () => {
  it("a bind open in the service is Session's in Do: it says so, what it waits for, and how to stop it", async () => {
    const fake = fakeService(withOpen([{ sessionId: "rec-7", kind: "record" }], { credential: false, display: true }));
    const session = (await screenById("session").load(fake, { mode: "do" })) as SessionState;
    expect(session.subtitle).toBe("Binding targets");
    expect(session.status).toBe(
      "Yam is binding the targets. It waits for your click: in the browser it opened, click the element it names. Stop binding targets ends it.",
    );
    expect(statusSaysNow(session), "said now, so the shell keeps it in view").toBe(true);
    expect(offered(session, "surface.record-stop"), "a Stop in Do").toBe(true);

    const stop = actionById("surface.record-stop")!;
    const outcome = await stop.run(fake, argsFor(stop, session, {}));
    expect(outcome.ok).toBe(true);
    expect(fake.calls.filter((one) => one.method === "postRecordByIdStop").map((one) => one.args[0])).toEqual(["rec-7"]);
    expect(fake.calls.some((one) => one.method === "postCaptureByIdStop"), "a bind is not stopped by the capture's route").toBe(false);
  });

  it("Do loaded before the bind began follows its record.started, and its end", async () => {
    const fake = fakeService(withOpen([], { credential: false, display: true }));
    let session = (await screenById("session").load(fake, { mode: "do" })) as SessionState;
    expect(session.subtitle).toBe("Nothing connected yet");
    session = applySessionEvent(session, { kind: "record.started", sessionId: "rec-7" });
    expect(session.subtitle).toBe("Binding targets");
    expect(session.status).toContain("It waits for your click");
    expect(offered(session, "surface.record-stop")).toBe(true);

    // A grounding waiting on a reviewer is what it waits for then.
    session = applySessionEvent(session, {
      kind: "record.decision",
      sessionId: "rec-7",
      proposal: { elementId: "send", entry: { candidates: [], fingerprint: {} } },
    });
    expect(session.status).toBe("Yam is binding the targets, and waits for your answer on Record: which control a step means. Stop binding targets ends it.");

    session = applySessionEvent(session, { kind: "record.finished", sessionId: "rec-7", report: {}, said: "Binding targets finished: it bound 1 target." });
    expect(session.subtitle).toBe("Nothing connected yet");
    expect(session.status).toBe("Binding targets finished: it bound 1 target.");
    expect(offered(session, "surface.record-stop"), "nothing left to stop").toBe(false);
  });

  it("with a model, it says where it works and not that it waits for a click", async () => {
    const fake = fakeService(withOpen([{ sessionId: "rec-7", kind: "record" }], { credential: true, display: true }));
    const session = (await screenById("session").load(fake, { mode: "do" })) as SessionState;
    expect(session.status).toBe("Yam is binding the targets, in the browser it opened. Stop binding targets ends it.");
  });
});
