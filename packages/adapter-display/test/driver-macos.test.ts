/**
 * The macOS driver (CA-D02). Its owner, against a fake `osascript` that speaks
 * the helper's protocol, on any host: the readiness rows, a dead helper's keys
 * let go of in the process they went down in, a capture brought to points
 * with the Dock's painted shape. What only the real helper can show — posting
 * by pid, AX focus, a capture — runs in a macOS guest only
 * (`YAM_MACOS_LIVE=1` and `kern.hv_vmm_present` 1); nothing here sends a key
 * or a click to the Mac it runs on.
 */
import { execFileSync, spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateRawSync, deflateSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import { Helper } from "../src/drivers/helper-process.js";
import { MACOS_HELPER } from "../src/drivers/macos-helper.js";
import { MACOS_PRESSED, MACOS_WATCHDOG_MS, MacDriver, type MacHello, holderOf, isYamAppPath, macReadiness, paintedShape, toPoints } from "../src/drivers/macos.js";
import type { Look } from "../src/driver.js";
import { encodePng, tableCrc32 } from "../src/png.js";
import type { RawImage } from "../src/types.js";

/*
 * The fake: the last argument is the helper's configuration, `-e`'s value
 * names what the fake does. Every request and every release-only start is
 * logged beside the state folder.
 */
const FAKE_HELPER = String.raw`
const fs = require("node:fs"), path = require("node:path");
const args = process.argv.slice(2);
const program = args[args.indexOf("-e") + 1];
const mode = program.length < 200 ? program.split(" ") : []; // the real program: no mode
const config = JSON.parse(args[args.length - 1] || "{}");
const state = config.state ?? (config.note ? path.dirname(path.dirname(config.note)) : undefined);
const log = (one) => state && fs.appendFileSync(path.join(state, "fake-helper.log"), JSON.stringify(one) + "\n");
const say = (one) => process.stdout.write(JSON.stringify(one) + "\n");
if (config.releaseOnly) { log({ releaseOnly: config.releaseOnly }); process.exit(0); }
if (config.letGoBefore) log({ letGoBefore: config.letGoBefore }); // W4-115
const yam = mode.includes("yam");
const hello = () => say({ hello: true, ok: true, pid: process.pid, start: "1.000000", accessibility: !mode.includes("no-ax"), postEvent: true,
  screenRecording: true, inputMonitoring: !mode.includes("no-im"), secureInput: mode.includes("secure"),
  responsible: { pid: 1, executable: yam ? "/Applications/Yam.app/Contents/MacOS/Yam" : "/System/Applications/Utilities/Terminal.app/Contents/MacOS/Terminal", name: yam ? "Yam" : "Terminal" },
  screen: { width: 4, height: 2, scaleFactor: 2 } });
if (mode.includes("slow-hello")) {
  // Started, but says its hello only once the test writes "go" beside the state: a helper slow to start.
  log({ waiting: true });
  const go = setInterval(() => fs.existsSync(path.join(state, "go")) && (clearInterval(go), hello()), 10);
} else hello();
if (mode.includes("silent-after-press")) {
  fs.mkdirSync(path.join(state, "${MACOS_PRESSED}"), { recursive: true });
}
let buffer = "";
let quiet = false;
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  for (let at = buffer.indexOf("\n"); at >= 0; at = buffer.indexOf("\n")) {
    const request = JSON.parse(buffer.slice(0, at));
    buffer = buffer.slice(at + 1);
    log(request);
    if (request.op === "run" && mode.includes("silent-after-press")) {
      fs.writeFileSync(path.join(state, "${MACOS_PRESSED}", process.pid + ".json"), JSON.stringify({ pid: process.pid, keys: [56], buttons: [], names: ["Shift_L"], keyPids: { "56": 4242 } }));
      say({ e: 0 });
      say({ p: "k56", n: "Shift_L" });
      continue; // and says nothing more
    }
    if (request.op === "run" && mode.includes("silent-after-button")) {
      say({ e: 0 });
      say({ p: "b1", n: "button 1" });
      continue; // and says nothing more, the left button down
    }
    if (quiet) continue; // silent-after-hold: says nothing once a batch has left Shift down
    if (request.op === "run" && mode.includes("silent-after-hold")) {
      fs.mkdirSync(path.join(state, "${MACOS_PRESSED}"), { recursive: true });
      fs.writeFileSync(path.join(state, "${MACOS_PRESSED}", process.pid + ".json"), JSON.stringify({ pid: process.pid, keys: [56], buttons: [], names: ["Shift_L"], keyPids: { "56": 4242 } }));
      say({ e: 0 });
      say({ p: "k56", n: "Shift_L" });
      say({ id: request.id, ok: true, outcomes: request.events.map((event, index) => ({ index, type: event.type, status: "succeeded" })) });
      quiet = true;
      continue;
    }
    const again = path.join(state, "fake-capture-by-tool.json");
    if (request.op === "capture") say({ id: request.id, ...JSON.parse(fs.readFileSync(request.direct === false && fs.existsSync(again) ? again : path.join(state, "fake-capture.json"), "utf8")) });
    else if (request.op === "look") say({ id: request.id, ...JSON.parse(fs.readFileSync(path.join(state, "fake-look.json"), "utf8")) });
    else say({ id: request.id, ok: true });
  }
});
process.stdin.on("end", () => process.exit(0));
`;

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function fake(): { osascript: string; state: string; log: () => Array<Record<string, unknown>> } {
  const dir = mkdtempSync(join(tmpdir(), "yam-macos-fake-"));
  dirs.push(dir);
  const osascript = join(dir, "osascript");
  writeFileSync(osascript, `#!${process.execPath}\n${FAKE_HELPER}`);
  chmodSync(osascript, 0o755);
  const state = mkdtempSync(join(tmpdir(), "yam-macos-fake-state-"));
  dirs.push(state);
  const file = join(state, "fake-helper.log");
  return {
    osascript,
    state,
    log: () => (existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").filter((line) => line !== "").map((line) => JSON.parse(line) as Record<string, unknown>) : []),
  };
}

function solid(width: number, height: number, paint: (x: number, y: number) => [number, number, number, number]): RawImage {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) data.set(paint(x, y), (y * width + x) * 4);
  return { width, height, data };
}

describe("bringing a capture to points", () => {
  it("makes each point the mean of its pixels at 2.0, opaque", () => {
    const pixels = solid(4, 2, (x) => (x < 2 ? [0, 100, 200, 255] : [x === 2 ? 10 : 30, 0, 0, 0]));
    const points = toPoints(pixels, 2, 1, 2);
    expect(points.width).toBe(2);
    expect(points.height).toBe(1);
    expect([...points.data]).toEqual([0, 100, 200, 255, 20, 0, 0, 255]);
  });

  it("rounds each mean as Math.round does, for every sum four samples can have, and does not mix the channels", () => {
    // 1021 points, each with its own sum from 0 to 1020 in red, the reverse in green, and a third order in blue.
    const parts = (sum: number, k: number): number => Math.min(255, Math.max(0, sum - 255 * k));
    const pixels = solid(2042, 2, (x, y) => {
      const sum = Math.floor(x / 2);
      const k = y * 2 + (x % 2);
      return [parts(sum, k), parts(1020 - sum, k), parts((sum * 7) % 1021, k), k * 80];
    });
    const { data } = toPoints(pixels, 1021, 1, 2);
    for (let sum = 0; sum <= 1020; sum += 1) {
      expect([...data.subarray(sum * 4, sum * 4 + 4)], `sum ${String(sum)}`).toEqual([Math.round(sum / 4), Math.round((1020 - sum) / 4), Math.round(((sum * 7) % 1021) / 4), 255]);
    }
  });

  it("answers the same points from pixels that do not start on a word, and from a capture a pixel short of the display", () => {
    const pixels = solid(8, 6, (x, y) => [x * 31, y * 42, (x * y * 13) % 256, 255]);
    const shifted = new Uint8Array(pixels.data.length + 1);
    shifted.set(pixels.data, 1);
    const whole = toPoints(pixels, 4, 3, 2);
    expect([...toPoints({ ...pixels, data: shifted.subarray(1) }, 4, 3, 2).data]).toEqual([...whole.data]);
    // Asked for a point more each way: the ones wholly there are the same, and the ones past the pixels are black.
    const more = toPoints(pixels, 5, 4, 2);
    for (let y = 0; y < 3; y += 1) expect([...more.data.subarray(y * 20, y * 20 + 16)]).toEqual([...whole.data.subarray(y * 16, y * 16 + 16)]);
    expect([...more.data.subarray(3 * 20, 3 * 20 + 4)]).toEqual([0, 0, 0, 255]);
  });

  it("leaves an image already in points as it is", () => {
    const image = solid(3, 3, () => [1, 2, 3, 255]);
    expect(toPoints(image, 3, 3, 1)).toBe(image);
  });

  it("answers where a window over the whole display paints, in points: the Dock's strip, not its box", () => {
    // 8×6 pixels at 2.0: a 4×3-point window, painted only in its bottom row of points.
    const png = encodePng(solid(8, 6, (_x, y) => (y >= 4 ? [200, 200, 200, 255] : [0, 0, 0, 0])));
    expect(paintedShape(png, { x: 10, y: 20, width: 4, height: 3 }, 2)).toEqual([{ x: 10, y: 22, width: 4, height: 1 }]);
  });

  it("counts a point painted by any one of its pixels", () => {
    const png = encodePng(solid(4, 2, (x, y) => (x === 3 && y === 1 ? [1, 1, 1, 1] : [0, 0, 0, 0])));
    expect(paintedShape(png, { x: 0, y: 0, width: 2, height: 1 }, 2)).toEqual([{ x: 1, y: 0, width: 1, height: 1 }]);
  });
});

describe("Yam's app by its path", () => {
  it.each([
    ["/Applications/Yam.app/Contents/MacOS/Yam", true],
    ["/Users/me/Applications/Yam Test.app/Contents/MacOS/Yam Test", true],
    ["/System/Applications/Utilities/Terminal.app/Contents/MacOS/Terminal", false],
    ["/usr/local/bin/yam", false],
    [undefined, false],
  ])("%s → %s", (path, yam) => {
    expect(isYamAppPath(path)).toBe(yam);
  });
});

/*
 * W4-137: a program nested in another application's folder (Xcode's
 * Simulator) was named by the first ".app" in its path, "Xcode", while its
 * path on the rows was Simulator.app. It is named from the folder its
 * executable runs from, as its path is.
 */
describe("the program macOS holds to the permissions, by its path", () => {
  it.each([
    ["/Applications/Xcode.app/Contents/Developer/Applications/Simulator.app/Contents/MacOS/Simulator", "Simulator", "Simulator"],
    ["/Applications/Warp.app/Contents/MacOS/stable", "stable", "Warp"],
    ["/System/Applications/Utilities/Terminal.app/Contents/MacOS/Terminal", "Terminal", "Terminal"],
    ["/usr/sbin/sshd", "sshd", "sshd"],
  ])("%s → %s", (executable, name, program) => {
    expect(holderOf({ responsible: { pid: 9, executable, name } } as MacHello)?.program).toBe(program);
  });
});

describe("the helper's program", () => {
  it("is JavaScript JavaScriptCore can read", () => {
    expect(() => new Function(MACOS_HELPER)).not.toThrow();
  });

  /*
   * Found in the guest (2026-10-22): `$.exit` is libc's, and only there once
   * `stdlib` is imported; without it the helper threw on its way out and
   * outlived its owner.
   */
  it("imports stdlib before it calls exit", () => {
    expect(MACOS_HELPER.indexOf("ObjC.import('stdlib')")).toBeGreaterThan(-1);
    expect(MACOS_HELPER.indexOf("ObjC.import('stdlib')")).toBeLessThan(MACOS_HELPER.indexOf("$.exit("));
  });

  /*
   * Found in the guest (2026-10-22): the notification centre holds an
   * observer weakly, so a reader only `listen` held was collected after a
   * batch that typed, and the helper never read another request.
   */
  it("keeps its standard-input reader for its life", () => {
    expect(MACOS_HELPER).toMatch(/\n\s*READER = \$\.YamHelperReader\.alloc\.init;/);
    expect(MACOS_HELPER).toMatch(/\nvar READER = null/);
  });
});

describe.skipIf(process.platform === "win32")("the macOS driver's owner, against a fake osascript", () => {
  it("says Yam is ready only when macOS holds Yam to the permissions", async () => {
    const helper = fake();
    const terminal = await macReadiness({ osascript: helper.osascript, stateDir: helper.state });
    expect(terminal.present).toBe(false);
    expect(terminal.checks!.find((one) => one.name === "holder")).toMatchObject({ ok: false });
    expect(terminal.reason).toMatch(/Terminal/);
    /*
     * W4-13 (wave 4's scenario 8): the capture row said macOS may ask "whether
     * Yam may capture the screen" while Terminal held Screen Recording; macOS
     * asks of the program it holds to the permission, as the other rows name it.
     */
    const capture = terminal.checks!.find((one) => one.name === "capture-confirmed")!;
    expect(capture.detail).not.toMatch(/whether Yam may/);
    expect(capture).toMatchObject({ holder: { program: "Terminal", isYam: false } });
    /*
     * W5-1481: and where macOS holds Terminal, Yam refuses computer control,
     * so it captures nothing and macOS asks nothing. The row said "macOS may
     * ask once whether Terminal may capture the screen" beside the refusal;
     * the doctor hid it, but Access reads the broker's own rows.
     */
    expect(capture).toMatchObject({ ok: true, skipped: true, detail: "Not asked: Yam refuses computer control here, so it does not capture the screen." });
    expect(capture.detail).not.toMatch(/may ask/);
    expect(capture).not.toHaveProperty("state");
    expect(capture).not.toHaveProperty("fix");
  });

  it("names every row the design asks for, with Input Monitoring optional and the capture not yet confirmed", async () => {
    const helper = fake();
    const driver = new MacDriver({ osascript: helper.osascript, script: "yam no-im", stateDir: helper.state });
    try {
      const hello = await driver.start();
      expect(hello.responsible?.name).toBe("Yam");
    } finally {
      await driver.close();
    }
    const rows = await macReadinessWith(helper.osascript, "yam no-im", helper.state);
    expect(rows.checks!.map((one) => one.name)).toEqual(["holder", "accessibility", "screen-recording", "input-monitoring", "secure-input", "capture-confirmed"]);
    expect(rows.present).toBe(true);
    expect(rows.checks!.find((one) => one.name === "input-monitoring")).toMatchObject({ ok: true, state: "off" });
    expect(rows.checks!.find((one) => one.name === "capture-confirmed")).toMatchObject({ ok: true, state: "not yet" });
  });

  it("is not ready without Accessibility, nor while Secure Event Input is on", async () => {
    const helper = fake();
    const noAx = await macReadinessWith(helper.osascript, "yam no-ax", helper.state);
    expect(noAx.present).toBe(false);
    expect(noAx.checks!.find((one) => one.name === "accessibility")).toMatchObject({ ok: false });
    const secure = await macReadinessWith(helper.osascript, "yam secure", helper.state);
    expect(secure.present).toBe(false);
    expect(secure.checks!.find((one) => one.name === "secure-input")).toMatchObject({ ok: false, state: "on" });
  });

  it("refuses with no osascript at all", async () => {
    const answer = await macReadiness({ osascript: "/nonexistent/osascript" });
    expect(answer.present).toBe(false);
    expect(answer.checks![0]).toMatchObject({ name: "helper", ok: false });
  });

  /*
   * These helpers go silent on purpose, once they have started. A busy CI
   * runner took over 300 ms just to start the fake helper, and the watchdog
   * ended it before it had said or done anything (run 48717517199, attempt
   * 2); 35a30c0d's answer, a 2 s watchdog, was another time a busier runner
   * could pass. The watchdog now judges a helper only once it has said its
   * hello (`HELPER_START_MS` bounds the start), so how long the fake takes to
   * start no longer matters; the watchdog here is the product's own.
   */
  it("lets go of a silent helper's key in the process it went down in (design §8)", async () => {
    const helper = fake();
    const driver = new MacDriver({ osascript: helper.osascript, script: "silent-after-press", stateDir: helper.state });
    try {
      await driver.start();
      const outcomes = await driver.run({ events: [{ type: "keyDown", keysym: "Shift_L" }, { type: "wait", durationMs: 10_000 }], guard: { view: { all: true }, pointer: { all: true }, keyboard: { all: true }, excluded: {} } });
      expect(outcomes[0]).toMatchObject({ status: "failed", code: "DRIVER_FAILED" });
      expect(outcomes[0]!.reason).toMatch(/let go of/);
      const release = helper.log().find((one) => one["releaseOnly"] !== undefined)?.["releaseOnly"] as Record<string, unknown> | undefined;
      expect(release).toEqual({ keys: [56], keyPids: { "56": 4242 }, buttons: [], drags: [] });
      expect(driver.releasedForTheDead).toHaveLength(1);
    } finally {
      await driver.close();
    }
  }, 15_000);

  /*
   * W4-115. A replacement that let go of the button a silent helper held also
   * removed that helper's note, so the next helper found nothing let go of as
   * it started, and the agent's up of that button was told it "is not down,
   * so there was nothing to let go of". The next helper is told which buttons
   * were let go of for the one before it, once.
   */
  it("tells the next helper which buttons a replacement let go of for the helper before it, once (W4-115)", async () => {
    const helper = fake();
    const driver = new MacDriver({ osascript: helper.osascript, script: "silent-after-button", stateDir: helper.state });
    try {
      await driver.start();
      const outcomes = await driver.run({ events: [{ type: "down", button: "left" }, { type: "wait", durationMs: 10_000 }], guard: { view: { all: true }, pointer: { all: true }, keyboard: { all: true }, excluded: {} } });
      expect(outcomes[0]).toMatchObject({ status: "failed", code: "DRIVER_FAILED" });
      expect(driver.releasedForTheDead.map((one) => one.buttons)).toEqual([[1]]);
      await driver.start();
      await driver.close();
      await driver.start();
      expect(helper.log().filter((one) => one["letGoBefore"] !== undefined)).toEqual([{ letGoBefore: [1] }]);
    } finally {
      await driver.close();
    }
  }, 15_000);

  /*
   * W4-105. A helper that went silent at a look between batches — the
   * hit-test or the window list a call makes before its batch — was ended
   * with its batch's words only: "…said nothing for 2000 ms and was ended.",
   * not what became of the button an earlier call held, which stayed down.
   * Whatever call finds the helper gone now says it.
   */
  it("says what became of what a helper held when it goes silent at a look after the batch (W4-105)", async () => {
    const helper = fake();
    const driver = new MacDriver({ osascript: helper.osascript, script: "silent-after-hold", stateDir: helper.state });
    try {
      await driver.start();
      await driver.run({ events: [{ type: "keyDown", keysym: "Shift_L" }], guard: { view: { all: true }, pointer: { all: true }, keyboard: { all: true }, excluded: {} } });
      await expect(driver.monitors()).rejects.toThrow(new RegExp(`said nothing for ${String(MACOS_WATCHDOG_MS)} ms and was ended\\. What it held was let go of\\.$`));
      expect(helper.log().find((one) => one["releaseOnly"] !== undefined)).toBeDefined();
    } finally {
      await driver.close();
    }
  }, 15_000);

  // Run 48717517199, attempt 2: a helper slow to start was ended by the watchdog before it had said or done anything.
  it("does not end a helper that is slow to say its hello, however short the watchdog", async () => {
    const helper = fake();
    const driver = new MacDriver({ osascript: helper.osascript, script: "slow-hello", stateDir: helper.state, watchdogMs: 100 });
    try {
      const starting = driver.start();
      const until = Date.now() + 10_000;
      while (!helper.log().some((one) => one["waiting"] === true)) {
        if (Date.now() > until) throw new Error("The fake helper had not started 10 s after the driver started it.");
        await new Promise((done) => setTimeout(done, 20));
      }
      // Five watchdogs of silence before its hello: a watchdog that judged the start would have ended it.
      await new Promise((done) => setTimeout(done, 500));
      writeFileSync(join(helper.state, "go"), "");
      await expect(starting).resolves.toMatchObject({ hello: true, ok: true });
    } finally {
      await driver.close();
    }
  }, 15_000);

  it("ends a helper that never says its hello once the start's own bound has passed", async () => {
    const child = spawn(process.execPath, ["-e", "process.stdin.resume()"], { stdio: "pipe" });
    const gone: Helper[] = [];
    const helper = new Helper(child, 50, (one) => void gone.push(one), 300);
    await expect(helper.waitHello()).rejects.toThrow(/^The display helper did not start: it had not said it was ready 300 ms after it was started, and was ended\.$/);
    expect(gone).toEqual([helper]);
  });

  it("brings a capture to points and hides only what the Dock paints", async () => {
    const helper = fake();
    const screen = encodePng(solid(8, 4, (x) => [x * 10, 0, 0, 255]));
    const dock = encodePng(solid(8, 4, (_x, y) => (y >= 2 ? [9, 9, 9, 255] : [0, 0, 0, 0])));
    const capture = {
      ok: true,
      png: screen.toString("base64"),
      scaleFactor: 2,
      bounds: { x: 0, y: 0, width: 4, height: 2 },
      windows: [{ id: "6", owner: { pid: 374, name: "Dock" }, bounds: { x: 0, y: 0, width: 4, height: 2 }, overrideRedirect: true, opaque: true, visible: true }],
      overlays: { "6": dock.toString("base64") },
    };
    writeFileSync(join(helper.state, "fake-capture.json"), JSON.stringify(capture));
    const driver = new MacDriver({ osascript: helper.osascript, script: "yam", stateDir: helper.state });
    try {
      const { image, windows } = await driver.capture();
      expect([image.width, image.height]).toEqual([4, 2]);
      // Each point the mean of its two-by-two pixels: red 5, 25, 45, 65 along a row.
      expect([0, 1, 2, 3].map((x) => image.data[x * 4])).toEqual([5, 25, 45, 65]);
      expect(windows[0]!.shape).toEqual([{ x: 0, y: 1, width: 4, height: 1 }]);
    } finally {
      await driver.close();
    }
  });

  /*
   * A window the helper read itself comes as the alpha of its picture, deflated
   * (paintedDirect): the same shape as from the PNG, and one that cannot be
   * read is never guessed at.
   */
  describe("a window the helper read itself", () => {
    const paint = (x: number, y: number): [number, number, number, number] => [40, 50, 60, x === 0 || (y > 1 && x > 5) ? 0 : x === 1 ? 1 : 255];
    const window = { id: "31", owner: { pid: 9, name: "TextEdit" }, bounds: { x: 0, y: 0, width: 4, height: 2 }, overrideRedirect: false, opaque: true, visible: true };
    const answer = { ok: true, png: encodePng(solid(8, 4, () => [0, 0, 0, 255])).toString("base64"), scaleFactor: 2, bounds: { x: 0, y: 0, width: 4, height: 2 }, windows: [window] };
    const alpha = Buffer.from(Array.from({ length: 32 }, (_, i) => paint(i % 8, Math.floor(i / 8))[3]));
    const byTool = { ...answer, overlays: { "31": encodePng(solid(8, 4, paint)).toString("base64") } };
    const captured = async (painted: Record<string, unknown>, revealed?: string[]) => {
      const helper = fake();
      writeFileSync(join(helper.state, "fake-capture.json"), JSON.stringify({ ...answer, overlays: {}, painted: { "31": painted } }));
      writeFileSync(join(helper.state, "fake-capture-by-tool.json"), JSON.stringify(byTool));
      const driver = new MacDriver({ osascript: helper.osascript, script: "yam", stateDir: helper.state });
      try {
        const { windows } = await driver.capture("primary", revealed === undefined ? {} : { revealed });
        return { shape: windows[0]!.shape, asked: helper.log().filter((one) => one["op"] === "capture").map(({ direct, revealed: named }) => ({ direct, named })) };
      } finally {
        await driver.close();
      }
    };
    const shape = paintedShape(encodePng(solid(8, 4, paint)), window.bounds, 2);

    it.skipIf(process.platform === "win32")("has the shape its PNG gives, from one capture", async () => {
      expect(shape.length).toBeGreaterThan(0);
      expect(await captured({ width: 8, height: 4, alpha: deflateRawSync(alpha).toString("base64") }, ["31"])).toEqual({ shape, asked: [{ named: ["31"] }] });
    });

    it.skipIf(process.platform === "win32").each([
      ["fewer bytes than it has pixels", { width: 8, height: 4, alpha: deflateRawSync(alpha.subarray(1)).toString("base64") }],
      ["more bytes than it has pixels", { width: 8, height: 4, alpha: deflateRawSync(Buffer.concat([alpha, alpha])).toString("base64") }],
      ["bytes that are not deflated", { width: 8, height: 4, alpha: "bm90IGRlZmxhdGVk" }],
      ["no size", { width: 0, height: 4, alpha: deflateRawSync(alpha).toString("base64") }],
      ["a size past any display's", { width: 1e6, height: 1e6, alpha: deflateRawSync(alpha).toString("base64") }],
    ])("with %s is captured again by the tool, for the same windows", async (_what, painted) => {
      expect(await captured(painted, ["31"])).toEqual({ shape, asked: [{ named: ["31"] }, { direct: false, named: ["31"] }] });
    });
  });
});

/*
 * A settle look (design §12.5) asks for the display's picture alone, and what
 * counts as the same screen is what it was when each look was a whole
 * capture: its points, whatever the PNG around them.
 */
describe("one look at the display, for the settle", () => {
  const png = (paint: (x: number, y: number) => [number, number, number, number], level = 6): string => {
    const image = solid(80, 60, paint);
    const raw = Buffer.concat(Array.from({ length: 60 }, (_, y) => Buffer.concat([Buffer.from([0]), Buffer.from(image.data.subarray(y * 320, (y + 1) * 320))])));
    const chunk = (type: string, data: Buffer): Buffer => {
      const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
      const [size, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
      size.writeUInt32BE(data.length);
      sum.writeUInt32BE(tableCrc32(body));
      return Buffer.concat([size, body, sum]);
    };
    const header = Buffer.from([0, 0, 0, 80, 0, 0, 0, 60, 8, 6, 0, 0, 0]);
    // When it was made: what a screenshot tool may write, and no pixel of it.
    const made = chunk("tEXt", Buffer.from(`made\0${String(Math.random())}`, "latin1"));
    return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header), made, chunk("IDAT", deflateSync(raw, { level })), chunk("IEND", Buffer.alloc(0))]).toString("base64");
  };
  const still = (x: number, y: number): [number, number, number, number] => [x * 3, y * 4, 90, 255];

  // The stand-in osascript is a script run by its #! line, which Windows does not run.
  it.skipIf(process.platform === "win32")("is alike for the same pixels however they are packed, and not for others", async () => {
    const helper = fake();
    const driver = new MacDriver({ osascript: helper.osascript, script: "yam", stateDir: helper.state });
    const seen = async (picture: string): Promise<Look> => {
      writeFileSync(join(helper.state, "fake-look.json"), JSON.stringify({ ok: true, png: picture, scaleFactor: 2, bounds: { x: 0, y: 0, width: 40, height: 30 } }));
      return await driver.look("primary");
    };
    try {
      const first = await seen(png(still));
      expect((await seen(png(still))).sameAs(first)).toBe(true);
      expect((await seen(png(still, 0))).sameAs(first)).toBe(true);
      expect((await seen(png((x, y) => (y < 30 ? still(x, y) : [255, 255, 255, 255])))).sameAs(first)).toBe(false);
      expect(helper.log().filter((one) => one["op"] !== undefined).map((one) => one["op"])).toEqual(["look", "look", "look", "look"]);
    } finally {
      await driver.close();
    }
  });
});

