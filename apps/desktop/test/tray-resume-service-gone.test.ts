/**
 * The tray's "Let agents act again" with Yam's service gone (PA-08, PA-21; W5-1073).
 *
 * With the service gone and a stop in place, the tray could stop (W5-1000)
 * but not resume: its item was greyed, since the stop on disk names no
 * caller, and `resumeAll` returned when there was no service to ask. So a
 * person who stopped from the tray had to open a terminal to undo it (g8 s1i).
 * Now the tray's own click resumes as `yam access resume` does, in the stop's
 * order: the app's own broker state first, which no broker serves while the
 * service is gone, so it is lifted on disk; then each broker the registry
 * names, told as the app, naming the stop on its own disk, each judging for
 * itself that the caller is the person.
 *
 * Nothing but that click reaches it: no IPC channel, service route, command
 * line or link (the wiring is read below).
 *
 * A broker of the test's own, in a registry of the test's own
 * (YAM_TEST_REGISTRY=1 inside a temporary YAM_BROKER_STATE_DIR): no test here
 * reaches the account's registry, and each checks that what it used is under
 * its temporary directory.
 */
import { createServer, type Server } from "node:http";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { brokerStateDir, readStop, registerBroker, registryDir, writeStop } from "@svatah/yam-surface-control";
import { resumeEveryAgent, trayMenu } from "../src/main/residency.js";
import { stopOnDisk } from "../src/main/stop-direct.js";

let root: string;
let broker: string;
let server: Server;
let told: Array<{ path: string; body: unknown; ownStoppedThen: boolean }>;
let answer: { status: number; body: unknown };
let unregister: () => void;
const saved = { state: process.env["YAM_BROKER_STATE_DIR"], registry: process.env["YAM_TEST_REGISTRY"], stop: process.env["YAM_STOP_REGISTRY"] };

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "yam-w5-1073-"));
  process.env["YAM_BROKER_STATE_DIR"] = join(root, "own");
  process.env["YAM_TEST_REGISTRY"] = "1";
  delete process.env["YAM_STOP_REGISTRY"];
  broker = join(root, "broker");
  told = [];
  answer = { status: 200, body: { ok: true } };
  server = createServer((request, response) => {
    let text = "";
    request.on("data", (chunk: Buffer) => (text += chunk.toString()));
    request.on("end", () => {
      // Whether the app's own state still held its stop when this broker was told: the order.
      told.push({ path: request.url ?? "", body: text === "" ? undefined : JSON.parse(text), ownStoppedThen: readStop(join(root, "own")).global });
      if (request.url === "/hello") {
        response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ connection: "c1", principal: { kind: "person" } }));
        return;
      }
      response.writeHead(answer.status, { "content-type": "application/json" }).end(JSON.stringify(answer.body));
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const port = (server.address() as { port: number }).port;
  // The test's own process stands for the broker: a record whose process is gone is passed over.
  unregister = registerBroker({ pid: process.pid, url: `http://127.0.0.1:${String(port)}`, token: "t", stateDir: broker, startedAt: new Date().toISOString() }, registryDir());
  // The stop the tray made with the service gone, in both states (W5-1000).
  for (const dir of [join(root, "own"), broker]) writeStop(dir, { by: "You (Yam's tray)" });
});

