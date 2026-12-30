/**
 * The Yam app owns the broker (D3, RC-1; YB-04, YB-06, YB-07).
 *
 * Every client used to start a missing broker under itself, and stop one from
 * another build, so which program macOS held to the permissions depended on
 * who called first. These run `connectToBroker` and `adoptBroker` against
 * brokers that are small HTTP servers of this file's own, in a state directory
 * of its own, with the app's record, the opener and the spawn replaced by
 * fakes that record what they were asked. Nothing here opens an app or starts
 * a real broker.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { spawn, type ChildProcess } from "node:child_process";
import { createServer, type Server } from "node:http";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { catalogueFingerprint } from "@svatah/yam-contract";
import { isProcessAlive, readBrokerDescriptor, removeBrokerDescriptor, writeBrokerDescriptor, type AppOwner, type BrokerDescriptor } from "@svatah/yam-surface-control";
import { adoptBroker, anotherBuildSentence, connectToBroker, forgetAdoptionLooked, openAppArgv, takeOverLeftBroker, type BrokerOwnerSeams } from "../src/commands/surface-control.js";
import { findYamApp, INSTALLED_APP } from "../src/app-owner-live.js";

const posix = process.platform !== "win32";
const servers: Server[] = [];
const children: ChildProcess[] = [];
let root: string;
let state: string;
let before: string | undefined;
let beforeApp: string | undefined;

/** A broker that answers its health, of this contract or another. */
async function fakeBroker(options: { readonly contract?: string; readonly sessions?: number; readonly pid?: number; readonly startedBy?: string } = {}): Promise<BrokerDescriptor> {
  const server = createServer((request, response) => {
    if (request.url === "/health") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ ok: true, sessions: options.sessions ?? 0, contract: options.contract ?? catalogueFingerprint(), startedBy: options.startedBy ?? "a fake", pid: options.pid ?? process.pid }));
      return;
    }
    response.writeHead(404);
    response.end();
  });
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const port = (server.address() as { port: number }).port;
  return { url: `http://127.0.0.1:${String(port)}`, token: "t", pid: options.pid ?? process.pid, startedAt: new Date().toISOString() };
}

/** A process that is not this one, alive until the test ends: an "app", or a broker nobody may stop. */
function aProcess(): number {
  const child = spawn(process.execPath, ["-e", "setTimeout(() => undefined, 600000)"], { stdio: "ignore" });
  children.push(child);
  return child.pid!;
}

const quiet = { out: () => undefined, err: () => undefined };
const said: string[] = [];
const io = { out: (line: string) => void said.push(line), err: (line: string) => void said.push(line) };

/** Seams that fail the test if a broker is spawned or an app opened, unless the test says otherwise. */
function seams(more: BrokerOwnerSeams = {}): BrokerOwnerSeams & { spawned: Array<readonly string[]>; opened: Array<readonly string[]> } {
  const spawned: Array<readonly string[]> = [];
  const opened: Array<readonly string[]> = [];
  return {
    spawned,
    opened,
    readOwner: () => undefined,
    spawnBroker: (command, args) => {
      spawned.push([command, ...args]);
      return { exitCode: null, unref: () => undefined };
    },
    open: (argv) => void opened.push(argv),
    appWaitMs: 1_500,
    openWaitMs: 1_500,
    ...more,
  };
}

beforeAll(() => {
  before = process.env["YAM_BROKER_STATE_DIR"];
  beforeApp = process.env["YAM_BROKER_APP_PID"];
  root = mkdtempSync(join(tmpdir(), "yam-broker-owner-"));
  state = join(root, "state");
  mkdirSync(state, { recursive: true });
  process.env["YAM_BROKER_STATE_DIR"] = state;
});

afterEach(() => {
  said.length = 0;
  removeBrokerDescriptor();
  delete process.env["YAM_BROKER_APP_PID"];
  forgetAdoptionLooked();
});

