/**
 * "Let agents act again" only while an agent is stopped (W5-162).
 *
 * `access.resume` was gated only by who may raise access, so the palette (the
 * cockpit's and the app's) and the app's Access toolbar offered it with nothing
 * stopped, and it ran and changed nothing. W5-158 had dropped R from the
 * cockpit's footer alone. The palette lists what it cannot run, greyed, with
 * the action's own reason (TV-08), which is what it does for every other
 * unavailable command too.
 */
import { describe, expect, it } from "vitest";
import { ACTIONS, actionById, type ScreenStateBase } from "@svatah/yam-screens";
import { rowsFor } from "../src/palette.js";

const access = (stop: { global: boolean; agents: readonly string[] }, channel = "terminal"): ScreenStateBase =>
  ({ screen: "access", title: "Access", subtitle: "", status: "", sources: [], you: { channel, decides: true }, stop }) as unknown as ScreenStateBase;
const resume = actionById("access.resume")!;
const row = (state: ScreenStateBase) => rowsFor(ACTIONS, { query: "act again", state }).find((one) => one.id === "access.resume");

describe("Let agents act again is offered only while an agent is stopped (W5-162)", () => {
  it("is greyed in the palette, saying why, with nothing stopped", () => {
    const quiet = access({ global: false, agents: [] });
    expect(resume.availableWhen(quiet)).toBe(false);
    expect(resume.unavailable?.(quiet)).toBe("Nothing is stopped.");
    expect(row(quiet)).toMatchObject({ available: false, why: "Nothing is stopped." });
  });

  it("is offered with every agent stopped, or one", () => {
    for (const stop of [{ global: true, agents: [] }, { global: false, agents: ["p_cursor"] }]) {
      expect(resume.availableWhen(access(stop))).toBe(true);
      expect(row(access(stop))).toMatchObject({ available: true });
    }
  });

  it("still says a person resumes, off a person's view", () => {
    expect(resume.unavailable?.(access({ global: true, agents: [] }, "agent"))).toMatch(/only a person/i);
  });
});
