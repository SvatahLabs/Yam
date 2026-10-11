/**
 * The Access screen in the model (PA-10, PA-11, computer-control design
 * §16.1; CA-U02).
 *
 * Read the way a renderer reads it: what a person is shown, what they can
 * press, and — when they cannot — the sentence that says why. Three views of
 * one broker: a person on the app, a view that is not a person's, and the app
 * while an agent may drive Yam, whose own decision controls must then be inert
 * (design §10.2) while lowering access stays the person's.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { actionsForScreen, applyAccessEvent, fakeService, screenById, type AccessState, type FakeResponses } from "../src/index.js";

const FIXTURE = JSON.parse(
  readFileSync(join(dirname(fileURLToPath(import.meta.url)), "fixtures", "access-person.json"), "utf8"),
) as { status: Record<string, unknown>; agents: unknown; os: unknown };

const load = async (access?: FakeResponses["access"]): Promise<AccessState> =>
  (await screenById("access").load(fakeService(access === undefined ? {} : { access }))) as AccessState;

const RAISING = ["access.approve", "access.grant", "access.share", "access.confirm", "access.resume", "access.os-request", "access.rename-agent", "access.adopt-broker"];
const LOWERING = ["access.deny", "access.revoke", "access.unshare", "access.stop", "access.stop-agent", "access.forget-agent"];
const action = (id: string) => actionsForScreen("access").find((one) => one.id === id)!;

describe("the Access screen (CA-U02)", () => {
  it("shows a person who is connected, what they may do, what waits, and what was decided", async () => {
    const state = await load({ status: FIXTURE.status, agents: FIXTURE.agents, os: FIXTURE.os });
    expect(state.error).toBeUndefined();
    expect(state.you).toEqual({ channel: "app", decides: true });
    expect(state.agents.map((one) => [one.label, one.paired, one.pill.label])).toEqual([
      ["Claude Code (MCP)", true, "controlling"],
      ["cursor (MCP)", false, "connected"],
    ]);
    expect(state.requests).toEqual([
      expect.objectContaining({ id: "ar_7f3c", agent: "Claude Code (MCP)", preview: ["start bash -c npm run build"], risk: "high", reason: "run the build to check it" }),
    ]);
    expect(state.selected).toBe("ar_7f3c");
    expect(state.grants.map((one) => `${one.agent} ${one.permission} ${one.lifetime}`)).toContain("cursor (MCP) web.open until 2026-09-09T20:00:00.000Z");
    expect(state.shares).toEqual([{ session: "s_19", agent: "cursor (MCP)", at: "2026-09-09T18:12:00.000Z" }]);
    expect(state.views).toEqual({ app: true, cockpit: 1, watch: 0 });
    expect(state.brokers.filter((one) => !one.canonical).map((one) => one.stateDir)).toEqual(["/tmp/agent-state"]);
    expect(state.os.map((one) => [one.permission, one.state, one.holder?.isYam])).toEqual([
      ["Accessibility", "granted", true],
      ["Screen Recording", "denied", true],
    ]);
    // W1B-26: the person is told when retention cut a day.
    expect(state.recent[0]).toEqual({ at: "2026-09-09T09:00:00.000Z", agent: "Yam", summary: "retention removed 2026-08-09", outcome: "older than the log keeps" });
    for (const id of [...RAISING, ...LOWERING].filter((one) => one !== "access.adopt-broker")) expect(action(id).availableWhen(state), id).toBe(true);
    // Yam already holds the permissions here, so there is nothing to move (CA-U06).
    expect(action("access.adopt-broker").unavailable?.(state)).toBe("The broker already runs under Yam.");
  });

  it("asks the OS only for a permission Yam would hold, and offers to move the broker otherwise (CA-U06)", async () => {
    const terminal = { program: "Terminal", path: "/System/Applications/Utilities/Terminal.app", isYam: false };
    const rows = (FIXTURE.os as { rows: Array<Record<string, unknown>> }).rows.map((one) => ({ ...one, holder: terminal, canRequest: false }));
    const state = await load({ status: FIXTURE.status, agents: FIXTURE.agents, os: { ...(FIXTURE.os as object), rows } });
    expect(action("access.os-request").availableWhen(state)).toBe(false);
    expect(action("access.os-request").unavailable?.(state)).toBe(
      "macOS would attach Screen Recording to Terminal, not to Yam. Move the broker under Yam first (yam access adopt-broker).",
    );
    expect(action("access.adopt-broker").availableWhen(state)).toBe(true);
    // Opening the setting is a person's whoever holds it.
    expect(action("access.os-settings").availableWhen(state)).toBe(true);
  });

  it("loads for a view that is not a person's, and says why it decides nothing", async () => {
    const state = await load(undefined);
    expect(state.error).toBeUndefined();
    expect(state.you.channel).toBe("none");
    expect(state.you.decides).toBe(false);
    expect(state.you.reason).toMatch(/not a person's/);
    for (const id of [...RAISING, "access.deny", "access.revoke", "access.unshare", "access.forget-agent"]) {
      expect(action(id).availableWhen(state), id).toBe(false);
      expect(action(id).unavailable?.(state), id).toMatch(/not a person's/);
    }
    // Anyone may stop: a stop only lowers access.
    expect(action("access.stop").availableWhen(state)).toBe(true);
    expect(action("access.stop-agent").availableWhen(state)).toBe(true);
  });

  /*
   * Design §10.2: while any agent may drive Yam, the app's decision controls
   * are inert and point to a terminal. Shown failing by mutation: with
   * `raising` answering as `personOnly`, approve was available here.
   */
  it("makes the app's decision controls inert while an agent may drive Yam, and leaves lowering to the person", async () => {
    const state = await load({ status: { ...FIXTURE.status, yamDrivers: ["yam-on-yam (MCP)"] }, agents: FIXTURE.agents, os: FIXTURE.os });
    expect(state.you.channel).toBe("app");
    expect(state.you.decides).toBe(false);
    expect(state.you.reason).toContain("yam-on-yam (MCP) can use Yam right now");
    expect(state.you.reason).toContain("from a terminal");
    for (const id of RAISING) {
      expect(action(id).availableWhen(state), id).toBe(false);
      expect(action(id).unavailable?.(state), id).toContain("from a terminal");
    }
    for (const id of LOWERING) expect(action(id).availableWhen(state), id).toBe(true);
  });

  it("a terminal that proved itself decides even while an agent may drive Yam", async () => {
    const state = await load({ status: { ...FIXTURE.status, you: { kind: "person", label: "You (terminal)", channel: "terminal" }, yamDrivers: ["yam-on-yam (MCP)"] }, agents: FIXTURE.agents });
    expect(state.you).toEqual({ channel: "terminal", decides: true });
    expect(action("access.approve").availableWhen(state)).toBe(true);
  });

  it("folds the broker's events with no reload: a request comes and goes, a stop starts and ends", async () => {
    let state = await load({ status: FIXTURE.status, agents: FIXTURE.agents });
    state = applyAccessEvent(state, {
      kind: "access.requested",
      request: { id: "ar_new", principal: "p_cursor", asks: [{ permission: "app.drive", scope: ["Safari"] }], preview: ["use Safari"], risk: "medium", status: "pending", expiresAt: "2026-09-09T18:59:00.000Z" },
    });
    expect(state.requests.map((one) => [one.id, one.agent])).toEqual([["ar_7f3c", "Claude Code (MCP)"], ["ar_new", "cursor (MCP)"]]);
    state = applyAccessEvent(state, { kind: "access.decided", at: "2026-09-09T18:50:00.000Z", request: { id: "ar_7f3c", principal: "p_claude", status: "approved" }, by: "You (Yam)" });
    expect(state.requests.map((one) => one.id)).toEqual(["ar_new"]);
    expect(state.selected).toBe("ar_new");
    expect(state.recent.at(-1)).toEqual({ at: "2026-09-09T18:50:00.000Z", agent: "Claude Code (MCP)", summary: "request ar_7f3c", outcome: "approved by You (Yam)" });
    state = applyAccessEvent(state, { kind: "access.stopped", stop: { global: true, agents: [], by: "You (Yam)" }, revoked: ["g_textedit"] });
    expect(state.stop.global).toBe(true);
    expect(state.grants.map((one) => one.id)).not.toContain("g_textedit");
    expect(state.grants.every((one) => one.suspended)).toBe(true);
    state = applyAccessEvent(state, { kind: "access.resumed", stop: { global: false, agents: [] } });
    expect(state.stop.global).toBe(false);
    expect(state.grants.some((one) => one.suspended)).toBe(false);
    state = applyAccessEvent(state, { kind: "agent.left", agent: "p_cursor" });
    expect(state.agents.find((one) => one.id === "p_cursor")?.pill.label).toBe("gone");
  });

  it("runs each action against the route it names, with what it was given", async () => {
    const service = fakeService({ access: { status: FIXTURE.status, agents: FIXTURE.agents } });
    await action("access.approve").run(service, { selected: "ar_7f3c", until: "once" });
    await action("access.deny").run(service, { selected: "ar_7f3c", for: "always" });
    await action("access.unshare").run(service, { session: "s_19", agent: "p_cursor" });
    await action("access.stop").run(service, {});
    expect(service.calls.filter((one) => one.method.startsWith("post") || one.method.startsWith("delete")).map((one) => [one.method, ...one.args])).toEqual([
      ["postAccessRequestsByIdApprove", "ar_7f3c", { until: "once" }],
      ["postAccessRequestsByIdDeny", "ar_7f3c", { always: true }],
      ["deleteAccessSharesBySessionByAgent", "s_19", "p_cursor"],
      ["postAccessStop", {}],
    ]);
    // Asking the OS needs the person's yes: macOS asks only once per program.
    expect((await action("access.os-request").run(service, { permission: "screen-recording" })).ok).toBe(false);
  });

  it("carries the stop chord as the app reported it, failure and reason included (CA-U04)", async () => {
    const state = await load({ status: { ...FIXTURE.status, stop: { global: false, agents: [], chord: { keys: "⌃⌥⇧⎋", registered: false, reason: "another application already uses it" } } } });
    expect(state.stop.chord).toEqual({ keys: "⌃⌥⇧⎋", registered: false, reason: "another application already uses it" });
  });
});
