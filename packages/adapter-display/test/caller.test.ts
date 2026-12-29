/**
 * A program other than Yam on this package (the owner, 2026-12-28: "Yes,
 * adapt the screen package for Yuj."): it starts the macOS programs through
 * its own launcher, says which program should hold macOS's permissions, and
 * the sentences carry its name. Yam's own rules and words are the default and
 * do not move. The helper here is a stand-in that speaks the protocol:
 * nothing is sent to the computer this runs on.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { FakeDriver, FakeScreen } from "../src/drivers/fake.js";
import { MACOS_HELPER } from "../src/drivers/macos-helper.js";
import { MACOS_PRESSED, MacDriver, type MacSpawn, macEndHelpersStillHolding, macReadiness } from "../src/drivers/macos.js";
import { UnknownKey, createDisplaySurface } from "../src/index.js";
import { PRODUCT, helperSaidFor, productName, saidFor } from "../src/product.js";

const STAND_IN = String.raw`
const fs = require("node:fs"), path = require("node:path");
const [mode, last] = process.argv.slice(2);
const config = JSON.parse(last);
if (config.releaseOnly) process.exit(0);
const say = (one) => process.stdout.write(JSON.stringify(one) + "\n");
if (config.releaseLeft) { say({ releasedLeft: [{ pid: 7, names: ["Shift_L"] }] }); process.exit(0); }
const app = mode.includes("yam") ? "Yam" : "Yuj Helper";
say({ hello: true, ok: true, pid: process.pid, start: "1.0", accessibility: !mode.includes("no-ax"), postEvent: true, screenRecording: true, inputMonitoring: true, secureInput: false,
  responsible: { pid: 1, executable: "/Applications/" + app + ".app/Contents/MacOS/" + app, name: app }, screen: { width: 4, height: 2, scaleFactor: 2 } });
let rest = "";
process.stdin.on("data", (chunk) => {
  rest += chunk;
  for (let at = rest.indexOf("\n"); at >= 0; at = rest.indexOf("\n")) {
    const request = JSON.parse(rest.slice(0, at));
    rest = rest.slice(at + 1);
    if (request.op === "run") {
      say({ e: 0 });
      say({ p: "k56", n: "Shift_L" });
      process.exit(3); // gone with Shift down
    }
    say(request.op === "grabStop" ? { id: request.id, ok: true, registered: false, reason: "On macOS the Yam app holds the stop keys" } : { id: request.id, ok: true });
  }
});
process.stdin.on("end", () => process.exit(0));
`;

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function folder(): string {
  const dir = mkdtempSync(join(tmpdir(), "yam-caller-"));
  dirs.push(dir);
  return dir;
}

interface Started {
  readonly command: string;
  readonly args: readonly string[];
  readonly options: Parameters<MacSpawn>[2];
}

/** A caller's launcher: notes what it was asked to start, and starts the stand-in for it (`ps` finds nothing). */
function launcher(mode = ""): { spawn: MacSpawn; started: Started[] } {
  const file = join(folder(), "stand-in.cjs");
  writeFileSync(file, STAND_IN);
  const started: Started[] = [];
  return {
    started,
    spawn: (command, args, options) => {
      started.push({ command, args, options });
      // The configuration alone: with the helper's script beside it, the command line is longer than Windows takes.
      const run = command === "/bin/ps" ? ["-e", ""] : [file, mode, args.at(-1)!];
      return spawn(process.execPath, run, { ...options, stdio: [...options.stdio] });
    },
  };
}

const yuj = (path: string | undefined): boolean => path?.startsWith("/Applications/Yuj Helper.app/") === true;
const EVERYTHING = { view: { all: true }, pointer: { all: true }, keyboard: { all: true }, excluded: {} } as const;
// Any program that exists: the launcher decides what runs.
const osascript = process.execPath;

