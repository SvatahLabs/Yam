/**
 * An act a notification is in the way of waits for it to go (W5-571; the
 * owner, 2026-11-03: "B and C").
 *
 * B: on macOS Notification Center is in the sensitive set, as an operating
 * system shell: `*` does not show it or reach it, and only a grant that names
 * it does. C: when an act's point is under a notification — the plan's
 * `over`, from the platform's hit test now — or the keyboard is in one, and
 * no grant names Notification Center for it, nothing is asked about it and
 * nothing is sent into it. The act waits for it to go, looking again every
 * NOTIFICATION_LOOK_MS and planned again each time, within the call's time;
 * one still there then is refused in the owner's words. A banner come over
 * the point after the plan — Yam's own, as the person is asked — is waited
 * out where the act is sent.
 *
 * The display here stands in for macOS's, as the display surface plans on the
 * fake driver given macOS's listing (adapter-display's notification-macos
 * test): G1Oracle under the whole screen, and a banner of Notification
 * Center's over its top right corner while the test keeps it there. The wait
 * is the test's: each look the broker takes counts, and the banner goes after
 * as many as the test says. Nothing here sleeps.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { request as httpRequest, type ClientRequest } from "node:http";
import { join } from "node:path";
import { holdView } from "./fixtures/hold-view.js";
import type { AgentSurface, DisplayGuardSet, InputPlan } from "@svatah/yam-surface";
import {
  accessBroker,
  callBroker,
  CONNECTION_HEADER,
  createAdapterFactory,
  generateToken,
  goodbyeBroker,
  helloBroker,
  NOTIFICATION_HAS_THE_KEYBOARD,
  NOTIFICATION_OVER_THE_POINT,
  openAccessEvents,
  readStop,
  startBroker,
  type ProcessFacts,
  type ProcessTable,
  type RunningBroker,
} from "../src/index.js";

const ORACLE = { pid: 60, start: "t60", executable: "/Applications/G1Oracle.app/Contents/MacOS/G1Oracle", name: "G1Oracle" };
const NOTIFICATIONS = { pid: 61, start: "t61", executable: "/System/Library/CoreServices/NotificationCenter.app/Contents/MacOS/NotificationCenter", name: "NotificationCenter" };
const BANNER = { x: 920, y: 10, width: 350, height: 80 };
const underBanner = (at: { x: number; y: number } | undefined): boolean => at !== undefined && at.x >= BANNER.x && at.y >= BANNER.y && at.x < BANNER.x + BANNER.width && at.y < BANNER.y + BANNER.height;

/** The banner, set per test: there or not, how many of the broker's looks it lasts, and whether it has the keyboard (an alert's reply field). */
let banner = false;
let lastsLooks = Number.POSITIVE_INFINITY;
let keysInBanner = false;
let looks = 0;
/** Set per test: the banner comes as the plan that many plans in is made — after the act was decided — as Yam's own does as the person is asked. */
let comesAfterPlans = Number.POSITIVE_INFINITY;
/** Set per test: what the person does during one of the broker's looks, before it ends (W5-566). */
let duringLook: (() => Promise<void>) | undefined;
const sent: Array<{ events: unknown; guard?: DisplayGuardSet }> = [];
const planned: InputPlan[] = [];