afterEach(async () => {
  unregister();
  await new Promise<void>((done) => server.close(() => done()));
  rmSync(root, { recursive: true, force: true });
  for (const [name, value] of [["YAM_BROKER_STATE_DIR", saved.state], ["YAM_TEST_REGISTRY", saved.registry], ["YAM_STOP_REGISTRY", saved.stop]] as const) {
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

/** Every file under a directory, for the check that nothing was written outside the test's own. */
function filesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((one) => one.isFile())
    .map((one) => join(one.parentPath, one.name));
}

describe("with Yam's service gone, the tray's item is there to press (W5-1073)", () => {
  it("uses the test's own state and registry, never the account's", () => {
    expect(brokerStateDir().startsWith(`${root}${sep}`)).toBe(true);
    expect(registryDir().startsWith(`${root}${sep}`)).toBe(true);
    expect(existsSync(join(root, "own", "access", "stop.json"))).toBe(true);
  });

  it("the menu read from the stop on disk offers 'Let agents act again', and not the stop", () => {
    const lines = trayMenu(stopOnDisk());
    expect(lines.find((one) => one.id === "resume")).toMatchObject({ label: "Let agents act again", enabled: true });
    expect(lines.find((one) => one.id === "stop")?.enabled).toBe(false);
    expect(lines[0]?.label).toBe("Agents are stopped");
  });

  it("but a service's status that does not name the person still greys it, as before", () => {
    expect(trayMenu({ stop: { global: true }, you: { kind: "agent" } }).find((one) => one.id === "resume")?.enabled).toBe(false);
    expect(trayMenu({ stop: { global: true } }).find((one) => one.id === "resume")?.enabled).toBe(false);
  });
});

describe("with Yam's service gone, the tray's resume lets agents act again (W5-1073)", () => {
  it("no service open: the app's own state is lifted on disk first, then the registered broker is told as the app, naming its stop", async () => {
    const shown = readStop(broker).at;
    const done = await resumeEveryAgent(undefined);
    expect(done).toMatchObject({ ok: true });
    expect(readStop(join(root, "own")).global).toBe(false);
    expect(existsSync(join(root, "own", "access", "stop.json"))).toBe(false);
    const resume = told.find((one) => one.path === "/access/resume");
    expect(resume?.body).toEqual({ at: shown });
    // The order: the app's own state had no stop left when the broker was told.
    expect(resume?.ownStoppedThen).toBe(false);
    // Told as the app, the person's channel: the broker judges that for itself.
    expect(JSON.stringify(told.find((one) => one.path === "/hello")?.body)).toContain('"channel":"app"');
    // The tray reads the disk again: the stop is gone, so Stop is there and the resume is not.
    const lines = trayMenu(stopOnDisk());
    expect(lines.find((one) => one.id === "stop")?.enabled).toBe(true);
    expect(lines.find((one) => one.id === "resume")?.enabled).toBe(false);
  });

  it("the service dead (its port closed): the same", async () => {
    const port = await deadPort();
    const done = await resumeEveryAgent({ url: `http://127.0.0.1:${String(port)}`, token: "t", secret: "s" });
    expect(done.ok).toBe(true);
    expect(readStop(join(root, "own")).global).toBe(false);
    expect(told.some((one) => one.path === "/access/resume")).toBe(true);
  });

  it("a broker that refuses keeps its stop, and the tray says the broker's words", async () => {
    answer = { status: 409, body: { ok: false, error: { code: "STALE_REFERENCE", message: "You stopped agents again after this resume was asked; they stay stopped." } } };
    const done = await resumeEveryAgent(undefined);
    expect(done.ok).toBe(false);
    expect(done.said).toContain("they stay stopped");
    // The app's own state, which no broker serves, was the person's to lift; the refusing broker's stop stays.
    expect(readStop(join(root, "own")).global).toBe(false);
    expect(readStop(broker).global).toBe(true);
  });

  it("writes nothing outside the test's own directory", async () => {
    await resumeEveryAgent(undefined);
    for (const file of filesUnder(root)) expect(file.startsWith(`${root}${sep}`)).toBe(true);
    expect(registryDir().startsWith(`${root}${sep}`)).toBe(true);
  });
});

describe("only the person's own click on the tray's item reaches it (W5-1073)", () => {
  /*
   * index.ts needs Electron, so its wiring is read: the resume on disk is
   * reached from the tray item's click alone, through `resumeAll`, which no
   * longer returns when there is no service to ask.
   */
  const here = dirname(fileURLToPath(import.meta.url));
  const main = readFileSync(join(here, "..", "src", "main", "index.ts"), "utf8");
  const preload = readFileSync(join(here, "..", "src", "preload", "index.ts"), "utf8");
  const resumeAll = main.slice(main.indexOf("async function resumeAll"), main.indexOf("function showMainWindow"));

  it("resumeAll asks resumeEveryAgent whatever the door is", () => {
    expect(resumeAll).toContain("resumeEveryAgent(door(), fetch, runYam)");
    expect(resumeAll).not.toMatch(/if \(reached === undefined\) return;/);
  });

  it("is called from the tray item's click and nowhere else", () => {
    expect(main.split("resumeAll(").length - 1).toBe(2);
    expect(main).toContain('else if (line.id === "resume") onNodeLoop(() => void resumeAll());');
    expect(main.split("resumeEveryAgent(").length - 1).toBe(1);
    expect(main).not.toContain("resumeWithoutService");
  });

  it("no IPC channel, preload bridge or link names a resume", () => {
    expect(main).not.toMatch(/ipcMain\.(handle|on)\("[^"]*resume/i);
    /*
     * The one resume the preload names is a listener (W5-1202): main says the
     * tray's resume to the window, one way, as it says a stop it wrote. The
     * window can call nothing that resumes: no invoke or send names one.
     */
    expect(preload).not.toMatch(/ipcRenderer\.(invoke|send|sendSync|postMessage)\("[^"]*resume/i);
    const named = preload.split("\n").filter((line) => /resume/i.test(line));
    for (const line of named) expect(line, line).toMatch(/onResumedOnDisk|ipcRenderer\.(on|off)\("access:resumed-on-disk", handler\)|A resume main wrote/);
  });
});
