/**
 * Sessions belong to whoever opened them; holds are kept per target; and
 * everything expires (PA-15, PA-17, computer-control design §3.5; CA-F05).
 *
 * A broker as it ships, over a process tree written down here so two agents,
 * a person and an unattributed client can each be introduced from this one
 * test process, and over a clock the test moves. Every refusal is checked by
 * what reached the adapter, not only by what the refusal said.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentSurface } from "@svatah/yam-surface";
import {
  CONNECTION_HEADER,
  accessBroker,
  callBroker,
  createAdapterFactory,
  generateToken,
  goodbyeBroker,
  helloBroker,
  openAccessEvents,
  startBroker,
  writePolicy,
  type ProcessFacts,
  type ProcessTable,
  type RunningBroker,
} from "../src/index.js";
import { confirmAgent } from "./fixtures/confirm.js";
import { holdView } from "./fixtures/hold-view.js";
import { macApplication } from "@svatah/yam-contract";
import { scopeCovers } from "../src/decide.js";
import { pairAgent } from "../src/policy.js";

/**
 * The desktop adapter this host's broker accepts. The fake surface stands in
 * for it, but the broker still refuses an adapter another platform owns, so a
 * case written with `ax` alone never ran on Linux or Windows.
 */
const DESKTOP = process.platform === "darwin" ? "ax" : process.platform === "win32" ? "uia" : "atspi";

/** What reached the adapter: every action, by session. */
const acted: Array<{ session: string; action: string }> = [];
let opening = 0;

