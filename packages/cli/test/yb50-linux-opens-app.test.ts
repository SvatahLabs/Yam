/**
 * A closed Yam opens itself on Linux (YB-50).
 *
 * On Linux a client never looked for the app (`throughTheApp` returned at
 * `platform !== "darwin"`), `findYamApp` found only a `.app`, and the opener
 * was `open <path>`: with Yam quit, an agent's first call started the
 * background service under its own MCP server and told the person to open
 * Yam. These run `connectToBroker` and `adoptBroker` with `platform: "linux"`
 * against a small HTTP broker of this file's own, in a state directory of its
 * own, with the opener and the spawn replaced by fakes; and `findYamApp` and
 * `openOnLinux` over a fake file system and fake runners. Nothing here opens
 * an app or starts a real broker.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { spawn, type ChildProcess } from "node:child_process";
import { createServer, type Server } from "node:http";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { catalogueFingerprint } from "@svatah/yam-contract";
import { removeBrokerDescriptor, writeBrokerDescriptor, type AppOwner, type BrokerDescriptor } from "@svatah/yam-surface-control";
import { adoptBroker, connectToBroker, forgetAdoptionLooked, openAppArgv, type BrokerOwnerSeams } from "../src/commands/surface-control.js";
import { INSTALLED_LINUX_APP, findYamApp, linuxAppOf, linuxOpenArgv, openOnLinux } from "../src/app-owner-live.js";

const posix = process.platform !== "win32";
const servers: Server[] = [];
const children: ChildProcess[] = [];
let root: string;
let before: string | undefined;

async function fakeBroker(): Promise<BrokerDescriptor> {
  const server = createServer((request, response) => {
    if (request.url === "/health") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ ok: true, sessions: 0, contract: catalogueFingerprint(), startedBy: "a fake", pid: process.pid }));
      return;
    }
    response.writeHead(404);
    response.end();
  });
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const port = (server.address() as { port: number }).port;
  return { url: `http://127.0.0.1:${String(port)}`, token: "t", pid: process.pid, startedAt: new Date().toISOString() };
}

function aProcess(): number {
  const child = spawn(process.execPath, ["-e", "setTimeout(() => undefined, 600000)"], { stdio: "ignore" });
  children.push(child);
  return child.pid!;
}

const said: string[] = [];
const io = { out: (line: string) => void said.push(line), err: (line: string) => void said.push(line) };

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
    platform: "linux",
    ...more,
  };
}

beforeAll(() => {
  before = process.env["YAM_BROKER_STATE_DIR"];
  root = mkdtempSync(join(tmpdir(), "yam-yb50-"));
  const state = join(root, "state");
  mkdirSync(state, { recursive: true });
  process.env["YAM_BROKER_STATE_DIR"] = state;
});

afterEach(() => {
  said.length = 0;
  removeBrokerDescriptor();
  forgetAdoptionLooked();
});

afterAll(async () => {
  for (const one of children) one.kill("SIGKILL");
  await Promise.all(servers.map((one) => new Promise((done) => one.close(done))));
  if (before === undefined) delete process.env["YAM_BROKER_STATE_DIR"];
  else process.env["YAM_BROKER_STATE_DIR"] = before;
  rmSync(root, { recursive: true, force: true });
});

describe.runIf(posix)("where the Linux app is (YB-50)", () => {
  /** The `.deb`'s layout: `/usr/lib/yam/Yam`, and the CLI staged at `/usr/lib/yam/resources/yam/dist/bin.js`. */
  const deb = new Set(["/usr/lib/yam/Yam", "/usr/lib/yam/resources/yam/dist/bin.js"]);
  const onDisk = (paths: Iterable<string>) => {
    const set = new Set(paths);
    return (path: string): boolean => set.has(path);
  };
  const same = (path: string): string => path;

  it("is first the app folder that holds the bin.js this process runs: the same build", () => {
    expect(linuxAppOf("/usr/lib/yam/resources/yam/dist/bin.js", onDisk(deb))).toBe("/usr/lib/yam/Yam");
    // The MCP server's copy of the CLI, under the app's `resources/yam-mcp`.
    expect(linuxAppOf("/usr/lib/yam/resources/yam-mcp/node_modules/@svatah/yam/dist/bin.js", onDisk(deb))).toBe("/usr/lib/yam/Yam");
    // The test build's executable (W5-51).
    expect(linuxAppOf("/usr/lib/yam-test/resources/yam/dist/bin.js", onDisk(["/usr/lib/yam-test/yam-test"]))).toBe("/usr/lib/yam-test/yam-test");
    // A `resources` folder with no Yam beside it is no app.
    expect(linuxAppOf("/home/me/resources/yam/dist/bin.js", onDisk([]))).toBeUndefined();
    const recorded: AppOwner = { pid: 1, startedAt: "", executable: "/opt/Other/Yam" };
    expect(
      findYamApp({ platform: "linux", bins: ["/usr/lib/yam/resources/yam/dist/bin.js"], owner: recorded, stateDirStated: false, exists: onDisk([...deb, "/opt/Other/Yam"]), realpath: same }),
    ).toBe("/usr/lib/yam/Yam");
  });

  it("then the record's executable, when it is there; a record with only a bundle path names nothing on Linux", () => {
    const recorded: AppOwner = { pid: 1, startedAt: "", executable: "/opt/Yam/Yam" };
    expect(findYamApp({ platform: "linux", bins: ["/repo/packages/cli/dist/bin.js"], owner: recorded, stateDirStated: false, exists: onDisk(["/opt/Yam/Yam"]), realpath: same })).toBe("/opt/Yam/Yam");
    expect(findYamApp({ platform: "linux", bins: [], owner: recorded, stateDirStated: false, exists: onDisk([]), realpath: same })).toBeUndefined();
    expect(findYamApp({ platform: "linux", bins: [], owner: { pid: 1, startedAt: "", appPath: "/opt/Yam" }, stateDirStated: false, exists: () => true, realpath: same })).toBeUndefined();
  });

  it("then /usr/lib/yam/Yam, for a CLI installed as a package and never a workspace checkout's", () => {
    const installed = onDisk([INSTALLED_LINUX_APP]);
    expect(findYamApp({ platform: "linux", bins: ["/usr/lib/node_modules/@svatah/yam/dist/bin.js"], stateDirStated: false, exists: installed, realpath: same })).toBe(INSTALLED_LINUX_APP);
    expect(findYamApp({ platform: "linux", bins: ["/repo/packages/cli/dist/bin.js"], stateDirStated: false, exists: installed, realpath: same })).toBeUndefined();
  });

  it("with a state directory of its own (a test run), only that directory's record counts", () => {
    expect(findYamApp({ platform: "linux", bins: ["/usr/lib/yam/resources/yam/dist/bin.js"], stateDirStated: true, exists: onDisk(deb), realpath: same })).toBeUndefined();
    expect(
      findYamApp({ platform: "linux", bins: [], owner: { pid: 1, startedAt: "", executable: "/usr/lib/yam/Yam" }, stateDirStated: true, exists: onDisk(deb), realpath: same }),
    ).toBe("/usr/lib/yam/Yam");
  });
});

