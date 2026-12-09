/**
 * The stop is written first, and a service that does not answer never delays
 * it (PA-08, design §8; W5-1044).
 *
 * PA-08: every trigger writes the stop state to disk and signals the driver
 * helpers directly, "so a busy broker cannot delay it". The chord's and the
 * tray's stop asked Yam's service first and wrote nothing until it answered:
 * a service that was up but did not answer (busy, or its loop blocked) held
 * the stop for as long as the connection stayed open. The window's Stop did
 * the same through its own call to the service.
 *
 * Now every trigger writes the stop into the app's state and every state the
 * registry names, then tells the service under a short limit so it records
 * who stopped and from where, and tells the brokers itself when the service
 * does not answer in time.
 *
 * A fake service of the test's own accepts every connection and never
 * answers. A broker of the test's own, in a registry of the test's own
 * (YAM_TEST_REGISTRY=1 inside a temporary YAM_BROKER_STATE_DIR): each test
 * checks that every path it used is under its temporary directory.
 */
import { createServer, type Server } from "node:http";
import type { Socket } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { brokerStateDir, readStop, registerBroker, registryDir, writeStop } from "@svatah/yam-surface-control";
import { STOPPED_BY } from "@svatah/yam-screens";
import { stopEveryAgent, type ServiceDoor } from "../src/main/residency.js";
import { stoppingWithoutService } from "../src/renderer/stop-without-service.js";
import type { ServiceClient } from "../src/renderer/client.js";

/** PA-08's budget for a stop to be on disk after its trigger. */
const BUDGET_MS = 200;
/** How long the service is given to answer before the brokers are told without it. */
const SERVICE_WITHIN_MS = 1_000;

let root: string;
let broker: string;
let brokerServer: Server;
let hung: Server;
let sockets: Set<Socket>;
let hungDoor: ServiceDoor;
let told: Array<{ path: string; body: unknown }>;
let unregister: () => void;
let pending: Array<Promise<unknown>>;
const saved = { state: process.env["YAM_BROKER_STATE_DIR"], registry: process.env["YAM_TEST_REGISTRY"] };

async function listening(server: Server): Promise<number> {
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return (server.address() as { port: number }).port;
}

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "yam-w5-1044-"));
  process.env["YAM_BROKER_STATE_DIR"] = join(root, "own");
  process.env["YAM_TEST_REGISTRY"] = "1";
  broker = join(root, "broker");
  told = [];
  pending = [];
  brokerServer = createServer((request, response) => {
    let text = "";
    request.on("data", (chunk: Buffer) => (text += chunk.toString()));
    request.on("end", () => {
      told.push({ path: request.url ?? "", body: text === "" ? undefined : JSON.parse(text) });
      response.writeHead(200, { "content-type": "application/json" }).end(request.url === "/hello" ? JSON.stringify({ connection: "c1", principal: { kind: "person" } }) : "{}");
    });
  });
  const brokerPort = await listening(brokerServer);
  unregister = registerBroker({ pid: process.pid, url: `http://127.0.0.1:${String(brokerPort)}`, token: "t", stateDir: broker, startedAt: new Date().toISOString() }, registryDir());
  // The service: up, takes every connection, answers nothing.
  sockets = new Set();
  hung = createServer(() => undefined);
  hung.on("connection", (socket: Socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  hungDoor = { url: `http://127.0.0.1:${String(await listening(hung))}`, token: "t", secret: "s" };
});