function fakeSurface(): AgentSurface {
  const mine = `surface-${(opening += 1)}`;
  let name: unknown;
  return {
    kind: "web",
    capabilities: () => ({}),
    open: async (init: Record<string, unknown>) => {
      name = init["processName"];
    },
    // What an application called "Electron" turns out to be, once looked up: Yam's own process (500).
    targetProcesses: async () => (name === "Electron" ? [500] : []),
    close: async () => undefined,
    snapshot: async () => ({ tree: "", hash: "h", nodes: [] }),
    act: async (action: string) => {
      acted.push({ session: mine, action });
      return { ok: true };
    },
    read: async () => "https://example.com/",
    check: async () => ({ ok: true }),
    describe: async () => ({ role: "button", name: "Go" }),
    screenshot: async () => undefined,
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

/** The person's terminal (30), two agents' servers (100, 200, 300), a script on a pipe (40), and Yam (500). */
const TREE = [
  proc(1, 0, { session: 1, terminal: 0 }),
  proc(10, 1, { executable: "/bin/bash" }),
  proc(30, 10, { group: 30, foreground: 30 }),
  proc(40, 10, { stdinTerminal: false, stdoutTerminal: false }),
  proc(100, 10, { terminal: 0, stdinTerminal: false, stdoutTerminal: false }),
  proc(200, 10, { terminal: 0, stdinTerminal: false, stdoutTerminal: false }),
  proc(300, 10, { terminal: 0, stdinTerminal: false, stdoutTerminal: false }),
  proc(500, 1, { session: 500, terminal: 0, stdinTerminal: false, stdoutTerminal: false, executable: "/Applications/Yam.app/Contents/MacOS/Yam" }),
  // Yam Test as a Mac without the developer tools' python3 reads it: no executable, its command split at spaces (W4-17).
  proc(600, 1, { session: 600, terminal: 0, stdinTerminal: false, stdoutTerminal: false, executable: "", command: ["/Applications/Yam", "Test.app/Contents/MacOS/Yam", "Test"] }),
];
const byPid = new Map(TREE.map((one) => [one.pid, one]));
const table: ProcessTable = {
  verifies: true,
  read: async (pid) => byPid.get(pid),
  ownsConnection: async (pid) => byPid.has(pid),
  // Yam's process serves a debugging port, 9333; Yam Test, read without python3, 9444.
  listenerOf: async (port) => (port === 9333 ? 500 : port === 9444 ? 600 : undefined),
  executableOf: async (pid) => (pid === 600 ? "/Applications/Yam Test.app/Contents/MacOS/Yam Test" : undefined),
};

let clock = 1_000_000;
let broker: RunningBroker;
let token: string;
let state: string;
const LIMITS = { sessionIdleMs: 60_000, sessionMaxMs: 600_000, holdMaxMs: 120_000 };

beforeAll(async () => {
  state = mkdtempSync(join(tmpdir(), "yam-ownership-"));
  token = generateToken();
  broker = await startBroker({
    token,
    stateDir: state,
    processTable: table,
    limits: LIMITS,
    now: () => clock,
    registeredAdapters: ["playwright", DESKTOP],
    factory: createAdapterFactory(async () => fakeSurface(), () => ["playwright", DESKTOP]),
  });
});
afterAll(async () => {
  await broker.close();
  rmSync(state, { recursive: true, force: true });
});


/** An agent whose configuration a person has confirmed (D10), so what its flags allow is allowed: this file tests something else. */
const ready = async <A extends Parameters<typeof confirmAgent>[0]>(address: A): Promise<A> => {
  await confirmAgent(address, state);
  return address;
};

let n = 0;
const agent = (pid: number, name: string) => ({
  url: broker.url,
  token,
  instance: `agent-${name}-${(n += 1)}`,
  // Its server's flags let it drive any application but Yam (design §5.3).
  hello: { kind: "agent" as const, transport: "http" as const, client: { name }, pid, launch: { allowApps: ["*"] } },
});
const person = () => ({ url: broker.url, token, instance: `person-${(n += 1)}`, hello: { kind: "person" as const, channel: "terminal" as const, transport: "cli" as const, pid: 30 } });
const unattributed = () => ({ url: broker.url, token, instance: `script-${(n += 1)}`, hello: { kind: "unattributed" as const, transport: "cli" as const, pid: 40 } });

type Answer = {
  status: string;
  error?: { code: string; message: string; next?: { kind: string; sentence?: string }; details?: { permissions?: string[] } };
  result?: { sessionId?: string; sessions?: Array<{ sessionId: string }>; holder?: string; heldByYou?: boolean };
};
const op = async (address: Parameters<typeof callBroker>[0], operation: Parameters<typeof callBroker>[1], args: Record<string, unknown>): Promise<Answer> =>
  (await callBroker(address, operation, args)) as Answer;

async function share(session: string, agentId: string, as = person()): Promise<Response> {
  const { connection } = await helloBroker(as);
  return await fetch(`${broker.url}/access/shares`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", [CONNECTION_HEADER]: connection },
    body: JSON.stringify({ session, agent: agentId }),
  });
}

const idOf = async (address: Parameters<typeof helloBroker>[0]): Promise<string> =>
  ((await helloBroker(address)).principal as { id: string }).id;

describe("sessions belong to whoever opened them (PA-15)", () => {
  /*
   * PA-15's acceptance. Shown failing without the rule: with `sessionUse`'s
   * call removed from the broker, the second agent's act reaches the adapter
   * and its list shows the first agent's session.
   */
  it("refuses a second agent acting on, reading or capturing the first's session, until a person shares it", async () => {
    const first = await ready(agent(100, "first"));
    const second = await ready(agent(200, "second"));
    const opened = await op(first, "connect", { url: "https://example.com/" });
    expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
    const session = opened.result!.sessionId!;
    const surface = `surface-${opening}`;
    // Opening a page navigates it; only what came after counts.
    acted.length = 0;

    for (const [operation, args] of [
      ["act", { session, action: "navigate", args: { url: "https://example.com/next" } }],
      ["snapshot", { session }],
      ["read", { session, what: "url" }],
      ["screenshot", { session }],
      ["close", { session }],
    ] as const) {
      const answer = await op(second, operation, args);
      expect(answer.status, `${operation}: ${JSON.stringify(answer)}`).toBe("refused");
      expect(answer.error?.code).toBe("PERMISSION_REQUIRED");
      expect(answer.error?.details?.permissions).toEqual(["session.observe"]);
      expect(answer.error?.next?.sentence).toContain(`yam access share --session ${session} --agent ${await idOf(second)}`);
    }
    // What reached the adapter: nothing from the second agent, and the session is still there.
    expect(acted.filter((one) => one.session === surface)).toEqual([]);
    expect(broker.sessions.get(session)).toBeDefined();
    // Its list does not show the session either; the first agent's does.
    expect((await op(second, "sessions", {})).result?.sessions?.map((one) => one.sessionId)).not.toContain(session);
    expect((await op(first, "sessions", {})).result?.sessions?.map((one) => one.sessionId)).toContain(session);

    // An agent cannot share it with itself; a person can.
    expect((await share(session, await idOf(second), unattributed())).status).toBe(403);
    expect((await share(session, await idOf(second))).status).toBe(200);
    expect((await op(second, "act", { session, action: "navigate", args: { url: "https://example.com/next" } })).status).toBe("succeeded");
    expect((await op(second, "snapshot", { session })).status).toBe("succeeded");
    expect(acted.filter((one) => one.session === surface)).toEqual([{ session: surface, action: "navigate" }]);
    // A third agent it was not shared with is still refused.
    expect((await op(agent(300, "third"), "act", { session, action: "navigate", args: { url: "https://example.com/next" } })).status).toBe("refused");
    await op(first, "close", { session });
  });

  /*
   * W1B-18 (owner, 2026-10-10: revoking a share is added). A share ended only
   * with its session; now a person lists and revokes one, the agent's next
   * call on the session is refused and what it held there is released.
   */
  it("lets a person list and revoke a share, and the agent is refused from then on (W1B-18)", async () => {
    const first = await ready(agent(100, "sharer"));
    const second = await ready(agent(200, "sharee"));
    const session = (await op(first, "connect", { url: "https://example.com/" })).result!.sessionId!;
    const surface = `surface-${opening}`;
    const sharee = await idOf(second);
    expect((await share(session, sharee)).status).toBe(200);
    expect((await op(second, "control", { session, action: "take" })).status).toBe("succeeded");

    const asPerson = async (method: string, query = ""): Promise<Response> => {
      const { connection } = await helloBroker(person());
      return await fetch(`${broker.url}/access/shares${query}`, {
        method,
        headers: { authorization: `Bearer ${token}`, [CONNECTION_HEADER]: connection },
      });
    };
    const listed = (await (await asPerson("GET")).json()) as { shares: Array<{ session: string; agent: string }> };
    expect(listed.shares).toContainEqual(expect.objectContaining({ session, agent: sharee }));

    // Nobody but a person revokes it: not the agent, not a script.
    for (const who of [second, unattributed()]) {
      const { connection } = await helloBroker(who);
      const refused = await fetch(`${broker.url}/access/shares/${session}/${sharee}`, {
        method: "DELETE",
        headers: { authorization: `Bearer ${token}`, [CONNECTION_HEADER]: connection },
      });
      expect(refused.status).toBe(403);
    }
    const revoked = await asPerson("DELETE", `/${session}/${sharee}`);
    expect(revoked.status, await revoked.clone().text()).toBe(200);

    acted.length = 0;
    const after = await op(second, "act", { session, action: "navigate", args: { url: "https://example.com/next" } });
    expect(after.status, JSON.stringify(after)).toBe("refused");
    expect(acted.filter((one) => one.session === surface), "the agent's act reached the adapter").toEqual([]);
    // What it held there is the owner's to take again.
    expect((await op(person(), "control", { session, action: "status" })).result?.holder).toBeUndefined();
    expect(((await (await asPerson("GET")).json()) as { shares: unknown[] }).shares).not.toContainEqual(expect.objectContaining({ session, agent: sharee }));
    // Revoking what is not shared says so.
    expect((await asPerson("DELETE", `/${session}/${sharee}`)).status).toBe(404);
    await op(first, "close", { session });
  });

  /*
   * W1B-17 (owner, 2026-10-10): a person names Yam for a script with a
   * time-boxed grant to `unattributed`, which the self-test suite asks for and
   * reports `blocked` without. A script is unattributed, and Yam is excluded
   * for every non-person (design §10.2), so the suite's command-line pass was
   * refused at its first step with nothing that could name Yam for it.
   */
  it("lets a person name Yam for scripts for a while, which a script can see, and not past it (W1B-17)", async () => {
    const access = async (as: Parameters<typeof helloBroker>[0], method: string, path: string, body?: unknown): Promise<{ status: number; body: Record<string, unknown> }> => {
      const { connection } = await helloBroker(as);
      const answer = await fetch(`${broker.url}${path}`, {
        method,
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json", [CONNECTION_HEADER]: connection },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      return { status: answer.status, body: (await answer.json()) as Record<string, unknown> };
    };
    const drive = { adapter: DESKTOP, app: "Yam" };
    const before = await op(unattributed(), "connect", drive);
    expect(before.status, JSON.stringify(before)).toBe("refused");
    expect(before.error?.message).toContain("An agent may not drive Yam itself");

    const granted = await access(person(), "POST", "/access/grants", { permission: "app.drive", scope: ["Yam"], agent: "unattributed", until: "15m" });
    expect(granted.status, JSON.stringify(granted.body)).toBe(200);
    // A script can see that it was named, which is what the suite asks before its pass.
    const seen = (await access(unattributed(), "GET", "/access")).body["grants"] as Array<{ permission: string; scope: string[]; principal: string }>;
    expect(seen).toContainEqual(expect.objectContaining({ permission: "app.drive", scope: ["Yam"], principal: "unattributed" }));
    // Nobody else's grants: not an agent's.
    expect(seen.every((one) => one.principal === "unattributed")).toBe(true);

    const during = await op(unattributed(), "connect", drive);
    expect(during.status, JSON.stringify(during)).toBe("succeeded");
    await op(person(), "close", { session: during.result!.sessionId! });

    // Time-boxed: past it, the script is refused again.
    clock += 16 * 60_000;
    expect((await op(unattributed(), "connect", drive)).status).toBe("refused");
    // A wildcard never names Yam (design §10.2), for a script either.
    await access(person(), "POST", "/access/grants", { permission: "app.drive", scope: ["*"], agent: "unattributed", until: "15m" });
    expect((await op(unattributed(), "connect", drive)).status).toBe("refused");
  });

  /*
   * W2-35 (the owner's answer of 2026-10-11): a grant that names Yam lasts an
   * hour at most, unless it is to a paired agent. W1B-17's time box refused
   * only *always*, so `--until 3650d` named Yam for every script for ten years.
   */
  it("names Yam for an hour at most, unless to a paired agent (W2-35)", async () => {
    const grant = async (body: Record<string, unknown>): Promise<{ status: number; body: Record<string, unknown> }> => {
      const { connection } = await helloBroker(person());
      const answer = await fetch(`${broker.url}/access/grants`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json", [CONNECTION_HEADER]: connection },
        body: JSON.stringify(body),
      });
      return { status: answer.status, body: (await answer.json()) as Record<string, unknown> };
    };
    const tenYears = await grant({ permission: "app.drive", scope: ["Yam"], agent: "unattributed", until: "3650d" });
    expect(tenYears.status, JSON.stringify(tenYears.body)).toBe(400);
    expect(JSON.stringify(tenYears.body)).toContain("an hour");
    expect((await grant({ permission: "screen.view", scope: ["Yam"], agent: "unattributed", until: "2h" })).status).toBe(400);
    // An hour is allowed, and anything that does not name Yam is as it was.
    const hour = await grant({ permission: "app.drive", scope: ["Yam"], agent: "unattributed", until: "1h" });
    expect(hour.status).toBe(200);
    const other = await grant({ permission: "app.drive", scope: ["TextEdit"], agent: "unattributed", until: "3650d" });
    expect(other.status).toBe(200);
    // Taken back, so the cases after this one start with nobody named for Yam.
    const { connection } = await helloBroker(person());
    for (const made of [hour, other, tenYears]) {
      const id = (made.body["grant"] as { id?: string } | undefined)?.id;
      if (id !== undefined) await fetch(`${broker.url}/access/grants/${id}`, { method: "DELETE", headers: { authorization: `Bearer ${token}`, [CONNECTION_HEADER]: connection } });
    }
  });

  /*
   * W2U-71, from the wave 2U verification. The owner's answer behind W2-35
   * (2026-10-11): "No grant naming Yam lasts longer than an hour, unless it is
   * to a paired agent." Allowing a request makes a grant, and only
   * `POST /access/grants` was held to the hour: allowing a request for
   * `app.drive ["Yam"]`, or for Yam's debugging address, with `--until
   * 3650d` made a grant until 2036. Until the agent disconnects is left as
   * it was: whether that must end within the hour too is the owner's to say.
   */
  it("holds an approval of a request that names Yam to the hour, unless the asker is paired (W2U-71)", async () => {
    // A minute of the test's clock of its own, for the ten new requests a minute (§7.4).
    clock += 61_000;
    const drivers = async (): Promise<unknown> => ((await accessBroker(person(), "GET", "/access")).body as { yamDrivers?: unknown }).yamDrivers;
    const ask = async (who: Parameters<typeof accessBroker>[0], one: { permission: string; scope: string[] }): Promise<string> => {
      const asked = await accessBroker(who, "POST", "/access/requests", { asks: [one], reason: "test Yam" });
      expect(asked.status, JSON.stringify(asked.body)).toBe(200);
      return (asked.body as { request: { id: string } }).request.id;
    };
    const approve = async (id: string, until: string): Promise<{ status: number; body: Record<string, unknown> }> =>
      (await accessBroker(person(), "POST", `/access/requests/${id}/approve`, { until })) as { status: number; body: Record<string, unknown> };
    const revoke = async (made: { body: Record<string, unknown> }): Promise<void> => {
      for (const grant of (made.body["grants"] as Array<{ id: string }> | undefined) ?? []) {
        expect((await accessBroker(person(), "DELETE", `/access/grants/${grant.id}`)).status).toBe(200);
      }
    };

    // An agent that is not paired: past the hour, or always, is refused, whatever names Yam — and nothing is allowed.
    const unpaired = await ready(agent(300, "asks-for-yam"));
    const byName = await ask(unpaired, { permission: "app.drive", scope: ["Yam"] });
    for (const until of ["3650d", "2h", "61m", "always"]) {
      const refused = await approve(byName, until);
      expect(refused.status, `${until}: ${JSON.stringify(refused.body)}`).toBe(400);
      expect(JSON.stringify(refused.body), until).toContain("A grant that names Yam lasts an hour at most, unless it is to a paired agent.");
    }
    expect(await drivers(), "a refused approval allowed something").toEqual([]);
    // An hour is allowed, and so is until it disconnects (an owner question, left as it was).
    const hour = await approve(byName, "1h");
    expect(hour.status, JSON.stringify(hour.body)).toBe(200);
    await revoke(hour);
    const byPort = await ask(unpaired, { permission: "web.attach", scope: ["http://127.0.0.1:9333"] });
    expect((await approve(byPort, "3650d")).status, "Yam's debugging address names Yam (W2U-26)").toBe(400);
    const untilGone = await approve(byPort, "disconnect");
    expect(untilGone.status, JSON.stringify(untilGone.body)).toBe(200);
    await revoke(untilGone);

    // A paired agent may be allowed Yam for longer, and always (D7).
    const made = (await accessBroker(person(), "POST", "/access/agents", { name: "tests Yam for a long time" })).body as { agent: { id: string }; credential: string };
    const paired = { ...agent(300, "whatever it calls itself"), hello: { ...agent(300, "x").hello, client: { name: "whatever it calls itself" }, credential: made.credential } };
    const long = await approve(await ask(paired, { permission: "app.drive", scope: ["Yam"] }), "3650d");
    expect(long.status, JSON.stringify(long.body)).toBe(200);
    await revoke(long);
    const always = await approve(await ask(paired, { permission: "app.drive", scope: ["Yam"] }), "always");
    expect(always.status, JSON.stringify(always.body)).toBe(200);
    await revoke(always);
    expect((await accessBroker(person(), "DELETE", `/access/agents/${made.agent.id}`)).status).toBe(200);

    // What does not name Yam is as it was.
    const elsewhere = await approve(await ask(agent(300, "asks-for-textedit"), { permission: "app.drive", scope: ["TextEdit"] }), "3650d");
    expect(elsewhere.status, JSON.stringify(elsewhere.body)).toBe(200);
    await revoke(elsewhere);
    expect(await drivers()).toEqual([]);
    await goodbyeBroker(unpaired);
    await goodbyeBroker(paired);
  });

  /*
   * W2-11, from the wave 2 verification's attack on Access (2026-10-10). The
   * app's own answers are inert while an agent may drive Yam (design §10.2),
   * and who may was counted from grants of `app.drive` alone. The approval an
   * agent asks for by default, *Use application*, is `screen.view`,
   * `input.pointer` and `input.keyboard` (D7): a grant of any of them naming
   * Yam left Approve live in front of an agent that could click it.
   */
  it("makes the app's answers inert while a grant names Yam for anything that sees or drives it (W2-11)", async () => {
    const drivers = async (): Promise<unknown> => ((await accessBroker(person(), "GET", "/access")).body as { yamDrivers?: unknown }).yamDrivers;
    expect(await drivers()).toEqual([]);
    // The clipboard and the system's shortcuts are the computer's, granted for `*` or a display: naming Yam for one is refused (W4-100).
    for (const permission of ["input.system", "clipboard.read", "clipboard.write"]) {
      expect((await accessBroker(person(), "POST", "/access/grants", { permission, scope: ["Yam"], agent: "*", until: "15m" })).status, permission).toBe(400);
      expect(await drivers(), permission).toEqual([]);
    }
    for (const permission of ["app.drive", "screen.view", "input.pointer", "input.keyboard", "window.manage"]) {
      const granted = await accessBroker(person(), "POST", "/access/grants", { permission, scope: ["Yam"], agent: "*", until: "15m" });
      expect(granted.status, JSON.stringify(granted.body)).toBe(200);
      expect(await drivers(), permission).toEqual(["every agent"]);
      expect((await accessBroker(person(), "DELETE", `/access/grants/${(granted.body as { grant: { id: string } }).grant.id}`)).status).toBe(200);
      expect(await drivers(), `${permission}, revoked`).toEqual([]);
    }
    // A wildcard never names Yam (design §10.2), here either.
    const wildcard = await accessBroker(person(), "POST", "/access/grants", { permission: "input.keyboard", scope: ["*"], agent: "*", until: "15m" });
    expect(await drivers()).toEqual([]);
    await accessBroker(person(), "DELETE", `/access/grants/${(wildcard.body as { grant: { id: string } }).grant.id}`);

    // The way it comes about: an agent asks to use Yam, and a person allows the bundle until it disconnects.
    const asker = await ready(agent(300, "uses-yam"));
    const asked = await accessBroker(asker, "POST", "/access/requests", { asks: [{ permission: "input.keyboard", scope: ["Yam"] }], reason: "test Yam" });
    const request = (asked.body as { request: { id: string } }).request.id;
    expect((await accessBroker(person(), "POST", `/access/requests/${request}/approve`, { until: "disconnect" })).status).toBe(200);
    expect(await drivers()).toEqual(["uses-yam (MCP)"]);
    await goodbyeBroker(asker);
    expect(await drivers()).toEqual([]);
  });

  /*
   * W2-12, from the same attack ("Gap B"). The broker asks whether a session
   * drives Yam when an agent opens one, and an agent uses a session a person
   * shared with it as its own (PA-15), with no question asked again: a session
   * on Yam that a person shared let the agent drive Yam while the app's
   * answers stayed live. Sharing it is naming Yam for that agent, so it counts
   * while the share lasts — whatever name the session was opened by.
   */
  it("makes the app's answers inert while a session on Yam is shared with an agent (W2-12)", async () => {
    const drivers = async (): Promise<unknown> => ((await accessBroker(person(), "GET", "/access")).body as { yamDrivers?: unknown }).yamDrivers;
    const sharee = await ready(agent(200, "yam-sharee"));
    const id = await idOf(sharee);
    const open = async (args: Record<string, unknown>): Promise<string> => (await op(person(), "connect", args)).result!.sessionId!;
    const unshare = async (session: string): Promise<number> => (await accessBroker(person(), "DELETE", `/access/shares/${session}/${id}`)).status;

    // A session on anything else, shared, is not Yam.
    const notes = await open({ app: "Notes", adapter: DESKTOP });
    expect((await share(notes, id)).status).toBe(200);
    expect(await drivers()).toEqual([]);

    // Yam by its name: shared, the answers are off; taken back, they are on.
    const byName = await open({ app: "Yam", adapter: DESKTOP });
    expect((await share(byName, id)).status).toBe(200);
    expect(await drivers(), "a session on Yam, by its name").toEqual(["yam-sharee (MCP)"]);
    expect(await unshare(byName)).toBe(200);
    expect(await drivers()).toEqual([]);

    // Yam by the process another name turned out to be: until the session is closed.
    const byProcess = await open({ app: "Electron", adapter: DESKTOP });
    expect((await share(byProcess, id)).status).toBe(200);
    expect(await drivers(), "a session on Yam's process").toEqual(["yam-sharee (MCP)"]);
    await op(person(), "close", { session: byProcess });
    expect(await drivers()).toEqual([]);

    // Yam's renderer, by the debugging port Yam's process serves.
    const byPort = await open({ attach: "http://127.0.0.1:9333" });
    expect((await share(byPort, id)).status).toBe(200);
    expect(await drivers(), "a browser session on Yam's debugging port").toEqual(["yam-sharee (MCP)"]);
    expect(await unshare(byPort)).toBe(200);
    expect(await drivers()).toEqual([]);

    for (const session of [notes, byName, byPort]) await op(person(), "close", { session });
  });

  it("refuses an attach to Yam's renderer where the table cannot say what Yam's process runs, by what the system maps (W4-17)", async () => {
    const refused = await op(agent(100, "attaches"), "connect", { attach: "http://127.0.0.1:9444" });
    expect(refused.status, JSON.stringify(refused)).toBe("refused");
    expect(refused.error?.details?.kind).toBe("excluded");
  });

  /*
   * W2U-26, from the wave 2U re-check of W2-11 (recheck-broker, variant
   * (a)). Yam's renderer debugging port is Yam (design §10.2): an agent is
   * refused it, as it is refused Yam by name (W1A-10). A person's
   * `web.attach` grant naming that endpoint let an agent join Yam's
   * renderer, and nothing counted it as naming Yam: `yamDrivers` stayed
   * empty, so the app's answers stayed live, and the one-hour cap on a grant
   * that names Yam (W2-35) took it until 3650d. Both asked of a grant only
   * whether its scope spelled one of Yam's names.
   */
  it("takes a grant of Yam's debugging endpoint as naming Yam: the app's answers go inert, and it lasts an hour at most (W2U-26)", async () => {
    const drivers = async (): Promise<unknown> => ((await accessBroker(person(), "GET", "/access")).body as { yamDrivers?: unknown }).yamDrivers;
    const grant = async (body: Record<string, unknown>): Promise<{ status: number; body: Record<string, unknown> }> =>
      (await accessBroker(person(), "POST", "/access/grants", body)) as { status: number; body: Record<string, unknown> };
    const revoke = async (made: { body: Record<string, unknown> }): Promise<void> => {
      const id = (made.body["grant"] as { id?: string } | undefined)?.id;
      if (id !== undefined) expect((await accessBroker(person(), "DELETE", `/access/grants/${id}`)).status).toBe(200);
    };
    expect(await drivers()).toEqual([]);

    // However the endpoint is written, while the grant stands the agent may join Yam's renderer, and Yam's answers are off.
    for (const endpoint of ["http://127.0.0.1:9333", "http://localhost:9333/json/version", "ws://127.0.0.1:9333/devtools/browser/b-1"]) {
      const made = await grant({ permission: "web.attach", scope: [endpoint], agent: "*", until: "15m" });
      expect(made.status, JSON.stringify(made.body)).toBe(200);
      expect(await drivers(), endpoint).toEqual(["every agent"]);
      if (endpoint === "http://127.0.0.1:9333") {
        const joined = await op(agent(100, "joins-yam"), "connect", { attach: endpoint });
        expect(joined.status, "the grant is what lets an agent join Yam's renderer").toBe("succeeded");
        await op(person(), "close", { session: joined.result!.sessionId! });
      }
      await revoke(made);
      expect(await drivers(), `${endpoint}, revoked`).toEqual([]);
    }

    // An hour at most, as any grant that names Yam (W2-35), unless it is to a paired agent.
    const tenYears = await grant({ permission: "web.attach", scope: ["http://127.0.0.1:9333"], agent: "*", until: "3650d" });
    expect(tenYears.status, JSON.stringify(tenYears.body)).toBe(400);
    expect(JSON.stringify(tenYears.body)).toContain("an hour");
    expect((await grant({ permission: "web.attach", scope: ["http://127.0.0.1:9333"], agent: "unattributed", until: "2h" })).status).toBe(400);
    const paired = (await accessBroker(person(), "POST", "/access/agents", { name: "tests Yam's renderer" })).body as { agent: { id: string } };
    const always = await grant({ permission: "web.attach", scope: ["http://127.0.0.1:9333"], agent: paired.agent.id, until: "always" });
    expect(always.status, JSON.stringify(always.body)).toBe(200);
    expect(await drivers(), "a paired agent named for Yam's renderer").not.toEqual([]);
    await revoke(always);
    expect((await accessBroker(person(), "DELETE", `/access/agents/${paired.agent.id}`)).status).toBe(200);

    // A debugging port Yam does not serve is any browser's: it names nothing, and is not capped.
    const elsewhere = await grant({ permission: "web.attach", scope: ["http://127.0.0.1:9222"], agent: "*", until: "3650d" });
    expect(elsewhere.status, JSON.stringify(elsewhere.body)).toBe(200);
    expect(await drivers()).toEqual([]);
    await revoke(elsewhere);
  });

  /*
   * W2U-27, from the wave 2U re-check of W2-11 and W2-12 (recheck-broker,
   * variant (b)). The inert rule counted grants that name Yam (W2-11) and
   * sessions on Yam a person shared (W2-12), never an agent's own session on
   * Yam. A person named Yam, the agent opened a session on it, and the person
   * took the grant back — or it ran out, which W2-35 has it do within the
   * hour: `yamDrivers` was empty again while the session stayed open, and the
   * agent's key press in it still reached Yam. A session open on Yam is a way
   * to drive Yam for as long as it is open, whoever's it is.
   */
  it("makes the app's answers inert while an agent's or a script's own session on Yam is open, the grant it was opened under gone (W2U-27)", async () => {
    const drivers = async (): Promise<unknown> => ((await accessBroker(person(), "GET", "/access")).body as { yamDrivers?: unknown }).yamDrivers;
    const nameYam = async (who: string): Promise<string> => {
      const granted = await accessBroker(person(), "POST", "/access/grants", { permission: "app.drive", scope: ["Yam"], agent: who, until: "15m" });
      expect(granted.status, JSON.stringify(granted.body)).toBe(200);
      return (granted.body as { grant: { id: string } }).grant.id;
    };
    const takeBack = async (grant: string): Promise<void> => {
      expect((await accessBroker(person(), "DELETE", `/access/grants/${grant}`)).status).toBe(200);
    };
    expect(await drivers()).toEqual([]);

    // An agent's session on Yam, by its name and by the process another name turned out to be.
    const opener = await ready(agent(300, "opens-yam"));
    for (const app of ["Yam", "Electron"]) {
      const grant = await nameYam("*");
      const opened = await op(opener, "connect", { app, adapter: DESKTOP });
      expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
      const session = opened.result!.sessionId!;
      await takeBack(grant);
      expect(broker.sessions.get(session), "taking the grant back leaves the session open").toBeDefined();
      expect(await drivers(), `${app}: the agent's own session on Yam`).toEqual(["opens-yam (MCP)"]);
      await op(opener, "close", { session });
      expect(await drivers(), `${app}: closed`).toEqual([]);
    }

    // A script's, named for scripts for a while (W1B-17), the same.
    const grant = await nameYam("unattributed");
    const script = unattributed();
    const opened = await op(script, "connect", { app: "Yam", adapter: DESKTOP });
    expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
    await takeBack(grant);
    expect(await drivers(), "a script's own session on Yam").toEqual([expect.stringContaining("An unnamed program · command line")]);
    await op(person(), "close", { session: opened.result!.sessionId! });
    expect(await drivers()).toEqual([]);

    // The person's own session on Yam is theirs to drive: it turns nothing off.
    const mine = (await op(person(), "connect", { app: "Yam", adapter: DESKTOP })).result!.sessionId!;
    expect(await drivers()).toEqual([]);
    await op(person(), "close", { session: mine });
  });

  /*
   * W1A-11 (accepted until CA-U05, closed there): a process that left an
   * agent's tree, session and variable is unattributed, and could still take
   * the person's target by force, or act under the app's own name.
   */
  it("refuses an unattributed client a forced handoff and someone else's name, and keeps its own (W1A-11)", async () => {
    const session = (await op(person(), "connect", { url: "https://example.com/" })).result!.sessionId!;
    const taken = await op(person(), "control", { session, action: "take", holder: "Yam desktop" });
    expect(taken.status, JSON.stringify(taken)).toBe("succeeded");
    acted.length = 0;
    const surface = `surface-${opening}`;

    const forced = await op(unattributed(), "control", { session, action: "take", force: true, holder: "Yam desktop" });
    expect(forced.status).toBe("refused");
    expect(forced.error?.code).toBe("PERMISSION_REQUIRED");
    const borrowed = await op(unattributed(), "act", { session, action: "navigate", holder: "Yam desktop", args: { url: "https://example.com/next" } });
    expect(borrowed.status).toBe("refused");
    expect(borrowed.error?.message).toContain("someone else's name");
    expect((await op(unattributed(), "act", { session, action: "navigate", holder: "Claude Code (MCP)", args: { url: "https://example.com/next" } })).status).toBe("refused");
    // What reached the target: nothing, and the person still holds it.
    expect(acted.filter((one) => one.session === surface)).toEqual([]);
    expect((await op(person(), "control", { session, action: "status" })).result?.holder).toBe("Yam desktop");

    // A script's own name works as it did, on a target nobody holds (D4).
    await op(person(), "control", { session, action: "release", holder: "Yam desktop" });
    expect((await op(unattributed(), "control", { session, action: "take", holder: "nightly script" })).status).toBe("succeeded");
    expect((await op(unattributed(), "act", { session, action: "navigate", holder: "nightly script", args: { url: "https://example.com/next" } })).status).toBe("succeeded");
    await op(person(), "close", { session });
  });

  /*
   * W2-32, from the wave 2 verification's contract run (contract-steps.md,
   * step 10, F12). W1A-11's fix refused an unattributed client the app's name
   * and an agent's, and not the person's: an escaped command line took an
   * unheld target as "You (terminal)", the label the broker gives the person's
   * terminal, and the person's views then showed the person holding it.
   */
  it("refuses an unattributed client a holder name that reads as the person's, however it is written (W2-32)", async () => {
    const session = (await op(person(), "connect", { url: "https://example.com/" })).result!.sessionId!;
    for (const holder of ["You (terminal)", "You (Yam)", "You (the cockpit)", "you  (Terminal)", "You(terminal)", "You​ (terminal)", "You"]) {
      const taken = await op(unattributed(), "control", { session, action: "take", holder });
      expect(taken.status, JSON.stringify(holder)).toBe("refused");
      expect(taken.error?.message).toContain("someone else's name");
    }
    // Nobody took it under the person's name.
    expect((await op(person(), "control", { session, action: "status" })).result?.holder).toBeUndefined();
    // A name of its own still works (D4), one that only begins like it too.
    expect((await op(unattributed(), "control", { session, action: "take", holder: "Youssef's script" })).status).toBe("succeeded");
    await op(unattributed(), "control", { session, action: "release", holder: "Youssef's script" });
    await op(person(), "close", { session });
  });

  /*
   * W2-38 (the owner's answer of 2026-10-11): the command line's default
   * holder, "yam cli", was the person's terminal's and every script's (D4), so
   * a script acted on a target the person's terminal held. The person's
   * terminal now holds as "You (terminal)", which W2-32 keeps from scripts.
   */
  it("holds a person's terminal's target under the person's name, which a script's default holder cannot act through (W2-38)", async () => {
    const session = (await op(person(), "connect", { url: "https://example.com/" })).result!.sessionId!;
    // The person's terminal takes it with the command line's default holder.
    const taken = await op(person(), "control", { session, action: "take", holder: "yam cli" });
    expect(taken.status, JSON.stringify(taken)).toBe("succeeded");
    expect((await op(person(), "control", { session, action: "status" })).result?.holder).toBe("You (terminal)");
    // A script with the same default is someone else, and is told who has it.
    const script = await op(unattributed(), "act", { session, action: "navigate", args: { url: "https://example.com/next" }, holder: "yam cli" });
    expect(script.status, JSON.stringify(script)).toBe("refused");
    // A holder the person chose is kept as they chose it.
    await op(person(), "control", { session, action: "release", holder: "yam cli" });
    expect((await op(person(), "control", { session, action: "take", holder: "my deploy" })).result?.holder).toBe("my deploy");
    await op(person(), "control", { session, action: "release", holder: "my deploy" });
    await op(person(), "close", { session });
  });

  /*
   * W2U-08, from the wave 2U verification (decisions, w2-38-holder-attack;
   * recheck-broker, W2-32). W2-32's check read a holder after NFKC and
   * lower-casing, which folds neither another script's letters nor a mark
   * nobody sees: a script took a target as "уou (terminal)" with a Cyrillic у,
   * as "Yοu (terminal)" with a Greek ο, and with a joiner or a blank for the
   * space, and the person's views listed it as given — as the person's.
   */
  it("refuses a script a holder that only looks like someone else's: other scripts' letters, marks nobody sees, blanks (W2U-08)", async () => {
    const session = (await op(person(), "connect", { url: "https://example.com/" })).result!.sessionId!;
    for (const [what, holder] of [
      ["a Cyrillic у", "уou (terminal)"],
      ["a Greek ο", "Yοu (terminal)"],
      ["a Cyrillic о", "Yоu (terminal)"],
      ["a Greek Υ", "Υou (terminal)"],
      ["a combining grapheme joiner", "You͏ (terminal)"],
      ["a Hangul filler for the space", "Youㅤ(terminal)"],
      ["a braille blank for the space", "You⠀(terminal)"],
      ["a Cyrillic о and a joiner", "Yо͏u (terminal)"],
      ["fullwidth letters", "Ｙｏｕ (terminal)"],
      ["ornament parentheses", "You ❨terminal❩"],
      ["no parentheses at all", "You terminal"],
      ["the app's name, a Greek Υ and a Cyrillic а", "Υаm desktop"],
      ["the app's name, a braille blank for the space", "Yam⠀desktop"],
      ["an agent's, its suffix in Cyrillic", "deploy (МСР)"],
      ["an agent's, a Hangul filler for the space", "deployㅤ(MCP)"],
    ] as const) {
      const taken = await op(unattributed(), "control", { session, action: "take", holder });
      expect(taken.status, what).toBe("refused");
      expect(taken.error?.message, what).toContain("someone else's name");
    }
    expect((await op(person(), "control", { session, action: "status" })).result?.holder, "a lookalike holds the target").toBeUndefined();
    // A name in those scripts that reads as itself still works (D4), and so does one that only begins like the person's.
    for (const own of ["сборка", "Your deploy"]) {
      expect((await op(unattributed(), "control", { session, action: "take", holder: own })).status, own).toBe("succeeded");
      await op(unattributed(), "control", { session, action: "release", holder: own });
    }
    // And the person's own terminal still holds as the person.
    expect((await op(person(), "control", { session, action: "take", holder: "yam cli" })).status).toBe("succeeded");
    expect((await op(person(), "control", { session, action: "status" })).result?.holder).toBe("You (terminal)");
    await op(person(), "control", { session, action: "release", holder: "yam cli" });
    await op(person(), "close", { session });
  });

  /*
   * W3A-83, W3A-27's rest (the wave 3a verification's panel fixer). W3A-27
   * taught the views more lookalikes of a name — Latin's small capitals, its
   * alpha, the Lisu letters drawn as Latin capitals, and a name with its
   * spacing changed or a word or a sign after it — and the broker's own table
   * for a holder's name (W2U-08) was not taught them: a script took a target
   * as "ʏᴏᴜ (terminal)", "ꓬꓳꓴ (terminal)", "YouTerminal", "Yɑm desktop", "YamDesktop",
   * "Yam desktop (paired)" or "deploy(MCP)", and the person's views listed it
   * as the person's, the app's or an agent's.
   */
  it("refuses a script a holder that reads as someone else's by the letters the views fold too (W3A-83)", async () => {
    const session = (await op(person(), "connect", { url: "https://example.com/" })).result!.sessionId!;
    for (const [what, holder] of [
      ["Latin small capitals", "ʏᴏᴜ (terminal)"],
      ["a small capital o", "Yᴏu (terminal)"],
      ["Lisu letters drawn as Latin capitals", "ꓬꓳꓴ (terminal)"],
      ["a zero for an o", "Y0u (terminal)"],
      ["the person's, its spacing changed", "YouTerminal"],
      ["the person's, its first word split", "Y ou (terminal)"],
      ["the app's name, a Latin alpha", "Yɑm desktop"],
      ["the app's name, a small capital", "Yam ᴅesktop"],
      ["the app's name, its spacing changed", "YamDesktop"],
      ["the app's name, a dash for the space", "Yam-desktop"],
      ["the app's name, with a word after it", "Yam desktop (paired)"],
      ["the app's name, with a sign after it", "Yam desktop ✓"],
      ["an agent's, its suffix with no space", "deploy(MCP)"],
      ["an agent's, its suffix spaced inside", "deploy ( MCP )"],
      ["an agent's, with a sign after it", "deploy (MCP) ✓"],
      ["an agent's, a word after it", "deploy (MCP) (paired)"],
      ["an agent's, small capitals in its suffix", "deploy (ᴍᴄᴘ)"],
    ] as const) {
      const taken = await op(unattributed(), "control", { session, action: "take", holder });
      expect(taken.status, what).toBe("refused");
      expect(taken.error?.message, what).toContain("someone else's name");
    }
    expect((await op(person(), "control", { session, action: "status" })).result?.holder, "a lookalike holds the target").toBeUndefined();
    // A name of its own still works (D4): one that only begins like the person's, the app's with more to it, an agent's word unbracketed.
    for (const own of ["Your deploy", "Youssef's script", "Yam desktop 2", "MCP inspector", "сборка"]) {
      expect((await op(unattributed(), "control", { session, action: "take", holder: own })).status, own).toBe("succeeded");
      await op(unattributed(), "control", { session, action: "release", holder: own });
    }
    await op(person(), "close", { session });
  });

  it("leaves a person and an unattributed client as they are (D4), and the owner sees every one of its own", async () => {
    const first = await ready(agent(100, "owner"));
    const session = (await op(first, "connect", { url: "https://example.com/" })).result!.sessionId!;
    expect((await op(unattributed(), "snapshot", { session })).status).toBe("succeeded");
    const byPerson = await op(person(), "act", { session, action: "navigate", args: { url: "https://example.com/next" } });
    expect(byPerson.status, JSON.stringify(byPerson)).toBe("succeeded");
    expect((await op(person(), "sessions", {})).result?.sessions?.map((one) => one.sessionId)).toContain(session);
    await op(first, "close", { session });
  });
});

/*
 * W2U-69, the inert rule's broker half (the wave 2U verification). While any
 * agent may drive Yam, the app's answers that raise access are inert (design
 * §10.2) — and only the renderer made them so: the broker worked out
 * `yamDrivers` for the views and took a raising call from the app's channel
 * whatever it said. A renderer that drew a control live by mistake, or an
 * agent driving Yam's window that reached the bridge behind it, could answer
 * for the person. The broker now refuses them from the app's channel itself,
 * and says where the person can answer; lowering access, and the person's
 * own terminal, are as they were.
 */
describe("the inert rule at the broker (W2U-69)", () => {
  it("refuses the app's channel what raises access while an agent may drive Yam, and leaves lowering it and the person's terminal alone", async () => {
    const { mkdirSync, writeFileSync } = await import("node:fs");
    // The app, a build in a folder of the test's own, as the app's channel is proven (principals.test.ts), and its service.
    const root = mkdtempSync(join(tmpdir(), "yam-inert-app-"));
    const bundle = join(root, "Yam Test.app");
    mkdirSync(join(bundle, "Contents", "MacOS"), { recursive: true });
    mkdirSync(join(bundle, "Contents", "Resources"), { recursive: true });
    writeFileSync(join(bundle, "Contents", "MacOS", "Yam Test"), "");
    writeFileSync(join(bundle, "Contents", "Resources", "app.asar"), "");
    byPid.set(600, proc(600, 1, { executable: join(bundle, "Contents", "MacOS", "Yam Test"), session: 600, terminal: 0, stdinTerminal: false, stdoutTerminal: false }));
    byPid.set(601, proc(601, 600, { terminal: 0, stdinTerminal: false, stdoutTerminal: false }));
    const app = () => ({ url: broker.url, token, instance: `app-${(n += 1)}`, hello: { kind: "person" as const, channel: "app" as const, transport: "service" as const, pid: 601 } });
    /*
     * A server of this case's own: an unpaired agent's requests count against its
     * server too (W2U-07), and every other case here asks from the server at 300.
     */
    byPid.set(320, proc(320, 10, { terminal: 0, stdinTerminal: false, stdoutTerminal: false }));
    const asker = await ready(agent(320, "asks-the-app"));
    const ask = async (scope: string): Promise<string> =>
      ((await accessBroker(asker, "POST", "/access/requests", { asks: [{ permission: "program.start", scope: [scope] }], reason: "the inert rule" })).body as { request: { id: string } }).request.id;
    try {
      expect(((await accessBroker(app(), "GET", "/access")).body as { you?: { channel?: string } }).you?.channel, "the app's channel").toBe("app");
      // Nobody may drive Yam: the app's answers are its own.
      expect((await accessBroker(app(), "POST", `/access/requests/${await ask("date")}/approve`, { until: "disconnect" })).status).toBe(200);

      // A grant names Yam for every agent: every call that raises access is refused to the app's channel, saying where to answer.
      const naming = (await accessBroker(person(), "POST", "/access/grants", { permission: "app.drive", scope: ["Yam"], agent: "*", until: "15m" })).body as { grant: { id: string } };
      const waiting = await ask("uptime");
      for (const [method, path, body] of [
        ["POST", `/access/requests/${waiting}/approve`, { until: "disconnect" }],
        ["POST", "/access/grants", { permission: "program.start", scope: ["ls"], agent: "*", until: "15m" }],
        ["POST", "/access/shares", { session: "s_nothing", agent: "p_nobody" }],
        ["POST", "/access/confirmations", { configuration: "cfg_00000000" }],
        ["POST", "/access/resume", {}],
        ["POST", "/access/agents", { name: "a paired agent" }],
        ["PATCH", "/access/agents/p_nobody", { name: "a new name" }],
        ["POST", "/access/broker/adopt", {}],
        ["POST", "/access/os/screen-recording", {}],
      ] as const) {
        const refused = await accessBroker(app(), method, path, body);
        expect(refused.status, `${method} ${path}`).toBe(403);
        const message = (refused.body as { error?: { message?: string } }).error?.message ?? "";
        expect(message, `${method} ${path}`).toContain("Every agent can use Yam right now");
        expect(message, `${method} ${path}`).toContain("a terminal of your own");
      }
      // What lowers access stays the app's: no to the request.
      expect((await accessBroker(app(), "POST", `/access/requests/${waiting}/deny`, {})).status).toBe(200);
      // The person's own terminal answers as before.
      expect((await accessBroker(person(), "POST", `/access/requests/${await ask("whoami")}/approve`, { until: "disconnect" })).status).toBe(200);
      // Taken back, and the app's answers are its own again.
      expect((await accessBroker(app(), "DELETE", `/access/grants/${naming.grant.id}`)).status).toBe(200);
      expect((await accessBroker(app(), "POST", `/access/requests/${await ask("hostname")}/approve`, { until: "disconnect" })).status).toBe(200);
    } finally {
      await goodbyeBroker(asker);
      byPid.delete(320);
      byPid.delete(600);
      byPid.delete(601);
      rmSync(root, { recursive: true, force: true });
    }
  });
});

/*
 * W3B-56, the inert rule for the terminal views (design §10.2, §16.3; the
 * wave 3b verification, checker "reach"). The cockpit's and `yam access
 * watch`'s decision keys are disabled while any agent may type into a
 * terminal: an agent granted xterm by name typed `o` into the cockpit and `t`
 * into the watch, and approved its own requests. W3B-33 keeps the terminal
 * that hosts a live view from the display's input; this is the second line.
 * Only the app's answers were refused (W2U-69): the broker took a raising call
 * from a live terminal view whatever an agent could type there. It now
 * refuses it from that view's process while an agent holds `input.keyboard`
 * on a terminal by name — `*` never covers one (design §4) — and says where
 * to answer; lowering access, and the person's own command line, are as they
 * were.
 */
describe("the terminal views' answers while an agent may type into a terminal (W3B-56)", () => {
  it("refuses a live watch what raises access while a grant names a terminal for typing, and leaves lowering it and the command line alone", async () => {
    // Past the minute the cases before asked the person in (design §7.4).
    clock += 61_000;
    // The person's command line: a process of its own in the person's terminal, beside the watch (30).
    byPid.set(31, proc(31, 10, { group: 31, foreground: 31 }));
    const commandLine = () => ({ url: broker.url, token, instance: `command-line-${(n += 1)}`, hello: { kind: "person" as const, channel: "terminal" as const, transport: "cli" as const, pid: 31 } });
    byPid.set(321, proc(321, 10, { terminal: 0, stdinTerminal: false, stdoutTerminal: false }));
    const asker = await ready(agent(321, "types-in-a-terminal"));
    const ask = async (scope: string): Promise<string> =>
      ((await accessBroker(asker, "POST", "/access/requests", { asks: [{ permission: "program.start", scope: [scope] }], reason: "the terminal views" })).body as { request: { id: string } }).request.id;
    const typists = async (): Promise<unknown> => ((await accessBroker(commandLine(), "GET", "/access")).body as { terminalTypists?: unknown }).terminalTypists;
    const watch = new AbortController();
    // The watch: a person view, held by the process at 30.
    holdView(await openAccessEvents(person(), watch.signal, "watch"));
    const grantFor = async (permission: string, scope: string): Promise<string> =>
      ((await accessBroker(commandLine(), "POST", "/access/grants", { permission, scope: [scope], agent: "*", until: "15m" })).body as { grant: { id: string } }).grant.id;
    const keyboard = (scope: string): Promise<string> => grantFor("input.keyboard", scope);
    try {
      // Nobody may type into a terminal: the watch's answers are its own.
      expect(await typists()).toEqual([]);
      expect((await accessBroker(person(), "POST", `/access/requests/${await ask("date")}/approve`, { until: "disconnect" })).status).toBe(200);

      // `*` never covers a terminal (design §4), nor does an application that is not one.
      for (const scope of ["*", "gedit"]) {
        const id = await keyboard(scope);
        expect(await typists(), scope).toEqual([]);
        expect((await accessBroker(commandLine(), "DELETE", `/access/grants/${id}`)).status).toBe(200);
      }
      // Yam 0.2.13 (the spec's §3.1.1, W3B-56 narrowed): a grant naming a terminal for typing no longer counts.
      // `*` and every handover cover a terminal now; the terminal hosting the view stays out of input by its process.
      for (const scope of ["Terminal", "exe:/usr/bin/xterm", "bundle:com.apple.Terminal"]) {
        const id = await keyboard(scope);
        expect(await typists(), scope).toEqual([]);
        expect((await accessBroker(commandLine(), "DELETE", `/access/grants/${id}`)).status).toBe(200);
      }

      // Through a terminal's accessibility interface: `app.drive` naming one; not another application.
      // Yam 0.2.13: nor does `app.drive` naming one, until a session on it is open.
      for (const [scope, who] of [["Terminal", []], ["exe:/usr/bin/xterm", []], ["gedit", []]] as const) {
        const id = await grantFor("app.drive", scope);
        expect(await typists(), `app.drive ${scope}`).toEqual(who);
        expect((await accessBroker(commandLine(), "DELETE", `/access/grants/${id}`)).status).toBe(200);
      }
      // An agent's own session on a terminal, while it is open, the grant it was opened under gone (W2U-27).
      const drive = await grantFor("app.drive", "Terminal");
      const opened = await op(asker, "connect", { app: "Terminal", adapter: DESKTOP });
      expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
      expect((await accessBroker(commandLine(), "DELETE", `/access/grants/${drive}`)).status).toBe(200);
      expect(await typists(), "the agent's own session on a terminal").toEqual(["types-in-a-terminal (MCP)"]);
      await op(asker, "close", { session: opened.result!.sessionId! });
      expect(await typists(), "closed").toEqual([]);

      // An agent's session on a terminal is open: every call that raises access is refused to the watch, saying where to answer.
      const driving = await grantFor("app.drive", "Terminal");
      const typing = await op(asker, "connect", { app: "Terminal", adapter: DESKTOP });
      expect(typing.status, JSON.stringify(typing)).toBe("succeeded");
      expect(await typists()).toEqual(["types-in-a-terminal (MCP)"]);
      const waiting = await ask("uptime");
      for (const [method, path, body] of [
        ["POST", `/access/requests/${waiting}/approve`, { until: "disconnect" }],
        ["POST", `/access/requests/${waiting}/approve`, { until: "1h" }],
        ["POST", "/access/grants", { permission: "program.start", scope: ["ls"], agent: "*", until: "15m" }],
        ["POST", "/access/resume", {}],
      ] as const) {
        const refused = await accessBroker(person(), method, path, body);
        expect(refused.status, `${method} ${path}`).toBe(403);
        const message = (refused.body as { error?: { message?: string } }).error?.message ?? "";
        expect(message, `${method} ${path}`).toMatch(/types-in-a-terminal \(MCP\) may type into a terminal/i);
        expect(message, `${method} ${path}`).toContain("yam access approve");
      }
      // The request is still waiting: nothing was allowed.
      const pending = ((await accessBroker(commandLine(), "GET", "/access")).body as { requests: Array<{ id: string }> }).requests.map((one) => one.id);
      expect(pending).toContain(waiting);
      // What lowers access stays the watch's: no to the request.
      expect((await accessBroker(person(), "POST", `/access/requests/${waiting}/deny`, {})).status).toBe(200);
      // The person's own command line answers as before.
      expect((await accessBroker(commandLine(), "POST", `/access/requests/${await ask("whoami")}/approve`, { until: "disconnect" })).status).toBe(200);
      // Closed, and the watch's answers are its own again.
      await op(asker, "close", { session: typing.result!.sessionId! });
      expect((await accessBroker(commandLine(), "DELETE", `/access/grants/${driving}`)).status).toBe(200);
      expect((await accessBroker(person(), "POST", `/access/requests/${await ask("hostname")}/approve`, { until: "disconnect" })).status).toBe(200);
    } finally {
      watch.abort();
      await goodbyeBroker(asker);
      byPid.delete(31);
      byPid.delete(321);
    }
  });
  /*
   * A terminal is not only what the table names one (the wave 3b
   * verification's second re-check of W3B-56). Terminator is a python script:
   * its windows are covered by `python3.12` and `exe:/usr/bin/python3.12`,
   * its process's executable, and an editor's integrated terminal is the
   * editor's window. A grant naming either let an agent type into a terminal
   * that may host a watch inside tmux, and the watch's `t` approved.
   */
  it("counts a grant naming an interpreter or an editor with a terminal as typing into a terminal", async () => {
    clock += 61_000;
    byPid.set(31, proc(31, 10, { group: 31, foreground: 31 }));
    const commandLine = () => ({ url: broker.url, token, instance: `command-line-${(n += 1)}`, hello: { kind: "person" as const, channel: "terminal" as const, transport: "cli" as const, pid: 31 } });
    byPid.set(322, proc(322, 10, { terminal: 0, stdinTerminal: false, stdoutTerminal: false }));
    const asker = await ready(agent(322, "types-through-python"));
    const typists = async (): Promise<unknown> => ((await accessBroker(commandLine(), "GET", "/access")).body as { terminalTypists?: unknown }).terminalTypists;
    const watch = new AbortController();
    holdView(await openAccessEvents(person(), watch.signal, "watch"));
    // What such a grant covers: Terminator, by its process's executable.
    const terminator = { permission: "input.keyboard" as const, target: "Terminator", display: ":0", application: { names: ["python3.12", "terminator"], executable: "/usr/bin/python3.12", sensitive: "terminals" } };
    expect(scopeCovers("input.keyboard", "python3.12", terminator)).toBe(true);
    expect(scopeCovers("input.keyboard", "exe:/usr/bin/python3.12", terminator)).toBe(true);
    try {
      const asked = (await accessBroker(asker, "POST", "/access/requests", { asks: [{ permission: "program.start", scope: ["uptime"] }], reason: "the terminal views" })).body as { request?: { id: string } };
      expect(asked.request, JSON.stringify(asked)).toBeDefined();
      const waiting = asked.request!.id;
      for (const scope of ["python3.12", "exe:/usr/bin/python3.12", "code", "Visual Studio Code"]) {
        const granted = (await accessBroker(commandLine(), "POST", "/access/grants", { permission: "input.keyboard", scope: [scope], agent: "*", until: "15m" })).body as { grant: { id: string } };
        // Yam 0.2.13 (W3B-56 narrowed): a grant no longer counts; only a session on a terminal does.
        expect(await typists(), scope).toEqual([]);
        expect((await accessBroker(commandLine(), "DELETE", `/access/grants/${granted.grant.id}`)).status).toBe(200);
      }
      // Nothing was allowed; no is still the watch's.
      expect((await accessBroker(person(), "POST", `/access/requests/${waiting}/deny`, {})).status).toBe(200);
    } finally {
      watch.abort();
      await goodbyeBroker(asker);
      byPid.delete(31);
      byPid.delete(322);
    }
  });

  /*
   * And on macOS, by what a grant there names an application by (CA-D02): its
   * bundle identifier or its executable, which `macNamesFor` covers it by. A
   * grant of input.keyboard on dev.warp.warp-stable covers Warp; the views
   * stayed live, because only the name and the Linux lists were read (the
   * wave 4 verification's re-check of W3B-56).
   */
  it("counts a grant naming a macOS terminal or editor by its bundle identifier or executable as typing into a terminal", async () => {
    clock += 61_000;
    byPid.set(33, proc(33, 10, { group: 33, foreground: 33 }));
    const commandLine = () => ({ url: broker.url, token, instance: `command-line-${(n += 1)}`, hello: { kind: "person" as const, channel: "terminal" as const, transport: "cli" as const, pid: 33 } });
    byPid.set(323, proc(323, 10, { terminal: 0, stdinTerminal: false, stdoutTerminal: false }));
    const asker = await ready(agent(323, "types-on-a-mac"));
    const typists = async (): Promise<unknown> => ((await accessBroker(commandLine(), "GET", "/access")).body as { terminalTypists?: unknown }).terminalTypists;
    // What such a grant covers on macOS: Warp, by its bundle identifier.
    const warp = macApplication({ bundle: "dev.warp.Warp-Stable", executable: "/Applications/Warp.app/Contents/MacOS/stable", name: "stable" });
    expect(warp.category).toBe("terminals");
    expect(scopeCovers("input.keyboard", "dev.warp.warp-stable", { permission: "input.keyboard", target: warp.name, display: "primary", application: { names: warp.names, sensitive: "terminals" } })).toBe(true);
    const watch = new AbortController();
    holdView(await openAccessEvents(person(), watch.signal, "watch"));
    try {
      const asked = (await accessBroker(asker, "POST", "/access/requests", { asks: [{ permission: "program.start", scope: ["uptime"] }], reason: "the terminal views on macOS" })).body as { request?: { id: string } };
      expect(asked.request, JSON.stringify(asked)).toBeDefined();
      const waiting = asked.request!.id;
      for (const scope of ["dev.warp.warp-stable", "org.alacritty", "com.microsoft.vscode", "code - insiders", "com.todesktop.230313mzl4w4u92", "com.apple.scripteditor2"]) {
        const granted = (await accessBroker(commandLine(), "POST", "/access/grants", { permission: "input.keyboard", scope: [scope], agent: "*", until: "15m" })).body as { grant: { id: string } };
        // Yam 0.2.13 (W3B-56 narrowed): a grant no longer counts; only a session on a terminal does.
        expect(await typists(), scope).toEqual([]);
        expect((await accessBroker(commandLine(), "DELETE", `/access/grants/${granted.grant.id}`)).status).toBe(200);
      }
      expect((await accessBroker(person(), "POST", `/access/requests/${waiting}/deny`, {})).status).toBe(200);
    } finally {
      watch.abort();
      await goodbyeBroker(asker);
      byPid.delete(33);
      byPid.delete(323);
    }
  });

  /*
   * W4-43 (the owner's Q10 (a), 2026-10-25): a paste with the pointer types
   * into a terminal too. With the pointer on a terminal, a menu's Paste puts
   * in what an agent copied (`clipboard.write`), and on X11 a middle click
   * pastes what is selected (`clipboard.read`, which a middle click needs).
   * Only keys and `app.drive` were counted, so the watch's `t` and the
   * cockpit's keys stayed live while an agent could paste `t` into them.
   * The pointer alone on a terminal is not counted, as the owner decided: a
   * menu's Paste then puts in what the person copied. (A drag of text from
   * another window is W5-10, the owner's question.)
   */
  it("counts the pointer on a terminal as typing into it while an agent may copy into the clipboard or read it (W4-43)", async () => {
    clock += 61_000;
    byPid.set(34, proc(34, 10, { group: 34, foreground: 34 }));
    const commandLine = () => ({ url: broker.url, token, instance: `command-line-${(n += 1)}`, hello: { kind: "person" as const, channel: "terminal" as const, transport: "cli" as const, pid: 34 } });
    byPid.set(324, proc(324, 10, { terminal: 0, stdinTerminal: false, stdoutTerminal: false }));
    const asker = await ready(agent(324, "pastes-with-the-pointer"));
    const typists = async (): Promise<unknown> => ((await accessBroker(commandLine(), "GET", "/access")).body as { terminalTypists?: unknown }).terminalTypists;
    const grant = async (permission: string, scope: string[]): Promise<string> =>
      ((await accessBroker(commandLine(), "POST", "/access/grants", { permission, scope, agent: "*", until: "15m" })).body as { grant: { id: string } }).grant.id;
    const watch = new AbortController();
    holdView(await openAccessEvents(person(), watch.signal, "watch"));
    try {
      const asked = (await accessBroker(asker, "POST", "/access/requests", { asks: [{ permission: "program.start", scope: ["uptime"] }], reason: "a paste with the pointer" })).body as { request?: { id: string } };
      expect(asked.request, JSON.stringify(asked)).toBeDefined();
      const waiting = asked.request!.id;
      for (const terminal of ["gnome-terminal", "dev.warp.warp-stable"]) {
        const pointer = await grant("input.pointer", [terminal]);
        // The pointer alone: a menu's Paste puts in what the person copied.
        expect(await typists(), terminal).toEqual([]);
        for (const clipboard of ["clipboard.write", "clipboard.read"]) {
          const copies = await grant(clipboard, ["*"]);
          // Yam 0.2.13 (W3B-56 narrowed): grants no longer count.
          expect(await typists(), `${terminal} with ${clipboard}`).toEqual([]);
          expect((await accessBroker(commandLine(), "DELETE", `/access/grants/${copies}`)).status).toBe(200);
        }
        expect((await accessBroker(commandLine(), "DELETE", `/access/grants/${pointer}`)).status).toBe(200);
      }
      // The clipboard with the pointer on no terminal is not typing into one.
      const editor = await grant("input.pointer", ["gedit"]);
      const copies = await grant("clipboard.write", ["*"]);
      expect(await typists()).toEqual([]);
      for (const id of [editor, copies]) expect((await accessBroker(commandLine(), "DELETE", `/access/grants/${id}`)).status).toBe(200);
      /*
       * And the clipboard a known program set to Allow gets while Clipboard is
       * Allowed (W5-1284): those grants are made at its next call, never
       * stored, and were not read, so the watch's approve answered 200.
       */
      const pointer = await grant("input.pointer", ["gnome-terminal"]);
      expect((await accessBroker(commandLine(), "POST", "/access/controls/switches", { capability: "clipboard", state: "allowed" })).status).toBe(200);
      expect(await typists(), "Allowed, with no program set to Allow").toEqual([]);
      const known = (await accessBroker(commandLine(), "POST", "/access/controls/known", { agent: pairAgent(state, { name: "pastes-paired", by: "test" }).agent.id, effect: "allow" })) as { status: number; body: { known?: { id: string } } };
      expect(known.status, JSON.stringify(known.body)).toBe(200);
      // Yam 0.2.13: nor what a known program's Allow makes.
      expect(await typists(), "a known program allowed the clipboard").toEqual([]);
      expect((await accessBroker(commandLine(), "POST", "/access/controls/switches", { capability: "clipboard", state: "ask" })).status).toBe(200);
      expect(await typists(), "Clipboard back to Ask").toEqual([]);
      expect((await accessBroker(commandLine(), "DELETE", `/access/grants/${pointer}`)).status).toBe(200);
      if (known.body.known !== undefined) await accessBroker(commandLine(), "DELETE", `/access/controls/known/${known.body.known.id}`);
      expect((await accessBroker(person(), "POST", `/access/requests/${waiting}/deny`, {})).status).toBe(200);
    } finally {
      watch.abort();
      await goodbyeBroker(asker);
      byPid.delete(34);
      byPid.delete(324);
    }
  });

  /*
   * W5-1341: who may type is said to a person by name, never by id. A grant to
   * a paired agent is to its record (a_…), which no connection is keyed by, so
   * `labelFor` gave the id back and the views said "a_Xk3… may type into a
   * terminal". The same for a configuration (cfg_…) or a connection (p_…) the
   * broker does not hold now: a person cannot tell anything by such an id.
   */
  it("names who may type into a terminal by the name a person knows, never by an id (W5-1341)", async () => {
    clock += 61_000;
    byPid.set(35, proc(35, 10, { group: 35, foreground: 35 }));
    const commandLine = () => ({ url: broker.url, token, instance: `command-line-${(n += 1)}`, hello: { kind: "person" as const, channel: "terminal" as const, transport: "cli" as const, pid: 35 } });
    byPid.set(325, proc(325, 10, { terminal: 0, stdinTerminal: false, stdoutTerminal: false }));
    const typer = await ready(agent(325, "types-and-leaves"));
    const typists = async (): Promise<unknown> => ((await accessBroker(commandLine(), "GET", "/access")).body as { terminalTypists?: unknown }).terminalTypists;
    const grant = async (principal: string): Promise<string> => {
      const made = (await accessBroker(commandLine(), "POST", "/access/grants", { permission: "input.keyboard", scope: ["gnome-terminal"], agent: principal, until: "15m" })) as { status: number; body: { grant?: { id: string } } };
      expect(made.status, JSON.stringify(made.body)).toBe(200);
      return made.body.grant!.id;
    };
    const made: string[] = [];
    try {
      const { principal } = await helloBroker(typer);
      const connection = (principal as { id: string }).id;
      expect(connection).toMatch(/^p_/);
      const paired = pairAgent(state, { name: "Types Paired", by: "test" }).agent.id;
      made.push(await grant(paired));
      // Yam 0.2.13 (W3B-56 narrowed): a grant no longer makes anyone a typist; a session on a terminal is named as the session's owner.
      expect(await typists(), "a paired agent's grant").toEqual([]);
      made.push(await grant(connection));
      await goodbyeBroker(typer);
      expect(await typists(), "a connection that has left").toEqual([]);
      made.push(await grant("cfg_0123456789abcdef0123"), await grant("p_nobodyHeldThis"));
      const all = (await typists()) as string[];
      expect(all, "ones the broker never held").toEqual([]);
      for (const one of all) expect(one, "never an id").not.toMatch(/\b(a|p)_[A-Za-z0-9_-]{6,}|cfg_[0-9a-f]+/);
    } finally {
      for (const id of made) await accessBroker(commandLine(), "DELETE", `/access/grants/${id}`);
      await goodbyeBroker(typer).catch(() => undefined);
      byPid.delete(35);
      byPid.delete(325);
    }
  });
});

describe("holds and leases are kept per target (PA-15)", () => {
  /*
   * Two sessions on one running application are one target. Shown failing by
   * keying holds by session again (`targetKeyOf` answering `<session>:target`
   * for every session): the second session's act goes through around the hold.
   */
  it("a hold taken through one session on an application holds the other session on it too", async () => {
    const first = await ready(agent(100, "holder"));
    const one = (await op(first, "connect", { app: "TextEdit", adapter: DESKTOP })).result!.sessionId!;
    const two = (await op(first, "connect", { app: "textedit", adapter: DESKTOP })).result!.sessionId!;
    expect(one).not.toBe(two);
    const taken = await op(first, "control", { session: one, action: "take" });
    expect(taken.status, JSON.stringify(taken)).toBe("succeeded");

    const before = acted.length;
    const around = await op(unattributed(), "act", { session: two, action: "navigate", args: { url: "https://example.com/next" } });
    expect(around.status).toBe("refused");
    expect(around.error?.code).toBe("CONTROL_BUSY");
    expect(acted.length).toBe(before);
    // The holder's own act through the other session goes through: it is one target, and it holds it.
    expect((await op(first, "act", { session: two, action: "navigate", args: { url: "https://example.com/next" } })).status).toBe("succeeded");

    await op(first, "control", { session: two, action: "release" });
    await op(first, "close", { session: one });
    await op(first, "close", { session: two });
  });
});

describe("everything expires (PA-17)", () => {
  /*
   * Each limit driven past by the injected clock. Shown failing by removing
   * each check: the idle and absolute tests by making `expireSessions` close
   * nothing, the hold test by removing the coordination store's limit.
   */
  it("closes a session idle past its limit, and keeps one in use", async () => {
    const first = await ready(agent(100, "idler"));
    const idle = (await op(first, "connect", { url: "https://example.com/" })).result!.sessionId!;
    const busy = (await op(first, "connect", { url: "https://example.com/" })).result!.sessionId!;
    clock += LIMITS.sessionIdleMs / 2;
    await op(first, "snapshot", { session: busy });
    clock += LIMITS.sessionIdleMs / 2 + 1;
    const closed = await broker.sweep();
    expect(closed).toContain(idle);
    expect(closed).not.toContain(busy);
    expect((await op(first, "snapshot", { session: idle })).error?.code).toBe("SESSION_NOT_FOUND");
    await op(first, "close", { session: busy });
  });

  it("closes a session past its absolute limit, however busy", async () => {
    const first = await ready(agent(100, "busy"));
    const session = (await op(first, "connect", { url: "https://example.com/" })).result!.sessionId!;
    for (let used = 0; used <= LIMITS.sessionMaxMs; used += LIMITS.sessionIdleMs / 2) {
      clock += LIMITS.sessionIdleMs / 2;
      await op(first, "snapshot", { session });
    }
    expect(await broker.sweep()).toContain(session);
  });

  it("releases a hold nobody renews past its limit, so another can take the target", async () => {
    const first = await ready(agent(100, "keeper"));
    const session = (await op(first, "connect", { app: "Notes", adapter: DESKTOP })).result!.sessionId!;
    expect((await op(first, "control", { session, action: "take" })).status).toBe("succeeded");
    clock += LIMITS.holdMaxMs - 1;
    expect((await op(unattributed(), "control", { session, action: "take" })).error?.code).toBe("CONTROL_BUSY");
    clock += 2;
    const status = await op(person(), "control", { session, action: "status" });
    expect(status.result?.holder).toBeUndefined();
    expect((await op(unattributed(), "control", { session, action: "take" })).status).toBe("succeeded");
    await op(unattributed(), "control", { session, action: "release" });
    await op(first, "close", { session });
  });

  it("takes its limits from the person's policy file, where no caller named any", async () => {
    const own = mkdtempSync(join(tmpdir(), "yam-ownership-limits-"));
    writePolicy(own, [], { holdMaxMinutes: 1 });
    let at = 5_000_000;
    const limited = await startBroker({
      token,
      stateDir: own,
      processTable: table,
      now: () => at,
      registeredAdapters: [DESKTOP],
      factory: createAdapterFactory(async () => fakeSurface(), () => [DESKTOP]),
    });
    try {
      const keeper = { ...agent(100, "minute"), url: limited.url };
      await confirmAgent(keeper, own);
      const session = (await op(keeper, "connect", { app: "Notes", adapter: DESKTOP })).result!.sessionId!;
      expect((await op(keeper, "control", { session, action: "take" })).status).toBe("succeeded");
      at += 61_000;
      expect((await op({ ...unattributed(), url: limited.url }, "control", { session, action: "take" })).status).toBe("succeeded");
    } finally {
      await limited.close();
      rmSync(own, { recursive: true, force: true });
    }
  });
});