describe("how the Linux app is opened (YB-50)", () => {
  it("through the person's systemd user manager, with what of their session this client has", () => {
    expect(linuxOpenArgv("/usr/lib/yam/Yam", {})).toEqual(["systemd-run", "--user", "--collect", "--quiet", "--", "/usr/lib/yam/Yam"]);
    expect(linuxOpenArgv("/usr/lib/yam/Yam", { DISPLAY: ":0", XAUTHORITY: "/run/user/1000/gdm/Xauthority", WAYLAND_DISPLAY: "" })).toEqual([
      "systemd-run",
      "--user",
      "--collect",
      "--quiet",
      "--setenv=DISPLAY=:0",
      "--setenv=XAUTHORITY=/run/user/1000/gdm/Xauthority",
      "--",
      "/usr/lib/yam/Yam",
    ]);
    expect(openAppArgv("/usr/lib/yam/Yam", "linux", {})).toEqual(["systemd-run", "--user", "--collect", "--quiet", "--", "/usr/lib/yam/Yam"]);
    // macOS is unchanged.
    expect(openAppArgv("/Applications/Yam.app")).toEqual(["open", "/Applications/Yam.app"]);
    expect(openAppArgv("/Applications/Yam.app", "darwin")).toEqual(["open", "/Applications/Yam.app"]);
  });

  it("runs systemd-run, finding the manager by /run/user/<uid> when XDG_RUNTIME_DIR is not set, and starts nothing else when it works", () => {
    const ran: Array<{ argv: readonly string[]; runtime?: string }> = [];
    const started: string[] = [];
    const way = openOnLinux(linuxOpenArgv("/usr/lib/yam/Yam", {}), {
      env: {},
      uid: 1000,
      exists: (path) => path === "/run/user/1000",
      run: (argv, env) => {
        ran.push({ argv, ...(env["XDG_RUNTIME_DIR"] === undefined ? {} : { runtime: env["XDG_RUNTIME_DIR"] }) });
        return { status: 0 };
      },
      detached: (path) => void started.push(path),
    });
    expect(way).toBe("systemd");
    expect(ran).toEqual([{ argv: ["systemd-run", "--user", "--collect", "--quiet", "--", "/usr/lib/yam/Yam"], runtime: "/run/user/1000" }]);
    expect(started).toEqual([]);
  });

  it("with no systemd user manager, starts the executable itself, detached", () => {
    const started: string[] = [];
    const failed = openOnLinux(linuxOpenArgv("/usr/lib/yam/Yam", {}), { env: { DISPLAY: ":0" }, run: () => ({ status: 1 }), detached: (path) => void started.push(path) });
    const missing = openOnLinux(linuxOpenArgv("/usr/lib/yam/Yam", {}), { env: {}, run: () => ({ status: null, error: new Error("spawnSync systemd-run ENOENT") }), detached: (path) => void started.push(path) });
    expect([failed, missing]).toEqual(["detached", "detached"]);
    expect(started).toEqual(["/usr/lib/yam/Yam", "/usr/lib/yam/Yam"]);
  });
});