afterAll(async () => {
  for (const one of children) one.kill("SIGKILL");
  await Promise.all(servers.map((one) => new Promise((done) => one.close(done))));
  if (before === undefined) delete process.env["YAM_BROKER_STATE_DIR"];
  else process.env["YAM_BROKER_STATE_DIR"] = before;
  if (beforeApp !== undefined) process.env["YAM_BROKER_APP_PID"] = beforeApp;
  rmSync(root, { recursive: true, force: true });
});

describe.runIf(posix)("a client waits for the app's broker while the app runs (D3)", () => {
  it("does not spawn one, and takes the app's once it is there", async () => {
    const app: AppOwner = { pid: aProcess(), startedAt: new Date().toISOString(), appPath: "/Applications/Yam.app" };
    const theApps = await fakeBroker();
    const fake = seams({ readOwner: () => app, ownerLive: () => true, appWaitMs: 5_000 });
    setTimeout(() => writeBrokerDescriptor({ ...theApps, appPid: app.pid }), 400);
    const found = await connectToBroker(io, { owner: fake });
    expect(found.url).toBe(theApps.url);
    expect(fake.spawned).toEqual([]);
    expect(fake.opened).toEqual([]);
    expect(said.join("\n")).toContain("Yam (/Applications/Yam.app) is running; waiting for its background service");
  });

  it("never stops a broker the running app holds, and names both paths", async () => {
    const app = aProcess();
    const held = aProcess();
    const other = await fakeBroker({ contract: "another-contract", pid: held, startedBy: "Yam.app 0.1.9" });
    writeBrokerDescriptor({ ...other, appPid: app, appPath: "/Applications/Yam.app", bin: "/Applications/Yam.app/Contents/Resources/yam/dist/bin.js" });
    const fake = seams();
    const refused = await connectToBroker(quiet, { owner: fake }).then(
      () => undefined,
      (error: unknown) => (error as Error).message,
    );
    expect(refused).toContain("/Applications/Yam.app/Contents/Resources/yam/dist/bin.js");
    expect(refused).toMatch(/this is .* \(\/.+bin\.js\)/);
    expect(refused).toContain("left alone");
    expect(isProcessAlive(held)).toBe(true);
    expect(fake.spawned).toEqual([]);
  });

  it("with the app's record live, waits rather than stopping another build's broker, and says both paths when the wait ends", async () => {
    const app: AppOwner = { pid: aProcess(), startedAt: new Date().toISOString(), appPath: "/Applications/Yam.app" };
    const held = aProcess();
    const other = await fakeBroker({ contract: "another-contract", pid: held, startedBy: "@svatah/yam 0.1.0" });
    writeBrokerDescriptor({ ...other, bin: "/opt/old/yam/dist/bin.js" });
    const fake = seams({ readOwner: () => app, ownerLive: () => true, appWaitMs: 800 });
    const refused = await connectToBroker(quiet, { owner: fake }).then(
      () => undefined,
      (error: unknown) => (error as Error).message,
    );
    expect(refused).toContain("/opt/old/yam/dist/bin.js");
    expect(isProcessAlive(held)).toBe(true);
    expect(fake.spawned).toEqual([]);
  });
});

describe.runIf(posix)("a client opens the installed app by its path (D3)", () => {
  it("runs `open <path>` — never -b or a bundle id — and waits for the app's broker", async () => {
    const bundle = join(root, "Yam.app");
    mkdirSync(bundle, { recursive: true });
    const app: AppOwner = { pid: 999_999, startedAt: new Date().toISOString(), appPath: bundle };
    const theApps = await fakeBroker();
    const fake = seams({
      readOwner: () => app,
      ownerLive: () => false,
      platform: "darwin",
      openWaitMs: 5_000,
      open: (argv) => {
        fake.opened.push(argv);
        setTimeout(() => writeBrokerDescriptor({ ...theApps, appPid: aProcess() }), 300);
      },
    });
    const found = await connectToBroker(io, { owner: fake });
    expect(found.url).toBe(theApps.url);
    expect(fake.opened).toEqual([["open", bundle]]);
    expect(fake.opened.flat()).not.toContain("-b");
    expect(fake.opened.flat().join(" ")).not.toContain("com.svatah.yam");
    expect(fake.spawned).toEqual([]);
    expect(openAppArgv("/Applications/Yam.app")).toEqual(["open", "/Applications/Yam.app"]);
  });
});