function displaySurface(): AgentSurface {
  let display = "primary";
  return {
    kind: "display",
    capabilities: () => ({}),
    open: async () => undefined,
    openDisplay: async (options: { id: string }) => void (display = options.id),
    displayName: () => display,
    heldButton: () => undefined,
    osHolder: () => undefined,
    touchHeld: () => undefined,
    letGo: async () => undefined,
    close: async () => undefined,
    snapshot: async () => ({ ref: "s0", nodes: [], text: "", tokensEstimate: 0, hash: "h" }),
    screenshotFrame: async () => ({ id: "f_1", display, origin: { x: 0, y: 0 }, scale: 1, width: 1280, height: 800, takenAt: new Date().toISOString(), masked: [] }),
    // G1Oracle at every point, as the frame shows it; the banner over its corner now, by the hit test, while it is there.
    resolveInput: async (request: { events: Array<{ type: string; at?: { x: number; y: number }; text?: string }> }): Promise<InputPlan> => {
      const events = request.events.map((event, index) => {
        if (event.type === "click" || event.type === "move") {
          const over = banner && underBanner(event.at) ? { over: { application: 1, beneath: 0 } } : {};
          return { index, type: event.type, pointer: 0, needs: [], ...(event.at === undefined ? {} : { at: event.at }), ...over };
        }
        return { index, type: event.type, keyboard: banner && keysInBanner ? 1 : 0, needs: [], text: event.text ?? "" };
      });
      const plan: InputPlan = { frame: "f_1", display, applications: [ORACLE, NOTIFICATIONS], events };
      planned.push(plan);
      if (planned.length === comesAfterPlans) banner = true;
      return plan;
    },
    // Where it is sent, the helper's hit test finds the banner at a point under it, and sends nothing there.
    input: async (request: { events: Array<{ type: string; at?: { x: number; y: number } }> }, options: { guard?: DisplayGuardSet }) => {
      const [first] = request.events;
      if (banner && underBanner(first?.at)) {
        const stale = "Something else is at that point than in the screenshot. Take a new screenshot and point into it. Nothing was sent.";
        return { outcomes: request.events.map((one, index) => (index === 0 ? { index, type: one.type, status: "refused" as const, code: "STALE_REFERENCE", reason: stale, next: { kind: "screenshot" } } : { index, type: one.type, status: "not-run" as const })), verified: false as const };
      }
      sent.push({ events: request.events, ...(options.guard === undefined ? {} : { guard: options.guard }) });
      return { outcomes: request.events.map((one, index) => ({ index, type: one.type, status: "succeeded" as const, application: "G1Oracle" })), verified: false as const };
    },
  } as unknown as AgentSurface;
}

function proc(pid: number, parent: number, extra: Partial<ProcessFacts> = {}): ProcessFacts {
  return { pid, parent, start: `t${pid}`, executable: "/usr/bin/node", command: ["node"], session: 10, group: pid, terminal: 34816, foreground: pid, stdinTerminal: true, stdoutTerminal: true, ...extra };
}
const TREE = [
  proc(1, 0, { session: 1, terminal: 0 }),
  proc(10, 1, { executable: "/bin/bash" }),
  proc(30, 10, { group: 30, foreground: 30 }),
  proc(90, 1, { executable: "/usr/bin/an-agent-host", session: 90, terminal: 0, stdinTerminal: false, stdoutTerminal: false }),
  proc(100, 90, { session: 90, terminal: 0, stdinTerminal: false, stdoutTerminal: false }),
];
const byPid = new Map(TREE.map((one) => [one.pid, one]));
const table: ProcessTable = { verifies: true, read: async (pid) => byPid.get(pid), ownsConnection: async (pid) => byPid.has(pid) };

let broker: RunningBroker;
let token: string;
let state: string;

beforeAll(async () => {
  state = mkdtempSync(join(tmpdir(), "yam-display-notification-wait-"));
  token = generateToken();
  broker = await startBroker({
    token,
    stateDir: state,
    processTable: table,
    askWaitMs: 1_500,
    // The broker's looks for the banner to go: counted, and the banner goes after as many as the test says.
    waitOutNotification: async () => {
      await duringLook?.();
      looks += 1;
      if (looks >= lastsLooks) banner = false;
    },
    platform: "darwin",
    registeredAdapters: ["display"],
    factory: createAdapterFactory(
      async () => displaySurface(),
      () => ["display"],
    ),
  });
});
afterAll(async () => {
  await broker.close();
  rmSync(state, { recursive: true, force: true });
});

