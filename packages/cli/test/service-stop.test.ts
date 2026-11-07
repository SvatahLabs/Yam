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
import { execFileSync, spawn } from "node:child_process";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CONNECTION_HEADER, registerBroker, stopPath, writeStop } from "@svatah/yam-surface-control";
import { STOPPED_BY, stopKeysBy, stopKeysShown } from "@svatah/yam-screens";
import { accessRoutes } from "../src/access-routes.js";

/** Lets a reading that waits on a named pipe go, a while on (W2U-38). */
const OPEN_PIPES = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "surface-control", "test", "fixtures", "open-pipes.mjs");

let root: string;
let registry: string;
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
  registry = join(root, "registry");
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
   * W5-200: the app's chord, its tray and its small window each say which
   * they are, and the stop records it, so every view can say which stopped
   * the agents. All three, and Access's Stop, recorded "You (Yam)". What a
   * caller that is not the person says it is changes nothing.
   */
  it.each([
    ["keys", stopKeysBy(stopKeysShown(process.platform))],
    ["tray", STOPPED_BY.tray],
    ["small-window", STOPPED_BY.smallWindow],
    [undefined, STOPPED_BY.app],
    ["anything else", STOPPED_BY.app],
  ])("records which of the app's ways made the stop: %s (W5-200)", async (from, by) => {
    const answer = await stopRoute().run(from === undefined ? {} : { from }, { person: true });
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    expect((JSON.parse(readFileSync(stopPath(stateDir), "utf8")) as { by?: string }).by).toBe(by);
  });

  it("records the service, whatever a caller that is not the person says it is (W5-200)", async () => {
    await stopRoute().run({ from: "tray" }, { person: false });
    expect((JSON.parse(readFileSync(stopPath(stateDir), "utf8")) as { by?: string }).by).toBe(STOPPED_BY.service);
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

  /*
   * W2U-38, from the wave 2U re-check of W2-34: a named pipe called
   * `<pid>.json` in the registry held the service's stop route — what the
   * app's chord, tray and chip call — for as long as nothing opened the pipe
   * to write: 20 s in the re-check, until the checker did, with no stop
   * written and the service, which has one thread, answering nothing else. A
   * child of this test lets the pipe go five seconds on, so a stop that waits
   * on it is timed rather than left holding the run.
   */
  it.runIf(process.platform !== "win32")("answers at once, stops what it can and names a broker's record that is a named pipe (W2U-38)", async () => {
    // Named for a process that is running: this one's parent.
    const pipe = join(registry, `${String(process.ppid)}.json`);
    execFileSync("mkfifo", ["-m", "600", pipe]);
    const opener = spawn(process.execPath, [OPEN_PIPES, "5000", pipe], { stdio: "ignore" });
    try {
      for (const dir of [join(root, "own"), stateDir]) rmSync(stopPath(dir), { force: true });
      const notices = told.length;
      const started = Date.now();
      const answer = await stopRoute().run({}, { person: true });
      expect(Date.now() - started, "the stop route waited on a named pipe").toBeLessThan(2_500);
      expect(answer.status, JSON.stringify(answer.body)).toBe(500);
      expect((answer.body as { failed?: unknown }).failed).toEqual([{ stateDir: pipe, reason: expect.stringContaining("it is a named pipe, not a file") }]);
      expect(existsSync(stopPath(join(root, "own"))), "the stop was not written into the service's own state").toBe(true);
      expect(existsSync(stopPath(stateDir)), "the stop was not written into the registered broker's state").toBe(true);
      expect(told.length - notices, "the registered broker was not told").toBe(1);
    } finally {
      opener.kill();
      rmSync(pipe, { force: true });
    }
  }, 30_000);

  /*
   * W2U-38's other half, design §8's order: the route asked for the
   * service's own broker before it did anything — finding it, and waiting
   * for it while it is busy — and wrote the stop, which needs no broker,
   * only then.
   */
  it("writes the stop and answers without waiting for the service's own broker (W2U-38)", async () => {
    rmSync(stopPath(join(root, "own")), { force: true });
    const never = accessRoutes(() => new Promise<never>(() => undefined)).find((one) => one.name === "stop")!;
    const answer = await Promise.race([never.run({}, { person: true }), new Promise<undefined>((done) => setTimeout(() => done(undefined), 5_000))]);
    expect(answer, "the stop waited for a broker that never answered").toBeDefined();
    expect(existsSync(stopPath(join(root, "own"))), "the stop was not written into the service's own state").toBe(true);
  }, 30_000);
  /*
   * W5-1020, the macOS guest's p2e: the app writes the stop first and then
   * tells the service, whose route wrote it again with a later time, 25 to
   * 116 ms on. The app's "Let agents act again" named the stop the app wrote,
   * the broker found a later one on disk and refused it as a stop made after
   * the person chose to resume (STOPPED_AGAIN): agents stayed stopped. The
   * app now says when it wrote the stop, and a state that still holds that
   * stop keeps its time; one stopped later than that is written again as before.
   */
  it("keeps the time of the stop the app wrote, and writes one stopped since anew (W5-1020)", async () => {
    const dirs = [join(root, "own"), stateDir];
    for (const dir of dirs) rmSync(stopPath(dir), { force: true });
    const made = Date.now() - 5_000;
    for (const dir of dirs) writeStop(dir, { by: "You (Yam)", now: made });
    const written = new Date(made).toISOString();
    await stopRoute().run({ from: "keys", written }, { person: true });
    for (const dir of dirs) expect((JSON.parse(readFileSync(stopPath(dir), "utf8")) as { at?: string }).at, dir).toBe(written);
    writeStop(stateDir, { by: "You (terminal)", now: made + 1_000 });
    await stopRoute().run({ from: "keys", written }, { person: true });
    expect(Date.parse((JSON.parse(readFileSync(stopPath(stateDir), "utf8")) as { at?: string }).at ?? ""), "a stop made since was given the app's time").toBeGreaterThan(made + 1_000);
    expect((JSON.parse(readFileSync(stopPath(join(root, "own")), "utf8")) as { at?: string }).at).toBe(written);
  });
});