async function macReadinessWith(osascript: string, script: string, stateDir: string): ReturnType<typeof macReadiness> {
  // macReadiness starts its own driver; the fake reads its mode from the script it is given, so wrap it.
  const dir = mkdtempSync(join(tmpdir(), "yam-macos-mode-"));
  dirs.push(dir);
  const wrapper = join(dir, "osascript");
  writeFileSync(wrapper, `#!/bin/sh\nexec "${osascript}" -l JavaScript -e "${script}" "$5"\n`);
  chmodSync(wrapper, 0o755);
  return await macReadiness({ osascript: wrapper, stateDir });
}

const LIVE = process.platform === "darwin" && process.env["YAM_MACOS_LIVE"] === "1" && hostIsGuest();

function hostIsGuest(): boolean {
  try {
    return execFileSync("/usr/sbin/sysctl", ["-n", "kern.hv_vmm_present"], { encoding: "utf8" }).trim() === "1";
  } catch {
    return false;
  }
}

describe.skipIf(!LIVE)("the macOS driver, live in a guest", () => {
  it("answers the display, the windows and what is under a point", async () => {
    const state = mkdtempSync(join(tmpdir(), "yam-macos-live-"));
    dirs.push(state);
    mkdirSync(join(state, "access"), { recursive: true });
    const driver = new MacDriver({ stateDir: state });
    try {
      const hello = await driver.start();
      expect(hello.ok).toBe(true);
      const monitors = await driver.monitors();
      expect(monitors[0]!.id).toBe("primary");
      expect((await driver.windows()).length).toBeGreaterThan(0);
      const box = monitors[0]!.bounds;
      const hit = await driver.hitTest({ x: box.x + Math.floor(box.width / 2), y: box.y + Math.floor(box.height / 2) });
      expect(hit.decoration).toBe(false);
    } finally {
      await driver.close();
    }
  }, 30_000);
});