let n = 0;
const agentClient = () => ({ url: broker.url, token, instance: `agent-${(n += 1)}`, hello: { kind: "agent" as const, transport: "stdio" as const, client: { name: "an agent" }, pid: 100, launch: { allowApps: ["*"] } } });
let person: { url: string; token: string; instance: string; hello: { kind: "person"; channel: "terminal"; transport: "cli"; pid: number } } | undefined;
const me = () => (person ??= { url: broker.url, token, instance: `person-${(n += 1)}`, hello: { kind: "person", channel: "terminal", transport: "cli", pid: 30 } });

type Answer = { status: string; sessionId?: string; result?: { outcomes?: Array<{ status: string; reason?: string }> }; error?: { code: string; message: string; next?: { kind: string; sentence?: string }; details?: { kind?: string } } };

const grant = async (permission: string, scope: string[]): Promise<void> => {
  const answer = await accessBroker(me(), "POST", "/access/grants", { until: "1h", permission, scope, agent: "*" });
  expect(answer.status, JSON.stringify(answer.body)).toBe(200);
};
const revokeAll = async (): Promise<void> => {
  const listed = (await accessBroker(me(), "GET", "/access/grants")).body as { grants: Array<{ id: string; origin: string }> };
  for (const one of listed.grants.filter((g) => g.origin === "policy")) await accessBroker(me(), "DELETE", `/access/grants/${one.id}`);
};
const watching = async (): Promise<() => void> => {
  const stop = new AbortController();
  const response = await openAccessEvents(me(), stop.signal, "watch");
  expect(response.status).toBe(200);
  holdView(response);
  return () => stop.abort();
};
const fresh = (over: { banner?: boolean; lastsLooks?: number; keysInBanner?: boolean; comesAfterPlans?: number; duringLook?: () => Promise<void> } = {}): void => {
  banner = over.banner ?? false;
  comesAfterPlans = over.comesAfterPlans ?? Number.POSITIVE_INFINITY;
  duringLook = over.duringLook;
  lastsLooks = over.lastsLooks ?? Number.POSITIVE_INFINITY;
  keysInBanner = over.keysInBanner ?? false;
  looks = 0;
  sent.length = 0;
  planned.length = 0;
};
/** `*` for seeing and pointing, and typing: what an agent's whole-screen grant is. */
const everything = async (): Promise<void> => {
  for (const permission of ["screen.view", "input.pointer", "input.keyboard"]) await grant(permission, ["*"]);
};
const connected = async (agent: ReturnType<typeof agentClient>): Promise<string> => {
  const opened = (await callBroker(agent, "connect", { display: "primary" })) as Answer;
  expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
  return opened.sessionId!;
};
/** An agent's call on a connection of its own (W5-709): `destroy()` is its caller going away, its socket closed, as a host killed closes it. */
function callThatGoes(address: { url: string; token: string }, connection: string, operation: string, args: Record<string, unknown>): ClientRequest {
  const call = httpRequest(`${address.url}/op`, { method: "POST", agent: false, headers: { authorization: `Bearer ${address.token}`, "content-type": "application/json", [CONNECTION_HEADER]: connection } });
  call.on("error", () => undefined);
  call.end(JSON.stringify({ operation, args }));
  return call;
}
const UNDER = { x: 1000, y: 40 };
const AWAY = { x: 100, y: 120 };

