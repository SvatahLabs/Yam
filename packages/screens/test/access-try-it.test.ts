/**
 * Set up's "Try it" (YB-63, N3, Yam 0.2.5; docs/spec/computer-control/release-0.2.5.md §3).
 *
 * On the 0.2.3 guest two first-use prompts came in the middle of the agent's
 * task: the picker bypass on the first window listing, and "control System
 * Events" on the first ax connect. "Try it" brings both while Set up is on
 * screen: one display screenshot, one ax connect on Finder, as the person,
 * and every session it opened is closed whatever happened.
 */
import { describe, expect, it } from "vitest";
import { actionsForScreen, fakeService, screenById, type ScreenService, type ScreenStateBase } from "../src/index.js";

const tryIt = actionsForScreen("access").find((one) => one.id === "access.try-it")!;
const succeeded = (result: Record<string, unknown>) => ({ status: "succeeded", result });
const failed = (message: string) => ({ status: "failed", result: {}, error: { code: "os-permission", message } });

const STATUS = (you: Record<string, unknown>) => ({ access: { status: { you, stopped: false, brokers: [], holds: [], shares: [], recent: [], yamDrivers: [], grants: [], requests: [] } } });

/** The service as the person's app sees it, with each adapter's connect and the screenshot answered as given. */
function service(answers: { display?: unknown; ax?: unknown; screenshot?: unknown }): { service: ScreenService; calls: Array<[string, unknown]> } {
  const base = fakeService(STATUS({ kind: "person", label: "You", channel: "app" }));
  const calls: Array<[string, unknown]> = [];
  let n = 0;
  return {
    calls,
    service: {
      ...base,
      async postSessions(body) {
        calls.push(["connect", body]);
        const adapter = (body as { adapter?: string }).adapter;
        const answer = adapter === "display" ? answers.display : answers.ax;
        if (answer instanceof Error) throw answer;
        return answer ?? succeeded({ sessionId: `s${(n += 1)}` });
      },
      async postSessionsBySessionScreenshot(session, body) {
        calls.push(["screenshot", session]);
        return answers.screenshot ?? succeeded({ path: "" });
      },
      async deleteSessionsBySession(session) {
        calls.push(["close", session]);
        return succeeded({ closed: true });
      },
    } as ScreenService,
  };
}

describe("Set up's Try it (YB-63, N3)", () => {
  it("takes one picture, reaches System Events through Finder, closes both, and says Set up is done", async () => {
    const one = service({});
    const done = await tryIt.run(one.service, {});
    expect(done.ok).toBe(true);
    expect(done.message).toBe("Yam saw the screen and reached System Events. Set up is done.");
    expect(one.calls).toEqual([
      ["connect", { adapter: "display" }],
      ["screenshot", "s1"],
      ["close", "s1"],
      ["connect", { adapter: "ax", app: "Finder" }],
      ["close", "s2"],
    ]);
  });

  it("says, in the broker's words, that the screen could not be seen, closes the session, and does not go on", async () => {
    const one = service({ screenshot: failed("Screen Recording is not granted to Yam.") });
    const done = await tryIt.run(one.service, {});
    expect(done.ok).toBe(false);
    expect(done.message).toBe("Yam could not see the screen: Screen Recording is not granted to Yam.");
    expect(one.calls).toEqual([
      ["connect", { adapter: "display" }],
      ["screenshot", "s1"],
      ["close", "s1"],
    ]);
  });

  it("says System Events could not be reached when the ax connect is refused, with the display session closed", async () => {
    const one = service({ ax: failed("Yam may not control System Events.") });
    const done = await tryIt.run(one.service, {});
    expect(done.ok).toBe(false);
    expect(done.message).toBe("Yam could not reach System Events: Yam may not control System Events.");
    expect(one.calls.filter(([what]) => what === "close")).toEqual([["close", "s1"]]);
  });

  it("closes the session even when a step throws", async () => {
    const one = service({ screenshot: undefined });
    one.service.postSessionsBySessionScreenshot = async () => {
      throw new Error("The service went away.");
    };
    const done = await tryIt.run(one.service, {});
    expect(done.ok).toBe(false);
    expect(done.message).toMatch(/^Yam could not see the screen: /);
    expect(one.calls).toContainEqual(["close", "s1"]);
  });

  it("is the person's only", async () => {
    const agent = (await screenById("access").load(fakeService(STATUS({ kind: "agent", label: "an agent", channel: "none" })))) as ScreenStateBase;
    expect(tryIt.unavailable?.(agent)).toMatch(/not a person's/);
    const person = (await screenById("access").load(fakeService(STATUS({ kind: "person", label: "You", channel: "app" })))) as ScreenStateBase;
    expect(tryIt.unavailable?.(person)).toBeUndefined();
  });
});
