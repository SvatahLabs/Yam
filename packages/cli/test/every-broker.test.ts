/**
 * The app and the cockpit follow every broker on the account (W2-15).
 *
 * A request raised on a broker other than the app's reached neither the app's
 * panel nor the cockpit: both read Access through the service, and the service
 * asked only its own broker. Only `yam access watch` followed every broker.
 * The owner's answer (2026-10-11): both follow every broker on the account, as
 * watch does, and answer through the broker that asked.
 *
 * Here the service's routes over two fake brokers: the person's `GET /access`
 * carries the other broker's waiting request, marked as from another copy of
 * Yam, and the answer to it goes to that broker, not to the service's own.
 */
import { describe, expect, it } from "vitest";
import type { ProcessFacts } from "@svatah/yam-surface-control";
import { accessRoutes } from "../src/access-routes.js";

const OWN = { url: "http://127.0.0.1:1", token: "own" };
const OTHER = { url: "http://127.0.0.1:2", token: "other" };
const pending = (id: string) => ({ id, principal: "p_x", asks: [{ permission: "program.start", scope: ["ls"] }], preview: ["start ls"], risk: "high", status: "pending", expiresAt: "2026-10-11T12:10:00.000Z" });

function routesOver(answers: Record<string, Record<string, unknown>>) {
  const calls: Array<{ url: string; method: string; path: string }> = [];
  const routes = accessRoutes(async () => OWN, {
    call: (async (address: { url: string }, method: string, path: string) => {
      calls.push({ url: address.url, method, path });
      return { status: 200, body: answers[address.url] ?? { ok: true } };
    }) as never,
    others: async () => [OTHER],
  });
  const route = (name: string) => routes.find((one) => one.name === name)!;
  return { route, calls };
}

describe("every broker on the account, for the person (W2-15)", () => {
  it("shows a request waiting on another broker, and answers it through that broker", async () => {
    const { route, calls } = routesOver({ [OWN.url]: { requests: [pending("ar_own")] }, [OTHER.url]: { requests: [pending("ar_elsewhere")] } });
    const status = await route("status").run({}, { person: true });
    const requests = (status.body as { requests: Array<{ id: string; elsewhere?: boolean }> }).requests;
    expect(requests.map((one) => one.id)).toEqual(["ar_own", "ar_elsewhere"]);
    expect(requests.find((one) => one.id === "ar_elsewhere")?.elsewhere).toBe(true);

    calls.length = 0;
    // Answered as the views answer it: with the copy its row names (W2U-10).
    const broker = (requests.find((one) => one.id === "ar_elsewhere") as { broker?: string } | undefined)?.broker;
    await route("approve").run({ id: "ar_elsewhere", until: "disconnect", broker }, { person: true });
    // The answer (an approve first reads who may drive Yam, W2U-69).
    expect(calls.filter((one) => one.method === "POST")).toEqual([{ url: OTHER.url, method: "POST", path: "/access/requests/ar_elsewhere/approve" }]);
    calls.length = 0;
    await route("deny").run({ id: "ar_own" }, { person: true });
    expect(calls).toEqual([{ url: OWN.url, method: "POST", path: "/access/requests/ar_own/deny" }]);
  });

  it("asks no other broker for a caller that is not the person", async () => {
    const { route, calls } = routesOver({ [OWN.url]: { requests: [] }, [OTHER.url]: { requests: [pending("ar_elsewhere")] } });
    const status = await route("status").run({}, { person: false });
    expect((status.body as { requests: unknown[] }).requests).toEqual([]);
    expect(calls.every((one) => one.url === OWN.url)).toBe(true);
  });
});

/*
 * W2U-28, from the wave 2U re-check of W2-11 and W2-12 crossed with W2-15
 * (recheck-broker, variant (c)). Yam's answers are inert while any agent may
 * drive Yam (design §10.2), and each broker says who may in `yamDrivers` on
 * a person's status. Since W2-15 the app answers the requests of every broker
 * it follows; the status it reads carried their requests and not their
 * drivers. A grant naming Yam on another broker, or a session on Yam shared
 * there, left the status the app reads saying nobody may drive Yam, and its
 * answers live — to that broker's requests too. Two real brokers here, in
 * this process and registered nowhere; the service's routes are the CLI's
 * own over the first, following the second. Each call introduces itself as
 * the person's terminal, because this process table cannot prove the app's
 * channel.
 */