/* W3B-84 F5: a stop stops agents, never the person (design §8); the broker says with each batch whose it is. */
describe("the macOS helper is told a batch is the person's, and a stop on disk does not refuse it", () => {
  // The stand-in osascript is a script run by its #! line, which Windows does not run.
  it.skipIf(process.platform === "win32")("says so only for the person's batch, and the helper reads it before the stop on disk", async () => {
    const helper = fake();
    const driver = new MacDriver({ osascript: helper.osascript, script: "yam", stateDir: helper.state });
    const guard = { view: { all: true }, pointer: { all: true }, keyboard: { all: true }, excluded: {} };
    try {
      await driver.run({ events: [{ type: "wait", durationMs: 1 }], guard }).catch(() => undefined);
      await driver.run({ events: [{ type: "wait", durationMs: 1 }], guard, person: true }).catch(() => undefined);
    } finally {
      await driver.close();
    }
    expect(helper.log().filter((one) => one["op"] === "run").map((one) => one["person"] ?? null)).toEqual([null, true]);
    expect(MACOS_HELPER).toMatch(/function stoppedByFile\(\) \{\n {2}if \(BATCH_PERSON\[0\]\) return false;/);
    expect(MACOS_HELPER).toMatch(/BATCH_PERSON\[0\] = request\.person === true;\n {2}if \(STOP\.why !== null && !stoppedByFile\(\)\) STOP\.why = null;/);
  });
});
