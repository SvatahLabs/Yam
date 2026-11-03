/**
 * When an action's answer leaves the status line (W5-470, W5-401): the one
 * rule both views apply.
 */
import { describe, expect, it } from "vitest";
import { endsAnswer, type ScreenStateBase } from "../src/index.js";

const shown = (screen: string, status: string): ScreenStateBase => ({ screen, title: "", subtitle: "", status, sources: [] }) as unknown as ScreenStateBase;

describe("an answer ends when the service tells of a change to it (W5-470, W5-401)", () => {
  it("ends when an event changes what the screen in view says", () => {
    const binding = { ok: true, from: "record.start" };
    expect(endsAnswer(binding, { kind: "record.finished" }, shown("session", "Yam runs the flow…"), shown("session", "Yam writes down what you do…"))).toBe(true);
    expect(endsAnswer(binding, { kind: "capture.step" }, shown("session", "x"), shown("session", "x"))).toBe(false);
  });
  it("not on Access, whose status counts what waits", () => {
    expect(endsAnswer({ ok: true, from: "access.deny" }, { kind: "access.decided" }, shown("access", "1 waiting"), shown("access", "Nothing waiting"))).toBe(false);
  });
  it("ends at a stop or a resume, unless it is its own action's answer that worked", () => {
    expect(endsAnswer({ ok: false, from: "access.resume" }, { kind: "access.resumed" })).toBe(true);
    expect(endsAnswer({ ok: true, from: "access.deny" }, { kind: "access.stopped" })).toBe(true);
    expect(endsAnswer({ ok: true, from: "access.resume" }, { kind: "access.resumed" })).toBe(false);
    expect(endsAnswer({ ok: true, from: "access.stop-agent" }, { kind: "access.stopped" })).toBe(false);
    expect(endsAnswer({ ok: true }, { kind: "access.stopped" })).toBe(true);
  });
});
