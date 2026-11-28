/**
 * Set up's "Try it" (YB-63, N3, Yam 0.2.5; docs/spec/computer-control/release-0.2.5.md §3).
 *
 * On the 0.2.3 guest two first-use prompts came in the middle of the agent's
 * task: the picker bypass on the first window listing, and "control System
 * Events" on the first ax connect. "Try it" brings both while Set up is on
 * screen: one ax connect on Finder, then one display screenshot (0.2.6: in
 * that order, so the prompts come one at a time; and the ax step acts, so it
 * waits for macOS's answer), as the person, and every
 * session it opened is closed whatever happened.
 */
import { describe, expect, it } from "vitest";
import { actionsForScreen, fakeService, screenById, type ScreenService, type ScreenStateBase } from "../src/index.js";

const tryIt = actionsForScreen("access").find((one) => one.id === "access.try-it")!;
const succeeded = (result: Record<string, unknown>) => ({ status: "succeeded", result });
const failed = (message: string) => ({ status: "failed", result: {}, error: { code: "os-permission", message } });

const STATUS = (you: Record<string, unknown>) => ({ access: { status: { you, stopped: false, brokers: [], holds: [], shares: [], recent: [], yamDrivers: [], grants: [], requests: [] } } });

/** The service as the person's app sees it, with each adapter's connect and the screenshot answered as given. */
function service(answers: { display?: unknown; ax?: unknown; reach?: unknown; screenshot?: unknown }): { service: ScreenService; calls: Array<[string, unknown]> } {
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
      async postSessionsBySessionAct(session, body) {
        calls.push(["act", { session, ...(body as Record<string, unknown>) }]);
        if (answers.reach instanceof Error) throw answers.reach;
        return answers.reach ?? succeeded({});
      },
      async postSessionsBySessionScreenshot(session) {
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
  it("reaches System Events through Finder first, then takes one picture, closes both, and says what it did", async () => {
    const one = service({});
    const done = await tryIt.run(one.service, {});
    expect(done.ok).toBe(true);
    expect(done.message).toBe("Yam reached System Events and saw the screen.");
    // System Events first: macOS holds that connect until its prompt is answered, so the picture's prompt comes after (0.2.6 fix 3).
    expect(one.calls).toEqual([
      ["connect", { adapter: "ax", app: "Finder" }],
      ["act", { session: "s1", action: "switchWindow" }],
      ["close", "s1"],
      ["connect", { adapter: "display" }],
      ["screenshot", "s2"],
      ["close", "s2"],
    ]);
  });

  it("says, in the broker's words, that the screen could not be seen, closes the session, and does not go on", async () => {
    const one = service({ screenshot: failed("Screen Recording is not granted to Yam.") });
    const done = await tryIt.run(one.service, {});
    expect(done.ok).toBe(false);
    expect(done.message).toBe("Yam could not see the screen: Screen Recording is not granted to Yam.");
    expect(one.calls).toEqual([
      ["connect", { adapter: "ax", app: "Finder" }],
      ["act", { session: "s1", action: "switchWindow" }],
      ["close", "s1"],
      ["connect", { adapter: "display" }],
      ["screenshot", "s2"],
      ["close", "s2"],
    ]);
  });

  it("says System Events could not be reached when the ax connect is refused, and takes no picture, so no second prompt comes over the first", async () => {
    const one = service({ ax: failed("Yam may not control System Events.") });
    const done = await tryIt.run(one.service, {});
    expect(done.ok).toBe(false);
    expect(done.message).toBe("Yam could not reach System Events: Yam may not control System Events.");
    expect(one.calls).toEqual([["connect", { adapter: "ax", app: "Finder" }]]);
  });

  it("says System Events could not be reached when macOS's question is not answered in time, and takes no picture (0.2.6, uat-026 m-17)", async () => {
    const one = service({ reach: failed("The accessibility call did not answer within 10000 ms.") });
    const done = await tryIt.run(one.service, {});
    expect(done.ok).toBe(false);
    expect(done.message).toBe("Yam could not reach System Events: macOS's question was not answered in time. Choose Allow on it, then press Try it again.");
    expect(done.message).not.toMatch(/ms\b|Accessibility|yam surface doctor/);
    expect(one.calls).toEqual([
      ["connect", { adapter: "ax", app: "Finder" }],
      ["act", { session: "s1", action: "switchWindow" }],
      ["close", "s1"],
    ]);
  });

  it("says Don't Allow in a person's words, naming where to switch it on (uat-026 m-32)", async () => {
    const one = service({ reach: failed("macOS refused Yam the Apple events it sent to System Events (-1743). That is the Automation permission, not Accessibility: …") });
    const done = await tryIt.run(one.service, {});
    expect(done.message).toBe(
      "Yam could not reach System Events: macOS was told not to allow it. Switch on System Events for Yam in System Settings → Privacy & Security → Automation, then press Try it again.",
    );
    expect(one.calls.map(([what]) => what)).toEqual(["connect", "act", "close"]);
  });

  it("closes the session even when a step throws", async () => {
    const one = service({ screenshot: undefined });
    one.service.postSessionsBySessionScreenshot = async () => {
      throw new Error("The service went away.");
    };
    const done = await tryIt.run(one.service, {});
    expect(done.ok).toBe(false);
    expect(done.message).toMatch(/^Yam could not see the screen: /);
    expect(one.calls).toContainEqual(["close", "s2"]);
  });

  it("is the person's only", async () => {
    const agent = (await screenById("access").load(fakeService(STATUS({ kind: "agent", label: "an agent", channel: "none" })))) as ScreenStateBase;
    expect(tryIt.unavailable?.(agent)).toMatch(/not a person's/);
    const person = (await screenById("access").load(fakeService(STATUS({ kind: "person", label: "You", channel: "app" })))) as ScreenStateBase;
    expect(tryIt.unavailable?.(person)).toBeUndefined();
  });
});
