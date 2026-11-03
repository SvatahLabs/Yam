/**
 * The app's resume reaches every broker its stop reached (W5-334; PA-08,
 * PA-21).
 *
 * The service's stop is a trigger like `yam stop`: it writes the stop into the
 * state of every broker on the account and tells each. Its resume went only
 * to the service's own broker, so after the app's "Let agents act again" (its
 * Access, chip, palette and small window) or its tray's, the agents of every
 * other broker stayed stopped while the app said they could act.
 *
 * Here two real brokers, each with a state directory of this file's own, in
 * a registry of this file's own (`YAM_STOP_REGISTRY`, as a suite gives the
 * app it drives): a stop through the service's route, then a resume through
 * it. Each broker is told the stop on its own disk (c41's rule, W5-392), and
 * the answer says what came of it on each (W5-391's words).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  accessBroker,
  createAdapterFactory,
  generateToken,
  readStop,
  registerBroker,
  startBroker,
  stopPath,
  writeStop,
  type ProcessFacts,
  type RunningBroker,
} from "@svatah/yam-surface-control";
import { accessRoutes } from "../src/access-routes.js";

const DESKTOP = process.platform === "darwin" ? "ax" : process.platform === "win32" ? "uia" : "atspi";
const proc = (pid: number, parent: number, extra: Partial<ProcessFacts> = {}): ProcessFacts => ({
  pid, parent, start: `t${pid}`, executable: "/usr/bin/node", command: ["node"], session: 10, group: pid, terminal: 34816, foreground: pid, stdinTerminal: true, stdoutTerminal: true, ...extra,
});
const tree = new Map([proc(1, 0, { session: 1, terminal: 0 }), proc(10, 1, { executable: "/bin/bash" }), proc(30, 10, { group: 30, foreground: 30 })].map((one) => [one.pid, one]));
const table = { verifies: true, read: async (pid: number) => tree.get(pid), ownsConnection: async (pid: number) => tree.has(pid) };
const surface = () =>
  ({ kind: "web", capabilities: () => ({}), open: async () => undefined, targetProcesses: async () => [], close: async () => undefined, snapshot: async () => ({ tree: "", hash: "h", nodes: [] }), act: async () => ({ ok: true }), read: async () => "", check: async () => ({ ok: true }), describe: async () => ({}), screenshot: async () => undefined }) as never;
/* A real broker grants the app's channel only to the app's own service, so the person here is at a terminal. */
const PERSON = { kind: "person" as const, channel: "terminal" as const, transport: "cli" as const, pid: 30 };

let root: string;
let own: { state: string; token: string; broker: RunningBroker };
let other: { state: string; token: string; broker: RunningBroker };
const before: Record<string, string | undefined> = {};