describe.runIf(posix)("with no app's record, a client still opens the installed app (YB-14)", () => {
  it("opens the app it finds by path and waits for its broker, starting none", async () => {
    const bundle = join(root, "Found.app");
    mkdirSync(bundle, { recursive: true });
    const theApps = await fakeBroker();
    const asked: Array<AppOwner | undefined> = [];
    const fake = seams({
      readOwner: () => undefined,
      findApp: (owner) => {
        asked.push(owner);
        return bundle;
      },
      platform: "darwin",
      openWaitMs: 5_000,
      open: (argv) => {
        fake.opened.push(argv);
        setTimeout(() => writeBrokerDescriptor({ ...theApps, appPid: aProcess() }), 300);
      },
    });
    const found = await connectToBroker(io, { owner: fake });
    expect(found.url).toBe(theApps.url);
    expect(asked).toEqual([undefined]);
    expect(fake.opened).toEqual([["open", bundle]]);
    expect(fake.spawned).toEqual([]);
    expect(said.join("\n")).toContain(`Opening Yam (${bundle}) so that it starts its background service`);
  });

  it("with a record of an app that is not running, opens the app found, not only the record's", async () => {
    const recorded = join(root, "Recorded.app");
    const running = join(root, "Running.app");
    mkdirSync(recorded, { recursive: true });
    mkdirSync(running, { recursive: true });
    const theApps = await fakeBroker();
    const fake = seams({
      readOwner: () => ({ pid: 999_999, startedAt: "", appPath: recorded }),
      ownerLive: () => false,
      findApp: () => running,
      platform: "darwin",
      openWaitMs: 5_000,
      open: (argv) => {
        fake.opened.push(argv);
        setTimeout(() => writeBrokerDescriptor({ ...theApps, appPid: aProcess() }), 300);
      },
    });
    await connectToBroker(quiet, { owner: fake });
    expect(fake.opened).toEqual([["open", running]]);
  });

  it("finds none, and starts a broker under the caller as before", async () => {
    const started = await fakeBroker();
    const fake = seams({
      findApp: () => undefined,
      platform: "darwin",
      spawnBroker: (command, args) => {
        fake.spawned.push([command, ...args]);
        writeBrokerDescriptor(started);
        return { exitCode: null, unref: () => undefined };
      },
    });
    await connectToBroker(quiet, { owner: fake });
    expect(fake.opened).toEqual([]);
    expect(fake.spawned).toHaveLength(1);
  });

  it("adopt-broker opens the app it finds, record or not", async () => {
    const bundle = join(root, "Found.app");
    mkdirSync(bundle, { recursive: true });
    const theApps = await fakeBroker();
    const fake = seams({
      findApp: () => bundle,
      platform: "darwin",
      openWaitMs: 5_000,
      open: (argv) => {
        fake.opened.push(argv);
        setTimeout(() => writeBrokerDescriptor({ ...theApps, appPid: aProcess() }), 200);
      },
    });
    await adoptBroker(io, false, fake);
    expect(fake.opened).toEqual([["open", bundle]]);
    expect(said.join("\n")).toBe(`No background service was running here. Opened Yam (${bundle}); it started the next one under itself, so macOS holds Yam to the permissions.`);
  });
});

