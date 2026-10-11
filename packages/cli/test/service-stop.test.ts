/**
 * A stop the person makes in the app is the person's at every broker (PA-08,
 * computer-control design §3.3, §8; W2-09).
 *
 * The app's chord, its tray and the chip's Stop reach the service's stop
 * route, a trigger like `yam stop`: it writes the stop into every broker's
 * state on the account, and then tells each broker. It told them the way a
 * command line introduces itself — the person at a terminal, which the service
 * is not — so a broker took the service for an unattributed command line,
 * wrote that over the stop file and logged the person's stop as made by it:
 * "Unattributed command line · pid 57655" (the wave 2 verification's chord
 * probe, three presses in ten under load and every one with the broker idle).
 * Every other route the service forwards reaches the broker as the app when
 * the caller is the person, and as the service otherwise; so does the stop.
 *
 * The broker here is a stand-in that answers the introduction and the stop
 * and keeps what each connection said it was. A real broker grants the app's
 * channel only to a service the Yam app started, which the app's own e2e
 * shows ("the chip stops every agent and resumes them", shell.spec.ts).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CONNECTION_HEADER, registerBroker, stopPath } from "@svatah/yam-surface-control";
import { accessRoutes } from "../src/access-routes.js";

let root: string;
let stateDir: string;
let server: Server;
let url: string;
/** What each connection said it was, by the connection the stand-in gave it. */
const introduced = new Map<string, Record<string, unknown>>();
/** The stops the stand-in was told, and on which connection. */
const told: string[] = [];
/** What each of those notices said. */
const said: Array<Record<string, unknown>> = [];
const before: Record<string, string | undefined> = {};

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "yam-service-stop-"));
  stateDir = join(root, "broker");
  server = createServer((request, response) => {
    let text = "";
    request.on("data", (chunk) => (text += String(chunk)));
    request.on("end", () => {
      const reply = (status: number, body: unknown): void => {
        response.writeHead(status, { "content-type": "application/json" });
        response.end(JSON.stringify(body));
      };
      if (request.method === "POST" && request.url === "/hello") {
        const connection = `c_${String(introduced.size + 1)}`;
        introduced.set(connection, JSON.parse(text) as Record<string, unknown>);
        reply(200, { connection, principal: { kind: "unattributed", label: "a stand-in's caller" } });
        return;
      }
      if (request.method === "POST" && request.url === "/access/stop") {
        told.push(String(request.headers[CONNECTION_HEADER] ?? ""));
        said.push(JSON.parse(text === "" ? "{}" : text) as Record<string, unknown>);
        reply(200, { ok: true });
        return;
      }
      reply(404, { error: "not-here" });
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  url = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  /*
   * The stand-in is the one broker in a registry of this file's own, named by
   * this process, which is alive: the stop reaches no other broker, and its
   * own state is a directory of this file's too.
   */
  const registry = join(root, "registry");
  registerBroker({ pid: process.pid, url, token: "t", stateDir, startedAt: new Date().toISOString() }, registry);
  for (const name of ["YAM_STOP_REGISTRY", "YAM_BROKER_STATE_DIR"]) before[name] = process.env[name];
  process.env["YAM_STOP_REGISTRY"] = registry;
  process.env["YAM_BROKER_STATE_DIR"] = join(root, "own");
});

afterAll(async () => {
  await new Promise<void>((done) => server.close(() => done()));
  for (const [name, value] of Object.entries(before)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  rmSync(root, { recursive: true, force: true });
});

const stopRoute = () => accessRoutes(async () => ({ url, token: "t" })).find((one) => one.name === "stop")!;

describe("the service's stop, at every broker (W2-09)", () => {
  it("tells each broker the stop is the app's when the person made it, so the broker records the person", async () => {
    const answer = await stopRoute().run({}, { person: true });
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    expect(told, "the broker was not told").toHaveLength(1);
    expect(introduced.get(told[0]!), "the broker was told by a command line, not the app").toMatchObject({ kind: "person", channel: "app", transport: "service" });
    // The file the service wrote first says the same.
    expect((JSON.parse(readFileSync(stopPath(stateDir), "utf8")) as { by?: string }).by).toBe("You (Yam)");
  });

  it("tells each broker the stop is the service's when anyone else made it", async () => {
    await stopRoute().run({}, { person: false });
    expect(told).toHaveLength(2);
    expect(introduced.get(told[1]!), "the broker was told by a command line, not the service").toMatchObject({ kind: "unattributed", transport: "service" });
  });

  /*
   * W2-48: the notice says when the stop it tells of was written into the
   * broker's state, so a broker whose person resumed before the notice came
   * leaves the stop lifted rather than writing it again.
   */
  it("tells each broker when its stop was written (W2-48)", async () => {
    await stopRoute().run({}, { person: true });
    const at = (JSON.parse(readFileSync(stopPath(stateDir), "utf8")) as { at?: string }).at;
    expect(at).toBeDefined();
    expect(said.at(-1), "the notice did not say when the stop was written").toMatchObject({ written: at });
  });
});
