/**
 * The chord's and the tray's Stop with Yam's service gone (PA-08, design §8; W5-1000).
 *
 * Every trigger writes the stop to disk and signals the driver helpers
 * directly, "so a busy broker cannot delay it" (PA-08). With the service
 * stopped, the main process's chord and tray went through the service only:
 * `stopAll` returned when there was no service to ask, and a service that had
 * died answered nothing, so the stop keys and the tray's Stop did nothing and
 * said nothing. Now they take `yam stop`'s path: the registry's brokers, the
 * stop written into each one's state, their helpers signalled, then each
 * broker told.
 *
 * A broker of the test's own, in a registry of the test's own
 * (YAM_TEST_REGISTRY=1 inside a temporary YAM_BROKER_STATE_DIR): no test here
 * reaches the account's registry, and each checks that the one it used is
 * under its temporary directory.
 */
import { createServer, type Server } from "node:http";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readStop, registerBroker, registryDir } from "@svatah/yam-surface-control";
import { STOPPED_BY, stopKeysBy, stopKeysShown } from "@svatah/yam-screens";
import { stopEveryAgent } from "../src/main/residency.js";
import { stopBy } from "../src/main/stop-direct.js";

let root: string;
let broker: string;
let server: Server;
let told: Array<{ path: string; body: unknown; hello: string | undefined }>;
let unregister: () => void;
const saved = { state: process.env["YAM_BROKER_STATE_DIR"], registry: process.env["YAM_TEST_REGISTRY"] };

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "yam-w5-1000-"));
  process.env["YAM_BROKER_STATE_DIR"] = join(root, "own");
  process.env["YAM_TEST_REGISTRY"] = "1";
  broker = join(root, "broker");
  told = [];
  server = createServer((request, response) => {
    let text = "";
    request.on("data", (chunk: Buffer) => (text += chunk.toString()));
    request.on("end", () => {
      told.push({ path: request.url ?? "", body: text === "" ? undefined : JSON.parse(text), hello: request.headers["x-yam-hello"] as string | undefined });
      // A broker's hello answers a connection, which the stop then names.
      response.writeHead(200, { "content-type": "application/json" }).end(request.url === "/hello" ? JSON.stringify({ connection: "c1", principal: { kind: "person" } }) : "{}");
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const port = (server.address() as { port: number }).port;
  // The test's own process stands for the broker: a record whose process is gone is passed over.
  unregister = registerBroker({ pid: process.pid, url: `http://127.0.0.1:${String(port)}`, token: "t", stateDir: broker, startedAt: new Date().toISOString() }, registryDir());
});

afterEach(async () => {
  unregister();
  await new Promise<void>((done) => server.close(() => done()));
  rmSync(root, { recursive: true, force: true });
  for (const [name, value] of [["YAM_BROKER_STATE_DIR", saved.state], ["YAM_TEST_REGISTRY", saved.registry]] as const) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

/** A port nothing listens on: a service that died. */
async function deadPort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((done) => probe.listen(0, "127.0.0.1", done));
  const port = (probe.address() as { port: number }).port;
  await new Promise<void>((done) => probe.close(() => done()));
  return port;
}

const byIn = (dir: string): string | undefined => (JSON.parse(readFileSync(join(dir, "access", "stop.json"), "utf8")) as { by?: string }).by;

/*
 * PA-08 gives a stop 200 ms from its trigger to the disk, and says why it can
 * keep them: nothing comes before the write, so a busy broker or a dead
 * service cannot delay it. The cases held the wall clock to 200 ms, and on the
 * Windows runner, whose disk is slow beside the Chromium suites, they passed
 * only on a retry in 9 runs (among them CI runs 50404961493, 50313776416,
 * 50263846041 and 49318465392): that measured the runner, not the stop.
 * What the stop itself decides is that it is written before anything is
 * waited for, so the cases check that: the stop is on disk, in every state,
 * before the call has yielded once, and the time it names is the time it was
 * written.
 */
async function stopsBeforeItWaits(start: () => ReturnType<typeof stopEveryAgent>): ReturnType<typeof stopEveryAgent> {
  const call = start();
  const before = [join(root, "own"), broker].map((dir) => ({ dir, global: readStop(dir).global }));
  const done = await call;
  expect(before, "written before the call waited on anything").toEqual([join(root, "own"), broker].map((dir) => ({ dir, global: true })));
  expect(readStop(broker).at, "the time the stop names is when it was written").toBe(done.at);
  return done;
}

describe("the main process's chord and tray reach the stop with no service (W5-1000)", () => {
  /*
   * index.ts needs Electron, so its wiring is read: the chord's handler and
   * the tray's item each run `stopAll`, which asks `stopEveryAgent` whatever
   * the door is. It returned when there was no service to ask.
   */
  const main = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "src", "main", "index.ts"), "utf8");
  const stopAll = main.slice(main.indexOf("async function stopAll("), main.indexOf("async function stopAll(") + 600);
  it("stopAll does not return before it stops when no service is open", () => {
    expect(stopAll).toContain("stopEveryAgent(door(),");
    expect(stopAll).not.toMatch(/if \(reached === undefined\) return;/);
  });
  it("the chord's handler and the tray's item run it on Node's loop", () => {
    expect(main).toContain('globalShortcut.register(STOP_CHORD, () => onNodeLoop(() => void stopAll("chord")))');
    expect(main).toContain('else if (line.id === "stop") onNodeLoop(() => void stopAll("tray"));');
  });
});

describe("the stop with the service gone names who made it as every view does (W5-200, W5-1000)", () => {
  it("in screens' words", () => {
    for (const platform of ["darwin", "linux", "win32"] as const) expect(stopBy("keys", platform)).toBe(stopKeysBy(stopKeysShown(platform)));
    expect(stopBy("tray")).toBe(STOPPED_BY.tray);
    expect(stopBy("small-window")).toBe(STOPPED_BY.smallWindow);
    expect(stopBy("app")).toBe(STOPPED_BY.app);
  });
});

describe("with Yam's service gone, the chord and the tray still stop every agent (W5-1000)", () => {
  it("uses the test's own registry, never the account's", () => {
    expect(registryDir().startsWith(`${root}${sep}`)).toBe(true);
  });

  it("the chord's handler, with no service open: the stop is written into the app's state and the registered broker's before anything is waited for (PA-08's 200 ms)", async () => {
    const done = await stopsBeforeItWaits(() => stopEveryAgent(undefined, "keys"));
    expect(done.registry?.startsWith(`${root}${sep}`)).toBe(true);
    expect(byIn(broker)).toMatch(/^The stop keys \(/);
    expect(done.ok).toBe(true);
    expect(done.said).toBe("Stopped every agent, on 2 brokers.");
    // And the broker was told, as the app tells it.
    expect(told.find((one) => one.path === "/access/stop")?.body).toMatchObject({ written: done.at });
  });

  it("the tray's item, with the service dead: the stop is written before the dead service is asked (PA-08's 200 ms) and says the tray made it", async () => {
    const port = await deadPort();
    const done = await stopsBeforeItWaits(() => stopEveryAgent({ url: `http://127.0.0.1:${String(port)}`, token: "t", secret: "s" }, "tray"));
    expect(byIn(broker)).toBe("You (Yam's tray)");
    expect(done.said).toBe("Stopped every agent, on 2 brokers.");
  });

  it("a stop that could not be written says where, and is not ok", async () => {
    // A state whose access folder is a file takes no stop.
    writeFileSync(join(root, "own", "access"), "not a directory");
    const done = await stopEveryAgent(undefined, "keys");
    expect(done.ok).toBe(false);
    expect(readStop(broker).global).toBe(true);
    expect(done.said).toMatch(/^Stopped every agent\. The stop could not be written into .*own: /);
  });
});
