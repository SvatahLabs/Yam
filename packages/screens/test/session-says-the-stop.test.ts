/**
 * Session says the stop (W5-332; TV-01). On Linux, Session listed the open
 * "Screen · The whole screen" as "ready" while the top bar said "Agents
 * stopped · Let agents act again": from Session a person could not tell that
 * no agent can act there. And with one session open and none chosen, the
 * inspector said "Nothing selected" over a bar whose Disconnect ends that one
 * session, without saying which.
 */
import { describe, expect, it } from "vitest";
import { applySessionEvent, disconnectLabel, fakeService, screenById, type FakeResponses, type SessionState } from "../src/index.js";

const ok = (result: unknown): unknown => ({ schemaVersion: "1.0", requestId: "req_test", status: "succeeded", result });
const SCREEN = { sessionId: "s_screen", adapter: "display", kind: "display", label: "The whole screen", status: "ready", mode: "attach" };
const PAGE = { sessionId: "s_page", adapter: "playwright", kind: "web", label: "http://127.0.0.1:4173/checkout", status: "ready", mode: "launch" };
const surface = (sessions: unknown[]): FakeResponses["surface"] => ({
  targets: ok({ adapters: [{ adapter: "display", registered: true, available: true, platform: ["linux"] }], targets: [] }),
  sessions: ok({ sessions }),
});
const STOP = { global: true, agents: [], by: "The stop keys (Ctrl+Alt+Shift+Escape)", at: "2026-11-03T05:40:00.000Z" };
const status = (stop: unknown) => ({ requests: [], grants: [], holds: [], recent: [], stop });
const load = async (sessions: unknown[], stop: unknown, params: Record<string, unknown> = {}): Promise<SessionState> =>
  (await screenById("session").load(fakeService({ surface: surface(sessions), access: { status: status(stop), agents: { agents: [] }, os: {} } } as FakeResponses), params)) as SessionState;

describe("Session's open sessions while every agent is stopped (W5-332)", () => {
  it("say agents are stopped there, not ready", async () => {
    const state = await load([SCREEN], STOP);
    expect(state.surface.sessions[0]!.pill).toEqual({ tone: "abort", label: "agents stopped" });
  });

  it("say ready when nothing is stopped", async () => {
    const state = await load([SCREEN], { global: false, agents: [] });
    expect(state.surface.sessions[0]!.pill).toEqual({ tone: "pass", label: "ready" });
  });

  it("follow the stop and the resume as they happen, from the broker's events", async () => {
    const before = await load([SCREEN, PAGE], { global: false, agents: [] });
    const stopped = applySessionEvent(before, { kind: "access.stopped", stop: { global: true, agents: [] } });
    expect(stopped.surface.sessions.map((one) => one.pill.label)).toEqual(["agents stopped", "agents stopped"]);
    // Another copy of Yam's stop is that copy's (W2U-09).
    expect(applySessionEvent(before, { kind: "access.stopped", stop: { global: true, agents: [] }, elsewhere: true })).toBe(before);
    const resumed = applySessionEvent(stopped, { kind: "access.resumed", stop: { global: false, agents: [] } });
    expect(resumed.surface.sessions.map((one) => one.pill.label)).toEqual(["ready", "ready"]);
  });

  it("keep a closed session closed: nothing could act there anyway", async () => {
    const state = await load([{ ...PAGE, status: "closed" }], STOP);
    expect(state.surface.sessions[0]!.pill.label).toBe("closed");
  });
});

describe("Session's Disconnect says which session it ends (W5-332)", () => {
  it("names the one open session's kind when none is chosen", async () => {
    expect(disconnectLabel((await load([SCREEN], STOP)).surface)).toBe("Disconnect the screen");
    expect(disconnectLabel((await load([PAGE], STOP)).surface)).toBe("Disconnect the page");
  });

  it("is Disconnect where the chosen session is the one it ends, or where it ends none until one is chosen", async () => {
    expect(disconnectLabel((await load([SCREEN], STOP, { selected: "s_screen" })).surface)).toBe("Disconnect");
    expect(disconnectLabel((await load([SCREEN, PAGE], STOP)).surface)).toBe("Disconnect");
  });
});
