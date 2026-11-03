/**
 * A grant on a screen holds that screen by any of its names (W5-174;
 * computer-control design §5.2, §10.1; CA-D07).
 *
 * In the macOS guest (p2b+1, p2b+2) a grant of `screen.view` on
 * `display:primary` did not hold `yam surface connect --display 1`, though 1
 * is the main display's CGDirectDisplayID and names the same screen: the
 * broker decided on the name as the call spelt it (`displayIdOf` maps only
 * `primary`), an unattended grant compared its display raw (`grantLive`), and
 * the session was keyed apart (`targetIdFor`). The design names the broker's
 * own display `display:primary` however a call named it; only the display
 * adapter knows which id is the primary, so the broker asks it
 * (`nameDisplay`), and a grant, a check and a session target agree on one
 * screen. A second screen's id is not the primary, and an unknown one is no
 * screen at all (W5-176).
 *
 * The display here is a fake surface with a Mac's names: the main display is
 * "primary" and 1, a second display is 2, and nothing else is listed. One
 * window server holds both, so every session opens "primary".
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { holdView } from "./fixtures/hold-view.js";
import type { Grant } from "@svatah/yam-contract";
import type { AgentSurface, DisplayGuardSet, DisplayNamed } from "@svatah/yam-surface";
import {
  accessBroker,
  callBroker,
  createAdapterFactory,
  generateToken,
  openAccessEvents,
  readPolicy,
  startBroker,
  type ProcessFacts,
  type ProcessTable,
  type RunningBroker,
} from "../src/index.js";
import { writePolicy } from "../src/policy.js";

/** Every display a session was opened on, every name the adapter was asked, and every screenshot's guard. */
const opened: string[] = [];
const asked: string[] = [];
const shots: DisplayGuardSet[] = [];

/** A Mac's display adapter, as `nameDisplay` answers (adapter-display surface.ts): the main display by "primary" and by 1. */
const MAC_NAMES = ["primary", "1"];
async function macNamed(name: string): Promise<DisplayNamed> {
  asked.push(name);
  if (name.trim().toLowerCase() === "primary" || name === "1") return { display: "primary", names: MAC_NAMES, session: "primary" };
  if (name === "2") return { display: "2", names: ["2"], session: "primary" };
  return { none: `There is no display called ${name} here.` };
}

function displaySurface(): AgentSurface {
  let display = "primary";
  return {
    kind: "display",
    capabilities: () => ({}),
    open: async () => undefined,
    openDisplay: async (options: { id: string }) => {
      display = options.id;
      opened.push(options.id);
    },
    displayName: () => display,
    displayNames: () => (display === "primary" ? MAC_NAMES : [display]),
    close: async () => undefined,
    snapshot: async () => ({ ref: "s0", nodes: [], text: "", tokensEstimate: 0, hash: "h" }),
    displaySnapshot: async () => ({ ref: "s0", nodes: [], text: "display", tokensEstimate: 1, hash: "h" }),
    act: async () => undefined,
    read: async () => undefined,
    check: async () => undefined,
    describe: async () => undefined,
    screenshot: async () => undefined,
    screenshotFrame: async (_path: string, _request: unknown, options: { guard?: DisplayGuardSet }) => {
      if (options.guard !== undefined) shots.push(options.guard);
      return { id: "f_1", display, origin: { x: 0, y: 0 }, scale: 1, width: 1280, height: 800, takenAt: new Date().toISOString(), masked: [] };
    },
  } as unknown as AgentSurface;
}

function proc(pid: number, parent: number, extra: Partial<ProcessFacts> = {}): ProcessFacts {
  return {
    pid,
    parent,
    start: `t${pid}`,
    executable: "/usr/bin/node",
    command: ["node"],
    session: 10,
    group: pid,
    terminal: 34816,
    foreground: pid,
    stdinTerminal: true,
    stdoutTerminal: true,
    ...extra,
  };
}

/** The person's terminal (30), and an agent's server (100) under a host of its own (90). */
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
let clock = Date.parse("2026-11-03T01:00:00Z");

