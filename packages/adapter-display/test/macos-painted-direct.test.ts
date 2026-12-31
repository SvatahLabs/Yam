/**
 * A window the frame shows is read by the helper itself (`paintedDirect`): the
 * alpha of its picture, asked of the window server, with `screencapture` for
 * whatever cannot be believed. What it answers is checked in two parts.
 *
 * The function runs under JXA, as the helper does, on a picture this test
 * draws: the one call that would look at a screen is taken out of it first, so
 * nothing of the Mac it runs on is captured. And which window is read which
 * way is checked with the helper's program under a stand-in for the bridge.
 */
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { MACOS_HELPER } from "../src/drivers/macos-helper.js";
import { paintedAlphaShape, paintedShape } from "../src/drivers/macos.js";
import { decodeAlpha } from "../src/png.js";
import { inflateRawSync } from "node:zlib";

const ASK = "$.CGWindowListCreateImage($.CGRectNull, 8, Number(row.id), 9)";

/** The helper's own `paintedDirect`, handed `drawn(id)` for the window server's picture. */
function direct(): string {
  const fn = /^function paintedDirect\(.*?(?=^function |^\/\*)/ms.exec(MACOS_HELPER);
  if (!fn) throw new Error("the helper has no paintedDirect");
  const script = fn[0].replace(ASK, "drawn(Number(row.id))");
  if (script === fn[0] || script.includes("CGWindowList")) throw new Error("the call to the window server is still there: this test would capture this Mac's screen");
  return script;
}

// Uneven sizes, so a row's padding or a flip would show; a hole; a corner; and a stripe one step from clear.
const DRAW = `
function drawn(id) {
  if (id === 3) throw new Error('no such call');
  if (id === 4) return null;
  var w = id === 5 ? 1754 : 114, h = id === 5 ? 998 : 62, c = $.CGBitmapContextCreate(null, w, h, 8, w * 4, $.CGColorSpaceCreateDeviceRGB(), 1);
  if (id !== 2) {
    $.CGContextSetRGBFillColor(c, 0.2, 0.5, 0.7, 1); $.CGContextFillRect(c, $.CGRectMake(0, 0, w, h));
    $.CGContextClearRect(c, $.CGRectMake(21, 9, 33, 17)); $.CGContextClearRect(c, $.CGRectMake(0, h - 5, 7, 5));
    $.CGContextClearRect(c, $.CGRectMake(80, 0, 20, h)); $.CGContextSetRGBFillColor(c, 1, 1, 1, 1 / 255); $.CGContextFillRect(c, $.CGRectMake(85, 0, 3, h));
  }
  var image = $.CGBitmapContextCreateImage(c); $.CGContextRelease(c);
  return image;
}`;

function jxa(body: string): unknown {
  const script = ["ObjC.import('Foundation'); ObjC.import('AppKit'); ObjC.import('CoreGraphics');", DRAW, direct(), `function run() { ${body} }`].join("\n");
  const ran = spawnSync("/usr/bin/osascript", ["-l", "JavaScript", "-e", script], { encoding: "utf8", timeout: 30_000 });
  expect(ran.status, ran.stderr).toBe(0);
  return JSON.parse(ran.stdout);
}

describe.skipIf(process.platform !== "darwin")("a window's painted pixels, read by the helper itself", () => {
  it("are those of the picture's PNG, pixel for pixel", () => {
    const got = jxa(`
      var row = { id: '1', bounds: { width: 57, height: 31 } };
      var png = $.NSBitmapImageRep.alloc.initWithCGImage(drawn(1)).representationUsingTypeProperties(4, $()).base64EncodedStringWithOptions(0).js;
      return JSON.stringify({ png: png, own: paintedDirect(row, 2) });`) as { png: string; own: { width: number; height: number; alpha: string } };
    const png = Buffer.from(got.png, "base64");
    const want = decodeAlpha(png);
    expect([got.own.width, got.own.height]).toEqual([114, 62]);
    expect(Buffer.from(want.alpha).equals(inflateRawSync(Buffer.from(got.own.alpha, "base64")))).toBe(true);
    // The picture is worth the check: clear, one step from clear, and solid are all in it.
    expect([...new Set(want.alpha)].sort((a, b) => a - b)).toEqual([0, 1, 255]);
    const box = { x: 10, y: 20, width: 57, height: 31 };
    expect(paintedAlphaShape(got.own, box, 2)).toEqual(paintedShape(png, box, 2));
  });

  it("are not answered for a clear picture, no picture, one of another size, or a call that is gone", () => {
    expect(
      jxa(`
      var ask = function (id, width, height, scale) { return paintedDirect({ id: String(id), bounds: { width: width, height: height } }, scale); };
      return JSON.stringify({ clear: ask(2, 57, 31, 2), none: ask(4, 57, 31, 2), gone: ask(3, 57, 31, 2), wide: ask(1, 60, 31, 2), tall: ask(1, 57, 29, 2), scaled: ask(1, 57, 31, 1), right: ask(1, 57, 31, 2) !== null });`),
    ).toEqual({ clear: null, none: null, gone: null, wide: null, tall: null, scaled: null, right: true });
  });

  // Each picture is some 7 MB that nothing else lets go of: the helper lives as long as its session.
  it("leave nothing behind: sixty pictures take the helper no more memory than ten", () => {
    const [first, last] = jxa(`
      var row = { id: '5', bounds: { width: 877, height: 499 } };
      function size() {
        var t = $.NSTask.alloc.init, p = $.NSPipe.pipe; t.launchPath = $('/bin/ps'); t.arguments = $(['-o', 'rss=', '-p', String($.NSProcessInfo.processInfo.processIdentifier)]);
        t.standardOutput = p; t.launch; t.waitUntilExit;
        return Number($.NSString.alloc.initWithDataEncoding(p.fileHandleForReading.readDataToEndOfFile, 4).js) / 1024;
      }
      var sizes = [];
      for (var i = 1; i <= 60; i++) { if (paintedDirect(row, 2) === null) throw new Error('no answer'); if (i === 10 || i === 60) sizes.push(size()); }
      return JSON.stringify(sizes);`) as [number, number];
    expect(last - first).toBeLessThan(60); // 50 pictures kept would be some 340 MB
  });
});

describe("which way each window of a frame is read", () => {
  type Row = { id: string; owner?: { pid: number }; bounds: { x: number; y: number; width: number; height: number }; layer: number };
  const DISPLAY = { x: 0, y: 0, width: 1280, height: 800 };
  const row = (id: string, extra: Partial<Row> = {}): Row => ({ id, owner: { pid: 900 }, bounds: { x: 0, y: 0, width: 200, height: 100 }, layer: 0, ...extra });
  const ROWS = [row("1"), row("2"), row("dock", { bounds: DISPLAY, layer: 20 }), row("other")];

  /** `unbelieved`: the windows whose own picture the helper will not believe. `changes`: how many readings of the table differ. */
  function helperWith(unbelieved: string[], changes = 0) {
    const log: string[] = [];
    let args: string[] = [];
    let readings = 0;
    const nameOf = (file: string): string => file.replace("/private/folder/", "").replace(".png", "");
    const inert: unknown = new Proxy(function () {}, { get: (_t, key) => (key === Symbol.toPrimitive ? () => 0 : key === "isNil" ? () => true : inert), apply: () => inert, construct: () => inert as object });
    const task = (): Record<string, unknown> => ({
      set arguments(given: string[]) { args = given; },
      get launch() { log.push(`tool ${nameOf(args.at(-1)!)}`); return undefined; },
      isRunning: false,
      terminationStatus: 0,
    });
    const calls: Record<string, unknown> = {
      NSTask: { get alloc() { return { init: task() }; } },
      NSData: { dataWithContentsOfFile: (file: string) => ({ isNil: () => false, length: 1, base64EncodedStringWithOptions: () => ({ js: `picture of ${nameOf(file)}` }) }) },
      CGPreflightScreenCaptureAccess: () => true,
    };
    const bridge = new Proxy(function () {}, { get: (_t, key) => calls[key as string] ?? inert, apply: (_t, _this, given: unknown[]) => (given.length === 0 ? inert : given[0]) });
    const objc = { import() {}, bindFunction() {}, registerSubclass() {}, deepUnwrap: () => [], unwrap: () => undefined, castRefToObject: () => inert };
    const make = new Function("$", "ObjC", "Ref", `${MACOS_HELPER}
      return { capture: capture, set: function (o) { say = o.say; sleepMs = o.sleepMs; displays = o.displays; table = o.table; privateFolder = o.privateFolder; paintedDirect = o.paintedDirect; } };`) as (
      b: unknown,
      o: unknown,
      r: () => unknown[],
    ) => { capture: (request: Record<string, unknown>) => Record<string, unknown>; set: (o: Record<string, unknown>) => void };
    const helper = make(bridge, objc, () => []);
    helper.set({
      say() {},
      sleepMs() {},
      displays: () => [{ id: "primary", cg: 1, index: 1, name: "Main display", bounds: DISPLAY, scaleFactor: 2 }],
      table: () => {
        readings += 1;
        log.push("table");
        return readings <= changes ? [...ROWS, row(`new ${String(readings)}`)] : ROWS;
      },
      privateFolder: () => "/private/folder",
      paintedDirect: (one: Row, scale: number) => {
        log.push(`own ${one.id} at ${String(scale)}`);
        return unbelieved.includes(one.id) ? null : { width: 2, height: 2, alpha: `alpha of ${one.id}` };
      },
    });
    return { helper, log };
  }
  const own = (id: string) => ({ width: 2, height: 2, alpha: `alpha of ${id}` });

  it("reads those the frame shows itself, between the two readings of the table, while the tool takes the display", () => {
    const { helper, log } = helperWith([]);
    const shot = helper.capture({ monitor: "primary", revealed: ["1", "2", "dock"] });
    expect(shot).toMatchObject({ ok: true, png: "picture of display", overlays: {}, painted: { "1": own("1"), "2": own("2"), dock: own("dock") } });
    expect(shot["clocks"]).toMatchObject({ pictures: 1, direct: 3, attempts: 1 });
    expect(log).toEqual(["table", "tool display", "own 1 at 2", "own 2 at 2", "own dock at 2", "table"]);
  });

  // A pixel missed of an overlay the frame may not show would be given to the window below, and shown as that one's.
  it("leaves an overlay the frame may not show to the tool, whatever else is read", () => {
    const { helper, log } = helperWith([]);
    expect(helper.capture({ monitor: "primary", revealed: ["1"] })).toMatchObject({ overlays: { dock: "picture of window-dock" }, painted: { "1": own("1") } });
    expect(log).not.toContain("own dock at 2");
    expect(helper.capture({ monitor: "primary" })).toMatchObject({ overlays: { dock: "picture of window-dock" }, painted: {} });
  });

  it("asks the tool for one it does not believe, before the table is read again, and gives each its own picture", () => {
    const { helper, log } = helperWith(["1", "dock"]);
    const shot = helper.capture({ monitor: "primary", revealed: ["1", "2", "dock"] });
    expect(shot["overlays"]).toEqual({ "1": "picture of window-1", dock: "picture of window-dock" });
    expect(shot["painted"]).toEqual({ "2": own("2") });
    expect(log.at(-1)).toBe("table");
    expect(log.filter((one) => one === "table")).toHaveLength(2);
  });

  it("asks the tool for every one when told to", () => {
    const { helper, log } = helperWith([]);
    expect(helper.capture({ monitor: "primary", revealed: ["1", "2"], direct: false })).toMatchObject({ overlays: { "1": "picture of window-1", "2": "picture of window-2", dock: "picture of window-dock" }, painted: {} });
    expect(log.some((one) => one.startsWith("own"))).toBe(false);
  });

  it("reads them again when the table changed around them, and answers the last reading's alone", () => {
    const { helper, log } = helperWith([], 1);
    const shot = helper.capture({ monitor: "primary", revealed: ["1", "new 1"] });
    expect(shot["clocks"]).toMatchObject({ attempts: 2 });
    expect(shot["painted"]).toEqual({ "1": own("1") });
    expect(log.filter((one) => one === "own 1 at 2")).toHaveLength(2);
  });
});