describe.runIf(posix)("a client on Linux opens a closed Yam and waits for its broker (YB-50)", () => {
  it("opens the app it finds and takes the app's broker, starting none under itself", async () => {
    const theApps = await fakeBroker();
    const fake = seams({
      findApp: () => "/usr/lib/yam/Yam",
      openWaitMs: 5_000,
      open: (argv) => {
        fake.opened.push(argv);
        setTimeout(() => writeBrokerDescriptor({ ...theApps, appPid: aProcess() }), 300);
      },
    });
    const found = await connectToBroker(io, { owner: fake });
    expect(found.url).toBe(theApps.url);
    expect(fake.opened).toHaveLength(1);
    expect(fake.opened[0]!.slice(0, 4)).toEqual(["systemd-run", "--user", "--collect", "--quiet"]);
    expect(fake.opened[0]!.slice(-2)).toEqual(["--", "/usr/lib/yam/Yam"]);
    expect(fake.spawned).toEqual([]);
    const words = said.join("\n");
    expect(words).toContain("Opening Yam (/usr/lib/yam/Yam) so that it starts its background service; you can answer requests in its window.");
    expect(words).not.toContain("macOS");
  });

  it("opens the record's executable when the app is not running", async () => {
    const executable = join(root, "usr-lib-yam", "Yam");
    mkdirSync(join(root, "usr-lib-yam"), { recursive: true });
    rmSync(executable, { force: true });
    mkdirSync(executable);
    const theApps = await fakeBroker();
    const fake = seams({
      readOwner: () => ({ pid: 999_999, startedAt: "", executable }),
      ownerLive: () => false,
      openWaitMs: 5_000,
      open: (argv) => {
        fake.opened.push(argv);
        setTimeout(() => writeBrokerDescriptor({ ...theApps, appPid: aProcess() }), 300);
      },
    });
    await connectToBroker(io, { owner: fake });
    expect(fake.opened.map((argv) => argv.at(-1))).toEqual([executable]);
    expect(fake.spawned).toEqual([]);
  });

  it("says what to do when no window came, and starts nothing", async () => {
    const fake = seams({ findApp: () => "/usr/lib/yam/Yam", openWaitMs: 600 });
    await expect(connectToBroker(io, { owner: fake })).rejects.toThrow(/did not start its background service within 1 s.*If no Yam window opened, open Yam from your applications, then run this again\./);
    expect(fake.spawned).toEqual([]);
  });

  it("adopt-broker opens it on Linux too", async () => {
    const theApps = await fakeBroker();
    const fake = seams({
      findApp: () => "/usr/lib/yam/Yam",
      openWaitMs: 5_000,
      open: (argv) => {
        fake.opened.push(argv);
        setTimeout(() => writeBrokerDescriptor({ ...theApps, appPid: aProcess() }), 200);
      },
    });
    await adoptBroker(io, false, fake);
    expect(fake.opened.map((argv) => argv[0])).toEqual(["systemd-run"]);
    expect(said.join("\n")).toBe("No background service was running here. Opened Yam (/usr/lib/yam/Yam); it started the next one under itself.");
  });

  it("on Windows nothing is opened, and the broker starts under the caller as before", async () => {
    const started = await fakeBroker();
    const fake = seams({
      platform: "win32",
      findApp: () => "C:\\Program Files\\Yam\\Yam.exe",
      spawnBroker: (command, args) => {
        fake.spawned.push([command, ...args]);
        writeBrokerDescriptor(started);
        return { exitCode: null, unref: () => undefined };
      },
    });
    await connectToBroker(io, { owner: fake });
    expect(fake.opened).toEqual([]);
    expect(fake.spawned).toHaveLength(1);
  });
});