describe("the caller starts the programs", () => {
  it("starts the helper, and the one that lets go after it, through the launcher, with the environment and folder it would have had", async () => {
    const { spawn: start, started } = launcher();
    const driver = new MacDriver({ osascript, spawn: start, stateDir: folder() });
    try {
      await driver.start();
      const [outcome] = await driver.run({ events: [{ type: "keyDown", keysym: "Shift_L" }], guard: EVERYTHING });
      expect(outcome).toMatchObject({ status: "failed" });
      expect(driver.releasedForTheDead).toMatchObject([{ keys: [56] }]);
    } finally {
      await driver.close();
    }
    expect(started.length).toBeGreaterThanOrEqual(2);
    for (const one of started) {
      expect(one.command).toBe(osascript);
      expect(one.args.slice(0, 4)).toEqual(["-l", "JavaScript", "-e", MACOS_HELPER]);
      expect(one.options.cwd).toBe("/");
      expect(one.options.env).toBeDefined();
      expect(one.options.env).not.toHaveProperty("NODE_OPTIONS");
    }
    expect(started[0]!.options.stdio).toEqual(["pipe", "pipe", "pipe"]);
    expect(started.some((one) => (JSON.parse(one.args.at(-1)!) as { releaseOnly?: unknown }).releaseOnly !== undefined)).toBe(true);
  }, 15_000);

  it.runIf(process.platform === "darwin")("looks for a helper left behind, and lets go of its keys, through the launcher too", async () => {
    const { spawn: start, started } = launcher();
    const state = folder();
    mkdirSync(join(state, MACOS_PRESSED));
    writeFileSync(join(state, MACOS_PRESSED, "7.json"), JSON.stringify({ pid: 7, keys: [56], buttons: [], names: ["Shift_L"] }));
    expect(await macEndHelpersStillHolding(state, { graceMs: 1, spawn: start })).toEqual({ ended: [], released: [{ pid: 7, names: ["Shift_L"] }] });
    expect(started.map((one) => one.command)).toEqual(["/bin/ps", "/bin/ps", "/usr/bin/osascript"]);
  });

  it("says why when the launcher throws, starts nothing, or gives no streams", async () => {
    const thrown = new MacDriver({ osascript, spawn: () => { throw new Error("the helper app is not running"); } });
    await expect(thrown.start()).rejects.toThrow("The screen helper did not start: the helper app is not running");
    const missing = new MacDriver({ osascript, spawn: (_command, _args, options) => spawn("/nonexistent/launcher", [], { ...options, stdio: [...options.stdio] }) });
    await expect(missing.start()).rejects.toThrow(/did not start: .*ENOENT/);
    let bare: ChildProcess | undefined;
    const silent = new MacDriver({ osascript, spawn: () => (bare = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" })) });
    const ended = new Promise((done) => setTimeout(done, 10_000).unref());
    await expect(silent.start()).rejects.toThrow(/without its standard input, output and error/);
    await Promise.race([new Promise((done) => (bare!.signalCode !== null ? done(undefined) : bare!.once("exit", done))), ended]);
    expect(bare!.signalCode).toBe("SIGKILL");
  }, 15_000);
});

describe("the caller says which program should hold the permissions", () => {
  it("is ready with the caller's app, and refuses Yam's", async () => {
    const mine = await macReadiness({ osascript, spawn: launcher().spawn, holder: yuj, product: "Yuj" });
    expect(mine.present).toBe(true);
    expect(mine.checks!.find((one) => one.name === "holder")).toMatchObject({ ok: true });
    const yams = await macReadiness({ osascript, spawn: launcher("yam").spawn, holder: yuj, product: "Yuj" });
    expect(yams.present).toBe(false);
    const row = yams.checks!.find((one) => one.name === "holder")!;
    expect(row).toMatchObject({ ok: false, fix: "Open Yuj and use computer control from it." });
    // The program macOS named is really called Yam, and keeps its name.
    expect(row.detail).toMatch(/^macOS holds Yam to the permissions below, not Yuj: .* so Yuj refuses computer control here\.$/);
  });

  it("holds to the Yam app when the caller says nothing, whatever its launcher or name", async () => {
    expect((await macReadiness({ osascript, spawn: launcher().spawn })).present).toBe(false);
    expect((await macReadiness({ osascript, spawn: launcher().spawn, product: "Yuj" })).present).toBe(false);
    expect((await macReadiness({ osascript, spawn: launcher("yam").spawn })).present).toBe(true);
  });

  it("is the same rule for the driver's own readiness and for a session's holder", async () => {
    const state = folder();
    const drivers: MacDriver[] = [];
    const surface = createDisplaySurface({
      platform: "darwin",
      product: "Yuj",
      driver: () => {
        // The stand-in names no displays: the surface needs one to open.
        class OneDisplay extends MacDriver {
          override monitors = async () => await new FakeDriver(new FakeScreen()).monitors();
        }
        const driver = new OneDisplay({ osascript, spawn: launcher().spawn, holder: yuj, product: "Yuj", stateDir: state });
        drivers.push(driver);
        return driver;
      },
    });
    try {
      await surface.openDisplay({ id: "primary", stateDir: state });
      expect(surface.osHolder()).toEqual({ program: "Yuj Helper", isYam: true });
      expect((await drivers[0]!.readiness()).present).toBe(true);
    } finally {
      await surface.close();
    }
  });
});

describe("the caller's name in the sentences", () => {
  it("is in every sentence of the helper's program, which still parses, and Yam's program does not change", () => {
    expect(helperSaidFor(MACOS_HELPER, PRODUCT)).toBe(MACOS_HELPER);
    const theirs = helperSaidFor(MACOS_HELPER, "Yuj 2.0");
    expect(() => new Function(theirs)).not.toThrow();
    const left = theirs.split("\n").filter((line) => /\bYam\b/.test(line));
    // Whose mark over the screen is Yam's own is a rule, not a sentence.
    expect(left).toEqual(MACOS_HELPER.split("\n").filter((line) => line.startsWith("var YAM_APP = ")));
    expect(left).toHaveLength(1);
    expect(theirs).toContain("Yuj 2.0 cannot tell which window is at that point");
  });

  it("does not rename what a person or a program called Yam", async () => {
    expect(new UnknownKey("Yam", [], "Yuj").message).toMatch(/^"Yam" is not a key Yuj knows\. Yuj knows keys by names/);
    expect(new UnknownKey("Yam", []).message).toMatch(/^"Yam" is not a key Yam knows\. Yam knows keys by names/);
    const surface = createDisplaySurface({ platform: "linux", env: { DISPLAY: ":99" }, product: "Yuj", driver: () => new FakeDriver(new FakeScreen()) });
    await surface.openDisplay({ id: "primary", stateDir: folder() });
    try {
      const plan = await surface.resolveInput({ events: [{ type: "key", keys: "Yam" }] });
      expect(JSON.stringify(plan)).toContain('\\"Yam\\" is not a key Yuj knows');
    } finally {
      await surface.close();
    }
  });

  it("is said where the surface cannot open, and at a readiness row a person reads", async () => {
    await expect(createDisplaySurface({ platform: "linux", env: {}, product: "Yuj" }).openDisplay({ id: "primary", stateDir: "/nowhere" })).rejects.toThrow("no display is set for Yuj.");
    const rows = await macReadiness({ osascript, spawn: launcher("no-ax").spawn, holder: yuj, product: "Yuj" });
    expect(JSON.stringify(rows.checks)).not.toMatch(/\bYam\b/);
    expect(rows.checks!.find((one) => one.name === "accessibility")!.detail).toMatch(/so Yuj cannot point or type here/);
  });

  it("does not say the caller's app holds the stop keys, which only the Yam app is known to", async () => {
    const theirs = new MacDriver({ osascript, spawn: launcher().spawn, product: "Yuj" });
    const yams = new MacDriver({ osascript, spawn: launcher("yam").spawn });
    try {
      expect(await theirs.grabStop()).toEqual({ registered: false, reason: "On macOS the screen helper does not watch for the stop keys: Yuj has to offer the stop itself." });
      expect(await yams.grabStop()).toEqual({ registered: false, reason: "On macOS the Yam app holds the stop keys" });
    } finally {
      await theirs.close();
      await yams.close();
    }
  });

  it("is refused when it is not plain: it goes into the helper's program", () => {
    for (const name of ["", " Yuj", "Yuj ", "Yu'j", 'Yu"j', "Yu\\j", "Yuj\n", "Yu`j", "${x}", "Y".repeat(41)]) {
      expect(() => productName(name), JSON.stringify(name)).toThrow(TypeError);
      expect(() => new MacDriver({ product: name }), JSON.stringify(name)).toThrow(TypeError);
      expect(() => createDisplaySurface({ product: name }), JSON.stringify(name)).toThrow(TypeError);
    }
    for (const name of ["Yuj", "Y", "Yuj 2.0", "योज", "योग", "हिन्दी", "Yuj-Test_1"]) expect(productName(name)).toBe(name);
    expect(productName(undefined)).toBe("Yam");
    expect(saidFor("so Yam stopped; YAM_APP and Yamuna stay", "Yuj")).toBe("so Yuj stopped; YAM_APP and Yamuna stay");
  });
});