async function brokerIn(name: string) {
  const state = join(root, name);
  const token = generateToken();
  const broker = await startBroker({ token, stateDir: state, processTable: table, registeredAdapters: ["playwright", DESKTOP], factory: createAdapterFactory(async () => surface(), () => ["playwright", DESKTOP]) });
  return { state, token, broker };
}

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "yam-service-resume-every-"));
  for (const name of ["YAM_BROKER_STATE_DIR", "YAM_STOP_REGISTRY", "YAM_TEST_REGISTRY"]) before[name] = process.env[name];
  own = await brokerIn("own");
  other = await brokerIn("other");
  const registry = join(own.state, "registry");
  // A record is kept by its pid: this process for the service's own, its parent for the other, both live.
  registerBroker({ pid: process.pid, url: own.broker.url, token: own.token, stateDir: own.state, startedAt: new Date().toISOString() }, registry);
  registerBroker({ pid: process.ppid, url: other.broker.url, token: other.token, stateDir: other.state, startedAt: new Date().toISOString() }, registry);
  process.env["YAM_BROKER_STATE_DIR"] = own.state;
  process.env["YAM_TEST_REGISTRY"] = "1";
  process.env["YAM_STOP_REGISTRY"] = registry;
});
afterAll(async () => {
  await own.broker.close();
  await other.broker.close();
  for (const [name, value] of Object.entries(before)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  rmSync(root, { recursive: true, force: true });
});
beforeEach(() => {
  for (const one of [own, other]) rmSync(stopPath(one.state), { force: true });
});

/** The service's access routes over the service's own broker; each resume it sends, by broker, is kept. */
function service(beforeSend: (url: string) => void = () => undefined) {
  const sent: Array<{ url: string; body: Record<string, unknown> | undefined }> = [];
  const routes = accessRoutes(async () => ({ url: own.broker.url, token: own.token }), {
    call: (async (address: { url: string; token: string }, method: "GET" | "POST" | "PATCH" | "DELETE", path: string, body?: Record<string, unknown>) => {
      if (path === "/access/resume") {
        sent.push({ url: address.url, body });
        beforeSend(address.url);
      }
      return await accessBroker({ url: address.url, token: address.token, instance: `service-${String(sent.length)}`, hello: PERSON }, method, path, body);
    }) as never,
  });
  const route = (name: string) => routes.find((one) => one.name === name)!;
  return { stop: route("stop"), resume: route("resume"), sent };
}

describe("the app's resume reaches every broker its stop reached (W5-334)", () => {
  it("lifts the stop on each, naming each broker's own, and says it did on both", async () => {
    const app = service();
    expect((await app.stop.run({}, { person: true })).status).toBe(200);
    const stops = { own: readStop(own.state), other: readStop(other.state) };
    expect(stops.own.global && stops.other.global, `the stop on each broker's disk: ${JSON.stringify(stops)}`).toBe(true);

    const answer = await app.resume.run({}, { person: true });
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    expect(existsSync(stopPath(own.state)), "the service's own broker's stop").toBe(false);
    expect(existsSync(stopPath(other.state)), "the other broker's stop").toBe(false);
    expect(app.sent).toEqual(
      expect.arrayContaining([
        { url: own.broker.url, body: { at: stops.own.at } },
        { url: other.broker.url, body: { at: stops.other.at } },
      ]),
    );
    expect(app.sent).toHaveLength(2);
    expect(answer.body).toMatchObject({ ok: true, resumed: 2, waiting: 0, said: "Agents may act again, on 2 brokers." });
  });

  it("says where a broker refused, and that agents may act again on the others", async () => {
    expect((await service().stop.run({}, { person: true })).status).toBe(200);
    // The person stops again on the other broker after the service read its stop, and before the resume reaches it.
    let newer = "";
    const app = service((url) => {
      if (url === other.broker.url) newer = writeStop(other.state, { by: "You (terminal)", now: Date.parse(readStop(other.state).at!) + 1_000 }).at!;
    });
    const answer = await app.resume.run({}, { person: true });
    expect(answer.status, JSON.stringify(answer.body)).toBe(409);
    expect(existsSync(stopPath(own.state)), "the service's own broker's stop").toBe(false);
    expect(readStop(other.state), "the newer stop, on the other broker's disk").toMatchObject({ global: true, at: newer });
    expect((answer.body as { error?: { message?: string } }).error?.message).toBe(
      "Agents may act again on 1 of 2 brokers. On the other: Agents were stopped again after you chose to resume, so they stay stopped. Resume again to let them act.",
    );
    expect(answer.body).toMatchObject({ resumed: 1, waiting: 0 });
  });

  it("names the stop Access showed on every broker, so a stop the person made after it stays on each (W5-430)", async () => {
    expect((await service().stop.run({}, { person: true })).status).toBe(200);
    const shown = readStop(own.state).at!;
    // The person presses the stop keys after choosing to resume, before the renderer's resume reaches the service: a newer stop on both.
    for (const one of [own, other]) writeStop(one.state, { by: "You (Yam, with the stop keys)", now: Date.parse(readStop(one.state).at!) + 1_000 });
    const newer = { own: readStop(own.state).at, other: readStop(other.state).at };
    const app = service();
    const answer = await app.resume.run({ at: shown }, { person: true });
    expect(answer.status, JSON.stringify(answer.body)).toBe(409);
    expect({ own: readStop(own.state).at, other: readStop(other.state).at }, "the newer stop stays on each").toEqual(newer);
    expect(app.sent).toEqual([
      { url: own.broker.url, body: { at: shown } },
      { url: other.broker.url, body: { at: shown } },
    ]);
    expect((answer.body as { error?: { message?: string } }).error?.message).toBe(
      "Agents were stopped again after you chose to resume, so they stay stopped. Resume again to let them act.",
    );
  });
});