beforeAll(async () => {
  state = mkdtempSync(join(tmpdir(), "yam-display-names-"));
  token = generateToken();
  broker = await startBroker({
    token,
    stateDir: state,
    processTable: table,
    now: () => clock,
    askWaitMs: 300,
    platform: "darwin",
    registeredAdapters: ["display"],
    nameDisplay: async (name) => await macNamed(name),
    factory: createAdapterFactory(async () => displaySurface(), () => ["display"]),
  });
});
afterAll(async () => {
  await broker.close();
  rmSync(state, { recursive: true, force: true });
});

let n = 0;
const agent = () => ({ url: broker.url, token, instance: `agent-${(n += 1)}`, hello: { kind: "agent" as const, transport: "stdio" as const, client: { name: "an agent" }, pid: 100 } });
let person: ReturnType<typeof me> | undefined;
function me() {
  return (person ??= { url: broker.url, token, instance: "person", hello: { kind: "person" as const, channel: "terminal" as const, transport: "cli" as const, pid: 30 } });
}

type Answer = { status: string; sessionId?: string; result?: Record<string, unknown>; error?: { code: string; message: string; details?: { accessRequest?: { id: string } } } };

const grant = async (body: Record<string, unknown>): Promise<void> => {
  const answer = await accessBroker(me(), "POST", "/access/grants", { until: "1h", agent: "*", permission: "screen.view", ...body });
  expect(answer.status, JSON.stringify(answer.body)).toBe(200);
};
const revokeAll = async (): Promise<void> => {
  const listed = (await accessBroker(me(), "GET", "/access/grants")).body as { grants: Array<{ id: string; origin: string }> };
  for (const one of listed.grants.filter((g) => g.origin === "policy")) await accessBroker(me(), "DELETE", `/access/grants/${one.id}`);
};
const requests = async (): Promise<Array<{ id: string; status?: string }>> =>
  ((await accessBroker(me(), "GET", "/access/requests")).body as { requests: Array<{ id: string; status?: string }> }).requests;
/** A person view, live while the test needs one: attended grants count only then (D6). */
const watching = async (): Promise<() => void> => {
  const stop = new AbortController();
  const response = await openAccessEvents(me(), stop.signal, "watch");
  expect(response.status).toBe(200);
  holdView(response);
  return () => stop.abort();
};
/** Each case on a clean slate: no grants, no requests left waiting from the last (W3B-60's limit is per ten minutes). */
const fresh = async (): Promise<void> => {
  await revokeAll();
  clock += 11 * 60_000;
  opened.length = 0;
  asked.length = 0;
  shots.length = 0;
};
const connect = async (display: string): Promise<Answer> => (await callBroker(agent(), "connect", { display })) as Answer;
const targetOf = async (session: string | undefined): Promise<string | undefined> => {
  const listed = (await callBroker(me(), "sessions", {})) as { result?: { sessions: Array<{ sessionId: string; targetId?: string }> } };
  return listed.result?.sessions.find((one) => one.sessionId === session)?.targetId;
};

