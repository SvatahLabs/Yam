/**
 * A display on macOS is named by "primary" (the main display) or by its
 * CGDirectDisplayID (the others), and the main display by its own id too
 * (W5-165, as X11's first monitor by its own name since W5-62): the main
 * display's id was refused where every other display's was taken. Here the
 * helper's program runs under a stand-in for the bridge, its displays the
 * test's: nothing runs on, or is drawn on, the Mac it runs on.
 */
import { describe, expect, it } from "vitest";
import { MACOS_HELPER } from "../src/drivers/macos-helper.js";
import { monitorCalled } from "../src/frames.js";
import type { Monitor } from "../src/types.js";

type Display = { readonly id: number; readonly x: number; readonly y: number; readonly width: number; readonly height: number; readonly pixels: number };
type HelperFns = {
  answer: (request: Record<string, unknown>) => void;
  capture: (request: Record<string, unknown>) => Record<string, unknown>;
  set: (overrides: Record<string, unknown>) => void;
};

// Two displays, a Retina one to the left of the main one. CGGetActiveDisplayList lists the main display first, as
// Apple documents and screencapture's -D1 is.
const MAIN = 69734662;
const SIDE = 724040512;
const LAYOUT: Display[] = [
  { id: MAIN, x: 0, y: 0, width: 1280, height: 800, pixels: 1280 },
  { id: SIDE, x: -1440, y: 0, width: 1440, height: 900, pixels: 2880 },
];

function helperWith(layout: readonly Display[], main: number): { helper: HelperFns; shots: string[][]; said: Record<string, unknown>[] } {
  const shots: string[][] = [];
  const said: Record<string, unknown>[] = [];
  const inert: unknown = new Proxy(function () {}, {
    get: (_target, key) => (key === Symbol.toPrimitive ? () => 0 : key === "isNil" ? () => true : inert),
    apply: () => inert,
    construct: () => inert as object,
  });
  // NSMutableData whose bytes CGGetActiveDisplayList writes and bytesOf reads back as base64.
  const data = (length: number) => {
    const one = { bytes: Buffer.alloc(length), mutableBytes: undefined as unknown, base64EncodedStringWithOptions: () => ({ js: one.bytes.toString("base64") }) };
    one.mutableBytes = one;
    return one;
  };
  const by = (id: number): Display => layout.find((one) => one.id === id)!;
  const calls: Record<string, unknown> = {
    NSMutableData: { dataWithLength: data },
    CGGetActiveDisplayList: (max: number, ids: ReturnType<typeof data>, count: ReturnType<typeof data>) => {
      layout.slice(0, max).forEach((one, index) => ids.bytes.writeUInt32LE(one.id, index * 4));
      count.bytes.writeUInt32LE(Math.min(max, layout.length), 0);
      return 0;
    },
    CGMainDisplayID: () => main,
    CGDisplayBounds: (id: number) => ({ origin: { x: by(id).x, y: by(id).y }, size: { width: by(id).width, height: by(id).height } }),
    CGDisplayPixelsWide: (id: number) => by(id).pixels,
    CGDisplayCopyDisplayMode: (id: number) => ({ id }),
    CGDisplayModeGetPixelWidth: (mode: { id: number }) => by(mode.id).pixels,
    CGPreflightScreenCaptureAccess: () => true,
  };
  const bridge = new Proxy(function () {}, { get: (_target, key) => calls[key as string] ?? inert, apply: () => inert });
  const objc = { import() {}, bindFunction() {}, registerSubclass() {}, deepUnwrap: () => [], unwrap: () => undefined, castRefToObject: () => inert };
  const make = new Function(
    "$",
    "ObjC",
    "Ref",
    `${MACOS_HELPER}\nreturn { answer: answer, capture: capture, set: function (o) { say = o.say; captureAll = o.captureAll; table = o.table; privateFolder = o.privateFolder; } };`,
  ) as (bridge: unknown, objc: unknown, ref: () => unknown[]) => HelperFns;
  const helper = make(bridge, objc, () => []);
  helper.set({
    say: (line: Record<string, unknown>) => void said.push(line),
    // screencapture's arguments, kept; an image for the display, none for a window alone.
    captureAll: (_folder: string, wants: Array<{ name: string; args: string[] }>) => wants.map(({ name, args }) => (name === "display" ? (shots.push(args), "iVBORw") : null)),
    table: () => [],
    privateFolder: () => "/private/folder",
  });
  return { helper, shots, said };
}

/** The helper's answer to `monitors`, the line it says. */
function listed({ helper, said }: ReturnType<typeof helperWith>): Monitor[] {
  helper.answer({ op: "monitors" });
  const reply = said.at(-1)!;
  expect(reply).toMatchObject({ ok: true });
  return reply["monitors"] as Monitor[];
}

describe("the main display on macOS is named by its own id as well as \"primary\" (W5-165)", () => {
  it("lists the main display first as \"primary\", its CGDirectDisplayID its alias, and the others by theirs", () => {
    const monitors = listed(helperWith(LAYOUT, MAIN));
    expect(monitors.map((one) => [one.id, one.alias])).toEqual([["primary", String(MAIN)], [String(SIDE), undefined]]);
    expect(monitors[0]).toMatchObject({ name: "Main display", bounds: { x: 0, y: 0, width: 1280, height: 800 }, scaleFactor: 1 });
    expect(monitors[1]).toMatchObject({ bounds: { x: -1440, y: 0, width: 1440, height: 900 }, scaleFactor: 2 });
    // What a screenshot, a display point and `point` look a display up by.
    expect(monitorCalled(monitors, String(MAIN))).toBe(monitors[0]);
    expect(monitorCalled(monitors, "primary")).toBe(monitors[0]);
    expect(monitorCalled(monitors, String(SIDE))).toBe(monitors[1]);
  });

  it("captures the main display by its own id, as by \"primary\": screencapture's -D1", () => {
    const { helper, shots } = helperWith(LAYOUT, MAIN);
    expect(helper.capture({ monitor: String(MAIN) })).toMatchObject({ ok: true, png: "iVBORw", bounds: { x: 0, y: 0, width: 1280, height: 800 } });
    expect(helper.capture({ monitor: "primary" })).toMatchObject({ ok: true, bounds: { x: 0, y: 0, width: 1280, height: 800 } });
    expect(helper.capture({ monitor: String(SIDE) })).toMatchObject({ ok: true, bounds: { x: -1440, y: 0, width: 1440, height: 900 }, scaleFactor: 2 });
    expect(shots).toEqual([["-D1"], ["-D1"], ["-D2"]]);
  });

  it("still refuses a display that is not there", () => {
    const { helper, shots } = helperWith(LAYOUT, MAIN);
    expect(helper.capture({ monitor: "42" })).toEqual({ ok: false, error: "no-display", message: "There is no display called 42 here." });
    expect(shots).toEqual([]);
  });

  it("gives one display its alias too", () => {
    expect(listed(helperWith([LAYOUT[0]!], MAIN)).map((one) => [one.id, one.alias])).toEqual([["primary", String(MAIN)]]);
  });
});