describe("an act a notification is in the way of, on macOS (W5-571)", () => {
  it("under *, waits for a banner over its point to go, sends nothing meanwhile, and then runs", async () => {
    await revokeAll();
    const done = await watching();
    try {
      await everything();
      const agent = agentClient();
      const session = await connected(agent);
      fresh({ banner: true, lastsLooks: 3 });
      const answer = (await callBroker(agent, "input", { session, events: [{ type: "click", at: UNDER }] })) as Answer;
      expect(answer.status, JSON.stringify(answer)).toBe("succeeded");
      expect(looks).toBe(3);
      // Planned again at each look, and sent once, after it went.
      expect(planned.length).toBeGreaterThanOrEqual(4);
      expect(sent).toHaveLength(1);
      // Notification Center is out of *'s reach (B): the guard set the helper checks carries it in the sensitive set.
      expect(sent[0]!.guard?.sensitive?.names).toEqual(expect.arrayContaining(["notificationcenter", "com.apple.notificationcenterui"]));
      expect(sent[0]!.guard?.pointer.all).toBe(true);
    } finally {
      done();
      await revokeAll();
    }
  });

  it("refuses an act a banner stays over past the call's time, in the owner's words, and sends nothing", async () => {
    await revokeAll();
    const done = await watching();
    try {
      await everything();
      const agent = agentClient();
      const session = await connected(agent);
      fresh({ banner: true });
      const answer = (await callBroker(agent, "input", { session, deadlineMs: 2_000, events: [{ type: "click", at: UNDER }] })) as Answer;
      expect(answer.status, JSON.stringify(answer)).toBe("refused");
      expect(answer.error?.code).toBe("CONTROL_BUSY");
      expect(answer.error?.message).toBe(NOTIFICATION_OVER_THE_POINT);
      expect(answer.error?.message).toBe("A notification is over that point, and a click there would land on it. Nothing was sent. Wait for it to go, or ask the person to close it.");
      expect(answer.error?.next?.kind).toBe("tell-person");
      expect(answer.error?.details?.kind).toBe("notification");
      // Four looks of 500 ms in the call's 2 s, and nothing asked or sent.
      expect(looks).toBe(4);
      expect(sent).toEqual([]);
      const requests = ((await accessBroker(me(), "GET", "/access/requests")).body as { requests: unknown[] }).requests;
      expect(requests).toEqual([]);
    } finally {
      done();
      await revokeAll();
    }
  });

  it("waits before anything is sent when a later point of a batch is under a banner", async () => {
    await revokeAll();
    const done = await watching();
    try {
      await everything();
      const agent = agentClient();
      const session = await connected(agent);
      fresh({ banner: true, lastsLooks: 2 });
      const answer = (await callBroker(agent, "input", { session, events: [{ type: "click", at: AWAY }, { type: "move", at: UNDER }] })) as Answer;
      expect(answer.status, JSON.stringify(answer)).toBe("succeeded");
      expect(looks).toBe(2);
      // The first click, away from the banner, did not go ahead of the wait: the batch went once, whole.
      expect(sent).toHaveLength(1);
      expect((sent[0]!.events as unknown[]).length).toBe(2);
    } finally {
      done();
      await revokeAll();
    }
  });

  it("decides a key the same way while the keyboard is in a notification", async () => {
    await revokeAll();
    const done = await watching();
    try {
      await everything();
      const agent = agentClient();
      const session = await connected(agent);
      fresh({ banner: true, keysInBanner: true });
      const stays = (await callBroker(agent, "input", { session, deadlineMs: 1_000, events: [{ type: "type", text: "yes" }] })) as Answer;
      expect(stays.status, JSON.stringify(stays)).toBe("refused");
      expect(stays.error?.message).toBe(NOTIFICATION_HAS_THE_KEYBOARD);
      expect(sent).toEqual([]);
      fresh({ banner: true, keysInBanner: true, lastsLooks: 1 });
      const goes = (await callBroker(agent, "input", { session, events: [{ type: "type", text: "yes" }] })) as Answer;
      expect(goes.status, JSON.stringify(goes)).toBe("succeeded");
      expect(looks).toBe(1);
    } finally {
      done();
      await revokeAll();
    }
  });

  it("does not wait with a grant that names Notification Center: the act is sent, and reaches it", async () => {
    await revokeAll();
    const done = await watching();
    try {
      await everything();
      for (const permission of ["screen.view", "input.pointer"]) await grant(permission, ["Notification Center"]);
      const agent = agentClient();
      const session = await connected(agent);
      fresh({ banner: true, lastsLooks: 3 });
      // Planned on the banner itself, as a screenshot that showed it would: the grant names it, so nothing waits and nothing is asked.
      const answer = (await callBroker(agent, "input", { session, events: [{ type: "move", at: AWAY }] })) as Answer;
      expect(answer.status, JSON.stringify(answer)).toBe("succeeded");
      expect(looks).toBe(0);
      const once = (await callBroker(agent, "input", { session, deadlineMs: 2_000, events: [{ type: "click", at: UNDER }] })) as Answer;
      // Sent at once to the helper, whose own check says what is there (here the frame's G1Oracle is not), with no wait.
      expect(looks).toBe(0);
      expect(once.status).toBe("refused");
      expect(once.error?.code).toBe("STALE_REFERENCE");
      expect(sent.at(-1)?.guard?.pointer.names ?? []).toEqual(expect.arrayContaining(["notificationcenter"]));
    } finally {
      done();
      await revokeAll();
    }
  });

  it("waits out Yam's own request banner, come over the point as the person is asked, where the allowed act is sent", async () => {
    await revokeAll();
    const done = await watching();
    try {
      // Seeing is allowed; the click is asked about, and the banner that announces the request comes over the point.
      await grant("screen.view", ["*"]);
      const agent = agentClient();
      const session = await connected(agent);
      fresh({ lastsLooks: 2 });
      const call = callBroker(agent, "input", { session, events: [{ type: "click", at: UNDER }] }) as Promise<Answer>;
      let pending: Array<{ id: string }> = [];
      for (let tries = 0; tries < 50 && pending.length === 0; tries += 1) {
        pending = ((await accessBroker(me(), "GET", "/access/requests")).body as { requests: typeof pending }).requests;
        if (pending.length === 0) await new Promise((later) => setTimeout(later, 20));
      }
      expect(pending).toHaveLength(1);
      banner = true;
      await accessBroker(me(), "POST", `/access/requests/${pending[0]!.id}/approve`, { until: "once" });
      const answer = await call;
      expect(answer.status, JSON.stringify(answer)).toBe("succeeded");
      expect(looks).toBe(2);
      expect(sent).toHaveLength(1);
    } finally {
      done();
      await revokeAll();
    }
  });
});

