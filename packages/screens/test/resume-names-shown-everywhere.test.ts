/**
 * Every press of "Let agents act again" names the stop it shows (W5-450).
 *
 * W5-430 made Access's resume send the stop Access shows (`shown(state)` →
 * `at`), so a resume the renderer sends late cannot lift a stop the person
 * made after it. Two presses still sent none, and the service named the
 * disk's stop as the resume reached it — W5-430's race, open for them:
 * - Access after one agent was resumed while others stayed stopped: the fold
 *   of `access.resumed` dropped the stop's `at` and `by`, though the broker's
 *   event carries both for the stop that remains;
 * - the top bar's chip and the palette, pressed over another screen: the
 *   press ran on that screen's state, and `shown` read nothing of Access's.
 *
 * Now the fold keeps what the event says of the stop that remains, and
 * `argsFor` takes the state of the action's own screen where the shell or the
 * cockpit holds it, so a press over Do names the stop the chip shows.
 */
import { describe, expect, it } from "vitest";
import { actionById, argsFor, applyAccessEvent, type AccessState, type ScreenStateBase } from "../src/index.js";

const AT = "2026-11-03T06:00:00.000Z";
const BY = "You (Yam)";

function stoppedAccess(stop: Record<string, unknown>): AccessState {
  return {
    screen: "access",
    title: "Access",
    subtitle: "",
    status: "",
    sources: [],
    agents: [],
    requests: [],
    grants: [],
    recent: [],
    stop,
    you: { channel: "app", decides: true },
  } as unknown as AccessState;
}

describe("every resume names the stop it shows (W5-450)", () => {
  const resume = actionById("access.resume")!;

  it("keeps the stop's time and who made it when one agent is resumed and others stay stopped", () => {
    const before = stoppedAccess({ global: false, agents: ["p_one", "p_two"], by: BY, at: AT });
    const after = applyAccessEvent(before, { kind: "access.resumed", stop: { global: false, agents: ["p_two"], by: BY, at: AT }, by: BY });
    expect(after.stop).toMatchObject({ global: false, agents: ["p_two"], by: BY, at: AT });
    expect(argsFor(resume, after, {})).toEqual({ at: AT });
  });

  it("holds no time once nothing is stopped", () => {
    const before = stoppedAccess({ global: true, agents: [], by: BY, at: AT });
    const after = applyAccessEvent(before, { kind: "access.resumed", stop: { global: false, agents: [] }, by: BY });
    expect(after.stop.at).toBeUndefined();
    expect(after.stop.by).toBeUndefined();
  });

  it("names Access's stop when pressed over another screen, as the chip and the palette are", () => {
    const access = stoppedAccess({ global: true, agents: [], by: BY, at: AT });
    const elsewhere = { screen: "session", title: "Session", subtitle: "", status: "", sources: [] } as unknown as ScreenStateBase;
    expect(argsFor(resume, elsewhere, {}, access)).toEqual({ at: AT });
    // On Access itself, what Access draws.
    expect(argsFor(resume, access, {}, stoppedAccess({ global: true, agents: [], at: "2026-11-03T05:00:00.000Z" }))).toEqual({ at: AT });
    // Nothing held of Access's: nothing named, the service names the disk's stop as before.
    expect(argsFor(resume, elsewhere, {})).toEqual({});
    // Another screen's action keeps its own screen's state.
    const stopRecording = actionById("capture.stop");
    if (stopRecording !== undefined) expect(argsFor(stopRecording, elsewhere, { sessionId: "cap-1" }, access)).toEqual(argsFor(stopRecording, elsewhere, { sessionId: "cap-1" }));
  });
});