describe.runIf(posix)("where the installed app is (YB-14)", () => {
  // The macOS order, of bundles, on any host: Linux has its own (yb50-linux-opens-app).
  /** A bundle laid out as the packaged app is, with the CLI staged inside it. */
  function aBundle(name: string): { bundle: string; bin: string } {
    const bundle = join(mkdtempSync(join(tmpdir(), "yam-find-app-")), name);
    const dist = join(bundle, "Contents", "Resources", "yam", "dist");
    mkdirSync(dist, { recursive: true });
    writeFileSync(join(dist, "bin.js"), "", "utf8");
    return { bundle, bin: join(dist, "bin.js") };
  }
  const none = (): boolean => false;

  it("is first the bundle that holds the bin.js this process runs, through a link such as ~/.local/bin/yam", () => {
    const { bundle, bin } = aBundle("Yam Test.app");
    const link = join(mkdtempSync(join(tmpdir(), "yam-find-link-")), "bin.js");
    symlinkSync(bin, link);
    const other = aBundle("Recorded.app").bundle;
    expect(findYamApp({ platform: "darwin", bins: [link], owner: { pid: 1, startedAt: "", appPath: other }, stateDirStated: false })).toBe(realpathSync(bundle));
  });

  it("then the record's path, when that bundle is there", () => {
    const recorded = aBundle("Recorded.app").bundle;
    expect(findYamApp({ platform: "darwin", bins: [join(root, "dist", "bin.js")], owner: { pid: 1, startedAt: "", appPath: recorded }, stateDirStated: false })).toBe(recorded);
    expect(findYamApp({ platform: "darwin", bins: [], owner: { pid: 1, startedAt: "", appPath: join(root, "Gone.app") }, stateDirStated: false, exists: none })).toBeUndefined();
  });

  it("then /Applications/Yam.app, when it is installed, for a CLI installed as a package and never a workspace checkout's", () => {
    expect(findYamApp({ platform: "darwin", bins: ["/usr/local/lib/node_modules/@svatah/yam/dist/bin.js"], stateDirStated: false, exists: (path) => path === INSTALLED_APP, realpath: (path) => path })).toBe(INSTALLED_APP);
    expect(findYamApp({ platform: "darwin", bins: ["/repo/packages/cli/dist/bin.js"], stateDirStated: false, exists: (path) => path === INSTALLED_APP, realpath: (path) => path })).toBeUndefined();
    expect(findYamApp({ platform: "darwin", bins: ["/repo/packages/cli/dist/bin.js"], stateDirStated: false, exists: none, realpath: (path) => path })).toBeUndefined();
  });

  it("with a state directory of its own (a test run), only that directory's record counts", () => {
    const { bin } = aBundle("Yam.app");
    expect(findYamApp({ platform: "darwin", bins: [bin], stateDirStated: true, exists: () => true })).toBeUndefined();
    const recorded = aBundle("Recorded.app").bundle;
    expect(findYamApp({ platform: "darwin", bins: [bin], owner: { pid: 1, startedAt: "", appPath: recorded }, stateDirStated: true })).toBe(recorded);
    // And this suite has one, so nothing it runs ever finds the Mac's own Yam.
    expect(findYamApp({ platform: "darwin", bins: [bin] })).toBeUndefined();
  });
});

describe.runIf(posix)("with no app, a broker starts under the caller as before (D3)", () => {
  it("spawns `surface broker` from this CLI", async () => {
    const started = await fakeBroker();
    const fake = seams({
      spawnBroker: (command, args) => {
        fake.spawned.push([command, ...args]);
        writeBrokerDescriptor(started);
        return { exitCode: null, unref: () => undefined };
      },
    });
    const found = await connectToBroker(quiet, { owner: fake });
    expect(found.url).toBe(started.url);
    expect(fake.spawned).toHaveLength(1);
    expect(fake.spawned[0]!.slice(2)).toEqual(["surface", "broker"]);
    expect(fake.opened).toEqual([]);
  });

  it("on Linux an app's record that names no executable is not opened (YB-50 opens one that does)", async () => {
    const started = await fakeBroker();
    const fake = seams({
      readOwner: () => ({ pid: 999_999, startedAt: "", appPath: root }),
      ownerLive: () => false,
      platform: "linux",
      spawnBroker: (command, args) => {
        fake.spawned.push([command, ...args]);
        writeBrokerDescriptor(started);
        return { exitCode: null, unref: () => undefined };
      },
    });
    await connectToBroker(quiet, { owner: fake });
    expect(fake.opened).toEqual([]);
    expect(fake.spawned).toHaveLength(1);
  });
});