/*
 * What the person says while an act waits for a notification holds when the
 * wait ends (W5-566). The act was decided before the wait and sent after it
 * with the guard made then: a grant revoked meanwhile did not reach it. Only
 * a stop or the session's end did, and neither had a test. The banner here
 * comes after the act was decided, as Yam's own does, so the wait is the one
 * where it is sent; the person acts during the broker's first look.
 */
describe("what the person does while an act waits for a notification (W5-566)", () => {
  const once = (act: () => Promise<void>): (() => Promise<void>) => {
    let done = false;
    return async () => {
      if (done) return;
      done = true;
      await act();
    };
  };

  it("sends nothing when the grant that allowed it is revoked during the wait, and says so", async () => {
    await revokeAll();
    const done = await watching();
    try {
      await everything();
      const agent = agentClient();
      const session = await connected(agent);
      const revokePointer = async (): Promise<void> => {
        const listed = (await accessBroker(me(), "GET", "/access/grants")).body as { grants: Array<{ id: string; origin: string; permission: string }> };
        for (const one of listed.grants.filter((g) => g.origin === "policy" && g.permission === "input.pointer")) expect((await accessBroker(me(), "DELETE", `/access/grants/${one.id}`)).status).toBe(200);
      };
      fresh({ comesAfterPlans: 1, lastsLooks: 2, duringLook: once(revokePointer) });
      const answer = (await callBroker(agent, "input", { session, events: [{ type: "click", at: UNDER }] })) as Answer & { error?: { retryable?: boolean } };
      expect(answer.status, JSON.stringify(answer)).toBe("refused");
      expect(answer.error?.message).toBe("Your access changed while this waited. Nothing was sent.");
      expect(answer.error?.code).toBe("PERMISSION_REQUIRED");
      expect(answer.error?.retryable).toBe(true);
      expect(looks).toBeGreaterThanOrEqual(1);
      expect(sent).toEqual([]);
    } finally {
      done();
      await revokeAll();
    }
  });

  /*
   * An *Allow once* taken back while its act waits for a banner (W5-420, as
   * p1d+1 saw it in the hands' wait): by the id the answer gave for what the
   * click spent, and by the row Access lists for the rest of the answer.
   */
  for (const route of ["the id its answer gave", "the row Access lists"] as const) {
    it(`sends nothing when the person takes back the Allow once that allowed it during the wait, by ${route} (W5-420)`, async () => {
      await revokeAll();
      const done = await watching();
      try {
        await grant("screen.view", ["*"]);
        const agent = agentClient();
        const session = await connected(agent);
        let gave: (grants: Array<{ id: string; permission: string }>) => void = () => undefined;
        const given = new Promise<Array<{ id: string; permission: string }>>((resolve) => (gave = resolve));
        type Listed = { grants: Array<{ id: string; origin: string; permission: string; lifetime: { kind: string } }> };
        const before = new Set(((await accessBroker(me(), "GET", "/access/grants")).body as Listed).grants.map((one) => one.id));
        const takeBack = async (): Promise<void> => {
          const listed = ((await accessBroker(me(), "GET", "/access/grants")).body as Listed).grants;
          // By the id, or by the row that came with the answer, as Access lists it.
          const id =
            route === "the id its answer gave"
              ? (await given).find((one) => one.permission === "input.pointer")?.id
              : listed.find((one) => !before.has(one.id) && one.origin === "approval" && one.lifetime.kind === "once" && one.permission === "input.keyboard")?.id;
          expect(id, JSON.stringify(listed)).toBeDefined();
          expect((await accessBroker(me(), "DELETE", `/access/grants/${id!}`)).status).toBe(200);
        };
        fresh({ lastsLooks: 2, duringLook: once(takeBack) });
        const call = callBroker(agent, "input", { session, events: [{ type: "click", at: UNDER }] }) as Promise<Answer & { error?: { retryable?: boolean; details?: { kind?: string } } }>;
        let pending: Array<{ id: string }> = [];
        for (let tries = 0; tries < 50 && pending.length === 0; tries += 1) {
          pending = ((await accessBroker(me(), "GET", "/access/requests")).body as { requests: typeof pending }).requests;
          if (pending.length === 0) await new Promise((later) => setTimeout(later, 20));
        }
        expect(pending).toHaveLength(1);
        // The banner comes over the point as the person answers, so the act they allowed waits for it to go.
        banner = true;
        const answered = await accessBroker(me(), "POST", `/access/requests/${pending[0]!.id}/approve`, { until: "once" });
        expect(answered.status, JSON.stringify(answered.body)).toBe(200);
        gave((answered.body as { grants: Array<{ id: string; permission: string }> }).grants);
        const answer = await call;
        expect(answer.status, JSON.stringify(answer)).toBe("refused");
        expect(answer.error?.message).toBe("Your access changed while this waited. Nothing was sent.");
        expect(answer.error?.code).toBe("PERMISSION_REQUIRED");
        expect(answer.error?.details?.kind).toBe("access-changed");
        expect(answer.error?.retryable).toBe(true);
        expect(looks).toBeGreaterThanOrEqual(1);
        expect(sent).toEqual([]);
      } finally {
        done();
        await revokeAll();
      }
    });
  }

  it("sends nothing when the person turns the pointer's switch Off during the wait, and says it is not one to call again for", async () => {
    await revokeAll();
    const done = await watching();
    try {
      await everything();
      const agent = agentClient();
      const session = await connected(agent);
      fresh({ comesAfterPlans: 1, lastsLooks: 2, duringLook: once(async () => expect((await accessBroker(me(), "POST", "/access/controls/switches", { capability: "pointer", state: "off" })).status).toBe(200)) });
      const answer = (await callBroker(agent, "input", { session, events: [{ type: "click", at: UNDER }] })) as Answer & { error?: { retryable?: boolean; details?: { kind?: string; permissions?: string[] } } };
      expect(answer.status, JSON.stringify(answer)).toBe("refused");
      expect(answer.error?.message).toBe("Your access changed while this waited. Nothing was sent.");
      expect(answer.error?.next?.kind).toBe("do-not-retry");
      expect(answer.error?.retryable).toBe(false);
      expect(answer.error?.details).toMatchObject({ kind: "access-changed", permissions: ["input.pointer"] });
      expect(sent).toEqual([]);
    } finally {
      await accessBroker(me(), "POST", "/access/controls/switches", { capability: "pointer", state: "ask" });
      done();
      await revokeAll();
    }
  });

  it("ends at once, sending nothing, when agents are stopped during the wait", async () => {
    await revokeAll();
    const done = await watching();
    try {
      await everything();
      const agent = agentClient();
      const session = await connected(agent);
      fresh({ comesAfterPlans: 1, duringLook: once(async () => void (await accessBroker(me(), "POST", "/access/stop", {}))) });
      const answer = (await callBroker(agent, "input", { session, events: [{ type: "click", at: UNDER }] })) as Answer & { error?: { retryable?: boolean } };
      expect(answer.status, JSON.stringify(answer)).toBe("refused");
      expect(answer.error?.code).toBe("ACCESS_STOPPED");
      expect(answer.error?.message).toBe("Agents were stopped by a person while this waited for a notification to go. Nothing was sent.");
      expect(answer.error?.next?.kind).toBe("do-not-retry");
      expect(answer.error?.retryable).toBe(false);
      expect(looks).toBe(1);
      expect(sent).toEqual([]);
    } finally {
      await accessBroker(me(), "POST", "/access/resume", { at: readStop(state).at });
      done();
      await revokeAll();
    }
  });

  it("ends SESSION_CLOSED, sending nothing, when the session closes during the wait", async () => {
    await revokeAll();
    const done = await watching();
    try {
      await everything();
      const agent = agentClient();
      const session = await connected(agent);
      fresh({
        comesAfterPlans: 1,
        duringLook: once(async () => {
          const closed = (await callBroker(agent, "close", { session })) as Answer;
          expect(closed.status, JSON.stringify(closed)).toBe("succeeded");
        }),
      });
      const answer = (await callBroker(agent, "input", { session, events: [{ type: "click", at: UNDER }] })) as Answer;
      expect(answer.status, JSON.stringify(answer)).not.toBe("succeeded");
      expect(answer.error?.code, JSON.stringify(answer)).toBe("SESSION_CLOSED");
      expect(answer.error?.message).toBe("The session ended while this waited for a notification to go. Nothing was sent.");
      expect(looks).toBe(1);
      expect(sent).toEqual([]);
    } finally {
      done();
      await revokeAll();
    }
  });

  /*
   * A take-back ends the wait at once (W5-708): the act was decided again
   * only as each look ended. Here the look the person takes it back in does
   * not end until the test lets it go, so an answer at all is the take-back's.
   */
  it("ends the wait at once, sending nothing, when the grant that allowed it is taken back during a look (W5-708)", async () => {
    await revokeAll();
    const done = await watching();
    let letGo: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (letGo = resolve));
    try {
      await everything();
      const agent = agentClient();
      const session = await connected(agent);
      const revokePointer = async (): Promise<void> => {
        const listed = (await accessBroker(me(), "GET", "/access/grants")).body as { grants: Array<{ id: string; origin: string; permission: string }> };
        for (const one of listed.grants.filter((g) => g.origin === "policy" && g.permission === "input.pointer")) expect((await accessBroker(me(), "DELETE", `/access/grants/${one.id}`)).status).toBe(200);
      };
      fresh({ comesAfterPlans: 1, duringLook: once(async () => {
        await revokePointer();
        await held;
      }) });
      const call = callBroker(agent, "input", { session, events: [{ type: "click", at: UNDER }] }) as Promise<Answer & { error?: { retryable?: boolean; details?: { kind?: string } } }>;
      const answer = await Promise.race([call, new Promise<"still waiting">((later) => setTimeout(() => later("still waiting"), 1_000))]);
      expect(answer, "the act still waited for the look to end after it was taken back").not.toBe("still waiting");
      const told = answer as Exclude<typeof answer, "still waiting">;
      expect(told.status, JSON.stringify(told)).toBe("refused");
      expect(told.error?.message).toBe("Your access changed while this waited. Nothing was sent.");
      expect(told.error?.details?.kind).toBe("access-changed");
      expect(looks).toBe(0);
      expect(sent).toEqual([]);
    } finally {
      letGo();
      done();
      await revokeAll();
    }
  });

  /*
   * Only the person's stop is a stop (W5-709): the agent leaving, or its
   * caller going away, ends the wait too, and was answered "Agents were
   * stopped by a person while this waited…".
   */
  it("ends SESSION_CLOSED in words of its own, sending nothing, when the agent leaves during the wait: nobody stopped it (W5-709)", async () => {
    await revokeAll();
    const done = await watching();
    try {
      await everything();
      const agent = agentClient();
      const session = await connected(agent);
      fresh({ comesAfterPlans: 1, duringLook: once(async () => await goodbyeBroker(agent)) });
      const answer = (await callBroker(agent, "input", { session, events: [{ type: "click", at: UNDER }] })) as Answer;
      expect(answer.error?.code, JSON.stringify(answer)).toBe("SESSION_CLOSED");
      expect(answer.error?.message).toBe("The agent left while this waited for a notification to go. Nothing was sent.");
      expect(looks).toBe(1);
      expect(sent).toEqual([]);
    } finally {
      done();
      await revokeAll();
    }
  });

  it("records SESSION_CLOSED, not a stop or an unknown outcome, when the caller goes away during the wait, and sends nothing (W5-709)", async () => {
    await revokeAll();
    const done = await watching();
    try {
      await everything();
      const agent = agentClient();
      const session = await connected(agent);
      const { connection } = await helloBroker(agent);
      const going: { call?: ClientRequest } = {};
      type Logged = { kind: string; outcome?: string; operation?: { session?: string; ended?: string; waited?: string; nothingSent?: boolean; events?: Array<{ outcome?: string }> } };
      let logged: Logged | undefined;
      // The caller goes away during the look, and the look lasts until the log says what ended the wait: only the caller's going can end it.
      fresh({
        comesAfterPlans: 1,
        duringLook: once(async () => {
          going.call?.destroy();
          for (let tries = 0; tries < 100 && logged === undefined; tries += 1) {
            logged = ((await accessBroker(me(), "GET", "/access/log")).body as { entries: Logged[] }).entries.find((one) => one.kind === "input" && one.operation?.session === session);
            if (logged === undefined) await new Promise((later) => setTimeout(later, 20));
          }
        }),
      });
      going.call = callThatGoes(agent, connection, "input", { session, events: [{ type: "click", at: UNDER }] });
      for (let tries = 0; tries < 200 && logged === undefined; tries += 1) await new Promise((later) => setTimeout(later, 20));
      expect(logged?.outcome, JSON.stringify(logged)).toBe("failed SESSION_CLOSED");
      // Which of the three ended it, and that nothing was sent: the answer's words, kept (W5-960).
      expect(logged?.operation).toMatchObject({ ended: "caller-gone", waited: "notification", nothingSent: true, events: [{ outcome: "not-run" }] });
      expect(sent).toEqual([]);
    } finally {
      done();
      await revokeAll();
    }
  });
});