afterEach(async () => {
  for (const socket of sockets) socket.destroy();
  await new Promise<void>((done) => hung.close(() => done()));
  // A call still waiting on the service settles once its connection is gone, before its directory is.
  await Promise.allSettled(pending);
  unregister();
  await new Promise<void>((done) => brokerServer.close(() => done()));
  rmSync(root, { recursive: true, force: true });
  for (const [name, value] of [["YAM_BROKER_STATE_DIR", saved.state], ["YAM_TEST_REGISTRY", saved.registry]] as const) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

/** How long after `started` the stop was on disk in `dir`, polled for a second. */
async function writtenAfter(dir: string, started: number): Promise<number> {
  while (Date.now() - started < 1_000) {
    const now = readStop(dir);
    if (now.global || now.agents.length > 0) return Date.now() - started;
    await new Promise((done) => setTimeout(done, 5));
  }
  return Number.POSITIVE_INFINITY;
}

/** Whether `work` settled within `ms`. */
async function within(work: Promise<unknown>, ms: number): Promise<boolean> {
  return await Promise.race([work.then(() => true, () => true), new Promise<boolean>((done) => setTimeout(() => done(false), ms))]);
}

describe("a service that is up but does not answer never delays the stop (W5-1044)", () => {
  it("uses the test's own state and registry, never the account's", () => {
    expect(brokerStateDir().startsWith(`${root}${sep}`)).toBe(true);
    expect(registryDir().startsWith(`${root}${sep}`)).toBe(true);
  });

  for (const [from, by] of [["keys", /^The stop keys \(/], ["tray", /^You \(Yam's tray\)$/]] as const) {
    it(`the ${from === "keys" ? "chord" : "tray"}'s stop is written within 200 ms, and the call returns once the service's time is up`, async () => {
      const started = Date.now();
      const call = stopEveryAgent(hungDoor, from, fetch, { serviceWithin: SERVICE_WITHIN_MS });
      pending.push(call);
      for (const dir of [join(root, "own"), broker]) expect(await writtenAfter(dir, started)).toBeLessThanOrEqual(BUDGET_MS);
      expect(readStop(broker).by).toMatch(by);
      // The service had its second; the call does not wait on it longer than that, and the brokers are told without it.
      expect(await within(call, SERVICE_WITHIN_MS + 500)).toBe(true);
      const done = await call;
      expect(done.registry?.startsWith(`${root}${sep}`)).toBe(true);
      expect(done.said).toBe("Stopped every agent, on 2 brokers.");
      expect(told.find((one) => one.path === "/access/stop")?.body).toMatchObject({ written: done.at });
    });
  }

  it("the window's Stop of one agent, through the main process, is written within 200 ms and names Yam", async () => {
    const started = Date.now();
    const call = stopEveryAgent(hungDoor, "app", fetch, { serviceWithin: SERVICE_WITHIN_MS, agent: "p_one" });
    pending.push(call);
    for (const dir of [join(root, "own"), broker]) expect(await writtenAfter(dir, started)).toBeLessThanOrEqual(BUDGET_MS);
    expect(readStop(broker)).toMatchObject({ global: false, agents: ["p_one"], by: STOPPED_BY.app });
    expect(await within(call, SERVICE_WITHIN_MS + 500)).toBe(true);
    expect((await call).said).toBe("Stopped p_one, on 2 brokers.");
  });

  it("the window hands every Stop to the main process at once, though the service is up and does not answer", async () => {
    const never = new Promise<never>(() => undefined);
    const client = { postAccessStop: async () => await never } as unknown as ServiceClient;
    const asked: Array<{ agent?: string; from?: string; at: number }> = [];
    const started = Date.now();
    const reaching = stoppingWithoutService(client, async (body) => {
      asked.push({ ...body, at: Date.now() - started });
      return { ok: true, stopped: body.agent ?? "every agent", at: new Date().toISOString(), brokers: 2, told: 2, said: "Stopped every agent, on 2 brokers." };
    });
    const call = reaching.postAccessStop({ from: "keys" } as Parameters<ServiceClient["postAccessStop"]>[0]);
    expect(await within(call, BUDGET_MS)).toBe(true);
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({ from: "keys" });
  });
});

describe("a stop written directly and the service's own write of it are one stop (W5-1044)", () => {
  /*
   * The service's stop route writes the stop again into each state, as `yam
   * stop` does, with the same words for who made it (`appStopBy`, held to
   * screens' words by stop-service-gone.test.ts), then tells each broker when
   * it was written, and a broker told keeps the stop on disk as it is.
   */
  async function answering(write: (by: string) => void): Promise<{ door: ServiceDoor; close: () => Promise<void> }> {
    const service = createServer((request, response) => {
      let text = "";
      request.on("data", (chunk: Buffer) => (text += chunk.toString()));
      request.on("end", () => {
        const body = JSON.parse(text === "" ? "{}" : text) as { from?: string };
        write(body.from === "tray" ? STOPPED_BY.tray : STOPPED_BY.app);
        response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ok: true }));
      });
    });
    const port = await listening(service);
    return { door: { url: `http://127.0.0.1:${String(port)}`, token: "t", secret: "s" }, close: async () => await new Promise<void>((done) => service.close(() => done())) };
  }

  it("every agent, from the tray: one global stop, made by the tray, in both states", async () => {
    const service = await answering((by) => {
      for (const dir of [join(root, "own"), broker]) writeStop(dir, { by });
    });
    const done = await stopEveryAgent(service.door, "tray", fetch, { serviceWithin: SERVICE_WITHIN_MS });
    await service.close();
    expect(done.ok).toBe(true);
    for (const dir of [join(root, "own"), broker]) expect(readStop(dir)).toMatchObject({ global: true, agents: [], by: "You (Yam's tray)" });
    // The service told the brokers; the app did not tell them a second time.
    expect(told.filter((one) => one.path === "/access/stop")).toHaveLength(0);
  });

  it("one agent, from the window: named once, made by Yam", async () => {
    const service = await answering((by) => {
      for (const dir of [join(root, "own"), broker]) writeStop(dir, { agent: "p_one", by });
    });
    await stopEveryAgent(service.door, "app", fetch, { serviceWithin: SERVICE_WITHIN_MS, agent: "p_one" });
    await service.close();
    for (const dir of [join(root, "own"), broker]) expect(readStop(dir)).toMatchObject({ global: false, agents: ["p_one"], by: STOPPED_BY.app });
  });
});