describe.runIf(posix)("the app adopts, at start, a broker it does not hold (D3)", () => {
  const asTheApp = (): void => {
    // The app's service is the app's child: its parent is the pid it is given.
    process.env["YAM_BROKER_APP_PID"] = String(process.ppid);
  };

  it("when no session is open: hands it over without asking, and starts the next under the app", async () => {
    asTheApp();
    const terminals = await fakeBroker({ sessions: 0 });
    writeBrokerDescriptor(terminals);
    const theApps = await fakeBroker();
    const adopted: string[] = [];
    const fake = seams({
      sessionsOn: async () => 0,
      adopt: async (broker) => {
        adopted.push(broker.url);
        removeBrokerDescriptor();
        return true;
      },
      spawnBroker: (command, args, env) => {
        fake.spawned.push([command, ...args, `YAM_BROKER_APP_PID=${env["YAM_BROKER_APP_PID"] ?? ""}`]);
        writeBrokerDescriptor({ ...theApps, appPid: process.ppid });
        return { exitCode: null, unref: () => undefined };
      },
    });
    const found = await connectToBroker(quiet, { owner: fake });
    expect(adopted).toEqual([terminals.url]);
    expect(found.url).toBe(theApps.url);
    expect(fake.spawned).toHaveLength(1);
    expect(fake.spawned[0]).toContain(`YAM_BROKER_APP_PID=${String(process.ppid)}`);
    expect(readBrokerDescriptor()?.appPid).toBe(process.ppid);
  });

  it("not while a session is open on it: it keeps serving, and the app uses it", async () => {
    asTheApp();
    const terminals = await fakeBroker({ sessions: 1 });
    writeBrokerDescriptor(terminals);
    const adopted: string[] = [];
    const fake = seams({
      sessionsOn: async () => 1,
      adopt: async (broker) => {
        adopted.push(broker.url);
        return true;
      },
    });
    const found = await connectToBroker(quiet, { owner: fake });
    expect(adopted).toEqual([]);
    expect(found.url).toBe(terminals.url);
    expect(fake.spawned).toEqual([]);
  });

  it("a process whose parent is not that app is not the app's service", async () => {
    process.env["YAM_BROKER_APP_PID"] = String(aProcess());
    const terminals = await fakeBroker();
    writeBrokerDescriptor(terminals);
    const adopted: string[] = [];
    const found = await connectToBroker(quiet, { owner: seams({ sessionsOn: async () => 0, adopt: async (broker) => {
      adopted.push(broker.url);
      return true;
    } }) });
    expect(adopted).toEqual([]);
    expect(found.url).toBe(terminals.url);
  });
});