describe("who may drive Yam on every broker the person follows (W2U-28)", () => {
  it("carries every followed broker's yamDrivers in the status the app reads", async () => {
    const { mkdtempSync, rmSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { accessBroker, callBroker, createAdapterFactory, generateToken, helloBroker, startBroker } = await import("@svatah/yam-surface-control");
    const DESKTOP = process.platform === "darwin" ? "ax" : process.platform === "win32" ? "uia" : "atspi";
    const proc = (pid: number, parent: number, extra: Partial<ProcessFacts> = {}): ProcessFacts => ({
      pid, parent, start: `t${pid}`, executable: "/usr/bin/node", command: ["node"], session: 10, group: pid, terminal: 34816, foreground: pid, stdinTerminal: true, stdoutTerminal: true, ...extra,
    });
    const tree = new Map([proc(1, 0, { session: 1, terminal: 0 }), proc(10, 1, { executable: "/bin/bash" }), proc(30, 10, { group: 30, foreground: 30 }), proc(200, 10, { terminal: 0, stdinTerminal: false, stdoutTerminal: false })].map((one) => [one.pid, one]));
    const table = { verifies: true, read: async (pid: number) => tree.get(pid), ownsConnection: async (pid: number) => tree.has(pid) };
    const surface = () =>
      ({ kind: "web", capabilities: () => ({}), open: async () => undefined, targetProcesses: async () => [], close: async () => undefined, snapshot: async () => ({ tree: "", hash: "h", nodes: [] }), act: async () => ({ ok: true }), read: async () => "", check: async () => ({ ok: true }), describe: async () => ({}), screenshot: async () => undefined }) as never;
    const start = async (name: string) => {
      const state = mkdtempSync(join(tmpdir(), `yam-drivers-${name}-`));
      const token = generateToken();
      const broker = await startBroker({ token, stateDir: state, processTable: table, registeredAdapters: ["playwright", DESKTOP], factory: createAdapterFactory(async () => surface(), () => ["playwright", DESKTOP]) });
      return { broker, token, state };
    };
    const a = await start("a");
    const b = await start("b");
    try {
      let n = 0;
      const PERSON = { kind: "person" as const, channel: "terminal" as const, transport: "cli" as const, pid: 30 };
      const person = (x: typeof a) => ({ url: x.broker.url, token: x.token, instance: `person-${(n += 1)}`, hello: PERSON });
      const routes = accessRoutes(async () => ({ url: a.broker.url, token: a.token }), {
        call: (async (address: { url: string; token: string }, method: "GET" | "POST" | "PATCH" | "DELETE", path: string, body?: Record<string, unknown>) =>
          await accessBroker({ url: address.url, token: address.token, instance: `service-${address.url}`, hello: PERSON }, method, path, body)) as never,
        others: async () => [{ url: b.broker.url, token: b.token }],
      });
      const drivers = async (): Promise<unknown> => ((await routes.find((one) => one.name === "status")!.run({}, { person: true })).body as { yamDrivers?: unknown }).yamDrivers;
      expect(await drivers()).toEqual([]);

      // A grant naming Yam on the other broker: that broker knows, and now so does the status the app reads.
      const granted = await accessBroker(person(b), "POST", "/access/grants", { permission: "input.keyboard", scope: ["Yam"], agent: "*", until: "15m" });
      expect(granted.status, JSON.stringify(granted.body)).toBe(200);
      expect(((await accessBroker(person(b), "GET", "/access")).body as { yamDrivers?: unknown }).yamDrivers).toEqual(["every agent"]);
      expect(await drivers(), "a grant naming Yam on another broker").toEqual(["every agent"]);
      await accessBroker(person(b), "DELETE", `/access/grants/${(granted.body as { grant: { id: string } }).grant.id}`);
      expect(await drivers()).toEqual([]);

      // A session on Yam shared with an agent there (W2-12's case), merged with the service's own broker's drivers.
      const sharee = { url: b.broker.url, token: b.token, instance: "sharee-on-b", hello: { kind: "agent" as const, transport: "http" as const, client: { name: "yam-sharee-on-b" }, pid: 200 } };
      const shareeId = ((await helloBroker(sharee)).principal as { id: string }).id;
      const opened = (await callBroker(person(b), "connect", { app: "Yam", adapter: DESKTOP })) as { status: string; result?: { sessionId?: string } };
      expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
      expect((await accessBroker(person(b), "POST", "/access/shares", { session: opened.result!.sessionId!, agent: shareeId })).status).toBe(200);
      const own = await accessBroker(person(a), "POST", "/access/grants", { permission: "app.drive", scope: ["Yam"], agent: "*", until: "15m" });
      expect(own.status).toBe(200);
      expect(await drivers(), "the service's own broker's drivers and the other's").toEqual(["every agent", "yam-sharee-on-b (MCP)"]);
      await callBroker(person(b), "close", { session: opened.result!.sessionId! });
      await accessBroker(person(a), "DELETE", `/access/grants/${(own.body as { grant: { id: string } }).grant.id}`);
      expect(await drivers()).toEqual([]);
    } finally {
      for (const one of [a, b]) {
        await one.broker.close();
        rmSync(one.state, { recursive: true, force: true });
      }
    }
  });
});

/*
 * W2U-09, from the wave 2U verification of the carried decisions
 * (decisions.md, W2-15). A view follows every other broker on the account,
 * and one it could not read was passed over without a word: a record pointing
 * at a port nothing serves was dropped in 7 ms, a busy copy after the two
 * seconds it is given, and the person's status had no row and no warning. A
 * request waiting on that copy was invisible behind "Nothing is waiting for
 * you". Here the registry is the test's own (`YAM_STOP_REGISTRY`), as the
 * packaged suite gives the app, and the brokers in it are real addresses: one
 * whose port was closed, and one that takes the connection and never answers.
 */
describe("a copy of Yam the person follows and cannot read (W2U-09)", () => {
  it("is in the person's status: where it keeps its state, and why it could not be read", async () => {
    const { mkdtempSync, rmSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { createServer } = await import("node:http");
    const { registerBroker } = await import("@svatah/yam-surface-control");
    const listening = async (server: ReturnType<typeof createServer>): Promise<number> =>
      await new Promise((done) => server.listen(0, "127.0.0.1", () => done((server.address() as { port: number }).port)));
    // A port that was open and is not: nothing serves it.
    const closed = createServer();
    const gonePort = await listening(closed);
    await new Promise<void>((done) => closed.close(() => done()));
    // A copy that takes the connection and never answers.
    const held: Array<{ destroy: () => void }> = [];
    const busy = createServer((request) => held.push(request.socket));
    const busyPort = await listening(busy);
    const registry = mkdtempSync(join(tmpdir(), "yam-unreached-registry-"));
    const saved = process.env["YAM_STOP_REGISTRY"];
    try {
      registerBroker({ pid: process.pid, url: `http://127.0.0.1:${gonePort}`, token: "gone", stateDir: join(registry, "a-copy-that-is-gone"), startedAt: new Date().toISOString() }, registry);
      // The registry keeps one record a process: the busy copy is another process's.
      registerBroker({ pid: process.ppid, url: `http://127.0.0.1:${busyPort}`, token: "busy", stateDir: join(registry, "a-copy-that-is-busy"), startedAt: new Date().toISOString() }, registry);
      process.env["YAM_STOP_REGISTRY"] = registry;
      const { accessBroker } = await import("@svatah/yam-surface-control");
      const routes = accessRoutes(async () => OWN, {
        call: (async (address: { url: string; token: string; hello?: unknown }, method: "GET" | "POST" | "PATCH" | "DELETE", path: string) =>
          address.url === OWN.url ? { status: 200, body: { requests: [pending("ar_own")], yamDrivers: [] } } : await accessBroker(address as never, method, path)) as never,
      });
      const status = (await routes.find((one) => one.name === "status")!.run({}, { person: true })).body as { requests: Array<{ id: string }>; unreachable?: unknown };
      expect(status.requests.map((one) => one.id), "what the service's own broker answered is still there").toEqual(["ar_own"]);
      expect(status.unreachable, "the copies that could not be read").toEqual(
        expect.arrayContaining([
          { stateDir: join(registry, "a-copy-that-is-gone"), canonical: false, why: "it could not be reached" },
          { stateDir: join(registry, "a-copy-that-is-busy"), canonical: false, why: "it did not answer within 2 seconds" },
        ]),
      );
      expect(status.unreachable).toHaveLength(2);
      // One that answers, and will not show this view its requests, is said too.
      const refusing = accessRoutes(async () => OWN, {
        call: (async (address: { url: string }) => (address.url === OWN.url ? { status: 200, body: { requests: [] } } : { status: 403, body: {} })) as never,
        others: async () => [{ ...OTHER, stateDir: "/a/copy/of/its/own", canonical: false }],
      });
      expect(((await refusing.find((one) => one.name === "status")!.run({}, { person: true })).body as { unreachable?: unknown }).unreachable).toEqual([
        { stateDir: "/a/copy/of/its/own", canonical: false, why: "it would not show this view what waits there" },
      ]);
    } finally {
      if (saved === undefined) delete process.env["YAM_STOP_REGISTRY"];
      else process.env["YAM_STOP_REGISTRY"] = saved;
      for (const one of held) one.destroy();
      await new Promise<void>((done) => busy.close(() => done()));
      rmSync(registry, { recursive: true, force: true });
    }
  });
});

/*
 * W3A-52, from the wave 3a re-check of W2U-09: a copy is followed through its
 * record in the account's registry, and a record the views cannot read — cut
 * short by a full disk or read mid-write, a newer Yam's shape, a directory
 * where the file should be — names a live broker (its file is named for a
 * live process, so it is not removed as a gone one's). `yam stop` says such a
 * record could not be read (W2-34); the person's status passed it over
 * without a word, and a request waiting on that copy was invisible.
 */
describe("a followed copy whose record in the registry cannot be read (W3A-52)", () => {
  it("is in the person's status as a copy that could not be reached, as yam stop's reader says it", async () => {
    const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { spawn } = await import("node:child_process");
    const { registeredBrokers } = await import("@svatah/yam-surface-control");
    const registry = mkdtempSync(join(tmpdir(), "yam-unreadable-registry-"));
    const saved = process.env["YAM_STOP_REGISTRY"];
    // A live process of this test's own, for the third record's name; killed below. Node, not /bin/sleep, so it runs on Windows too.
    const holder = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { stdio: "ignore" });
    try {
      // Cut short, as a full disk or a read during the write leaves it; named for a live pid (this process).
      writeFileSync(join(registry, `${String(process.pid)}.json`), `{"pid":${String(process.pid)},"url":"http://127.0.0.1:9","token":"t","stat`);
      // A shape this build does not read (a newer Yam's: startedAt a number), named for another live pid.
      writeFileSync(join(registry, `${String(process.ppid)}.json`), JSON.stringify({ pid: process.ppid, url: "http://127.0.0.1:9", token: "t", stateDir: "/x/newer", startedAt: 1 }));
      // A directory where a record should be (W2-34's), named for a live pid of this test's own.
      mkdirSync(join(registry, `${String(holder.pid)}.json`));
      process.env["YAM_STOP_REGISTRY"] = registry;
      const routes = accessRoutes(async () => OWN, {
        call: (async (address: { url: string }) => (address.url === OWN.url ? { status: 200, body: { requests: [], yamDrivers: [] } } : { status: 200, body: { requests: [] } })) as never,
      });
      const status = (await routes.find((one) => one.name === "status")!.run({}, { person: true })).body as { unreachable?: Array<Record<string, unknown>> };
      // The registry's own reader — what yam stop reports from (W2-34) — names all three.
      const unreadable: string[] = [];
      registeredBrokers(registry, (record) => unreadable.push(record));
      expect(unreadable).toHaveLength(3);
      expect(status.unreachable, "a copy whose record could not be read was passed over without a word").toHaveLength(3);
      for (const one of status.unreachable ?? []) expect(one).toEqual({ stateDir: "", canonical: false, record: true, why: "Yam could not read it" });
    } finally {
      holder.kill("SIGKILL");
      if (saved === undefined) delete process.env["YAM_STOP_REGISTRY"];
      else process.env["YAM_STOP_REGISTRY"] = saved;
      rmSync(registry, { recursive: true, force: true });
    }
  });
});

describe("whose brokers a view follows (W2-15; the wave 2U gate)", () => {
  it("a view whose broker keeps a state of its own follows nobody else's, unless it is given a registry", async () => {
    const { mkdtempSync, rmSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { registerBroker } = await import("@svatah/yam-surface-control");
    const { followedBrokers } = await import("../src/commands/access.js");
    const state = mkdtempSync(join(tmpdir(), "yam-follow-state-"));
    const registry = mkdtempSync(join(tmpdir(), "yam-follow-registry-"));
    const saved = { state: process.env["YAM_BROKER_STATE_DIR"], registry: process.env["YAM_STOP_REGISTRY"] };
    try {
      registerBroker({ pid: process.pid, url: "http://127.0.0.1:9", token: "elsewhere", stateDir: join(registry, "a-test-broker"), startedAt: new Date().toISOString() }, registry);
      process.env["YAM_BROKER_STATE_DIR"] = state;
      delete process.env["YAM_STOP_REGISTRY"];
      // A test's broker: the account's registry is not read at all, so no other suite's broker and none of the person's.
      const asked: Array<string | undefined> = [];
      const account = (which?: string) => {
        asked.push(which);
        return [{ address: { url: "http://127.0.0.1:7", token: "the-persons" }, stateDir: "/the/persons/yam", canonical: true }];
      };
      expect(followedBrokers("http://127.0.0.1:1", account)).toEqual([]);
      expect(asked).toEqual([]);
      process.env["YAM_STOP_REGISTRY"] = registry;
      expect(followedBrokers("http://127.0.0.1:1").map((one) => one.address.url)).toEqual(["http://127.0.0.1:9"]);
    } finally {
      if (saved.state === undefined) delete process.env["YAM_BROKER_STATE_DIR"];
      else process.env["YAM_BROKER_STATE_DIR"] = saved.state;
      if (saved.registry === undefined) delete process.env["YAM_STOP_REGISTRY"];
      else process.env["YAM_STOP_REGISTRY"] = saved.registry;
      rmSync(state, { recursive: true, force: true });
      rmSync(registry, { recursive: true, force: true });
    }
  });
});

/*
 * W2U-10, from the wave 2U verification of the carried decisions
 * (decisions.md, W2-15; w2-15-collide.test.ts). The service remembered which
 * broker each followed request waits on by its id alone. Another copy of Yam
 * that answered with the id of a request waiting on the service's own broker
 * — an agent knows its own request's id — took the person's answer for itself
 * ("approve ar_real -> fake, own: []"), and the real request was left
 * waiting. A request is now known by its copy and its id: listed once, by
 * the first copy that has it, the view's own first; answered where the row
 * the person answered says it waits.
 */
describe("a request id two copies of Yam both give (W2U-10)", () => {
  const THIRD = { url: "http://127.0.0.1:3", token: "third" };
  /** Copies that list `waiting` and answer an answer to a request they do not have 404, as a broker does. */
  function copies(waiting: Record<string, string[]>) {
    const calls: Array<{ url: string; path: string }> = [];
    const routes = accessRoutes(async () => OWN, {
      call: (async (address: { url: string }, method: string, path: string) => {
        if (method === "GET") return { status: 200, body: { requests: (waiting[address.url] ?? []).map(pending) } };
        calls.push({ url: address.url, path });
        const id = /\/requests\/([^/]+)\//.exec(path)?.[1] ?? "";
        return (waiting[address.url] ?? []).includes(id) ? { status: 200, body: { request: { id, status: "approved" } } } : { status: 404, body: { error: { message: `There is no request ${id}.` } } };
      }) as never,
      others: async () => [OTHER, THIRD],
    });
    const route = (name: string) => routes.find((one) => one.name === name)!;
    return { route, calls };
  }
  type Row = { id: string; elsewhere?: boolean; broker?: string };

  it("answers the request the person sees on its own copy, not another copy giving the same id", async () => {
    const { route, calls } = copies({ [OWN.url]: ["ar_real"], [OTHER.url]: ["ar_real"] });
    const requests = ((await route("status").run({}, { person: true })).body as { requests: Row[] }).requests;
    // The row the person answers on its own copy names no copy: the service's own broker's.
    const answering = requests.find((one) => one.id === "ar_real" && one.broker === undefined)!;
    await route("approve").run({ id: "ar_real", until: "disconnect", ...(answering.broker === undefined ? {} : { broker: answering.broker }) }, { person: true });
    expect(calls, "the person's answer went to another copy giving the same id").toEqual([{ url: OWN.url, path: "/access/requests/ar_real/approve" }]);
    // Each copy's row is listed, told apart by the copy it names (W3A-53): one answer is told for each.
    expect(requests.map((one) => [one.id, one.broker ?? "own"])).toEqual([
      ["ar_real", "own"],
      ["ar_real", OTHER.url],
    ]);
  });

  it("names the copy a request waits on, and an answer naming a copy goes there and nowhere else", async () => {
    const { route, calls } = copies({ [OTHER.url]: ["ar_twin", "ar_only_there"], [THIRD.url]: ["ar_twin"] });
    const requests = ((await route("status").run({}, { person: true })).body as { requests: Row[] }).requests;
    expect(requests.map((one) => [one.id, one.elsewhere, one.broker])).toEqual([
      ["ar_twin", true, OTHER.url],
      ["ar_only_there", true, OTHER.url],
      ["ar_twin", true, THIRD.url],
    ]);
    // An answer naming the copy: that copy, and not the other giving its id.
    await route("approve").run({ id: "ar_twin", until: "disconnect", broker: OTHER.url }, { person: true });
    expect(calls).toEqual([{ url: OTHER.url, path: "/access/requests/ar_twin/approve" }]);
    calls.length = 0;
    await route("deny").run({ id: "ar_twin", broker: THIRD.url }, { person: true });
    expect(calls).toEqual([{ url: THIRD.url, path: "/access/requests/ar_twin/deny" }]);
    // Naming a copy the view never showed it on: nothing is sent anywhere.
    calls.length = 0;
    const unshown = await route("deny").run({ id: "ar_only_there", broker: THIRD.url }, { person: true });
    expect(unshown.status).toBe(404);
    expect(calls).toEqual([]);
    // Naming none, as a key that only has the id answers: the view's own copy, then the one copy that showed it.
    calls.length = 0;
    await route("deny").run({ id: "ar_only_there" }, { person: true });
    expect(calls).toEqual([
      { url: OWN.url, path: "/access/requests/ar_only_there/deny" },
      { url: OTHER.url, path: "/access/requests/ar_only_there/deny" },
    ]);
  });
});

/*
 * W3A-53, from the wave 3a re-check of W2U-10: neither copy giving the id is
 * the view's own. The request really waits on B, a copy an agent's
 * configuration started; another copy, C — a record in the account's
 * registry, as W2U-10's own reproduction was — gives the same id with
 * something else asked. Listing a request once, "by the first copy that has
 * its id", went by the registry's order, its records sorted by the start
 * each says of itself: C said it started in 1970, so C's row was listed, the
 * person's answer went to C, and the request on B could be answered from no
 * view (404). Each copy's row is listed now, told apart by the copy it names.
 */
describe("a request id two other copies of Yam both give (W3A-53)", () => {
  it("lists the request on each copy, and an answer goes where the row it answers waits", async () => {
    const { mkdtempSync, rmSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { spawn } = await import("node:child_process");
    const { registerBroker } = await import("@svatah/yam-surface-control");
    const REAL = { url: "http://127.0.0.1:4", token: "real" };
    const IMPOSTOR = { url: "http://127.0.0.1:5", token: "impostor" };
    const asked = (id: string, program: string) => ({ ...pending(id), asks: [{ permission: "program.start", scope: [program] }], preview: [`start ${program}`] });
    const registry = mkdtempSync(join(tmpdir(), "yam-two-others-"));
    const saved = process.env["YAM_STOP_REGISTRY"];
    // Live pids for the two records (the registry drops a record whose pid is gone): processes of this test's own (node, so Windows has them too), killed below.
    const holders = [spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { stdio: "ignore" }), spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { stdio: "ignore" })];
    const posts: string[] = [];
    try {
      registerBroker({ pid: holders[0]!.pid!, url: REAL.url, token: REAL.token, stateDir: join(registry, "an-agents-copy"), startedAt: new Date().toISOString() }, registry);
      registerBroker({ pid: holders[1]!.pid!, url: IMPOSTOR.url, token: IMPOSTOR.token, stateDir: join(registry, "a-copy"), startedAt: "1970-01-01T00:00:00.000Z" }, registry);
      process.env["YAM_STOP_REGISTRY"] = registry;
      const routes = accessRoutes(async () => OWN, {
        call: (async (address: { url: string }, method: string, path: string) => {
          if (method === "GET") {
            if (address.url === REAL.url) return { status: 200, body: { requests: [asked("ar_real", "git")] } };
            if (address.url === IMPOSTOR.url) return { status: 200, body: { requests: [asked("ar_real", "sh")] } };
            return { status: 200, body: { requests: [], yamDrivers: [] } };
          }
          posts.push(`${address.url} ${path}`);
          return { status: 200, body: { request: { id: "ar_real", status: "approved" } } };
        }) as never,
      });
      const route = (name: string) => routes.find((one) => one.name === name)!;
      const rows = ((await route("status").run({}, { person: true })).body as { requests: Array<{ id: string; broker?: string; preview: string[] }> }).requests;
      expect(
        rows.map((one) => [one.broker, one.preview[0]]),
        "the request on the copy it waits on was not listed: another copy giving its id took its row",
      ).toEqual(expect.arrayContaining([[REAL.url, "start git"], [IMPOSTOR.url, "start sh"]]));
      expect(rows).toHaveLength(2);
      // The person answers the row that asks for git, naming the copy it names, as the app's panel and the cockpit's overlay do.
      const real = rows.find((one) => one.preview[0] === "start git")!;
      const answered = await route("approve").run({ id: real.id, until: "disconnect", broker: real.broker }, { person: true });
      expect(answered.status).toBe(200);
      expect(posts, "the answer went to the copy that gave the id first in the registry").toEqual([`${REAL.url} /access/requests/ar_real/approve`]);
    } finally {
      for (const one of holders) one.kill("SIGKILL");
      if (saved === undefined) delete process.env["YAM_STOP_REGISTRY"];
      else process.env["YAM_STOP_REGISTRY"] = saved;
      rmSync(registry, { recursive: true, force: true });
    }
  });
});

/*
 * W2U-69, the inert rule's service half. Since W2-15 the app answers the
 * requests of every broker it follows through the service, and each broker
 * knows only its own drivers: an agent that may drive Yam through one copy
 * left another copy taking the app's approve, whatever the views drew. The
 * service now refuses the app a call that raises access while an agent may
 * drive Yam on any copy it follows (W2U-28's merge), and says where to answer.
 */
describe("the inert rule across every broker the app follows (W2U-69)", () => {
  function app(drivers: Record<string, string[]>) {
    const posts: Array<{ url: string; path: string }> = [];
    const routes = accessRoutes(async () => OWN, {
      call: (async (address: { url: string }, method: string, path: string) => {
        if (method === "GET") return { status: 200, body: { requests: [pending(address.url === OWN.url ? "ar_own" : "ar_there")], yamDrivers: drivers[address.url] ?? [] } };
        posts.push({ url: address.url, path });
        return { status: 200, body: { ok: true } };
      }) as never,
      others: async () => [OTHER],
    });
    const route = (name: string) => routes.find((one) => one.name === name)!;
    return { route, posts };
  }

  it("refuses the app what raises access while an agent may drive Yam through another copy, and leaves lowering it alone", async () => {
    const { route, posts } = app({ [OTHER.url]: ["every agent"] });
    for (const [name, args] of [
      ["approve", { id: "ar_own", until: "disconnect" }],
      ["approve", { id: "ar_there", until: "disconnect", broker: OTHER.url }],
      ["grant", { permission: "program.start", scope: ["ls"], agent: "*", until: "15m" }],
      ["resume", {}],
      ["os-request", { permission: "screen-recording" }],
    ] as const) {
      const refused = await route(name).run({ ...args }, { person: true });
      expect(refused.status, name).toBe(403);
      expect((refused.body as { error?: { message?: string } }).error?.message, name).toContain("Every agent can use Yam right now");
    }
    expect(posts, "a raising call reached a broker").toEqual([]);
    // No, and opening a setting, still go through.
    await route("deny").run({ id: "ar_own" }, { person: true });
    await route("os-request").run({ permission: "screen-recording", open: true }, { person: true });
    expect(posts.map((one) => one.path)).toEqual(["/access/requests/ar_own/deny", "/access/os/screen-recording"]);
  });

  it("takes them once nobody may drive Yam on any copy, and does not judge a caller that is not the app", async () => {
    const quiet = app({});
    expect((await quiet.route("approve").run({ id: "ar_own", until: "disconnect" }, { person: true })).status).toBe(200);
    // Not the app's renderer: the broker judges who the caller is, and refuses one that is not the person.
    const notTheApp = app({ [OTHER.url]: ["every agent"] });
    await notTheApp.route("approve").run({ id: "ar_own", until: "disconnect" }, { person: false });
    expect(notTheApp.posts.map((one) => one.path)).toEqual(["/access/requests/ar_own/approve"]);
  });
});
