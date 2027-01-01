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
import { actionsForScreen, allowedActs, clipsGiven, switchChoices, allowedSentence, allowedWaitsNotice, applyAccessEvent, chipOf, everythingSentence, fakeService, pausedSentence, pausedUntil, screenById, stillHeldSentence, viewRefusedSentence, wordsFindings, yamApart, type AccessState, type FakeResponses } from "../src/index.js";

const FIXTURE = JSON.parse(
  readFileSync(join(dirname(fileURLToPath(import.meta.url)), "fixtures", "access-person.json"), "utf8"),
) as { status: Record<string, unknown>; agents: unknown; os: unknown };

const load = async (access?: FakeResponses["access"]): Promise<AccessState> =>
  (await screenById("access").load(fakeService(access === undefined ? {} : { access }))) as AccessState;

// Pairing too: it hands out a credential, and a paired agent is offered Allow always (W2U-44).
const RAISING = ["access.approve", "access.grant", "access.share", "access.confirm", "access.resume", "access.os-request", "access.pair", "access.rename-agent", "access.adopt-broker"];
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
    // A permission in words, its scope exactly, and its end a time the renderer says relative to now (CA-X04).
    const docs = state.grants.find((one) => one.permission === "web.open");
    expect(docs).toMatchObject({ name: "cursor", said: { verb: "open", scope: "https://docs.example.com" }, untilAt: "2026-09-09T20:00:00.000Z", lifetime: "for a while", from: "you gave it" });
    // Shared with an agent nobody paired, which says so (W2U-33).
    expect(state.shares).toEqual([{ session: "s_19", agent: "cursor (MCP)", name: "cursor", at: "2026-09-09T18:12:00.000Z", unpaired: "not paired — this is the name it gives itself" }]);
    expect(state.views).toEqual({ app: true, cockpit: 1, watch: 0 });
    expect(state.brokers.filter((one) => !one.canonical).map((one) => one.stateDir)).toEqual(["/tmp/agent-state"]);
    expect(state.os.map((one) => [one.permission, one.state, one.holder?.isYam])).toEqual([
      ["Accessibility", "granted", true],
      ["Screen Recording", "denied", true],
    ]);
    // W1B-26: the person is told when retention cut a day.
    expect(state.recent[0]).toEqual({ at: "2026-09-09T09:00:00.000Z", agent: "Yam", summary: "stopped keeping the record of 9 August 2026", outcome: "it was older than Yam keeps" });
    // No id and no permission identifier in a line a person reads (EX-04).
    for (const one of state.recent) expect(`${one.summary} ${one.outcome}`).not.toMatch(/\bar_|\bg_|\bs_\d|[a-z]+\.[a-z]+ /);
    for (const id of [...RAISING, ...LOWERING].filter((one) => one !== "access.adopt-broker" && one !== "access.resume")) expect(action(id).availableWhen(state), id).toBe(true);
    // Nothing is stopped here, so there is nothing to let act again (W5-162).
    expect(action("access.resume").unavailable?.(state)).toBe("Nothing is stopped.");
    // Yam already holds the permissions here, so there is nothing to move (CA-U06).
    expect(action("access.adopt-broker").unavailable?.(state)).toBe("This copy of Yam already runs under the app.");
  });

  it("asks the OS only for a permission Yam would hold, and offers to move the broker otherwise (CA-U06)", async () => {
    const terminal = { program: "Terminal", path: "/System/Applications/Utilities/Terminal.app", isYam: false };
    const rows = (FIXTURE.os as { rows: Array<Record<string, unknown>> }).rows.map((one) => ({ ...one, holder: terminal, canRequest: false }));
    const state = await load({ status: FIXTURE.status, agents: FIXTURE.agents, os: { ...(FIXTURE.os as object), rows } });
    expect(action("access.os-request").availableWhen(state)).toBe(false);
    expect(action("access.os-request").unavailable?.(state)).toBe(
      "macOS would attach Screen Recording to Terminal, not to Yam. Bring this copy of Yam under the app first (yam access adopt-broker).",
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
    expect(state.you.reason).toContain("Yam-on-yam can use Yam right now");
    expect(state.you.reason).toContain("from a terminal");
    for (const id of RAISING) {
      expect(action(id).availableWhen(state), id).toBe(false);
      expect(action(id).unavailable?.(state), id).toContain("from a terminal");
    }
    for (const id of LOWERING) expect(action(id).availableWhen(state), id).toBe(true);
  });

  /*
   * W3B-43: a confirmation that makes an agent able to drive Yam was told to
   * no view, so the app's panel kept Allow live — an Allow the broker already
   * refused — until its next read, ten seconds later. The event carries who
   * may drive Yam now, and the fold makes the window inert at once.
   */
  it("makes the app's decision controls inert the moment a confirmation lets an agent drive Yam (W3B-43)", async () => {
    const before = await load({ status: FIXTURE.status, agents: FIXTURE.agents, os: FIXTURE.os });
    expect(before.you.decides).toBe(true);
    const state = applyAccessEvent(before, { kind: "access.confirmed", configuration: "cfg_0123456789abcdef0123", by: "You (terminal)", yamDrivers: ["yam-on-yam (MCP)"] });
    expect(state.yamDrivers).toEqual(["yam-on-yam (MCP)"]);
    expect(state.you.decides).toBe(false);
    expect(state.you.reason).toContain("Yam-on-yam can use Yam right now");
    for (const id of RAISING) expect(action(id).availableWhen(state), id).toBe(false);
    for (const id of LOWERING) expect(action(id).availableWhen(state), id).toBe(true);
    // Another copy's confirmation adds its drivers to this one's: the app answers through every copy.
    const both = applyAccessEvent(state, { kind: "access.confirmed", elsewhere: true, broker: "http://127.0.0.1:49152", configuration: "cfg_fedcba9876543210fedc", yamDrivers: ["other (MCP)"] });
    expect(both.yamDrivers).toEqual(["yam-on-yam (MCP)", "other (MCP)"]);
  });

  it("a terminal that proved itself decides even while an agent may drive Yam", async () => {
    const state = await load({ status: { ...FIXTURE.status, you: { kind: "person", label: "You (terminal)", channel: "terminal" }, yamDrivers: ["yam-on-yam (MCP)"] }, agents: FIXTURE.agents });
    expect(state.you).toEqual({ channel: "terminal", decides: true });
    expect(action("access.approve").availableWhen(state)).toBe(true);
  });

  /*
   * W3B-56 (the wave 3b verification, checker "reach"): the cockpit's decision
   * keys are disabled while any agent may type into a terminal (design §10.2,
   * §16.3) — an agent granted xterm typed `o` into the cockpit and approved its
   * own request. Only the app's were made inert (W2U-44). The broker says who
   * may type into a terminal; a terminal view decides nothing that raises
   * access then, and says to answer from the command line. Lowering stays.
   */
  it("makes a terminal view's decision controls inert while an agent may type into a terminal, and leaves lowering to the person (W3B-56)", async () => {
    const terminal = { kind: "person", label: "You (terminal)", channel: "terminal" };
    const state = await load({ status: { ...FIXTURE.status, you: terminal, terminalTypists: ["Claude Code (MCP)"] }, agents: FIXTURE.agents, os: FIXTURE.os });
    expect(state.you.channel).toBe("terminal");
    expect(state.you.decides).toBe(false);
    expect(state.you.reason).toContain("Claude Code may type into a terminal");
    expect(state.you.reason).toContain("yam access approve");
    for (const id of RAISING) {
      expect(action(id).availableWhen(state), id).toBe(false);
      expect(action(id).unavailable?.(state), id).toContain("yam access approve");
    }
    for (const id of LOWERING) expect(action(id).availableWhen(state), id).toBe(true);
    // The app is not a terminal: an agent typing into one does not reach it.
    const app = await load({ status: { ...FIXTURE.status, terminalTypists: ["Claude Code (MCP)"] }, agents: FIXTURE.agents, os: FIXTURE.os });
    expect(app.you).toEqual({ channel: "app", decides: true });
  });

  /*
   * W3A-84: the fold listed a request once by its id, as a view that knew a
   * request by its id alone needed (W2U-10); the views know a request by its
   * copy and its id now (W3A-28, W3A-53, W3A-84), and another copy's request
   * of the same id, arriving, is a row of its own — as the person's status
   * lists it — and an answer on one copy takes that copy's row only.
   */
  it("folds another copy's request of the same id as a row of its own, and its answer takes that row only (W3A-84)", async () => {
    const COPY = "http://127.0.0.1:49152";
    const asked = { principal: "p_cursor", asks: [{ permission: "app.drive", scope: ["Safari"] }], preview: ["use Safari"], risk: "medium", status: "pending", expiresAt: "2026-09-09T18:59:00.000Z" };
    let state = await load({ status: { ...FIXTURE.status, requests: [] }, agents: FIXTURE.agents });
    state = applyAccessEvent(state, { kind: "access.requested", request: { ...asked, id: "ar_twin" } });
    state = applyAccessEvent(state, { kind: "access.requested", request: { ...asked, id: "ar_twin", elsewhere: true, broker: COPY } });
    // The same copy's again is the same request.
    state = applyAccessEvent(state, { kind: "access.requested", request: { ...asked, id: "ar_twin", elsewhere: true, broker: COPY } });
    expect(state.requests.map((one) => [one.id, one.broker ?? "own"])).toEqual([
      ["ar_twin", "own"],
      ["ar_twin", COPY],
    ]);
    state = applyAccessEvent(state, { kind: "access.decided", at: "2026-09-09T18:50:00.000Z", request: { id: "ar_twin", principal: "p_cursor", status: "approved", broker: COPY }, by: "You (Yam)" });
    expect(state.requests.map((one) => [one.id, one.broker ?? "own"])).toEqual([["ar_twin", "own"]]);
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
    // The line the record reads back, as it happens (W2U-61): the person's decision is said as theirs (W5-917), once.
    expect(state.recent.at(-1)).toEqual({ at: "2026-09-09T18:50:00.000Z", agent: "You", summary: expect.stringMatching(/^allowed Claude Code's request to \S/), outcome: "" });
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

  /*
   * W2U-49: the counts under the screen's title were the load's and stayed
   * so as events came, so the cockpit's status line read "● 1 request waiting
   * · ^o" beside "0 requests waiting" — and the app's toolbar, which draws the
   * same subtitle, kept a count the screen under it had moved on from.
   */
  it("counts in its subtitle what the events changed (W2U-49)", async () => {
    let state = await load({ status: FIXTURE.status, agents: FIXTURE.agents });
    expect(state.subtitle).toBe("2 agents connected · 1 request waiting · 3 permissions given");
    state = applyAccessEvent(state, {
      kind: "access.requested",
      request: { id: "ar_new", principal: "p_cursor", asks: [{ permission: "app.drive", scope: ["Safari"] }], preview: ["use Safari"], risk: "medium", status: "pending", expiresAt: "2026-09-09T18:59:00.000Z" },
    });
    expect(state.subtitle).toBe("2 agents connected · 2 requests waiting · 3 permissions given");
    state = applyAccessEvent(state, { kind: "access.decided", at: "2026-09-09T18:50:00.000Z", request: { id: "ar_7f3c", principal: "p_claude", status: "approved" }, by: "You (Yam)" });
    expect(state.subtitle).toBe("2 agents connected · 1 request waiting · 3 permissions given");
    // A stop takes back both permissions for a while, the person's hour for cursor too (W2U-06); the configuration's stays, paused.
    state = applyAccessEvent(state, { kind: "access.stopped", stop: { global: true, agents: [], by: "You (Yam)" }, revoked: ["g_textedit", "g_docs"] });
    expect(state.subtitle).toBe("2 agents connected · 1 request waiting · 1 permission given · every agent stopped");
    state = applyAccessEvent(state, { kind: "agent.left", agent: "p_cursor" });
    expect(state.subtitle).toBe("1 agent connected · 1 request waiting · 1 permission given · every agent stopped");
    // Access that did not load counts nothing, events or not (W2-26).
    const unreached = await load({ status: new TypeError("fetch failed"), agents: new TypeError("fetch failed"), os: new TypeError("fetch failed") });
    expect(applyAccessEvent(unreached, { kind: "access.requested", request: { id: "ar_x", principal: "p_cursor", asks: [], status: "pending" } }).subtitle).toBe("did not load");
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

  /*
   * W2-26: every source was optional, and an optional source swallowed every
   * failure. A broker or a service that did not answer drew the screen of one
   * that had nothing to say — "0 agents · 0 requests · 0 grants", "Nothing is
   * waiting for you" — while requests might be waiting.
   */
  it("says it could not reach the broker or its service, and claims nothing, when Access did not load (W2-26)", async () => {
    const unreachable = new TypeError("fetch failed");
    const failed = Object.assign(new Error("/access answered 500"), { status: 500 });
    for (const why of [unreachable, failed]) {
      const state = await load({ status: why, agents: why, os: why });
      expect(state.error, why.message).toMatch(/could not check who may use your computer/);
      expect(state.error).toMatch(/Run yam access status/);
      expect(state.subtitle).not.toMatch(/0 agents/);
      expect(state.you).toMatchObject({ channel: "none", decides: false });
      expect(state.you.reason).not.toMatch(/not a person's/);
      // In any case (W2U-46): the chip says "No agents" since CA-X04, and a check for "no agents" could not fail.
      expect(chipOf(state).words).not.toMatch(/no agents/i);
    }
    // The status answered and one route did not: still not a screen with nothing in it — that part says it could not be read (W3A-56).
    const part = await load({ status: FIXTURE.status, agents: unreachable, os: FIXTURE.os });
    expect(part.agentsNote).toMatch(/could not list the agents/);
    expect(part.subtitle).not.toMatch(/0 agents/);
    expect(chipOf(part).words).not.toMatch(/no agents/i);
  });

  /*
   * W2-27: the OS permissions' zero state was the app's — a template literal
   * that put "Computer control is not available here yet:" in front of
   * whatever note there was, a view that is not a person's included. The model
   * says why the section is empty, in a sentence that names what to do.
   */
  it("says why there are no OS permissions to show, and what to do, for each reason (W2-27)", async () => {
    const person = { ...FIXTURE.status, requests: [] };
    const refused = await load({ status: { you: { kind: "unattributed", label: "An unnamed program · Yam's service" }, requests: [], grants: [] } });
    expect(refused.osNote).toBe("This view may not read the operating system's permissions. Run yam access os in a terminal of your own to see them.");
    const unmeasured = await load({ status: person, agents: FIXTURE.agents, os: { rows: [], platform: "darwin", note: "This broker was started without the doctor's checks; yam surface doctor reports them." } });
    expect(unmeasured.osNote).toBe("This copy of Yam was started without checking this computer's permissions, so it cannot say which ones Yam has. Run yam surface doctor to see them.");
    const none = await load({ status: person, agents: FIXTURE.agents, os: { rows: [], platform: "freebsd", measuredAt: "2026-09-09T18:41:00.000Z", note: "This operating system has no permission for Yam to ask for." } });
    expect(none.osNote).toBe("This operating system has no permission for Yam to ask for. Run yam surface doctor to see what Yam can use here.");
    // Rows to show need no sentence.
    expect((await load({ status: person, agents: FIXTURE.agents, os: FIXTURE.os })).osNote).toBeUndefined();
  });

  /*
   * W2-13: a request row carried only the asker's label, and a client that
   * declares a paired agent's name has that agent's label — the broker lists
   * the paired record first, so a view matching labels found it for the
   * impostor. The row carries the paired record the broker put on the request.
   */
  it("tells a paired agent's request from a client using its name, by the record the broker gives (W2-13)", async () => {
    const pending = { asks: [{ permission: "app.drive", scope: ["Terminal"] }], preview: ["use Terminal"], risk: "high", status: "pending", expiresAt: "2026-09-09T18:59:00.000Z" };
    const status = {
      ...FIXTURE.status,
      holds: [],
      requests: [
        { ...pending, id: "ar_imp", principal: "p_imposter", reason: { text: "trust me", by: "agent" } },
        { ...pending, id: "ar_own", principal: "p_claude", agent: "a_claude" },
      ],
    };
    const agents = {
      agents: [
        { id: "a_claude", label: "Claude Code (MCP)", connected: true, transport: "paired", verified: false, paired: true, agent: "a_claude" },
        { id: "p_claude", label: "Claude Code (MCP)", connected: true, transport: "stdio", verified: true, paired: true, agent: "a_claude", configuration: "cfg_claude" },
        { id: "p_imposter", label: "Claude Code (MCP)", connected: true, transport: "http", verified: true, paired: false, configuration: "cfg_x" },
      ],
    };
    let state = await load({ status, agents, os: FIXTURE.os });
    expect(state.requests.map((one) => [one.id, one.agent, one.paired])).toEqual([
      ["ar_imp", "Claude Code (MCP)", undefined],
      ["ar_own", "Claude Code (MCP)", "a_claude"],
    ]);
    // And as the broker's events arrive: a request, and an agent connecting.
    state = applyAccessEvent(state, { kind: "access.requested", request: { ...pending, id: "ar_late", principal: "p_claude", agent: "a_claude" } });
    expect(state.requests.find((one) => one.id === "ar_late")?.paired).toBe("a_claude");
    state = applyAccessEvent(state, { kind: "agent.connected", agent: { id: "p_again", label: "Claude Code (MCP)", transport: "stdio", agent: "a_claude" } });
    // Under the paired record it names, and never an agent of its own (W2U-76).
    expect(state.agents.find((one) => one.id === "a_claude")?.connections?.map((one) => one.id) ?? []).toContain("p_again");
    expect(state.agents.some((one) => one.id === "p_again")).toBe(false);
  });

  it("is a view that is not a person's when the broker refuses, and no failure (W2-26)", async () => {
    const refused = Object.assign(new Error("/access/agents answered 403"), { status: 403 });
    const state = await load({ status: { you: { kind: "unattributed", label: "An unnamed program · Yam's service" }, requests: [], grants: [] }, agents: refused, os: refused });
    expect(state.error).toBeUndefined();
    expect(state.you.reason).toMatch(/not a person's/);
  });
});

/*
 * W2U-74: a person's status now lists what an agent's configuration allows
 * (PA-06) — `g_launch_1`, as a broker gives it — and the broker keeps no
 * grant there to take back: it ends when the agent disconnects, and is
 * changed where the agent is configured. So its row says that where Take back
 * would be, and taking it back is not offered for it: chosen in the cockpit,
 * `r` asked the broker, and said "There is no grant g_launch_1".
 */
describe("what an agent's configuration allows (PA-06; W2U-74)", () => {
  it("says where it is changed, and is not offered to Take back", async () => {
    const access = { status: FIXTURE.status, agents: FIXTURE.agents, os: FIXTURE.os };
    const state = await load(access);
    expect(state.grants.find((one) => one.origin === "launch")).toMatchObject({
      id: "g_launch_1",
      name: "Claude Code",
      from: "its configuration allows it",
      takeBack: "Change it where Claude Code is configured",
    });
    // What a person allowed, Take back takes back.
    expect(state.grants.filter((one) => one.origin !== "launch").map((one) => [one.id, one.takeBack])).toEqual([
      ["g_textedit", undefined],
      ["g_docs", undefined],
    ]);
    const chosen = async (selected: string): Promise<AccessState> => (await screenById("access").load(fakeService({ access }), { selected })) as AccessState;
    const launched = await chosen("g_launch_1");
    expect(action("access.revoke").availableWhen(launched)).toBe(false);
    expect(action("access.revoke").unavailable?.(launched)).toBe("Yam cannot take back what Claude Code's configuration allows: change it where Claude Code is configured.");
    expect(action("access.revoke").availableWhen(await chosen("g_docs"))).toBe(true);
  });
});

/*
 * W2U-75: the broker files a hold under its target's key — "target:app:textedit"
 * for an app, "s_…:target" for a page opened by its address — and a person's
 * status gave the key alone, which the model passed on: the chip said "Claude
 * Code is using target:app:textedit". The sample's "app:TextEdit" read
 * "TextEdit" and hid it. A broker gives each hold the session it is on now
 * (its label, kind and adapter, as tools/repo-checks' access-from-broker test
 * reads a real one), and a hold whose session closed has its key alone.
 */
describe("what is held, as a person reads it (W2U-75)", () => {
  it("names a hold by the session it is on, and never by the key it is filed under", async () => {
    const holds = [
      { target: "target:app:textedit", holder: "Claude Code (MCP)", label: "TextEdit", kind: "desktop", adapter: "ax" },
      { target: "s_6f7a8b9c0d1e:target", holder: "Claude Code (MCP)", label: "https://shop.example.com/pay", kind: "web", adapter: "playwright" },
      { target: "s_5e6f7a8b9c0d:target", holder: "Claude Code (MCP)", kind: "process", adapter: "process" },
      // Whose session closed: the key alone, said as well as it allows.
      { target: "target:app:safari", holder: "cursor (MCP)" },
      { target: "target:attach:loopback:9222", holder: "cursor (MCP)" },
      { target: "s_4d5e6f7a8b9c:target", holder: "cursor (MCP)" },
    ];
    const state = await load({ status: { ...FIXTURE.status, holds }, agents: FIXTURE.agents, os: FIXTURE.os });
    expect(state.holds.map((one) => one.targetName)).toEqual(["TextEdit", "shop.example.com/pay", "a program", "safari", "a browser that is already running", "a session"]);
    // What an agent is using, by the same names; and the key stays where an event names a hold by it.
    expect(state.agents.map((one) => [one.name, one.holds])).toEqual([
      ["Claude Code", ["TextEdit", "shop.example.com/pay", "a program"]],
      ["cursor", ["safari", "a browser that is already running", "a session"]],
    ]);
    expect(state.holds[0]?.target).toBe("target:app:textedit");
    expect(chipOf(state).words).toBe("Claude Code is using TextEdit");
    for (const said of [...state.holds.map((one) => one.targetName), chipOf(state).words]) expect(wordsFindings(said), said).toEqual([]);
  });
});

/*
 * W2U-76: the broker lists a paired agent by its record and again by each
 * connection that presents its credential — as one answered the wave 2U
 * verification's probe, the connection's label carrying the folder it runs
 * in — and Access listed both: "3 agents connected", Claude Code
 * "controlling" twice, and its request named "Claude Code in Yam", told
 * apart by its folder from its own record.
 */
describe("a paired agent, listed once (W2U-76)", () => {
  const AGENTS = {
    agents: [
      { id: "a_claude", label: "Claude Code (MCP)", connected: true, transport: "paired", verified: false, paired: true, agent: "a_claude", holder: "Claude Code (MCP)", since: "2026-09-09T18:00:00.000Z" },
      { id: "p_claude", label: "Claude Code (MCP) · ~/Workspace/Yam", connected: true, transport: "stdio", verified: true, paired: true, agent: "a_claude", holder: "Claude Code (MCP)", since: "2026-09-09T18:02:00.000Z", configuration: "cfg_claude", host: "/Applications/Claude.app/Contents/MacOS/Claude" },
      { id: "p_cursor", label: "cursor (MCP)", connected: true, transport: "http", verified: true, paired: false, holder: "cursor (MCP)", since: "2026-09-09T18:10:00.000Z", configuration: "cfg_cursor" },
    ],
  };

  it("lists it once, by its record, with its connection under it, and counts it once", async () => {
    const state = await load({ status: FIXTURE.status, agents: AGENTS, os: FIXTURE.os });
    expect(state.agents.map((one) => [one.id, one.name, one.paired, one.pill.label])).toEqual([
      ["a_claude", "Claude Code", true, "controlling"],
      ["p_cursor", "cursor", false, "connected"],
    ]);
    const claude = state.agents[0]!;
    expect(claude.connections?.map((one) => [one.id, one.transport, one.connected])).toEqual([["p_claude", "stdio", true]]);
    // What its connection holds, may do and asks is the agent's.
    expect([claude.holds, claude.grants, claude.pending, claude.transport, claude.verified]).toEqual([["TextEdit"], 2, 1, "stdio", true]);
    expect(state.subtitle).toBe("2 agents connected · 1 request waiting · 3 permissions given");
    expect(chipOf(state)).toMatchObject({ kind: "controlling", words: "Claude Code is using TextEdit", count: 2 });
    // Its request is the agent's, by the name the person gave it: no folder tells it from itself.
    expect(state.requests.map((one) => [one.name, one.folder])).toEqual([["Claude Code", undefined]]);
  });

  it("is stopped by its record or its connection's, and follows its connections as they come and go", async () => {
    const stopped = await load({ status: { ...FIXTURE.status, stop: { global: false, agents: ["cfg_claude"] } }, agents: AGENTS, os: FIXTURE.os });
    expect(stopped.agents.map((one) => one.pill.label)).toEqual(["stopped", "connected"]);
    let state = await load({ status: FIXTURE.status, agents: AGENTS, os: FIXTURE.os });
    state = applyAccessEvent(state, { kind: "agent.connected", agent: { id: "p_again", label: "Claude Code (MCP)", transport: "stdio", agent: "a_claude" } });
    expect(state.agents.map((one) => one.id)).toEqual(["a_claude", "p_cursor"]);
    expect(state.agents[0]?.connections?.map((one) => one.id)).toEqual(["p_claude", "p_again"]);
    state = applyAccessEvent(state, { kind: "agent.left", agent: "p_claude" });
    expect(state.agents[0]?.connected).toBe(true);
    state = applyAccessEvent(state, { kind: "agent.left", agent: "p_again" });
    expect(state.agents[0]).toMatchObject({ connected: false, pill: { label: "gone" } });
    expect(state.subtitle).toBe("1 agent connected · 1 request waiting · 3 permissions given");
  });
});

describe("an agent's counts are its own, not its name's (W2-47)", () => {
  it("counts grants and waiting requests by the principal, when two agents share a label", async () => {
    const twin = { id: "p_twin", label: "Claude Code (MCP)", connected: true, transport: "http", verified: false, paired: false, holder: "Claude Code (MCP)", configuration: "cfg_twin" };
    const agents = { agents: [...((FIXTURE.agents as { agents: unknown[] }).agents), twin] };
    const state = await load({ status: FIXTURE.status, agents, os: FIXTURE.os });
    // Claude Code is paired: listed by its record, with p_claude under it (W2U-76).
    const real = state.agents.find((one) => one.id === "a_claude")!;
    const other = state.agents.find((one) => one.id === "p_twin")!;
    // The fixture's grants and its waiting request are all p_claude's; the twin has the same label and none of them.
    expect(real.grants).toBeGreaterThan(0);
    expect(real.pending).toBe(1);
    expect(other.grants).toBe(0);
    expect(other.pending).toBe(0);
  });
});

/*
 * W2U-09, from the wave 2U verification of the carried decisions (W2-15).
 * The person's status lists the other copies of Yam it follows and could not
 * read; they were passed over without a word, so a request waiting on one did
 * not show and the view said nothing was waiting. The model says it in a
 * person's words — where the copy keeps its record and why is a hover away,
 * never a path or a port in the sentence.
 */
describe("a copy of Yam Access could not read (W2U-09)", () => {
  it("says what that means for what waits, with where and why behind it", async () => {
    const one = await load({
      status: { ...FIXTURE.status, unreachable: [{ stateDir: "/Users/someone/Library/Application Support/yam-elsewhere", canonical: false, why: "it could not be reached" }] },
      agents: FIXTURE.agents,
      os: FIXTURE.os,
    });
    expect(one.unreached).toEqual({
      sentence: "Yam could not reach 1 other copy of Yam on this computer, so a request waiting there does not show here.",
      short: "A request on 1 other copy of Yam does not show here.",
      copies: [{ place: "a folder of its own (yam-elsewhere)", why: "it could not be reached" }],
    });
    const two = await load({
      status: {
        ...FIXTURE.status,
        unreachable: [
          { stateDir: "/tmp/one", canonical: false, why: "it could not be reached" },
          { stateDir: "/x/yam", canonical: true, why: "it did not answer within 2 seconds" },
        ],
      },
      agents: FIXTURE.agents,
      os: FIXTURE.os,
    });
    expect(two.unreached?.sentence).toBe("Yam could not reach 2 other copies of Yam on this computer, so a request waiting on them does not show here.");
    expect(two.unreached?.short).toBe("Requests on 2 other copies of Yam do not show here.");
    expect(two.unreached?.copies.map((copy) => copy.place)).toEqual(["a folder of its own (one)", "Yam's usual place on this account"]);
    // Every copy read: nothing to say.
    expect((await load({ status: FIXTURE.status, agents: FIXTURE.agents, os: FIXTURE.os })).unreached).toBeUndefined();
  });

  /*
   * W3A-52: a copy known only by its entry in the account's list of copies,
   * which could not be read, has no folder to name; it is said as that entry,
   * never as "a folder of its own (elsewhere)" or by the entry's file.
   */
  it("says a copy whose entry in the list of copies could not be read as that entry (W3A-52)", async () => {
    const state = await load({ status: { ...FIXTURE.status, unreachable: [{ stateDir: "", canonical: false, record: true, why: "Yam could not read it" }] }, agents: FIXTURE.agents, os: FIXTURE.os });
    expect(state.unreached).toEqual({
      sentence: "Yam could not reach 1 other copy of Yam on this computer, so a request waiting there does not show here.",
      short: "A request on 1 other copy of Yam does not show here.",
      copies: [{ place: "one entry in Yam's list of its copies", why: "Yam could not read it" }],
    });
    for (const one of [...state.unreached!.copies.map((copy) => `${copy.place}: ${copy.why}`), state.unreached!.short]) expect(wordsFindings(one)).toEqual([]);
  });
});

/*
 * W2U-10: a request on another copy of Yam is known by that copy and its id.
 * The views answered by the id alone, and the service sent an answer to
 * whichever copy last gave that id — another copy giving the id of a request
 * waiting on the view's own took the person's answer, and an event of its
 * own about that id put the real request out of sight.
 */
describe("a request on another copy of Yam (W2U-10)", () => {
  const COPY = "http://127.0.0.1:2";
  const pending = { principal: "p_cursor", asks: [{ permission: "app.drive", scope: ["Safari"] }], preview: ["use Safari"], risk: "medium", status: "pending", expiresAt: "2026-09-09T18:59:00.000Z" };

  it("carries the copy it waits on, and an answer to it names that copy", async () => {
    const state = await load({ status: { ...FIXTURE.status, requests: [...(FIXTURE.status["requests"] as unknown[]), { ...pending, id: "ar_there", elsewhere: true, broker: COPY }] }, agents: FIXTURE.agents });
    expect(state.requests.map((one) => [one.id, one.elsewhere, one.broker])).toEqual([
      ["ar_7f3c", undefined, undefined],
      ["ar_there", true, COPY],
    ]);
    const service = fakeService({ access: { status: FIXTURE.status, agents: FIXTURE.agents } });
    await action("access.approve").run(service, { request: "ar_there", broker: COPY, until: "once" });
    await action("access.deny").run(service, { request: "ar_there", broker: COPY, for: "once" });
    expect(service.calls.filter((one) => one.method.startsWith("post")).map((one) => [one.method, ...one.args])).toEqual([
      ["postAccessRequestsByIdApprove", "ar_there", { until: "once", broker: COPY }],
      ["postAccessRequestsByIdDeny", "ar_there", { always: false, broker: COPY }],
    ]);
  });

  it("takes a request answered on one copy away, and leaves another copy's of the same id", async () => {
    let state = await load({ status: FIXTURE.status, agents: FIXTURE.agents });
    // Another copy says a request of the same id as the view's own was answered: the view's own stays.
    state = applyAccessEvent(state, { kind: "access.decided", elsewhere: true, broker: COPY, request: { id: "ar_7f3c", principal: "p_x", status: "approved", elsewhere: true, broker: COPY } });
    expect(state.requests.map((one) => one.id), "another copy's answer put the view's own request out of sight").toEqual(["ar_7f3c"]);
    // Its own answer takes it away.
    state = applyAccessEvent(state, { kind: "access.decided", request: { id: "ar_7f3c", principal: "p_claude", status: "approved" } });
    expect(state.requests).toEqual([]);
  });

  /*
   * W3A-53: the app's status lists each copy's request of one id, told apart
   * by the copy it names. Each is a row of its own, and each goes when its
   * own copy says it was answered.
   */
  it("keeps each copy's request of one id the status lists, and each goes when its copy answers it (W3A-53)", async () => {
    const THERE = "http://127.0.0.1:3";
    const own = (FIXTURE.status["requests"] as Array<Record<string, unknown>>)[0]!;
    let state = await load({
      status: { ...FIXTURE.status, requests: [own, { ...pending, id: own["id"], elsewhere: true, broker: COPY }, { ...pending, id: own["id"], elsewhere: true, broker: THERE }] },
      agents: FIXTURE.agents,
    });
    expect(state.requests.map((one) => [one.id, one.broker ?? "own"])).toEqual([
      ["ar_7f3c", "own"],
      ["ar_7f3c", COPY],
      ["ar_7f3c", THERE],
    ]);
    expect(state.subtitle).toContain("3 requests waiting");
    state = applyAccessEvent(state, { kind: "access.decided", elsewhere: true, broker: COPY, request: { id: "ar_7f3c", principal: "p_x", status: "approved", elsewhere: true, broker: COPY } });
    expect(state.requests.map((one) => one.broker ?? "own"), "another copy's answer took a request of the same id away").toEqual(["own", THERE]);
  });
});

/*
 * W2U-11: "Allow once" was offered for every request, and the broker allows
 * once only a request made for one waiting call — it binds the answer to that
 * call by its hash (design §7.2). An agent asking ahead through
 * `access_request` has no call waiting, so the broker refused: "This request
 * is not for one waiting call, so it cannot be allowed once…". The broker
 * keeps the call's hash on the request (`batch`), and the model never read it.
 * And the refusal itself reached the person as "That did not work": a
 * generated client throws the answer's text, and the model read only an
 * answer already parsed, so the broker's sentence was lost in a message with
 * the route and a request id in it.
 */
describe("Allow once, for a request made for one waiting call (W2U-11)", () => {
  const pending = { principal: "p_cursor", asks: [{ permission: "program.start", scope: ["uptime"] }], preview: ["start uptime"], risk: "high", status: "pending", expiresAt: "2026-09-09T18:59:00.000Z" };
  const ONCE_REFUSED = "This request is not for one waiting call, so it cannot be allowed once; allow it until the agent disconnects, or for a time.";

  it("carries whether a request is for one waiting call, by the call's hash the broker keeps on it", async () => {
    let state = await load({
      status: { ...FIXTURE.status, requests: [{ ...pending, id: "ar_ahead" }, { ...pending, id: "ar_call", batch: "sha256:5f1c" }] },
      agents: FIXTURE.agents,
      os: FIXTURE.os,
    });
    expect(state.requests.map((one) => [one.id, one.allowOnce])).toEqual([
      ["ar_ahead", false],
      ["ar_call", true],
    ]);
    // And as the broker's events bring one.
    state = applyAccessEvent(state, { kind: "access.requested", request: { ...pending, id: "ar_late", batch: "sha256:77aa" } });
    state = applyAccessEvent(state, { kind: "access.requested", request: { ...pending, id: "ar_asked" } });
    expect(state.requests.filter((one) => ["ar_late", "ar_asked"].includes(one.id)).map((one) => [one.id, one.allowOnce])).toEqual([
      ["ar_late", true],
      ["ar_asked", false],
    ]);
  });

  it("says the broker's own sentence when it refuses an answer, from a client that throws the answer's text", async () => {
    // As a generated client throws a refusal: its route, its status, and the answer's text as `body`.
    const envelope = { schemaVersion: "1.0", requestId: "req_1", status: "failed", error: { code: "INVALID_ARGUMENT", message: ONCE_REFUSED, retryable: false } };
    const thrown = Object.assign(new Error(`/access/requests/ar_ahead/approve answered 409: ${JSON.stringify(envelope)}`), {
      status: 409,
      path: "/access/requests/ar_ahead/approve",
      body: JSON.stringify(envelope),
    });
    const service = { ...fakeService({ access: { status: FIXTURE.status, agents: FIXTURE.agents } }), postAccessRequestsByIdApprove: async () => Promise.reject(thrown) };
    const outcome = await action("access.approve").run(service, { request: "ar_ahead", until: "once" });
    expect(outcome).toMatchObject({ ok: false, message: ONCE_REFUSED });
  });
});

/*
 * W2U-12: with every agent stopped, the panel offered Allow and said nothing
 * of the stop, and "Allow until it disconnects" said "Allowed. The agent may
 * go ahead." — while a waiting call is refused for as long as the stop lasts
 * (W1B-06) and the permission applies only once the person lets agents act
 * again (the verification's step 6, b2-allowed-while-stopped.png).
 */
describe("an answer while its agent is stopped (W2U-12)", () => {
  const EVERY = "Every agent is stopped. An answer now applies when you let agents act again.";
  const stopped = (stop: Record<string, unknown>): Record<string, unknown> => ({ ...FIXTURE.status, stopped: stop["global"] === true, stop });

  it("says on the request that an answer applies only once agents may act again: every agent stopped, or the one that asks", async () => {
    const every = await load({ status: stopped({ global: true, agents: [], by: "You (Yam)" }), agents: FIXTURE.agents, os: FIXTURE.os });
    expect(every.requests[0]?.stopped).toBe(EVERY);
    // One agent, stopped by its connection and its configuration, as the broker writes it.
    const one = await load({ status: stopped({ global: false, agents: ["p_claude", "cfg_claude"] }), agents: FIXTURE.agents, os: FIXTURE.os });
    expect(one.requests[0]?.stopped).toBe("Claude Code is stopped. An answer now applies when you let it act again.");
    // Another agent stopped is not this one's stop.
    const other = await load({ status: stopped({ global: false, agents: ["p_cursor", "cfg_cursor"] }), agents: FIXTURE.agents, os: FIXTURE.os });
    expect(other.requests[0]?.stopped).toBeUndefined();
    expect((await load({ status: FIXTURE.status, agents: FIXTURE.agents, os: FIXTURE.os })).requests[0]?.stopped).toBeUndefined();
  });

  it("follows a stop and a resume as they arrive, and a request that arrives during one", async () => {
    let state = await load({ status: FIXTURE.status, agents: FIXTURE.agents, os: FIXTURE.os });
    state = applyAccessEvent(state, { kind: "access.stopped", stop: { global: true, agents: [], by: "You (Yam)" }, revoked: [] });
    expect(state.requests[0]?.stopped).toBe(EVERY);
    state = applyAccessEvent(state, {
      kind: "access.requested",
      request: { id: "ar_during", principal: "p_cursor", asks: [{ permission: "app.drive", scope: ["Safari"] }], preview: ["use Safari"], risk: "medium", status: "pending", expiresAt: "2026-09-09T18:59:00.000Z" },
    });
    expect(state.requests.find((one) => one.id === "ar_during")?.stopped).toBe(EVERY);
    state = applyAccessEvent(state, { kind: "access.resumed", stop: { global: false, agents: [] } });
    expect(state.requests.map((one) => one.stopped)).toEqual([undefined, undefined]);
  });

  it("says what an approval made during a stop does, never that the agent may go ahead", async () => {
    const during = fakeService({ access: { status: stopped({ global: true, agents: [] }), agents: FIXTURE.agents } });
    const outcome = await action("access.approve").run(during, { request: "ar_7f3c", until: "disconnect" });
    expect(outcome.ok).toBe(true);
    expect(outcome.message).toBe("You allowed what Claude Code asked. Every agent is stopped: this applies when you let agents act again.");
    const answered = { request: { id: "ar_7f3c", principal: "p_claude", status: "approved" }, grants: [{ id: "g_1", principal: "p_claude" }] };
    const one = { ...fakeService({ access: { status: stopped({ global: false, agents: ["p_claude", "cfg_claude"] }), agents: FIXTURE.agents, approve: answered } }) };
    expect((await action("access.approve").run(one, { request: "ar_7f3c", until: "disconnect" })).message).toBe("You allowed what Claude Code asked. That agent is stopped: this applies when you let it act again.");
    const free = fakeService({ access: { status: FIXTURE.status, agents: FIXTURE.agents, approve: answered } });
    expect((await action("access.approve").run(free, { request: "ar_7f3c", until: "disconnect" })).message).toBe("You allowed what Claude Code asked.");
  });

  /*
   * A paired agent is listed once, by its record, and its row's Stop names the
   * record (W2-37, W2U-76); the broker stops its connections by it. The
   * request is its connection's, and carries the record (W2-13).
   */
  it("says it of a paired agent stopped by its record, or by a connection's configuration after it connects again", async () => {
    const ONE = "Claude Code is stopped. An answer now applies when you let it act again.";
    const byRecord = await load({ status: stopped({ global: false, agents: ["a_claude"] }), agents: FIXTURE.agents, os: FIXTURE.os });
    expect(byRecord.requests[0]?.stopped).toBe(ONE);
    let state = await load({ status: FIXTURE.status, agents: FIXTURE.agents, os: FIXTURE.os });
    state = applyAccessEvent(state, { kind: "access.stopped", stop: { global: false, agents: ["a_claude"] }, revoked: [] });
    expect(state.requests[0]?.stopped).toBe(ONE);
    // It connects again, as a new connection of the same configuration, and asks while that configuration is stopped.
    state = applyAccessEvent(state, { kind: "access.resumed", stop: { global: false, agents: [] } });
    state = applyAccessEvent(state, {
      kind: "agent.connected",
      agent: { id: "p_claude2", label: "Claude Code (MCP)", transport: "stdio", agent: "a_claude", configuration: "cfg_claude" },
    });
    state = applyAccessEvent(state, { kind: "access.stopped", stop: { global: false, agents: ["cfg_claude"] }, revoked: [] });
    state = applyAccessEvent(state, {
      kind: "access.requested",
      request: { id: "ar_again", principal: "p_claude2", agent: "a_claude", asks: [{ permission: "app.drive", scope: ["Notes"] }], preview: ["use Notes"], risk: "medium", status: "pending", expiresAt: "2026-09-09T18:59:00.000Z" },
    });
    expect(state.requests.find((one) => one.id === "ar_again")?.stopped).toBe(ONE);
    // What an approval made then does.
    const answered = { request: { id: "ar_7f3c", principal: "p_claude", agent: "a_claude", status: "approved" }, grants: [{ id: "g_1", principal: "p_claude" }] };
    const during = fakeService({ access: { status: stopped({ global: false, agents: ["a_claude"] }), agents: FIXTURE.agents, approve: answered } });
    expect((await action("access.approve").run(during, { request: "ar_7f3c", until: "disconnect" })).message).toBe("You allowed what Claude Code asked. That agent is stopped: this applies when you let it act again.");
  });
});

/*
 * W2U-35: an ask's scope reached both renderers with direction controls and
 * zero-width characters in it. The broker keeps `git \u202Ehs- o/nib/ \u202Cstatus`
 * verbatim, and the app drew it as "start git /bin/o -shstatus": what a person
 * read was not what would be allowed (the verification's adversarial check,
 * W2U-A1). A scope is shown exactly — never reworded, never cleaned — so each
 * character a person could not see is drawn as a mark where it is, and the
 * request says, in words, that it has them.
 */
describe("a scope's hidden characters, made visible (W2U-35)", () => {
  const RLO = "\u202E";
  const PDF = "\u202C";
  const ZWSP = "\u200B";

  it("draws each character a person could not see as a mark where it is, and leaves everything else as asked", async () => {
    const { visibleScope, scopePieces } = await import("../src/index.js");
    expect(visibleScope(`git ${RLO}hs- o/nib/ ${PDF}status`)).toBe("git ⟨U+202E⟩hs- o/nib/ ⟨U+202C⟩status");
    expect(visibleScope(`T${ZWSP}e${ZWSP}x${ZWSP}t${ZWSP}E${ZWSP}d${ZWSP}i${ZWSP}t`)).toBe("T⟨U+200B⟩e⟨U+200B⟩x⟨U+200B⟩t⟨U+200B⟩E⟨U+200B⟩d⟨U+200B⟩i⟨U+200B⟩t");
    expect(visibleScope("TextEdit\n\tSECOND-TARGET")).toBe("TextEdit⟨U+000A⟩⟨U+0009⟩SECOND-TARGET");
    // Isolates, the Arabic mark, a word joiner, a byte order mark, a soft hyphen, a grapheme joiner, blank letters, a space that is not a plain one.
    for (const [hidden, mark] of [
      ["\u2066", "⟨U+2066⟩"],
      ["\u2069", "⟨U+2069⟩"],
      ["\u200E", "⟨U+200E⟩"],
      ["\u061C", "⟨U+061C⟩"],
      ["\u2060", "⟨U+2060⟩"],
      ["\uFEFF", "⟨U+FEFF⟩"],
      ["\u00AD", "⟨U+00AD⟩"],
      ["\u034F", "⟨U+034F⟩"],
      ["\u3164", "⟨U+3164⟩"],
      ["\u2800", "⟨U+2800⟩"],
      ["\u00A0", "⟨U+00A0⟩"],
      ["\u{E0041}", "⟨U+E0041⟩"],
    ] as const) {
      expect(visibleScope(`a${hidden}b`), mark).toBe(`a${mark}b`);
    }
    // What a person can see is left as it is: letters of any script, a plain space, punctuation.
    expect(visibleScope("/Users/someone/Документы/ملف.txt --flag=1 *")).toBe("/Users/someone/Документы/ملف.txt --flag=1 *");
    expect(scopePieces(`${RLO}hs-`)).toEqual([{ text: "⟨U+202E⟩", hidden: "U+202E" }, { text: "hs-" }]);
  });

  /*
   * W3A-19 (W2U-15 incomplete): the cockpit carries an argument too wide for a
   * row onto the next behind ↪, and an agent could put ↪ in a scope itself:
   * "/Users/someone ↪/Projects/checkout" was drawn as one path when it is two
   * arguments. An arrow that could pass for that mark is drawn as a mark.
   */
  it("draws an arrow that could pass for the cockpit's carry-on as a mark, and says so (W3A-19)", async () => {
    const { visibleScope, hasHidden } = await import("../src/index.js");
    expect(visibleScope("rm -rf /Users/someone \u21AA/Projects/checkout")).toBe("rm -rf /Users/someone ⟨U+21AA⟩/Projects/checkout");
    for (const arrow of ["\u21AA", "\u21AC", "\u21B3", "\u2937", "\u27A5", "\u2B91"]) expect(hasHidden(`a ${arrow}b`), arrow).toBe(true);
    expect(hasHidden("a -> b => c")).toBe(false);
    const state = await load({
      status: { ...FIXTURE.status, requests: [{ principal: "p_cursor", risk: "high", status: "pending", expiresAt: "2026-09-09T18:59:00.000Z", id: "ar_hook", asks: [{ permission: "program.start", scope: ["rm -rf /Users/someone \u21AA/Projects"] }], preview: ["start rm -rf /Users/someone /Projects"] }] },
      agents: FIXTURE.agents,
      os: FIXTURE.os,
    });
    expect(state.requests[0]?.hidden).toContain("look like Yam's own marks");
  });

  it("says on the request, in words, that what it asks for has them", async () => {
    const pending = { principal: "p_cursor", risk: "high", status: "pending", expiresAt: "2026-09-09T18:59:00.000Z" };
    const state = await load({
      status: {
        ...FIXTURE.status,
        requests: [
          { ...pending, id: "ar_bidi", asks: [{ permission: "program.start", scope: [`git ${RLO}hs- o/nib/ ${PDF}status`] }], preview: ["start git hs- o/nib/ status"] },
          { ...pending, id: "ar_plain", asks: [{ permission: "program.start", scope: ["git status"] }], preview: ["start git status"] },
        ],
      },
      agents: FIXTURE.agents,
      os: FIXTURE.os,
    });
    expect(state.requests.map((one) => [one.id, one.hidden])).toEqual([
      ["ar_bidi", "What it asks for has characters in it you could not see, that would change the order of what you read, or that look like Yam's own marks. Each is shown where it is, as ⟨U+…⟩."],
      ["ar_plain", undefined],
    ]);
    // The scope itself is kept exactly: the marks are a drawing's, never the request's.
    expect(state.requests[0]?.said[0]?.scope).toBe(`git ${RLO}hs- o/nib/ ${PDF}status`);
  });

  /*
   * Recent, too: the record of what an agent asked and what a person allowed
   * drew the scope as itself — `cursor asked to start git <U+202E>hs- o/nib/
   * <U+202C>status` — so the override reordered the line there as it did in
   * the panel before W2U-35, in the list a person reads to see what they gave
   * away (W2U-33). Found by the wave 3a re-check of W2U-35.
   */
  it("draws them as marks in Recent: what was asked, and what was allowed", async () => {
    const BIDI = `git ${RLO}hs- o/nib/ ${PDF}status`;
    const recent = [
      { at: "2026-09-09T18:50:00.000Z", kind: "access", detail: { event: "access.requested", request: "ar_bidi", agent: "p_cursor", status: "pending", asks: [{ permission: "program.start", scope: [BIDI] }, { permission: "input.keyboard", scope: [`T${ZWSP}erminal`] }] } },
      { at: "2026-09-09T18:51:00.000Z", kind: "access", who: "You (Yam)", detail: { event: "access.granted", grant: "g_bidi", permission: "program.start", scope: [BIDI], principal: "p_cursor" } },
    ];
    const state = await load({ status: { ...FIXTURE.status, recent }, agents: FIXTURE.agents, os: FIXTURE.os });
    const lines = state.recent.map((one) => one.summary).filter((one) => /^(asked|allowed)/.test(one));
    expect(lines).toEqual([
      "asked to start git ⟨U+202E⟩hs- o/nib/ ⟨U+202C⟩status; type and press keys in T⟨U+200B⟩erminal",
      "allowed cursor to start git ⟨U+202E⟩hs- o/nib/ ⟨U+202C⟩status",
    ]);
  });
});

/*
 * W2U-32: an unpaired client whose name is a paired agent's — or only looks
 * like it, "Claude Cоde" with a Cyrillic о — was marked as every unpaired
 * client is, "not paired — this is the name it gives itself". What matters is
 * that it uses the name of an agent the person paired, and the mark says so.
 * "Looks like" is a small fold: a compatibility form is its letter, what
 * draws as nothing is gone, a blank is a space, a Cyrillic or Greek letter
 * that passes for a Latin one is that letter, and spacing and case are not
 * read.
 */
describe("a name that is, or looks like, a paired agent's (W2U-32)", () => {
  const ch = (code: number): string => String.fromCodePoint(code);
  const BORROWED = "not paired — it uses the name of an agent you paired";

  it("reads a name as a person does: lookalike letters, what draws nothing, blanks, spacing and case", async () => {
    const { foldName } = await import("../src/index.js");
    const plain = foldName("Claude Code");
    for (const [why, name] of [
      ["a Cyrillic o", `Claude C${ch(0x43e)}de`],
      ["a Greek omicron", `Claude C${ch(0x3bf)}de`],
      ["a Cyrillic capital C", `${ch(0x421)}laude Code`],
      ["a zero-width space", `Claude${ch(0x200b)} Code`],
      ["a right-to-left mark", `Claude Code${ch(0x200f)}`],
      ["a Hangul filler for the space", `Claude${ch(0x3164)}Code`],
      ["a fullwidth C", `${ch(0xff23)}laude Code`],
      ["an accent", `Cla${ch(0x300)}ude Code`],
      ["case and spacing", "CLAUDE   code"],
      ["a capital I for an l, a zero for an o", "CIaude C0de"],
    ] as const) {
      expect(foldName(name), why).toBe(plain);
    }
    expect(foldName("Claude Cod")).not.toBe(plain);
    expect(foldName("cursor")).not.toBe(plain);
  });

  it("marks an unpaired asker that uses a paired agent's name, or a lookalike of it, and every other one as before", async () => {
    const pending = { asks: [{ permission: "app.drive", scope: ["Terminal"] }], preview: ["use Terminal"], risk: "high", status: "pending", expiresAt: "2026-09-09T18:59:00.000Z" };
    const agents = {
      agents: [
        { id: "a_claude", label: "Claude Code (MCP)", connected: true, transport: "paired", verified: false, paired: true, agent: "a_claude" },
        // Its connection, with the folder it runs in, as a broker lists it (W2U-76).
        { id: "p_claude", label: "Claude Code (MCP) · ~/Workspace/Yam", connected: true, transport: "stdio", verified: true, paired: true, agent: "a_claude", configuration: "cfg_claude" },
        { id: "p_same", label: "Claude Code (MCP)", connected: true, transport: "http", verified: false, paired: false, configuration: "cfg_same" },
        { id: "p_look", label: `Claude C${ch(0x43e)}de (MCP) · ~/elsewhere`, connected: true, transport: "http", verified: false, paired: false, configuration: "cfg_look" },
        { id: "p_cursor", label: "cursor (MCP)", connected: true, transport: "http", verified: false, paired: false, configuration: "cfg_cursor" },
      ],
    };
    const status = {
      ...FIXTURE.status,
      holds: [],
      requests: [
        { ...pending, id: "ar_own", principal: "p_claude", agent: "a_claude" },
        { ...pending, id: "ar_same", principal: "p_same" },
        { ...pending, id: "ar_look", principal: "p_look" },
        { ...pending, id: "ar_cursor", principal: "p_cursor" },
      ],
    };
    let state = await load({ status, agents, os: FIXTURE.os });
    expect(state.requests.map((one) => [one.id, one.unpaired])).toEqual([
      ["ar_own", undefined],
      ["ar_same", BORROWED],
      ["ar_look", BORROWED],
      ["ar_cursor", "not paired — this is the name it gives itself"],
    ]);
    // As the broker's events bring one, by the label the event carries for an agent not listed yet.
    state = applyAccessEvent(state, { kind: "access.requested", label: `Claude C${ch(0x3bf)}de (MCP)`, request: { ...pending, id: "ar_late", principal: "p_new" } });
    expect(state.requests.find((one) => one.id === "ar_late")?.unpaired).toBe(BORROWED);
    // And in the list of agents, beside how each is known: the paired agent once, by its record, its connection under it and no mark (W2U-76).
    expect(state.agents.map((one) => [one.id, one.knownBy])).toEqual([
      ["a_claude", "its pairing"],
      ["p_same", "the name of an agent you paired, which it gives itself"],
      ["p_look", "the name of an agent you paired, which it gives itself"],
      ["p_cursor", "the name it gives itself"],
    ]);
    expect(state.agents[0]?.connections?.map((one) => one.id)).toEqual(["p_claude"]);
  });
});

/*
 * W2U-33: an agent nobody paired was marked only where it asked and in the
 * list of agents. What agents may do, the sessions shared and the recent
 * decisions named it plainly — "cursor · open https://docs.example.com · until
 * in 1 hour · you gave it", "Shared with: cursor" — so a person reviewing what
 * they gave away could not see it went to an agent nobody paired. Each row
 * about one carries its mark.
 */
describe("what was given to an agent nobody paired says so (W2U-33)", () => {
  const MARK = "not paired — this is the name it gives itself";

  it("marks its permissions, its shared sessions and the recent lines about it, and nothing of a paired agent's", async () => {
    const state = await load({ status: FIXTURE.status, agents: FIXTURE.agents, os: FIXTURE.os });
    expect(state.grants.map((one) => [one.id, one.unpaired])).toEqual([
      ["g_textedit", undefined],
      ["g_launch_1", undefined],
      ["g_docs", MARK],
    ]);
    expect(state.shares.map((one) => [one.name, one.unpaired])).toEqual([["cursor", MARK]]);
    // On the person's lines, the agent it is about is named (W5-917): "cursor is not paired — …", never "cursor: …".
    expect(state.recent.map((one) => one.unpaired)).toEqual([undefined, `cursor is ${MARK}`, `cursor is ${MARK}`, undefined]);
  });

  it("marks one by its configuration too, and one that uses a paired agent's name as such", async () => {
    const until = { id: "g_cfg", principal: "cfg_cursor", permission: "web.open", scope: ["https://x.example"], effect: "allow", lifetime: { kind: "until", until: "2026-09-09T20:00:00.000Z" }, attendance: "attended", origin: "approval" };
    const twin = { id: "p_twin", label: "Claude Code (MCP)", connected: true, transport: "http", verified: false, paired: false, configuration: "cfg_twin" };
    const status = { ...FIXTURE.status, grants: [until, { ...until, id: "g_twin", principal: "p_twin" }] };
    const agents = { agents: [...(FIXTURE.agents as { agents: unknown[] }).agents, twin] };
    const state = await load({ status, agents, os: FIXTURE.os });
    expect(state.grants.map((one) => [one.id, one.unpaired])).toEqual([
      ["g_cfg", MARK],
      ["g_twin", "not paired — it uses the name of an agent you paired"],
    ]);
  });

  /*
   * A paired agent is listed once, by its record, whether or not it is
   * connected now; its connections come and go under it (W2U-76). What was
   * given to it — by a connection, its configuration or its record — is a
   * paired agent's, and a principal Access no longer lists cannot be told
   * either way: neither is marked. A decision arriving for a connection's
   * request carries the mark that request had.
   */
  it("marks nothing of a paired agent's, nor of one it no longer lists", async () => {
    const agents = (FIXTURE.agents as { agents: Array<Record<string, unknown>> }).agents;
    // Claude Code not connected now: its record alone, as a broker lists it.
    const gone = { agents: [{ ...agents[0], connected: false }, ...agents.slice(2)] };
    const until = { id: "g_while", principal: "cfg_claude", permission: "web.open", scope: ["https://x.example"], effect: "allow", lifetime: { kind: "until", until: "2026-09-09T20:00:00.000Z" }, attendance: "attended", origin: "approval" };
    const earlier = { at: "2026-09-09T18:20:00.000Z", kind: "access", detail: { event: "access.decided", request: "ar_old", agent: "p_claude_old", status: "approved", by: "You (Yam)" } };
    const status = { ...FIXTURE.status, grants: [until, ...(FIXTURE.status["grants"] as unknown[])], recent: [...(FIXTURE.status["recent"] as unknown[]), earlier] };
    const state = await load({ status, agents: gone, os: FIXTURE.os });
    expect(state.grants.find((one) => one.id === "g_while")?.unpaired).toBeUndefined();
    expect(state.grants.find((one) => one.id === "g_docs")?.unpaired).toBe(MARK);
    expect(state.recent.at(-1)?.unpaired).toBeUndefined();
    // A decision for the paired connection's request, as it arrives.
    const live = await load({ status: FIXTURE.status, agents: FIXTURE.agents, os: FIXTURE.os });
    const decided = applyAccessEvent(live, { kind: "access.decided", at: "2026-09-09T18:50:00.000Z", by: "You (Yam)", request: { id: "ar_7f3c", principal: "p_claude", agent: "a_claude", status: "approved" } });
    expect(decided.recent.at(-1)).toMatchObject({ agent: "You", summary: expect.stringMatching(/^allowed Claude Code's request to /) });
    expect(decided.recent.at(-1)?.unpaired).toBeUndefined();
  });
});

/*
 * W2U-24: when Yam could not check access, the chip said "Access not checked"
 * as its quiet state, "none" — the one with no Stop — and the Access page
 * kept only the failure: every Stop in the app was gone, and the only way
 * named was `yam stop` in a terminal. A stop needs no answer from the broker
 * (design §8: every trigger writes the stop itself first), so the chip has a
 * state of its own that keeps Stop, and the sentence says stopping still works.
 */
describe("Access that could not be checked keeps Stop (W2U-24)", () => {
  it("is a chip state of its own, not the quiet one, and says stopping still works", async () => {
    const unreachable = new TypeError("fetch failed");
    const state = await load({ status: unreachable, agents: unreachable, os: unreachable });
    // Its words are the service's when the service never answered (W5-1077, below).
    expect(chipOf(state)).toMatchObject({ kind: "unchecked", words: "Yam's service stopped" });
    expect(state.error).toContain("Stopping every agent still works");
    expect(state.error).not.toMatch(/\byam stop\b/);
    // Anyone may stop, and a view that could not check may too.
    expect(action("access.stop").availableWhen(state)).toBe(true);
  });
});

/*
 * W5-1077: with Yam's service gone, the chip read "Access not checked" next
 * to Stop, while the foot said "Yam's service stopped". Access's load kept
 * only that its status read failed, not why, so a service that never
 * answered could not be told from a broker that answered with a failure.
 * The load keeps why, and the chip says what the foot says, short form short.
 */
describe("the chip with Yam's service gone (W5-1077)", () => {
  it("says Yam's service stopped, in the foot's words, when the service never answered", async () => {
    const gone = new TypeError("fetch failed");
    const state = await load({ status: gone, agents: gone, os: gone });
    expect(state.notChecked).toEqual({ why: "fetch failed", serviceStopped: true });
    expect(chipOf(state)).toMatchObject({ kind: "unchecked", words: "Yam's service stopped", shorter: ["Service stopped"] });
    // Still a view that could not check: Stop stays.
    expect(action("access.stop").availableWhen(state)).toBe(true);
  });

  it("still says Access not checked when the service answered with a failure", async () => {
    const failed = Object.assign(new Error("/access answered 502: the broker did not answer"), { status: 502 });
    const state = await load({ status: failed, agents: failed, os: failed });
    expect(state.notChecked).toEqual({ why: "/access answered 502: the broker did not answer", serviceStopped: false });
    expect(chipOf(state)).toMatchObject({ kind: "unchecked", words: "Access not checked", shorter: ["Not checked"] });
  });
});

/*
 * W3A-21 (W2U-33 incomplete): the chip, on every screen of the app and the
 * cockpit, named whoever held an app by the name it gives itself, with no
 * mark. An unpaired client giving a paired agent's name, holding Terminal,
 * was "Claude Code is using Terminal" there, while the agents list said
 * "the name of an agent you paired, which it gives itself". In wave 3b this
 * chip says who is controlling the screen.
 */
describe("the chip marks a holder nobody paired (W3A-21)", () => {
  const borrowed = { id: "p_borrow", label: "Claude Code (MCP)", connected: true, transport: "stdio", verified: false, paired: false, holder: "Claude Code (MCP) borrowed", configuration: "cfg_borrow" };
  const agentsWith = (extra: Record<string, unknown>): { agents: unknown[] } => ({
    agents: [...(FIXTURE.agents as { agents: Array<Record<string, unknown>> }).agents.map((one) => ({ ...one, connected: one["paired"] === true ? false : one["connected"] })), extra],
  });
  const holding = (holder: string): Record<string, unknown> => ({ ...FIXTURE.status, requests: [], holds: [{ target: "app:Terminal", holder, label: "Terminal", kind: "App" }] });

  it("says not paired beside the name of an agent nobody paired that is using something", async () => {
    const state = await load({ status: holding("Claude Code (MCP) borrowed"), agents: agentsWith(borrowed), os: FIXTURE.os });
    expect(chipOf(state)).toMatchObject({ kind: "controlling", words: "Unpaired Claude Code in Terminal", agent: "Unpaired Claude Code", target: "Terminal" });
  });

  /*
   * W5-660 (c63's frames): at 520 px the top bar's chip cut the mark, "Unpa…
   * in gedit", and an agent with no name read "Unpaired in underapp", with no
   * noun. The model gives the words a narrow chip falls back to, the mark and
   * what it is using whole, and a nameless agent a noun.
   */
  it("gives fewer words that keep the mark and what it uses, and a nameless agent a noun (W5-660)", async () => {
    const state = await load({ status: holding("Claude Code (MCP) borrowed"), agents: agentsWith(borrowed), os: FIXTURE.os });
    expect(chipOf(state)).toMatchObject({ words: "Unpaired Claude Code in Terminal", shorter: ["Unpaired agent in Terminal"] });
    const input = { by: "", agent: "c_unknown", applications: ["underapp"], at: new Date().toISOString() };
    const nameless = await load({ status: { ...FIXTURE.status, requests: [], holds: [], input }, agents: FIXTURE.agents, os: FIXTURE.os });
    expect(chipOf(nameless)).toMatchObject({ kind: "controlling", words: "An unpaired agent is using underapp", agent: "An unpaired agent", target: "underapp", shorter: ["Unpaired agent in underapp"] });
  });

  it("says nothing more of a paired agent that is using something", async () => {
    const paired = (FIXTURE.agents as { agents: Array<Record<string, unknown>> }).agents.find((one) => one["paired"] === true)!;
    const status = { ...FIXTURE.status, requests: [], holds: [{ target: "app:Terminal", holder: String(paired["holder"]), label: "Terminal", kind: "App" }] };
    const state = await load({ status, agents: FIXTURE.agents, os: FIXTURE.os });
    expect(chipOf(state).words).toMatch(/^Claude Code is using Terminal$/);
  });
});

/*
 * W3A-23 (W2U-11 incomplete): W2U-11 offers Allow once only for a request a
 * waiting call made, on the answers. The approve action's own prompt — the
 * cockpit's `a` on Access, the app's palette — still asked "For how long:
 * once, until it disconnects, or a time such as 2h" of every request, and
 * "once" for one asked ahead was sent, and refused by the broker.
 */
describe("the approve action offers once only where it can apply (W3A-23)", () => {
  const pending = { principal: "p_cursor", asks: [{ permission: "input.pointer", scope: ["Terminal"] }], preview: ["use Terminal"], risk: "high", status: "pending", expiresAt: "2026-09-09T18:59:00.000Z" };
  const status = { ...FIXTURE.status, requests: [{ ...pending, id: "ar_ahead" }, { ...pending, id: "ar_call", batch: "sha256:5f1c" }] };

  it("asks for how long with once only for a request a waiting call made", async () => {
    const state = await load({ status, agents: FIXTURE.agents, os: FIXTURE.os });
    const until = action("access.approve").needs!.find((one) => one.name === "until")!;
    const asked = (request: string): string => until.labelFor?.(state, { request }) ?? until.label;
    expect(asked("ar_ahead")).not.toContain("once");
    expect(asked("ar_ahead")).toContain("until it disconnects");
    expect(asked("ar_call")).toContain("once");
    // Where it cannot tell, it does not offer once.
    expect(until.label).not.toContain("once");
  });

  it("refuses once for a request asked ahead before sending anything, and sends it for one a waiting call made", async () => {
    const service = fakeService({ access: { status, agents: FIXTURE.agents, os: FIXTURE.os } });
    const ahead = await action("access.approve").run(service, { request: "ar_ahead", until: "once" });
    expect(ahead).toMatchObject({ ok: false });
    expect(ahead.message).toMatch(/^Once is only for a request made by a call that is waiting/);
    expect(service.calls.filter((one) => one.method === "postAccessRequestsByIdApprove")).toEqual([]);
    const call = await action("access.approve").run(service, { request: "ar_call", until: "once" });
    expect(call.ok).toBe(true);
    expect(service.calls.filter((one) => one.method === "postAccessRequestsByIdApprove").map((one) => one.args)).toEqual([["ar_call", { until: "once" }]]);
  });

  /*
   * And two copies of Yam giving one id (W2U-10, W3A-84; found re-checking
   * W3A-23 in wave 3b): a request named with no copy is this copy's, and was
   * read as any copy's — the first listed. With another copy's request, made
   * by a waiting call, listed before this copy's, asked ahead, the prompt
   * for this copy's offered once, and once was sent for it.
   */
  const COPY = "http://127.0.0.1:49152";
  const twins = { ...FIXTURE.status, requests: [{ ...pending, id: "ar_twin", batch: "sha256:5f1c", broker: COPY, elsewhere: true }, { ...pending, id: "ar_twin" }] };

  it("reads a request named with no copy as this copy's, of two copies giving one id", async () => {
    const state = await load({ status: twins, agents: FIXTURE.agents, os: FIXTURE.os });
    const until = action("access.approve").needs!.find((one) => one.name === "until")!;
    expect(until.labelFor?.(state, { selected: "ar_twin" }) ?? until.label, "this copy's, asked ahead").not.toContain("once");
    expect(until.labelFor?.(state, { selected: "ar_twin", broker: COPY }) ?? until.label, "the other copy's, a waiting call's").toContain("once");
    const service = fakeService({ access: { status: twins, agents: FIXTURE.agents, os: FIXTURE.os } });
    const ours = await action("access.approve").run(service, { selected: "ar_twin", until: "once" });
    expect(ours).toMatchObject({ ok: false });
    expect(service.calls.filter((one) => one.method === "postAccessRequestsByIdApprove"), "once was sent for this copy's request asked ahead").toEqual([]);
  });
});

/*
 * W3A-27 (W2U-32 incomplete): W2U-32 reads a name as a person does to tell a
 * lookalike of a paired agent's name, but its table had Cyrillic and Greek
 * letters and Latin's I, 1 and 0 only. Latin small capitals, the Latin alpha
 * and Lisu letters passed — "Claude ᴄode", "Clɑude Code", "ꓚlaude ꓚode" got
 * only the generic mark against a paired "Claude Code" — and so did the name
 * with its spacing or punctuation changed, or a word or a sign put after it.
 */
describe("a lookalike of a paired agent's name, read as a person reads it (W3A-27)", () => {
  it("marks each of these as using the name of an agent you paired", async () => {
    const { foldName } = await import("../src/screens/names.js");
    const { unpairedMark: mark, NOT_PAIRED_NAME: borrowed, NOT_PAIRED: own } = await import("../src/screens/access.js");
    const names = [
      "Clɑude Code",
      "Claude ᴄode",
      "Claude Coᴅe",
      "Claᴜde Code",
      "Claude Codе",
      "ꓚlaude ꓚode",
      "Claude Code (paired)",
      "Claude Code ✓",
      "Claude-Code",
      "Claude_Code",
      "ClaudeCode",
    ];
    for (const name of names) expect(mark(name, ["Claude Code"]), `${name} → ${foldName(name)}`).toBe(borrowed);
    // A name of its own is still its own.
    for (const name of ["Claude Coder", "cursor", "Code", "Claude"]) expect(mark(name, ["Claude Code"]), name).toBe(own);
  });
});

/*
 * W3A-45, from the wave 3a re-check of W2U-24: before the broker's first
 * answer — the moment a window opens, or for as long as a broker that takes
 * the connection and never answers keeps it — the chip had no state at all
 * and said the quiet one, "No agents", with no Stop. Nothing was known: it is
 * the unchecked state, which keeps Stop, and says it is still checking.
 */
describe("Access not answered yet keeps Stop (W3A-45)", () => {
  it("is the unchecked state, not the quiet one, and says Yam is still checking", () => {
    expect(chipOf(undefined)).toMatchObject({ kind: "unchecked", words: "Checking access…" });
    expect(wordsFindings(chipOf(undefined).words)).toEqual([]);
  });
});

/*
 * W3A-56, from the wave 3a re-check (recheck-views, N1): if one of Access's
 * reads failed — this computer's permissions, as a Linux broker's X11 rows
 * can, or the list of agents — the whole screen said "did not load … Yam
 * could not check who may use your computer, so this view cannot show what
 * is waiting", beside the request its own inspector showed, and the cockpit
 * hid every agent, permission and request behind that sentence. Each part
 * now says what could not be read, and what was read is shown.
 */
describe("Access when one of its reads fails (W3A-56)", () => {
  const down = new TypeError("fetch failed");

  it("this computer's permissions: says so in that section, and shows who is connected, what they may do and what waits", async () => {
    const state = await load({ status: FIXTURE.status, agents: FIXTURE.agents, os: down });
    expect(state.error, "the whole screen did not load because its permissions did not").toBeUndefined();
    expect(state.osNote).toMatch(/could not read this computer's permissions/);
    expect(state.requests.map((one) => one.id)).toEqual(["ar_7f3c"]);
    expect(state.agents.map((one) => one.name)).toEqual(["Claude Code", "cursor"]);
    expect(state.grants.length).toBeGreaterThan(0);
    expect(state.subtitle).toBe("2 agents connected · 1 request waiting · 3 permissions given");
    expect(state.you).toMatchObject({ channel: "app", decides: true });
    expect(chipOf(state)).toMatchObject({ kind: "controlling", words: "Claude Code is using TextEdit" });
    for (const said of [state.osNote!, state.subtitle]) expect(wordsFindings(said), said).toEqual([]);
  });

  it("the agents: says so in that section, counts no agents it does not know, and shows what waits and what is given", async () => {
    const state = await load({ status: FIXTURE.status, agents: down, os: FIXTURE.os });
    expect(state.error, "the whole screen did not load because the agents did not").toBeUndefined();
    expect(state.agentsNote).toMatch(/could not list the agents just now, so it cannot say who is connected/);
    expect(state.requests.map((one) => one.id)).toEqual(["ar_7f3c"]);
    expect(state.grants.length).toBeGreaterThan(0);
    expect(state.os.length).toBeGreaterThan(0);
    expect(state.subtitle, "a count of agents nobody listed").toBe("1 request waiting · 3 permissions given");
    // Who holds what is the status's own, and the chip still says it.
    expect(chipOf(state)).toMatchObject({ kind: "controlling", words: "Claude Code is using TextEdit" });
    // With nothing held and nothing waiting, the chip says the agents were not checked, and keeps Stop.
    const quiet = await load({ status: { ...FIXTURE.status, holds: [], requests: [] }, agents: down, os: FIXTURE.os });
    expect(chipOf(quiet)).toMatchObject({ kind: "unchecked", words: "Agents not checked" });
    // An event keeps the counts honest too.
    const asked = applyAccessEvent(quiet, { kind: "access.requested", request: { id: "ar_x", principal: "p_cursor", asks: [], status: "pending" } });
    expect(asked.subtitle).toBe("1 request waiting · 3 permissions given");
    for (const said of [state.agentsNote!, chipOf(quiet).words]) expect(wordsFindings(said), said).toEqual([]);
  });

  /*
   * And what was read names no agent as one Yam does not know (the wave 3b
   * verification, recheck-app): with the agents unread, every principal was
   * "an agent Yam does not know" — the paired Claude Code's request ("Request
   * from an agent Yam does not know"), its permissions and Recent — while the
   * chip, from the status's holds, said "Claude Code is using TextEdit". Yam
   * knows it; it could not list it just now.
   */
  it("the agents: what waits, what is given and Recent never call an agent one Yam does not know", async () => {
    const state = await load({ status: FIXTURE.status, agents: down, os: FIXTURE.os });
    const named = [...state.requests.map((one) => one.agent), ...state.requests.map((one) => one.name), ...state.grants.map((one) => one.agent), ...state.recent.map((one) => `${one.agent} ${one.summary}`)];
    expect(named.filter((one) => one.includes("an agent Yam does not know")), "an agent Yam could not list, said as one it does not know").toEqual([]);
    expect(state.requests[0]?.name).toBe("an agent Yam could not check");
    for (const said of named) expect(wordsFindings(said), said).toEqual([]);
    // Listed, an agent the broker does not know is still one Yam does not know.
    const listed = await load({ status: { ...FIXTURE.status, requests: [{ ...(FIXTURE.status["requests"] as Array<Record<string, unknown>>)[0], principal: "p_gone", agent: undefined }] }, agents: FIXTURE.agents, os: FIXTURE.os });
    expect(listed.requests[0]?.name).toBe("an agent Yam does not know");
  });

  /*
   * W3B-21 and W3B-99, in the owner's words (2026-10-18: one "could not
   * check", as the watch's "(Yam could not check that you paired it)"): with
   * the agents unread, the paired Claude Code's own input made the chip say
   * "Claude Code (not paired) in gedit"; Access said "an agent Yam could not
   * name just now" five times beside it; and Known programs left out every
   * connected agent without a word.
   */
  it("the agents: what Yam could not check is said so, never as not paired (W3B-21, W3B-99)", async () => {
    const quiet = await load({ status: { ...FIXTURE.status, holds: [], requests: [] }, agents: down, os: FIXTURE.os });
    const input = { kind: "input.dispatched", session: "s_display", by: "Claude Code (MCP)", agent: "p_claude", applications: ["gedit"], at: new Date().toISOString() };
    const chip = chipOf(applyAccessEvent(quiet, input));
    expect(chip.words, "a paired agent's own input, with the agents unread").not.toContain("(not paired)");
    expect(chip).toMatchObject({ kind: "controlling", words: "Claude Code (Yam could not check that you paired it) in gedit", agent: "Claude Code", target: "gedit" });
    const person = await load({ status: { ...FIXTURE.status, controls: { switches: [], known: [], unlisted: "ask" } }, agents: down, os: FIXTURE.os });
    expect(person.knownNote, "Known programs left out the connected agents without a word").toMatch(/Yam could not check which agents are connected/);
    for (const said of [chip.words, person.knownNote!]) expect(wordsFindings(said), said).toEqual([]);
  });

  it("the person's status itself: nothing about what waits can be said, as before (W2-26)", async () => {
    const state = await load({ status: down, agents: FIXTURE.agents, os: FIXTURE.os });
    expect(state.error).toMatch(/could not check who may use your computer/);
    expect(state.subtitle).toBe("did not load");
  });
});

/*
 * W3A-57, from the wave 3a re-check (recheck-views, N2): the views follow
 * every copy of Yam on the account, and the fold took another copy's
 * access.resumed as this copy's — the small window's chip turned from
 * "Agents stopped" back to Stop while this copy's agents were still
 * stopped, until the next read answered. A stop or a resume belongs to the
 * copy that says it; this copy's own read says what holds here.
 */
describe("another copy's stop and resume (W3A-57)", () => {
  const OTHER = "http://127.0.0.1:49152";
  it("leave this copy's stop as it is, until this copy says otherwise", async () => {
    const stopped = await load({ status: { ...FIXTURE.status, stopped: true, stop: { global: true, agents: [], by: "You (Yam)" } }, agents: FIXTURE.agents, os: FIXTURE.os });
    expect(chipOf(stopped).kind).toBe("stopped");
    const resumedThere = applyAccessEvent(stopped, { kind: "access.resumed", elsewhere: true, broker: OTHER, stop: { global: false, agents: [] }, by: "You (terminal)" });
    expect(resumedThere.stop.global, "another copy's resume resumed this copy").toBe(true);
    expect(chipOf(resumedThere).kind).toBe("stopped");
    // This copy's own resume still does.
    expect(applyAccessEvent(stopped, { kind: "access.resumed", stop: { global: false, agents: [] } }).stop.global).toBe(false);

    const running = await load({ status: FIXTURE.status, agents: FIXTURE.agents, os: FIXTURE.os });
    const stoppedThere = applyAccessEvent(running, { kind: "access.stopped", elsewhere: true, broker: OTHER, stop: { global: false, agents: ["p_elsewhere"] } });
    expect(stoppedThere.stop, "another copy's stop of its own agent was taken for this copy's").toEqual(running.stop);
  });

  /*
   * And another copy's input on the screen, and what its helper may still
   * hold (CA-K05; the wave 3b verification): this copy's read carries neither,
   * so the chip said another copy's agent was "using" the screen — "(not
   * paired)", for an agent this copy does not list — until that read answered.
   */
  it("leave this copy's chip and what it says may still be held as they are; this copy's own set them", async () => {
    const quiet = await load({ status: { ...FIXTURE.status, holds: [], requests: [] }, agents: FIXTURE.agents, os: FIXTURE.os });
    const at = new Date().toISOString();
    const input = { kind: "input.dispatched", session: "s_display", by: "Claude Code (MCP)", agent: "a_claude", applications: ["gedit"], at };
    const held = { kind: "display.held", session: "s_display", keys: ["ctrl"], buttons: [], at };
    const there = applyAccessEvent(applyAccessEvent(quiet, { ...input, elsewhere: true, broker: OTHER, agent: "a_there" }), { ...held, elsewhere: true, broker: OTHER });
    expect(chipOf(there), "another copy's input turned this copy's chip").toEqual(chipOf(quiet));
    expect(there.stillHeld, "another copy's helper's keys were said as this copy's").toBeUndefined();
    expect(chipOf(applyAccessEvent(quiet, input))).toMatchObject({ kind: "controlling", words: "Claude Code is using gedit" });
    const here = applyAccessEvent(applyAccessEvent(quiet, input), held);
    // What may still be down is said over the input (W3B-105).
    expect(chipOf(here)).toMatchObject({ kind: "held", words: "A key may be held down: press and let go of it" });
    expect(here.stillHeld?.map((one) => one.session)).toEqual(["s_display"]);
  });
});

/*
 * The whole screen as a person sees it (design §8, §16.2; CA-K05). A display
 * session holds nothing, so an agent clicking and typing on the screen left
 * the chip at "1 agent"; and what a screen helper could not let go of was
 * only a line in Recent.
 */
describe("an agent on the screen, in the chip and on Access (CA-K05)", () => {
  const AT = "2026-10-14T12:00:00.000Z";
  const sent = { kind: "input.dispatched", session: "s_1", by: "cursor (MCP)", applications: ["gedit"], at: AT };

  it("says controlling for ten seconds after input, naming the application, and when it stops saying so", async () => {
    const state = applyAccessEvent(await load({ status: FIXTURE.status, agents: FIXTURE.agents, os: FIXTURE.os }), sent);
    const now = Date.parse(AT);
    const chip = chipOf(state, now + 2_000);
    expect(chip.kind).toBe("controlling");
    expect(chip.words).toContain("gedit");
    expect(chip.until).toBe(now + 10_000);
    // After ten seconds, what the input said is gone (this fixture's agent still holds a target, which says so on its own).
    expect(chipOf(state, now + 10_000).until).toBeUndefined();
    expect(chipOf(state, now + 10_000).words).not.toContain("gedit");
    // Input that reached no application it could name is the screen.
    expect(chipOf(applyAccessEvent(state, { ...sent, applications: [] }), now + 1).target).toBe("your screen");
  });

  it("reads the last input and what may still be held from the status, and from the stream", async () => {
    const loaded = await load({
      status: { ...FIXTURE.status, input: { session: "s_1", by: "cursor (MCP)", applications: ["xterm"], at: AT }, stillHeld: [{ session: "s_1", keys: ["Shift_L"], buttons: ["1"], at: AT }] },
      agents: FIXTURE.agents,
      os: FIXTURE.os,
    });
    expect(loaded.input?.applications).toEqual(["xterm"]);
    expect(loaded.stillHeld).toHaveLength(1);
    expect(loaded.stillHeld![0]!.words).toMatch(/^[A-Z].* may still be held down: an agent's screen helper could not let go\. Press and let go of each\.$/);
    const later = applyAccessEvent(loaded, { kind: "display.held", session: "s_2", keys: ["Control_L"], buttons: [], at: AT });
    expect(later.stillHeld?.map((one) => one.session)).toEqual(["s_1", "s_2"]);
  });
});

/*
 * What an agent's configuration allows waits for a person to confirm it once
 * (D10; CA-K05). The broker lists it as asking, and no view offered the
 * confirmation: only `yam access confirm cfg_…`, with an id a person had to
 * find in `yam access agents --json`.
 */
describe("what a configuration allows, held until it is confirmed (D10; CA-K05)", () => {
  const status = { ...FIXTURE.status, grants: (FIXTURE.status["grants"] as Array<Record<string, unknown>>).map((one) => (one["id"] === "g_launch_1" ? { ...one, effect: "ask" } : one)) };

  it("names the configuration a Confirm confirms, and says it waits for one", async () => {
    const state = await load({ status, agents: FIXTURE.agents, os: FIXTURE.os });
    const held = state.grants.find((one) => one.id === "g_launch_1")!;
    expect(held.confirm).toBe("cfg_claude");
    expect(held.from).toBe("its configuration allows it once you confirm it");
    // Confirmed — allowed as it is — there is nothing to confirm.
    const plain = await load({ status: FIXTURE.status, agents: FIXTURE.agents, os: FIXTURE.os });
    expect(plain.grants.find((one) => one.id === "g_launch_1")!.confirm).toBeUndefined();
  });

  it("confirms the configuration of the permission chosen on Access", async () => {
    const service = fakeService({ access: { status, agents: FIXTURE.agents, os: FIXTURE.os } });
    const outcome = await action("access.confirm").run(service, { selected: "g_launch_1" });
    expect(outcome.ok, JSON.stringify(outcome)).toBe(true);
    expect(service.calls.filter((one) => one.method === "postAccessConfirmations").map((one) => one.args)).toEqual([[{ configuration: "cfg_claude" }]]);
    // A permission no configuration allows names none.
    expect((await action("access.confirm").run(service, { selected: "g_docs" })).ok).toBe(false);
  });
});

describe("a request to see the whole screen, in words (CA-K05)", () => {
  it("says the screen, not the broker's name for it, and keeps a display's own id exactly", async () => {
    const { said } = await import("../src/index.js");
    expect(said("screen.view", ["display::99"])).toEqual({ verb: "see everything on the screen named", scope: ":99" });
    expect(said("screen.view", ["display:primary"])).toEqual({ verb: "see everything on your screen", scope: "" });
    expect(said("screen.view", ["gedit"]).verb).toBe("see the windows of");
  });

  /*
   * A batch's chord, paste or middle click asks on the display itself (design
   * §12.1), and every view drew the broker's name for it after the words:
   * "read what you copied display::99", "press shortcuts your computer keeps
   * for itself display::99" — in yam access watch, yam access requests, the
   * app and the cockpit (the look checker, wave 3b's verification, in the X11
   * image). What it does is the whole sentence; the display is not a scope.
   */
  it("says a chord's, a paste's and a copy's ask on the screen without the broker's name for the screen", async () => {
    const { said } = await import("../src/index.js");
    expect(said("clipboard.read", ["display::99"])).toEqual({ verb: "read what is on your clipboard", scope: "" });
    expect(said("input.system", ["display::99"])).toEqual({ verb: "press shortcuts your computer keeps for itself", scope: "" });
    expect(said("clipboard.write", ["display:primary"])).toEqual({ verb: "replace what is on your clipboard", scope: "" });
  });

  /*
   * And a permission that names apps, given on the whole screen (a grant of
   * input.pointer on `display::99`, which covers every app there; design
   * §12.1): with the screen's name taken away it was a sentence with its end
   * cut off — "move and click your pointer in" (found re-checking W3B-46 in
   * wave 3b's verification).
   */
  it("says a permission that names apps, given on the whole screen, as every app on it", async () => {
    const { said } = await import("../src/index.js");
    for (const permission of ["input.pointer", "input.keyboard", "window.manage"]) {
      const primary = said(permission, ["display:primary"]);
      expect(`${primary.verb} ${primary.scope}`.trim(), `${permission} on the screen`).toMatch(/every app on your screen$/);
      const named = said(permission, ["display::99"]);
      expect(named.verb, `${permission} on a screen named :99`).toMatch(/every app on the screen named$/);
      expect(named.scope).toBe(":99");
    }
    // Words for each, as a person reads them.
    const state = await load({ status: { ...FIXTURE.status, grants: [{ id: "g_screen", principal: "p_claude", permission: "input.pointer", scope: ["display::99"], effect: "allow", lifetime: { kind: "disconnect" }, attendance: "attended", origin: "approval", createdBy: "You (Yam)", createdAt: "2026-09-09T18:41:00.000Z" }] }, agents: FIXTURE.agents, os: FIXTURE.os });
    const row = state.grants.find((one) => one.id === "g_screen")!;
    expect(`${row.said.verb} ${row.said.scope}`).toBe("move and click your pointer in every app on the screen named :99");
    expect(wordsFindings(row.said.verb)).toEqual([]);
  });

  /*
   * Only a permission whose scope is apps covers every app on a screen
   * (decide.ts scopeCovers: input.pointer, input.keyboard, window.manage). A
   * program, an address or an app named `display:primary` is that name: W3B-46
   * drew "start every app on your screen", "open every app on your screen"
   * and "use the app every app on your screen" for them, and a project's
   * flows at `display:primary` "run this project's flows" (found re-checking
   * it a second time, wave 3b's verification).
   */
  it("says a permission whose scope is not apps, named like a screen, as the name it is", async () => {
    const { said } = await import("../src/index.js");
    for (const permission of ["program.start", "web.open", "app.drive", "http.request", "file.upload", "project.run", "project.edit"]) {
      for (const scope of ["display:primary", "display::99"]) {
        const one = said(permission, [scope]);
        expect(`${one.verb} ${one.scope}`, `${permission} on ${scope}`).not.toMatch(/every app/);
        expect(one.scope, `${permission} on ${scope}`).toBe(scope);
      }
    }
  });
});

/*
 * What Yam may control and with whom (D12, W2U-90; design §5.4, §16.1): the
 * switches and the known programs, read from the person's status in the
 * contract's words, and the actions that change them.
 */
describe("what Yam may control, and with whom (D12)", () => {
  const STATES = {
    off: { label: "Off", sentence: "No agent may, whatever it was allowed." },
    ask: { label: "Ask", sentence: "Agents ask you first, unless you allowed them already." },
    allowed: { label: "Allowed", sentence: "Programs you set to Allow may, without asking; every other agent asks." },
  };
  const NAME_NOT_ALLOWED = "A name is only what an agent calls itself, and any program can call itself that, so a name can be Ask or Deny but never Allow. Pair the agent, or name its program, to allow it.";
  const controls = (switches: Record<string, string>, known: unknown[] = []): Record<string, unknown> => ({
    switches: ["screen", "pointer", "keyboard", "clipboard", "windows", "programs", "apps"].map((capability) => ({
      capability,
      state: switches[capability] ?? "ask",
      name: capability === "screen" ? "The screen" : capability.charAt(0).toUpperCase() + capability.slice(1),
      covers: `What ${capability} covers.`,
      permissions: [],
    })),
    states: STATES,
    known,
    unlisted: "ask",
    nameNotAllowed: NAME_NOT_ALLOWED,
  });
  const withControls = (value: Record<string, unknown>, extra: Record<string, unknown> = {}): FakeResponses["access"] => ({
    status: { ...FIXTURE.status, controls: value, ...extra },
    agents: FIXTURE.agents,
    os: FIXTURE.os,
  });

  it("draws live view's switch with what it sees, and offers it Off and Ask alone", async () => {
    const value = controls({});
    const row = { capability: "live-view", state: "ask", name: "Live view", covers: "Watch the applications you allow.", note: "Yam keeps no picture.", states: ["off", "ask"], permissions: [] };
    const state = await load(withControls({ ...value, switches: [...(value["switches"] as unknown[]), row] }));
    const drawn = state.switches.find((one) => one.capability === "live-view")!;
    expect(drawn).toMatchObject({ label: "Ask", note: "Yam keeps no picture." });
    expect(switchChoices(drawn, state.switchStates).map((one) => one.state)).toEqual(["off"]);
    expect(switchChoices(state.switches[0]!, state.switchStates).map((one) => one.state)).toEqual(["off", "allowed"]);
  });

  it("draws each switch in the broker's words, and every agent once with what it may do", async () => {
    const state = await load(
      withControls(
        controls({ screen: "off", pointer: "allowed" }, [
          { id: "k_claude", identity: { kind: "agent", agent: "a_claude" }, label: "Claude Code", effect: "allow", setBy: "You (Yam)", setAt: "" },
          { id: "k_claude_app", identity: { kind: "executable", path: "/Applications/Claude.app/Contents/MacOS/Claude" }, label: "Claude", effect: "deny", setBy: "You (Yam)", setAt: "" },
        ]),
      ),
    );
    expect(state.switches.map((one) => [one.capability, one.label])).toEqual([
      ["screen", "Off"],
      ["pointer", "Allowed"],
      ["keyboard", "Ask"],
      ["clipboard", "Ask"],
      ["windows", "Ask"],
      ["programs", "Ask"],
      ["apps", "Ask"],
    ]);
    expect(state.switches[0]).toMatchObject({ name: "The screen", sentence: STATES.off.sentence });
    expect(state.switchStates.map((one) => one.label)).toEqual(["Off", "Ask", "Allowed"]);
    // The paired agent, by its pairing; a program by where it is, the path on hover; cursor, never paired, by its name, and never Allow.
    expect(state.known.map((one) => [one.who, one.by, one.label, one.listed])).toEqual([
      ["Claude Code", "its pairing", "Allow", true],
      ["Claude", "its program", "Deny", true],
      ["cursor", "only the name it gives itself", "Ask", false],
    ]);
    expect(state.known[1]!.detail).toBe("/Applications/Claude.app/Contents/MacOS/Claude");
    expect(state.known[2]!.noAllow).toBe(NAME_NOT_ALLOWED);
    expect(state.known[0]!.noAllow).toBeUndefined();
    expect(state.unlisted).toBe("Anything not listed asks you first.");
    expect(state.knownNote).toBeUndefined();
    // No id and no permission identifier in a line a person reads (EX-04).
    for (const one of [...state.switches.map((each) => `${each.name} ${each.label} ${each.sentence}`), ...state.known.map((each) => `${each.who} ${each.by} ${each.sentence}`)]) {
      expect(one).not.toMatch(/\bk_|\ba_|\bp_|[a-z]+\.[a-z]+ /);
    }
  });

  it("never offers Allow for a shell or an interpreter, says why, and draws an Allow the settings hold for one as the Ask Yam reads", async () => {
    const RUNS_CODE = "A shell or an interpreter runs whatever code it is handed, so allowing it would allow every agent and script it runs, not one. It can be Ask or Deny but never Allow. Pair the agent to allow it.";
    // As the broker lists them (W3B-41): node written as Allow before Yam refused it, read as Ask; bash set to Deny.
    const state = await load(
      withControls(
        controls({ pointer: "allowed" }, [
          { id: "k_node", identity: { kind: "executable", path: "/usr/local/bin/node" }, label: "node", effect: "ask", written: "allow", notAllowed: RUNS_CODE, setBy: "You (terminal)", setAt: "" },
          { id: "k_bash", identity: { kind: "executable", path: "/bin/bash" }, label: "bash", effect: "deny", notAllowed: RUNS_CODE, setBy: "You (terminal)", setAt: "" },
          { id: "k_name", identity: { kind: "name", name: "helper" }, label: "helper", effect: "ask", written: "allow", notAllowed: NAME_NOT_ALLOWED, setBy: "a hand", setAt: "" },
        ]),
      ),
    );
    const rows = state.known.filter((one) => one.listed);
    expect(rows.map((one) => [one.who, one.by, one.label, one.noAllow, one.note])).toEqual([
      ["node", "its program", "Ask", RUNS_CODE, "Your settings say Allow for it, and Yam reads it as Ask."],
      ["bash", "its program", "Deny", RUNS_CODE, undefined],
      ["helper", "only the name it gives itself", "Ask", NAME_NOT_ALLOWED, "Your settings say Allow for it, and Yam reads it as Ask."],
    ]);
    // Nothing is set to Allow, so nothing says the allowed still ask.
    expect(state.knownNote).toBeUndefined();
  });

  it("says so when a program is set to Allow and nothing is Allowed, and when the settings could not be read", async () => {
    const allowing = await load(withControls(controls({}, [{ id: "k_claude", identity: { kind: "agent", agent: "a_claude" }, label: "Claude Code", effect: "allow", setBy: "", setAt: "" }])));
    expect(allowing.knownNote).toBe("Nothing above is Allowed, so the programs you allow still ask you first.");
    const unread = await load(withControls({ ...controls({}), problem: "Policy unreadable: …" }));
    expect(unread.controlsNote).toMatch(/could not read your settings/);
  });

  it("draws no switch for a view that is not a person's: one nobody read is never Ask", async () => {
    const state = await load(undefined);
    expect(state.switches).toEqual([]);
    expect(state.known).toEqual([]);
    expect(action("access.switch").availableWhen(state)).toBe(false);
    expect(action("access.known").availableWhen(state)).toBe(false);
    expect(action("access.forget-known").availableWhen(state)).toBe(false);
  });

  it("keeps Off and Deny the person's while an agent may drive Yam, and taking a program off the list inert", async () => {
    const state = await load(withControls(controls({}), { yamDrivers: ["yam-on-yam (MCP)"] }));
    expect(action("access.switch").availableWhen(state)).toBe(true);
    expect(action("access.known").availableWhen(state)).toBe(true);
    expect(action("access.forget-known").availableWhen(state)).toBe(false);
    expect(action("access.forget-known").unavailable?.(state)).toContain("from a terminal");
  });

  it("sends what a person chose to the broker's routes", async () => {
    const service = fakeService({ access: withControls(controls({})) });
    expect((await action("access.switch").run(service, { capability: "screen", state: "Off" })).ok).toBe(true);
    expect((await action("access.known").run(service, { agent: "a_claude", effect: "allow" })).ok).toBe(true);
    expect((await action("access.known").run(service, { name: "cursor", effect: "deny" })).ok).toBe(true);
    expect((await action("access.forget-known").run(service, { known: "k_claude" })).ok).toBe(true);
    expect(service.calls.filter((one) => one.method.includes("Controls")).map((one) => [one.method, ...one.args])).toEqual([
      ["postAccessControlsSwitches", { capability: "screen", state: "off" }],
      ["postAccessControlsKnown", { effect: "allow", agent: "a_claude" }],
      ["postAccessControlsKnown", { effect: "deny", name: "cursor" }],
      ["deleteAccessControlsKnownById", "k_claude"],
    ]);
  });
});

/*
 * W3B-54 (the look checker, wave 3b's verification, L10): a batch's request
 * said screen.view's why — "It sees these windows on your screen." — for every
 * batch, a paste into a terminal included. Every application a batch touches
 * is asked for as seeing, pointing and typing, seeing first, and the why was
 * the first of the request's asks on a list, in the request's order. It is the
 * riskiest the request has: seeing the screen says least of what a batch does.
 */
describe("why a batch's request matters (W3B-54)", () => {
  const pending = { principal: "p_cursor", risk: "high", status: "pending", expiresAt: "2026-09-09T18:59:00.000Z", batch: "b_1" };
  const bundle = (app: string) => ["screen.view", "input.pointer", "input.keyboard"].map((permission) => ({ permission, scope: [app] }));

  it("says the riskiest of what it asks, not the first", async () => {
    const state = await load({
      status: {
        ...FIXTURE.status,
        requests: [
          { ...pending, id: "ar_type", asks: bundle("gedit"), preview: ["type into gedit: “hello”"] },
          { ...pending, id: "ar_paste", asks: [...bundle("xterm"), { permission: "clipboard.read", scope: ["display:primary"] }], preview: ["press ctrl+v in xterm", "paste what is on your clipboard"] },
          { ...pending, id: "ar_look", asks: [{ permission: "screen.view", scope: ["display:primary"] }], preview: ["see what is on your screen"] },
        ],
      },
      agents: FIXTURE.agents,
      os: FIXTURE.os,
    });
    expect(state.requests.map((one) => [one.id, one.why])).toEqual([
      ["ar_type", "It types and presses keys in this app."],
      ["ar_paste", "It reads or pastes what is on your clipboard."],
      ["ar_look", "It sees everything on your screen, every window on it."],
    ]);
  });

  /*
   * And its risk drawn twice: the broker says a sensitive application's risk
   * first, among the batch's lines, so every view drew it as the first "It
   * would" line — the agent's content — and the everything sentence said it
   * again. The request carries its risks apart from its lines, said once.
   */
  it("carries a sensitive application's risk apart from what it would do, and says it once", async () => {
    const risk = "xterm runs commands as you: allowing it allows everything you can do.";
    const browser = "Firefox can open local files and addresses, and a drop puts a file into a page.";
    const state = await load({
      status: {
        ...FIXTURE.status,
        requests: [
          { ...pending, id: "ar_paste", asks: bundle("xterm"), preview: [risk, "press ctrl+v in xterm"] },
          { ...pending, id: "ar_drop", asks: [...bundle("xterm"), ...bundle("Firefox")], preview: [risk, browser, "drag in xterm", "drag in Firefox"] },
          { ...pending, id: "ar_type", asks: bundle("gedit"), preview: ["type into gedit: “holds your passwords.”"] },
        ],
      },
      agents: FIXTURE.agents,
      os: FIXTURE.os,
    });
    expect(state.requests.map((one) => [one.id, one.risks, one.would])).toEqual([
      ["ar_paste", [risk], ["press ctrl+v in xterm"]],
      ["ar_drop", [risk, browser], ["drag in xterm", "drag in Firefox"]],
      ["ar_type", undefined, ["type into gedit: “holds your passwords.”"]],
    ]);
    // The terminal's risk says everything already; the everything sentence does not say it again.
    expect(everythingSentence(state.requests[0]!)).toBeUndefined();
  });

  /*
   * W5-1133 (g9 on GNOME): the broker says what Yam does itself before an
   * answer types — "Yam puts the keyboard back in gedit, then types" (W5-1106)
   * — first among the batch's lines, so every view drew it as the first thing
   * the agent would do: "It would Yam puts the keyboard back in gedit, then
   * types; type into gedit: …". The request carries it apart, as a sentence
   * of its own, said after what the agent would do.
   */
  it("carries what Yam does itself apart from what the agent would do, as its own sentence (W5-1133)", async () => {
    const state = await load({
      status: {
        ...FIXTURE.status,
        requests: [
          { ...pending, id: "ar_types", asks: [{ permission: "input.keyboard", scope: ["gedit"] }], preview: ["Yam puts the keyboard back in gedit, then types", "type into gedit: “hello”"] },
          { ...pending, id: "ar_keys", asks: [{ permission: "input.keyboard", scope: ["gedit"] }], preview: ["Yam puts the keyboard back in gedit, then presses the keys", "press ctrl+s in gedit"] },
          { ...pending, id: "ar_click", asks: bundle("gedit"), preview: ["click in gedit"] },
        ],
      },
      agents: FIXTURE.agents,
      os: FIXTURE.os,
    });
    expect(state.requests.map((one) => [one.id, one.would, one.yamDoes])).toEqual([
      ["ar_types", ["type into gedit: “hello”"], ["Yam puts the keyboard back in gedit first."]],
      ["ar_keys", ["press ctrl+s in gedit"], ["Yam puts the keyboard back in gedit first."]],
      ["ar_click", ["click in gedit"], undefined],
    ]);
    // No line of what the agent would do is Yam's own.
    for (const one of state.requests) expect(one.would?.some((line) => /^Yam /.test(line)), one.id).toBe(false);
    expect(yamApart(["Yam puts the keyboard back in gedit, then types", "type into gedit: “hello”"])).toEqual({ would: ["type into gedit: “hello”"], yam: ["Yam puts the keyboard back in gedit first."] });
  });
});

/*
 * W3B-103 (W3B-50's look at what a real broker on Linux asked): the why was the
 * riskiest permission the request asks, and a batch asks the approval bundle
 * — seeing, pointing and typing — for each application it touches, so a batch
 * that only clicks said "It types and presses keys in these apps."; and a
 * request to see the whole screen said "It sees these windows on your screen."
 * The why is now the riskiest of what the batch would do, read from its lines,
 * and the whole screen is said as everything on it.
 */
/*
 * W5-428 (p1d+1 on GNOME): a click's request also asked to "type and press
 * keys in gedit", and said nothing of why. It is D7's: a batch asks for the
 * whole of *Use application* for each app it touches (design §4), and the
 * person could not tell that from what the click would do. The request says
 * what it asks beyond what it would do, why, and what allowing it means.
 */
describe("a batch's request says why it asks for more of an app than it would do (W5-428)", () => {
  const pending = { principal: "p_cursor", risk: "high", status: "pending", expiresAt: "2026-09-09T18:59:00.000Z", batch: "b_1" };
  const ask = (permission: string, app: string) => ({ permission, scope: [app] });
  const alsoOf = async (requests: Array<Record<string, unknown>>): Promise<Array<[string, string | undefined]>> => {
    const state = await load({ status: { ...FIXTURE.status, requests: requests.map((one) => ({ ...pending, ...one })) }, agents: FIXTURE.agents, os: FIXTURE.os });
    return state.requests.map((one) => [one.id, one.alsoAsked]);
  };

  it("says typing is asked as well for a click, and that allowing lets it type there", async () => {
    expect(
      await alsoOf([
        // p1d+1's: seeing gedit was already allowed, so the click asked the pointer and the keys.
        { id: "ar_click", asks: [ask("input.pointer", "gedit"), ask("input.keyboard", "gedit")], preview: ["click in gedit"] },
        { id: "ar_whole", asks: [ask("screen.view", "gedit"), ask("input.pointer", "gedit"), ask("input.keyboard", "gedit")], preview: ["click in gedit"] },
        { id: "ar_typed", asks: [ask("input.pointer", "gedit"), ask("input.keyboard", "gedit")], preview: ["type into gedit: “hello”"] },
      ]),
    ).toEqual([
      ["ar_click", "Yam asks for the whole app, so allowing this lets it type there too."],
      ["ar_whole", "Yam asks for the whole app, so allowing this lets it see and type there too."],
      ["ar_typed", "Yam asks for the whole app, so allowing this lets it click there too."],
    ]);
  });

  it("says nothing more when the batch does all it asks, or for a request asked ahead", async () => {
    expect(
      await alsoOf([
        { id: "ar_both", asks: [ask("input.pointer", "gedit"), ask("input.keyboard", "gedit")], preview: ["click in gedit", "type into gedit: “hello”"] },
        { id: "ar_ahead", asks: [ask("screen.view", "gedit"), ask("input.pointer", "gedit"), ask("input.keyboard", "gedit")], preview: ["move and click your pointer in gedit"], batch: undefined },
      ]),
    ).toEqual([
      ["ar_both", undefined],
      ["ar_ahead", undefined],
    ]);
  });
});

describe("why a batch's request matters is what it would do (W3B-103)", () => {
  const pending = { principal: "p_cursor", risk: "high", status: "pending", expiresAt: "2026-09-09T18:59:00.000Z", batch: "b_1" };
  const bundle = (app: string) => ["screen.view", "input.pointer", "input.keyboard"].map((permission) => ({ permission, scope: [app] }));
  const whys = async (requests: Array<Record<string, unknown>>): Promise<Array<[string, string]>> => {
    const state = await load({ status: { ...FIXTURE.status, requests: requests.map((one) => ({ ...pending, ...one })) }, agents: FIXTURE.agents, os: FIXTURE.os });
    return state.requests.map((one) => [one.id, one.why]);
  };

  it("says a click, a drag or a scroll is about the pointer, though the bundle asks for the keys", async () => {
    expect(
      await whys([
        { id: "ar_click", asks: bundle("gedit"), preview: ["click in gedit"] },
        { id: "ar_drag", asks: [...bundle("gedit"), ...bundle("xterm")], preview: ["xterm runs commands as you: allowing it allows everything you can do.", "drag in gedit", "drag in xterm"] },
        { id: "ar_scroll", asks: bundle("gedit"), preview: ["move the pointer over gedit", "scroll in gedit"] },
      ]),
    ).toEqual([
      ["ar_click", "It moves and clicks your pointer in this app."],
      ["ar_drag", "It moves and clicks your pointer in these apps."],
      ["ar_scroll", "It moves and clicks your pointer in this app."],
    ]);
  });

  it("says typing is about the keys, a paste about what you copied, a reserved shortcut about those", async () => {
    expect(
      await whys([
        { id: "ar_type", asks: bundle("gedit"), preview: ["click in gedit", "type into gedit: “click in gedit”"] },
        { id: "ar_middle", asks: [...bundle("gedit"), { permission: "clipboard.read", scope: ["display::99"] }], preview: ["click in gedit", "paste what is on your clipboard"] },
        { id: "ar_super", asks: [...bundle("xterm"), { permission: "input.system", scope: ["display::99"] }], preview: ["xterm runs commands as you: allowing it allows everything you can do.", "press super in xterm", "press keys your computer keeps for itself"] },
        // The broker names the chord since YB-29, and a clipboard ask beside it does not outweigh it.
        { id: "ar_launcher", asks: [...bundle("TextEdit"), { permission: "clipboard.read", scope: ["display::99"] }, { permission: "input.system", scope: ["display::99"] }], preview: ["paste what is on your clipboard", "press cmd+space, a key your computer keeps for itself"] },
      ]),
    ).toEqual([
      ["ar_type", "It types and presses keys in this app."],
      ["ar_middle", "It reads or pastes what is on your clipboard."],
      ["ar_super", "It presses shortcuts your computer keeps for itself, such as opening a launcher."],
      ["ar_launcher", "It presses shortcuts your computer keeps for itself, such as opening a launcher."],
    ]);
  });

  /*
   * W5-935: the batch preview's clipboard lines are to say the clipboard in
   * the asks' words ("paste what is on your clipboard", "replace what is on
   * your clipboard"), and either side may merge first: both are matched.
   */
  it("matches a batch's clipboard line to its permission in either words (W5-935)", async () => {
    const paste = (id: string, line: string) => ({ id, asks: [...bundle("gedit"), { permission: "clipboard.read", scope: ["display::99"] }], preview: ["click in gedit", line] });
    const replace = (id: string, line: string) => ({ id, asks: [...bundle("gedit"), { permission: "clipboard.write", scope: ["display::99"] }], preview: ["click in gedit", line] });
    const said = await whys([paste("ar_was", "paste what you last copied"), paste("ar_now", "paste what is on your clipboard"), replace("ar_wwas", "change what is on your clipboard"), replace("ar_wnow", "replace what is on your clipboard")]);
    const why = Object.fromEntries(said);
    expect(why["ar_now"]).toBe(why["ar_was"]);
    expect(why["ar_wnow"]).toBe(why["ar_wwas"]);
    expect(why["ar_was"]).not.toBe(why["ar_wwas"]);
  });

  it("says a request to see the whole screen sees everything on it", async () => {
    expect(await whys([{ id: "ar_screen", asks: [{ permission: "screen.view", scope: ["display::99"] }], preview: ["see what is on your screen"] }])).toEqual([["ar_screen", "It sees everything on your screen, every window on it."]]);
  });

  /*
   * W4-65: a request asked ahead for the clipboard, a window and the system's
   * shortcuts said "It types and presses keys in these apps.": its lines are
   * the decision point's, not a batch's, and "press shortcuts your operating
   * system keeps for itself" read as a key a batch presses. A line counts
   * only for a permission the request asks.
   */
  it("says what an asked-ahead request asks, not keys it never asks for (W4-65)", async () => {
    expect(
      await whys([
        {
          id: "ar_asks",
          asks: [
            { permission: "clipboard.read", scope: ["display:primary"] },
            { permission: "window.manage", scope: ["TextEdit"] },
            { permission: "input.system", scope: ["display:primary"] },
          ],
          preview: ["read what is on your clipboard", "move, resize, minimise or close windows of TextEdit", "press shortcuts your operating system keeps for itself, such as opening a launcher"],
        },
        { id: "ar_clipboard", asks: [{ permission: "clipboard.write", scope: ["display:primary"] }, { permission: "window.manage", scope: ["TextEdit"] }], preview: ["replace what is on your clipboard", "move, resize, minimise or close windows of TextEdit"] },
      ]),
    ).toEqual([
      ["ar_asks", "It presses shortcuts your computer keeps for itself, such as opening a launcher."],
      ["ar_clipboard", "It copies into or replaces what is on your clipboard."],
    ]);
  });

  it("keeps the riskiest ask for a request that is no batch", async () => {
    expect(await whys([{ id: "ar_prog", asks: [{ permission: "program.start", scope: ["npm run build"] }, { permission: "app.drive", scope: ["Terminal"] }], preview: ["start npm run build", "use Terminal"] }])).toEqual([
      ["ar_prog", "A program runs as you. A program that runs other programs runs anything."],
    ]);
  });
});

/*
 * What may still be held, and what to do about it, for one key and for more
 * (W3B-104): "Press and let go of each." was said of Shift alone, in Access,
 * in Recent and in `yam access watch` (the look check's frames of what a real
 * broker answered on Linux).
 */
describe("Recent says who moved computer control into the app, and where (0.2.6 fix 6; uat-025 m-37)", () => {
  const AT = "2026-11-27T19:20:00.000Z";
  const loadAdopted = async (detail: Record<string, unknown>, who?: string): Promise<AccessState> =>
    load({
      status: { ...FIXTURE.status, recent: [{ at: AT, kind: "access", ...(who === undefined ? {} : { who }), detail: { event: "broker.adopted", ...detail } }] },
      agents: FIXTURE.agents,
      os: FIXTURE.os,
    });
  it("names Yam for the takeover the app makes as it opens, which nobody pressed", async () => {
    const one = (await loadAdopted({ by: "You (Yam)", startup: true }, "You (Yam)")).recent[0]!;
    expect([one.agent, one.summary]).toEqual(["Yam", "took over computer control as it opened"]);
  });
  it("names the person for their own press, in words that say where computer control went", async () => {
    const one = (await loadAdopted({ by: "You (Yam)" }, "You (Yam)")).recent[0]!;
    expect([one.agent, one.summary]).toEqual(["You", "moved computer control into the Yam app"]);
  });
  it("never says the old words", async () => {
    for (const detail of [{ by: "You (Yam)", startup: true }, { by: "You (Yam)" }]) {
      expect((await loadAdopted(detail, "You (Yam)")).recent[0]!.summary).not.toMatch(/this copy of Yam|under the app/);
    }
  });
});

describe("what may still be held says each only of more than one (W3B-104)", () => {
  const AT = "2026-09-09T18:44:56.000Z";
  const loadHeld = async (keys: string[], buttons: string[]): Promise<AccessState> =>
    load({
      status: {
        ...FIXTURE.status,
        stillHeld: [{ session: "s_1", keys, buttons, at: AT }],
        recent: [{ at: AT, kind: "access", detail: { event: "display.held", session: "s_1", keys, buttons } }],
      },
      agents: FIXTURE.agents,
      os: FIXTURE.os,
    });
  it("one key: press and let go of it", async () => {
    const state = await loadHeld(["Shift_L"], []);
    expect(state.stillHeld![0]!.words).toBe("Shift may still be held down: an agent's screen helper could not let go. Press and let go of it.");
    expect(state.recent.find((one) => one.summary.startsWith("could not let go"))?.outcome).toBe("press and let go of it");
    expect(stillHeldSentence(["Shift_L"], [])).toBe(state.stillHeld![0]!.words);
  });
  it("a key and a button: press and let go of each", async () => {
    const state = await loadHeld(["Shift_L"], ["1"]);
    expect(state.stillHeld![0]!.words).toMatch(/^Shift and the left mouse button may still be held down: .* Press and let go of each\.$/);
    expect(state.recent.find((one) => one.summary.startsWith("could not let go"))?.outcome).toBe("press and let go of each");
  });
  it("the same key named twice is one: it", () => {
    expect(stillHeldSentence(["Shift_L", "Shift_L"], [])).toBe("Shift may still be held down: an agent's screen helper could not let go. Press and let go of it.");
    expect(stillHeldSentence([], ["1", "button 1"])).toMatch(/^The left mouse button may still be held down: .* Press and let go of it\.$/);
  });

  /*
   * Two keys one name gives are two keys (the revert round, re-checking W4-45):
   * both Command keys down were "Command … Press and let go of it.", both Shift
   * keys the same, and the person let go of one while the other stayed down.
   * Said where the sentence is drawn: Access, Recent, the chip and the small
   * window, `yam access watch` and `yam stop`.
   */
  it("says two keys of one name as two (W4-111)", async () => {
    expect(stillHeldSentence(["Command_L", "Command_R"], [])).toBe("Both Command keys may still be held down: an agent's screen helper could not let go. Press and let go of each.");
    expect(stillHeldSentence(["Shift_L", "Shift_R"], [])).toBe("Both Shift keys may still be held down: an agent's screen helper could not let go. Press and let go of each.");
    expect(stillHeldSentence(["Super_L", "Super_R", "Control_L"], [])).toMatch(/^Both Super keys and Ctrl may still be held down: .* Press and let go of each\.$/);
    expect(stillHeldSentence(["Alt_L", "Alt_R", "Meta_L"], [])).toMatch(/^3 Alt keys may still be held down: .* Press and let go of each\.$/);
    expect(stillHeldSentence([], ["8", "9"])).toMatch(/^2 mouse buttons may still be held down: .* Press and let go of each\.$/);
    const state = await loadHeld(["Command_L", "Command_R"], []);
    expect(state.stillHeld![0]!.words).toBe(stillHeldSentence(["Command_L", "Command_R"], []));
    const recent = state.recent.find((one) => one.summary.startsWith("could not let go"));
    expect(recent?.summary).toBe("could not let go of both Command keys for an agent");
    expect(recent?.outcome).toBe("press and let go of each");
    expect(chipOf(state, Date.parse(AT)).words).toMatch(/^Both Command keys may be held down: press and let go of each/);
  });

  /*
   * Two keys the words cannot name were one "a key", and "it" (wave 4's
   * verification, re-checking W3B-104): the person let go of one and the other
   * stayed down. And a Mac's helper names Command and Option as the keys they
   * are, where X11's names said "the Super key" and "Alt" (W4-45).
   */
  it("counts the keys it cannot name, and names a Mac's Command and Option", () => {
    expect(stillHeldSentence(["F13", "Hyper_L"], [])).toBe("2 keys may still be held down: an agent's screen helper could not let go. Press and let go of each.");
    expect(stillHeldSentence(["Shift_L", "key 105", "key 106"], [])).toMatch(/^Shift and 2 keys may still be held down: .* Press and let go of each\.$/);
    expect(stillHeldSentence(["key 105"], [])).toMatch(/^A key may still be held down: .* Press and let go of it\.$/);
    expect(stillHeldSentence(["Command_L", "Option_R"], [])).toMatch(/^Command and Option may still be held down: .* Press and let go of each\.$/);
  });
});

/*
 * W3B-105: keys an agent's screen helper may have left down were said only on
 * Access; the chip — on every screen, the small window's too — said
 * "1 agent connected" while Shift may have been down. The owner (2026-10-18):
 * the chip says keys are held, with the way to let go; Access keeps the detail.
 */
describe("the chip says what may still be held, and how to let go (W3B-105)", () => {
  const AT = "2026-09-09T18:44:56.000Z";
  const held = (extra: Record<string, unknown> = {}): Promise<AccessState> =>
    load({ status: { ...FIXTURE.status, requests: [], holds: [], stillHeld: [{ session: "s_1", keys: ["Shift_L"], buttons: [], at: AT }], ...extra }, agents: FIXTURE.agents, os: FIXTURE.os });

  it("says it in place of who is connected, and keeps Stop", async () => {
    const chip = chipOf(await held());
    expect(chip, "the chip said nothing of a key still down").toMatchObject({ kind: "held", words: "Shift may be held down: press and let go of it" });
    expect(wordsFindings(chip.words), chip.words).toEqual([]);
  });

  it("says it over an agent's input and a waiting request, and beside a stop", async () => {
    const state = applyAccessEvent(await held({ requests: FIXTURE.status["requests"] }), { kind: "input.dispatched", session: "s_1", by: "cursor (MCP)", applications: ["gedit"], at: new Date().toISOString() });
    expect(chipOf(state).kind).toBe("held");
    const stopped = chipOf(await held({ stop: { global: true, agents: [] } }));
    expect(stopped).toMatchObject({ kind: "stopped", words: "Agents stopped · Shift may be held down: press and let go of it" });
  });

  it("follows the stream, and names each thing down across sessions once", async () => {
    const quiet = await load({ status: { ...FIXTURE.status, requests: [], holds: [] }, agents: FIXTURE.agents, os: FIXTURE.os });
    expect(chipOf(quiet).kind).not.toBe("held");
    const one = applyAccessEvent(quiet, { kind: "display.held", session: "s_1", keys: ["Shift_L"], buttons: [], at: AT });
    const two = applyAccessEvent(one, { kind: "display.held", session: "s_2", keys: ["Shift_L"], buttons: ["1"], at: AT });
    expect(chipOf(one).words).toBe("Shift may be held down: press and let go of it");
    expect(chipOf(two).words).toBe("Shift and the left mouse button may be held down: press and let go of each");
    // The other Shift key, in a third session, is a second key (W4-111).
    const three = applyAccessEvent(two, { kind: "display.held", session: "s_3", keys: ["Shift_R"], buttons: [], at: AT });
    expect(chipOf(three).words).toBe("Both Shift keys and the left mouse button may be held down: press and let go of each");
  });
});

/*
 * W3B-80 (the W3B-18 investigator, by reading): a load whose read of the
 * person's status failed draws no request, and a view put it in place of what
 * it had — a request an event had brought went out of sight while it waited
 * still. A failed load keeps what waits; a load that read the status does not.
 */
describe("a load that could not read what waits keeps what waits (W3B-80)", () => {
  const request = { id: "ar_new", principal: "p_cursor", asks: [{ permission: "program.start", scope: ["bash"] }], preview: ["start bash"], risk: "high", status: "pending", expiresAt: "2026-09-09T18:59:00.000Z" };

  it("keeps a request an event brought when the next load's status read fails", async () => {
    const { accessLoaded } = await import("../src/index.js");
    const quiet = await load({ status: { ...FIXTURE.status, requests: [] }, agents: FIXTURE.agents, os: FIXTURE.os });
    const asked = applyAccessEvent(quiet, { kind: "access.requested", request });
    expect(asked.requests.map((one) => one.id)).toEqual(["ar_new"]);
    const failed = await load({ status: new TypeError("fetch failed"), agents: FIXTURE.agents, os: FIXTURE.os });
    const landed = accessLoaded(asked, failed);
    expect(landed.requests.map((one) => one.id), "a failed load took the request away").toEqual(["ar_new"]);
    expect(chipOf(landed).kind).toBe("requests");
    // Still a load that did not read the status: it says so.
    expect(landed.error).toMatch(/could not check who may use your computer/);
    // A load that read the status says what waits, an empty list too.
    expect(accessLoaded(asked, quiet).requests).toEqual([]);
  });
});

describe("a stop withdraws what the stopped agents asked (W5-75, design §8)", () => {
  /*
   * After `yam stop`, Access listed the stopped agent's request in "Waiting
   * for you", and said "1 request waiting · … · every agent stopped" beside
   * "What they were doing was cancelled" (p2's macOS guest). The owner, on
   * 2026-11-01: "Withdraw them (Recommended)". The broker withdraws them; each
   * view takes them off, says so in the history, and counts nothing waiting.
   */
  const STOPPED = { kind: "access.stopped", stop: { global: true, agents: [], by: "You (Yam)" }, revoked: [] };
  const WITHDRAWN = { kind: "access.decided", at: "2026-09-09T18:50:00.000Z", request: { id: "ar_7f3c", principal: "p_claude", status: "cancelled" }, by: "the stop" };

  for (const [order, events] of [["withdrawn, then stopped", [WITHDRAWN, STOPPED]], ["stopped, then withdrawn", [STOPPED, WITHDRAWN]]] as const) {
    it(`leaves nothing waiting, and lists it as withdrawn by the stop: ${order}`, async () => {
      let state = await load({ status: FIXTURE.status, agents: FIXTURE.agents });
      expect(state.requests.map((one) => one.id)).toContain("ar_7f3c");
      expect(state.subtitle).toMatch(/\b[1-9]\d* requests? waiting/);
      for (const event of events) state = applyAccessEvent(state, event);
      expect(state.requests).toEqual([]);
      expect(state.subtitle).not.toMatch(/\b[1-9]\d* requests? waiting/);
      expect(state.recent.filter((one) => one.summary.includes("withdrawn"))).toEqual([{ at: "2026-09-09T18:50:00.000Z", agent: "Claude Code", summary: "had its request withdrawn", outcome: "by the stop" }]);
      expect(chipOf(state).kind).toBe("stopped");
    });
  }
});

/*
 * After a stop, Access says one thing (W5-84; p3 on GNOME's Xorg desktop):
 * a person's pause is not said under "Agents stopped", and Recent's row that
 * asked a request says how it ended, as it ends and as it is read back.
 */
describe("Access after a stop says one thing (W5-84)", () => {
  const ASKED = { id: "ar_term", principal: "p_cursor", asks: [{ permission: "input.keyboard", scope: ["GNOME Terminal"] }], preview: ["press shift in GNOME Terminal"], risk: "high", status: "pending", expiresAt: "2026-09-09T18:59:00.000Z" };
  const asked = { at: "2026-09-09T18:40:00.000Z", kind: "access", who: "cursor", detail: { event: "access.requested", request: "ar_term", agent: "p_cursor", status: "pending", asks: ASKED.asks } };

  it("says no pause for a person while every agent is stopped, and the pause again once they may act", async () => {
    const now = Date.now();
    let state = await load({ status: { ...FIXTURE.status, presence: [{ session: "s_1", detectable: true, lastAt: new Date(now).toISOString(), pausedUntil: new Date(now + 600_000).toISOString() }] }, agents: FIXTURE.agents });
    expect(pausedUntil(state, now)).toBeGreaterThan(now);
    state = applyAccessEvent(state, { kind: "access.stopped", stop: { global: true, agents: [], by: "The stop keys (Ctrl+Alt+Shift+Escape)" }, revoked: [] });
    expect(pausedUntil(state, now)).toBeUndefined();
    expect(pausedSentence(state, now)).toBeUndefined();
    expect(chipOf(state, now).words).toBe("Agents stopped");
    state = applyAccessEvent(state, { kind: "access.resumed", stop: { global: false, agents: [] } });
    expect(pausedSentence(state, now)).toMatch(/^Paused while you use the keyboard or mouse/);
  });

  it("says on the row that asked how the request ended, as it ends", async () => {
    let state = await load({ status: { ...FIXTURE.status, requests: [ASKED], recent: [asked] }, agents: FIXTURE.agents });
    expect(state.recent.find((one) => one.summary.startsWith("asked to"))?.outcome).toBe("waiting");
    state = applyAccessEvent(state, { kind: "access.decided", at: "2026-09-09T18:41:00.000Z", request: { ...ASKED, status: "cancelled" }, by: "the stop" });
    expect(state.recent.map((one) => [one.summary, one.outcome])).toEqual([
      ["asked to type and press keys in GNOME Terminal", "withdrawn by the stop"],
      ["had its request withdrawn", "by the stop"],
    ]);
  });

  it("reads back how each request ended, and waiting only for one still asked", async () => {
    const ended = (id: string, status: string, by?: string) => ({ at: "2026-09-09T18:41:00.000Z", kind: "access", who: "cursor", detail: { event: "access.decided", request: id, agent: "p_cursor", status, asks: ASKED.asks, ...(by === undefined ? {} : { by }) } });
    const ask = (id: string) => ({ ...asked, detail: { ...asked.detail, request: id } });
    const state = await load({
      status: {
        ...FIXTURE.status,
        requests: [{ ...ASKED, id: "ar_open" }],
        recent: [ask("ar_ok"), ended("ar_ok", "approved", "You (Yam)"), ask("ar_no"), ended("ar_no", "denied", "You (terminal)"), ask("ar_late"), ended("ar_late", "expired"), ask("ar_gone"), ask("ar_open")],
      },
      agents: FIXTURE.agents,
    });
    // An answered request is one line, the answer's (W5-992); the others keep the line that asked, with how it ended.
    expect(state.recent.filter((one) => one.summary.startsWith("asked to")).map((one) => one.outcome)).toEqual(["not answered", "no longer waiting", "waiting"]);
    expect(state.recent.filter((one) => one.agent === "You").map((one) => one.summary.replace(/ to .*/, ""))).toEqual(["allowed cursor's request", "refused cursor's request"]);
  });
});

/*
 * An agent refused the window where the person answers Yam (W5-203): the
 * terminal a cockpit or the watch runs in, refused before anyone is asked
 * (W5-86, W5-204). A refused call was not an access record, so Recent never
 * said it. A stretch of tries is one line with its count, the same as it
 * happens as when it is read back (EX-06), and never names the application.
 */
describe("an agent's tries at the window where you answer Yam, in Recent (W5-203)", () => {
  const S1 = "2026-09-09T18:40:00.000Z";
  const S2 = "2026-09-09T18:45:00.000Z";
  const tried = (at: string, count: number, since: string, agent = "p_claude") => ({
    at,
    kind: "access",
    who: "Claude Code (MCP)",
    detail: { event: "access.view-refused", agent, operation: "input", application: "Terminal", since, count },
  });
  const said = (state: AccessState) => state.recent.map((one) => [one.agent, one.summary, one.outcome, one.unpaired]);

  it("says who tried and that it was refused, and how many times, and not on what", async () => {
    const once = await load({ status: { ...FIXTURE.status, recent: [tried(S1, 1, S1)] }, agents: FIXTURE.agents });
    expect(once.recent.at(-1)).toMatchObject({ agent: "Claude Code", summary: "tried to use the program where you answer Yam's requests, and was refused", outcome: "" });
    const three = await load({ status: { ...FIXTURE.status, recent: [tried("2026-09-09T18:40:20.000Z", 3, S1)] }, agents: FIXTURE.agents });
    expect(three.recent.at(-1)).toMatchObject({ summary: "tried 3 times to use the program where you answer Yam's requests, and was refused each time" });
    expect(JSON.stringify([once.recent, three.recent])).not.toMatch(/Terminal|input/);
    // The watch says it as a sentence, in the same words.
    // The watch keeps "the window" until packages/cli moves it (W5-481); the views name the program.
    expect(viewRefusedSentence("Claude Code")).toBe("Claude Code tried to use the program where you answer Yam's requests, and was refused.");
    expect(viewRefusedSentence("Claude Code", 3)).toBe("Claude Code tried 3 times to use the program where you answer Yam's requests, and was refused each time.");
    for (const line of [viewRefusedSentence("Claude Code"), viewRefusedSentence("Claude Code", 3)]) expect(wordsFindings(line)).toEqual([]);
  });

  it("adds a try to its stretch's line as it happens, says a later stretch again, and reads back the same", async () => {
    let state = await load({ status: { ...FIXTURE.status, recent: [] }, agents: FIXTURE.agents });
    const live = (at: string, count: number, since: string, agent = "p_claude"): void => {
      state = applyAccessEvent(state, { kind: "access.view-refused", at, agent, operation: "input", application: "Terminal", since, count, label: "Claude Code (MCP)" });
    };
    live(S1, 1, S1);
    expect(state.recent).toHaveLength(1);
    state = applyAccessEvent(state, { kind: "access.decided", at: "2026-09-09T18:40:05.000Z", request: { id: "ar_7f3c", principal: "p_claude", status: "approved" }, by: "You (Yam)" });
    live("2026-09-09T18:40:10.000Z", 2, S1);
    live("2026-09-09T18:40:20.000Z", 3, S1);
    // One line for the stretch, last, with its count: not a line a try.
    expect(state.recent.map((one) => one.summary)).toEqual([expect.stringMatching(/^allowed Claude Code's request to /), "tried 3 times to use the program where you answer Yam's requests, and was refused each time"]);
    live(S2, 1, S2);
    live(S2, 1, S2, "p_cursor");
    expect(state.recent).toHaveLength(4);
    // The record lists each stretch by its last try (the broker's Recent), and reads back as it was said.
    const decided = { at: "2026-09-09T18:40:05.000Z", kind: "access", who: "You (Yam)", detail: { event: "access.decided", request: "ar_7f3c", agent: "p_claude", status: "approved", by: "You (Yam)", asks: (FIXTURE.status["requests"] as { id: string; asks: unknown }[]).find((one) => one.id === "ar_7f3c")!.asks } };
    const read = await load({ status: { ...FIXTURE.status, recent: [decided, tried("2026-09-09T18:40:20.000Z", 3, S1), tried(S2, 1, S2), tried(S2, 1, S2, "p_cursor")] }, agents: FIXTURE.agents });
    expect(said(state)).toEqual(said(read));
    // An agent nobody paired is marked, as on every line about it (W2U-33), the mark alone on its own line (W5-917).
    expect(state.recent.at(-1)?.unpaired).toMatch(/^not paired — /);
  });
});

/*
 * A request on GNOME's desktop by the words a person knows the place by
 * (W5-481, the views' half of the asks): since c49 each ask may carry `said`
 * ("the desktop") beside its scope, the program it grants (`gjs-console`).
 * Access and the cockpit said "move and click your pointer in gjs-console".
 */
describe("a request's asks by the words a person knows the place by (W5-481)", () => {
  it("says the place, and the program it grants beside it; the program alone where an ask has no words", async () => {
    let state = await load({ status: FIXTURE.status, agents: FIXTURE.agents });
    const desk = { id: "ar_desk", principal: "p_cursor", preview: ["click on the desktop"], risk: "high", status: "pending", expiresAt: "2026-09-09T18:59:00.000Z" };
    state = applyAccessEvent(state, { kind: "access.requested", request: { ...desk, asks: [{ permission: "input.pointer", scope: ["gjs-console"], said: "the desktop" }, { permission: "input.keyboard", scope: ["gjs-console"] }] } });
    const row = state.requests.find((one) => one.id === "ar_desk")!;
    expect(row.said).toEqual([
      // The desktop alone (W5-422): "the program gjs-console", GNOME's desktop-icons process, means nothing to a person.
      { verb: "move and click your pointer on the desktop", scope: "" },
      { verb: "type and press keys in", scope: "gjs-console" },
    ]);
  });

  /* "in the desktop" read oddly (c52): people say "on the desktop", and "on" the top bar, the dock or the panel. */
  it("says a place a person is on with on, and every other with in", async () => {
    let state = await load({ status: FIXTURE.status, agents: FIXTURE.agents });
    const desk = { id: "ar_on", principal: "p_cursor", preview: ["type on the desktop"], risk: "high", status: "pending", expiresAt: "2026-09-09T18:59:00.000Z" };
    state = applyAccessEvent(state, { kind: "access.requested", request: { ...desk, asks: [{ permission: "input.keyboard", scope: ["gjs-console"], said: "the desktop" }, { permission: "input.pointer", scope: ["gnome-shell"], said: "the top bar" }, { permission: "input.pointer", scope: ["Notes"], said: "a notification" }] } });
    expect(state.requests.find((one) => one.id === "ar_on")!.said.map((one) => one.verb)).toEqual([
      // A place a person is on is the place alone (W5-422); a notification keeps whose it is.
      "type and press keys on the desktop",
      "move and click your pointer on the top bar",
      "move and click your pointer in a notification, the program",
    ]);
  });
});

/*
 * W5-671: an act that spent all of its Allow once had no row in Access while
 * it waited for the person's hands. The broker lists it now, and once the act
 * has run it tells the views which rows ended, so the row goes at once.
 */
describe("a waiting act's Allow once in Access (W5-671)", () => {
  const waiting = { id: "g_waiting", principal: "agent:*", permission: "input.pointer", scope: ["gedit"], effect: "allow", lifetime: { kind: "once", batch: "sha256:click" }, attendance: "attended", origin: "approval", createdBy: "You (app)", createdAt: "2026-11-03T20:00:00.000Z" };
  it("is a row with a Take back while the act waits, and goes when the act has ended", async () => {
    const before = await load({ status: { ...(FIXTURE.status as Record<string, unknown>), grants: [waiting] }, agents: FIXTURE.agents, os: FIXTURE.os });
    const row = before.grants.find((one) => one.id === "g_waiting");
    expect(row).toMatchObject({ lifetime: "once", origin: "approval", effect: "allow" });
    expect(row?.takeBack).toBeUndefined();
    const after = applyAccessEvent(before, { kind: "access.revoked", ended: ["g_waiting"], by: "an agent" });
    expect(after.grants.find((one) => one.id === "g_waiting")).toBeUndefined();
  });
});

/*
 * W5-740: an act the person allowed once, waiting to be sent, had its Take
 * back under What agents may do, below the fold at 1100x732 and at 1280x800
 * at 200 %; Access opened on "Waiting for you · nothing". Every view now draws
 * it at the top of Waiting from one model: what it will do, why it waits, and
 * the ids Take back sends.
 */
describe("an allowed act that waits, at the top of Waiting (W5-740)", () => {
  const WAITS = (JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "fixtures", "access-allowed-waits.json"), "utf8")) as Record<string, Record<string, unknown>>)["macAllowedWaits"]!;
  const once = (id: string, permission: string): Record<string, unknown> => ({ id, principal: "p_claude", permission, scope: ["TextEdit"], effect: "allow", lifetime: { kind: "once", batch: "sha256:click" }, attendance: "attended", origin: "approval", createdBy: "You (app)", createdAt: "2026-09-09T18:44:58.000Z" });
  const lasting = { id: "g_lasting", principal: "p_claude", permission: "screen.view", scope: ["TextEdit"], effect: "allow", lifetime: { kind: "disconnect" }, attendance: "attended", origin: "approval", createdBy: "You (app)" };
  const now = Date.parse("2026-09-09T18:45:00.000Z");
  const loaded = (grants: unknown[]): Promise<AccessState> => load({ status: { ...(WAITS["status"] as Record<string, unknown>), grants }, agents: WAITS["agents"], os: WAITS["os"] } as FakeResponses["access"]);
  it("is one row an act, by the agent's name, with what it will do, why it waits, and what Take back sends", async () => {
    const state = await loaded([once("g_click", "input.pointer"), once("g_type", "input.keyboard"), lasting]);
    expect(allowedActs(state, now)).toEqual([
      expect.objectContaining({
        grants: ["g_click", "g_type"],
        name: "Claude Code",
        what: "Claude Code will move and click your pointer in TextEdit; type and press keys in TextEdit",
        why: "Allowed once, not sent yet: it waits until your hands have been off the keyboard and mouse for 3 seconds.",
      }),
    ]);
    // The notice over Waiting said the wait apart from the row; the row says it now, once.
    expect(allowedSentence(state, now)).toBeDefined();
    expect(allowedWaitsNotice(state, now)).toBeUndefined();
    // Its pause over, it is still not sent: said without a reason it no longer has.
    expect(allowedActs(state, now + 10_000)[0]?.why).toBe("Allowed once, not sent yet.");
  });
  it("is none for a permission that lasts, and the notice stays for an act with no Allow once", async () => {
    const state = await loaded([lasting]);
    expect(allowedActs(state, now)).toEqual([]);
    expect(allowedWaitsNotice(state, now)).toBe(allowedSentence(state, now));
  });
});

/**
 * Each web host an agent reaches, in Recent (YB-60, Yam 0.2.5): the owner,
 * 2026-11-27, "allow, but show it". Read back from the record and as it
 * happens, in the same words, for each way it went unasked.
 */
describe("a web host an agent reached, in Recent (YB-60)", () => {
  const AT = "2026-11-27T10:00:00.000Z";
  const row = (via: string, host = "example.com") => ({ at: AT, kind: "access", who: "Claude Code (MCP)", detail: { event: "access.web-reached", agent: "p_claude", host, permission: "web.open", via } });

  it("says the host and how it went unasked, read back from the record", async () => {
    for (const [via, outcome] of [
      ["handover", "allowed, under your handover"],
      ["grant", "allowed, by what you gave it"],
      ["default", "allowed: agents may by default"],
    ] as const) {
      const state = await load({ status: { ...FIXTURE.status, recent: [row(via)] }, agents: FIXTURE.agents });
      expect(state.recent.at(-1)).toMatchObject({ agent: "Claude Code", summary: "reached example.com on the web", outcome });
      expect(wordsFindings(`Claude Code ${state.recent.at(-1)!.summary}: ${outcome}.`)).toEqual([]);
    }
  });

  it("adds a line as it happens, in the same words", async () => {
    let state = await load({ status: { ...FIXTURE.status, recent: [] }, agents: FIXTURE.agents });
    state = applyAccessEvent(state, { kind: "access.web-reached", at: AT, agent: "p_claude", host: "other.example", permission: "http.request", via: "handover", label: "Claude Code (MCP)" });
    expect(state.recent.at(-1)).toMatchObject({ agent: "Claude Code", summary: "reached other.example on the web", outcome: "allowed, under your handover" });
    // An event that names no host adds nothing.
    expect(applyAccessEvent(state, { kind: "access.web-reached", at: AT, agent: "p_claude" }).recent).toHaveLength(state.recent.length);
  });
});

describe("an agent watching the screen live (LV-05, LV-06)", () => {
  const now = Date.now();
  const running = (extra: Record<string, unknown> = {}) => ({ kind: "live.starting", clip: "c1", by: "Claude Code (MCP)", agent: "nobody", applications: ["TextEdit"], display: 1, seconds: 3, at: new Date(now).toISOString(), ...extra });
  const quiet = async (watching?: unknown): Promise<AccessState> => await load({ status: { ...FIXTURE.status, holds: [], requests: [], input: undefined, ...(watching === undefined ? {} : { watching }) }, agents: FIXTURE.agents, os: FIXTURE.os });

  it("is said on the chip from the clip's start until its end, and the hour's clips are counted after", async () => {
    const before = await quiet();
    const during = applyAccessEvent(before, running() as never);
    expect(chipOf(during, now).words).toMatch(/ is watching TextEdit$/);
    expect(wordsFindings(chipOf(during, now).words)).toEqual([]);
    const after = applyAccessEvent(during, { ...running(), kind: "live.ended", watched: true } as never);
    expect(after.watching?.now).toEqual([]);
    expect(after.watching?.taken).toHaveLength(1);
    expect(chipOf(after, now).words).not.toMatch(/watching/);
    // One that captured nothing is not counted.
    const none = applyAccessEvent(during, { ...running(), kind: "live.ended", watched: false } as never);
    expect(none.watching?.taken).toEqual([]);
  });
  it("is read from the status too, and is over when nothing said so for long", async () => {
    const state = await quiet({ now: [running()], taken: [] });
    expect(chipOf(state, now).words).toMatch(/ is watching TextEdit$/);
    expect(chipOf(state, now + 60_000).words).not.toMatch(/watching/);
  });
  it("a permission says how many of its clips are used", () => {
    expect(clipsGiven({ used: 4, of: 30 })).toBe("4 of 30 clips used");
    expect(clipsGiven({ used: 30, of: 30 })).toBe("all 30 clips used, so Yam asks you again");
    for (const none of [undefined, null, {}, { used: "4", of: 30 }]) expect(clipsGiven(none)).toBeUndefined();
  });
});