describe.runIf(posix)("the app takes over, later, the broker a closed copy of Yam left (guest, 2026-12-29)", () => {
  /** A pid that was a process and is none now. */
  const closed = async (): Promise<number> => {
    const child = spawn(process.execPath, ["-e", ""], { stdio: "ignore" });
    await new Promise((done) => child.once("exit", done));
    return child.pid!;
  };
  /** The left broker, and the seams that hand it over and start the app's own. */
  async function left(appPid: number | undefined, sessions: () => number) {
    const old = await fakeBroker();
    writeBrokerDescriptor({ ...old, ...(appPid === undefined ? {} : { appPid }) });
    const theApps = await fakeBroker();
    const adopted: Array<[string, boolean | undefined]> = [];
    const fake = seams({
      sessionsOn: async () => sessions(),
      adopt: async (broker, quiet) => {
        adopted.push([broker.url, quiet]);
        removeBrokerDescriptor();
        return true;
      },
      spawnBroker: () => {
        writeBrokerDescriptor({ ...theApps, appPid: process.pid });
        return { exitCode: null, unref: () => undefined };
      },
    });
    return { old, theApps, adopted, fake };
  }

  it("not while a session is open, and as soon as none is; the next one is there at once", async () => {
    let sessions = 1;
    const { old, theApps, adopted, fake } = await left(await closed(), () => sessions);
    expect(await takeOverLeftBroker(quiet, fake, process.pid)).toBe(false);
    expect(readBrokerDescriptor()?.url).toBe(old.url);
    sessions = 0;
    expect(await takeOverLeftBroker(quiet, fake, process.pid)).toBe(true);
    expect(adopted).toEqual([[old.url, true]]);
    expect(readBrokerDescriptor()?.url).toBe(theApps.url);
    // Its own is left alone.
    expect(await takeOverLeftBroker(quiet, fake, process.pid)).toBe(false);
    expect(adopted).toHaveLength(1);
  });

  it("never one another running copy holds, nor one a terminal started, nor for a process that is not the app's service", async () => {
    const running = await left(aProcess(), () => 0);
    expect(await takeOverLeftBroker(quiet, running.fake, process.pid)).toBe(false);
    const terminals = await left(undefined, () => 0);
    expect(await takeOverLeftBroker(quiet, terminals.fake, process.pid)).toBe(false);
    const mine = await left(await closed(), () => 0);
    expect(await takeOverLeftBroker(quiet, mine.fake)).toBe(false);
    expect([...running.adopted, ...terminals.adopted, ...mine.adopted]).toEqual([]);
  });
});

describe.runIf(posix)("adopt-broker says what happens (D3, YB-06)", () => {
  it("with no app: says the next call from a terminal or an agent starts one under that program", async () => {
    const answer = await adoptBroker(io, false, seams());
    expect(answer.status).toBe(200);
    expect(said.join("\n")).toBe(
      "No background service was running here. No Yam app has run on this computer, so nothing starts one under it: the next call from a terminal or an agent starts one under that program. Open the Yam app first, then use computer control.",
    );
    expect(said.join("\n")).not.toContain("the next call through Yam starts one under the app");
  });

  it("with the app installed and not running: opens it by path and says so", async () => {
    const bundle = join(root, "Yam.app");
    mkdirSync(bundle, { recursive: true });
    const theApps = await fakeBroker();
    const fake = seams({
      readOwner: () => ({ pid: 999_999, startedAt: "", appPath: bundle }),
      ownerLive: () => false,
      platform: "darwin",
      openWaitMs: 5_000,
      open: (argv) => {
        fake.opened.push(argv);
        setTimeout(() => writeBrokerDescriptor({ ...theApps, appPid: aProcess() }), 200);
      },
    });
    await adoptBroker(io, false, fake);
    expect(fake.opened).toEqual([["open", bundle]]);
    expect(said.join("\n")).toBe(`No background service was running here. Opened Yam (${bundle}); it started the next one under itself, so macOS holds Yam to the permissions.`);
  });

  it("with the app running: says the app starts the next one", async () => {
    const answer = await adoptBroker(io, true, seams({ readOwner: () => ({ pid: process.pid, startedAt: "", appPath: "/Applications/Yam.app" }), ownerLive: () => true, appWaitMs: 300, platform: "darwin" }));
    expect(answer.body["note"]).toBe("No background service was running here. Yam (/Applications/Yam.app) is running and starts the next one under itself, so macOS holds Yam to the permissions.");
  });
});

describe("another build is named by path (D3, YB-07)", () => {
  it("names the other broker's path and this one's", () => {
    const sentence = anotherBuildSentence({ startedBy: "Yam.app 0.2.0", contract: "c1", where: "the Yam app at /Applications/Yam.app, /Applications/Yam.app/Contents/Resources/yam/dist/bin.js" }, false);
    expect(sentence).toContain("started by Yam.app 0.2.0 (the Yam app at /Applications/Yam.app, /Applications/Yam.app/Contents/Resources/yam/dist/bin.js)");
    // This CLI's own path, absolute as this platform writes one (a drive letter on Windows).
    expect(isAbsolute(/this is .+ \((.+)\) and speaks/.exec(sentence)?.[1] ?? "")).toBe(true);
  });
});