describe("a grant on a screen holds it by any of its names (W5-174)", () => {
  it("a grant on display:primary holds --display 1, the primary's own id, as one screen on one target", async () => {
    await fresh();
    await grant({ scope: ["display:primary"] });
    const done = await watching();
    try {
      const byId = await connect("1");
      expect(byId.status, JSON.stringify(byId)).toBe("succeeded");
      const byName = await connect("primary");
      expect(byName.status, JSON.stringify(byName)).toBe("succeeded");
      // One screen: both open the window server's own display, and are held as one target.
      expect(opened).toEqual(["primary", "primary"]);
      expect(await targetOf(byId.sessionId)).toBe("display:primary");
      expect(await targetOf(byName.sessionId)).toBe("display:primary");
      // The adapter was asked, not guessed at.
      expect(asked).toEqual(["1", "primary"]);
      expect(await requests()).toEqual([]);
    } finally {
      done();
    }
  });

  it("a grant on display:1 holds --display primary, and that session's screenshot, unmasked as a whole display is", async () => {
    await fresh();
    await grant({ scope: ["display:1"] });
    const done = await watching();
    try {
      const one = agent();
      const opened1 = (await callBroker(one, "connect", { display: "primary" })) as Answer;
      expect(opened1.status, JSON.stringify(opened1)).toBe("succeeded");
      // c17-2: the session's screenshot is the same screen's, held by the same grant, and shows the whole display.
      const shot = (await callBroker(one, "screenshot", { session: opened1.sessionId })) as Answer;
      expect(shot.status, JSON.stringify(shot)).toBe("succeeded");
      expect(shots.at(-1)?.view).toEqual({ all: true });
      expect(await requests()).toEqual([]);
    } finally {
      done();
    }
  });

  it("a grant on display:primary does not hold a second screen, nor does the second screen's hold the primary", async () => {
    await fresh();
    await grant({ scope: ["display:primary"] });
    const done = await watching();
    try {
      const second = await connect("2");
      expect(second.status, JSON.stringify(second)).not.toBe("succeeded");
      expect(second.error?.message ?? "").toContain("the screen named 2");
      expect(opened).toEqual([]);
      await revokeAll();
      clock += 11 * 60_000;
      await grant({ scope: ["display:2"] });
      for (const name of ["primary", "1"]) {
        const primary = await connect(name);
        expect(primary.status, `${name}: ${JSON.stringify(primary)}`).not.toBe("succeeded");
        expect(primary.error?.message ?? "").toContain("see everything on your screen");
      }
      expect(opened).toEqual([]);
    } finally {
      done();
    }
  });

  it("a denial of display:1 refuses the primary however it is named, whatever allows it", async () => {
    await fresh();
    await grant({ scope: ["*"] });
    // A denial as the person keeps it in their policy: of the main display, by its own id.
    const denial: Grant = {
      id: "g_deny_display_1",
      principal: "agent:*",
      permission: "screen.view",
      scope: ["display:1"],
      effect: "deny",
      lifetime: { kind: "always" },
      attendance: "attended",
      origin: "policy",
      createdBy: "a person",
      createdAt: "2026-11-03T00:00:00.000Z",
    };
    writePolicy(state, [...readPolicy(state).grants, denial]);
    const done = await watching();
    try {
      for (const name of ["primary", "1"]) {
        const refused = await connect(name);
        expect(refused.status, `${name}: ${JSON.stringify(refused)}`).toBe("refused");
      }
      expect(opened).toEqual([]);
    } finally {
      done();
    }
  });

  it("an unattended grant on display 1 covers the primary with no one watching, and not a second screen", async () => {
    await fresh();
    await grant({ scope: ["display:primary"], unattended: { display: "1", until: "1h" } });
    const held = await connect("primary");
    expect(held.status, JSON.stringify(held)).toBe("succeeded");
    const second = await connect("2");
    expect(second.status, JSON.stringify(second)).toBe("refused");
    expect(opened).toEqual(["primary"]);
  });
});

describe("a connect to a screen the display adapter does not list is refused before a person is asked (W5-176)", () => {
  it("--display 999999 is refused in a click's own words, with no request and nothing opened", async () => {
    await fresh();
    const done = await watching();
    try {
      const refused = await connect("999999");
      expect(refused.status, JSON.stringify(refused)).toBe("refused");
      expect(refused.error?.code).toBe("INVALID_ARGUMENT");
      expect(refused.error?.message ?? "").toContain("There is no display called 999999 here.");
      // Not a question for a person: no request was raised, and none is waiting.
      expect(refused.error?.details?.accessRequest).toBeUndefined();
      expect(refused.error?.message ?? "").not.toContain("see everything");
      expect(await requests()).toEqual([]);
      expect(asked).toEqual(["999999"]);
      expect(opened).toEqual([]);
    } finally {
      done();
    }
  });

  it("a grant on every screen does not open one that is not there", async () => {
    await fresh();
    await grant({ scope: ["*"] });
    const done = await watching();
    try {
      const refused = await connect("999999");
      expect(refused.status, JSON.stringify(refused)).toBe("refused");
      expect(refused.error?.message ?? "").toContain("There is no display called 999999 here.");
      expect(opened).toEqual([]);
      // The screens that are there still open under it.
      const second = await connect("2");
      expect(second.status, JSON.stringify(second)).toBe("succeeded");
      expect(opened).toEqual(["primary"]);
    } finally {
      done();
    }
  });
});
