/**
 * Masking and its canaries (CC-09; design §11.4; CA-K02's Done).
 *
 * Three canaries, each a window of a known colour, each contributing zero
 * pixels to a screenshot of the display it sits on: one outside the scope,
 * one the window system cannot attribute, and one that appears between the
 * window listing and the grab. "Zero" two ways: the canary's colour counted
 * in the frame, and a differential — the same scene with the canary drawn in
 * two colours gives byte-identical frames. At scale 1.0 and at the computer
 * profile's budget on a 2560×1600 display. Live on Xvfb, the same cases run
 * against the X11 driver (CA-K04).
 *
 * Shown failing without the rule: `revealable` returning `undefined` for an
 * out-of-scope owner lets the red canary through (counted, and the two
 * colours differ); `maskImage` painting by `bounds` instead of `frameBounds`
 * leaves the canary's frame (progress/wave-3a.md).
 */
import { describe, expect, it } from "vitest";
import { FrameRefused, sameTable, takeFrame, type FrameSource } from "../src/capture.js";
import { MASK_COLOUR, MASKED_REGIONS_MAX, countColour, frameMasked, maskImage } from "../src/mask.js";
import { decodePng } from "../src/png.js";
import type { GuardSet } from "../src/scope.js";
import type { Box, Monitor, RawImage, WindowInfo } from "../src/types.js";

type RGB = readonly [number, number, number];
const ROOT: RGB = [10, 80, 160];
const GREEN: RGB = [0, 200, 0];
const RED: RGB = [255, 0, 0];
const BLUE: RGB = [0, 0, 255];
const MAGENTA: RGB = [255, 0, 255];
const YELLOW: RGB = [250, 250, 0];
const PURPLE: RGB = [120, 0, 120];

const IN_SCOPE = { pid: 100, start: "t100", executable: "/usr/bin/editor" };
const OTHER = { pid: 200, start: "t200", executable: "/usr/bin/mail" };
const YAM = { pid: 300, start: "t300", executable: "/opt/Yam/yam" };

const window = (id: string, owner: WindowInfo["owner"], bounds: Box, extra: Partial<WindowInfo> = {}): WindowInfo => ({
  id,
  ...(owner === undefined ? {} : { owner }),
  bounds,
  overrideRedirect: false,
  opaque: true,
  visible: true,
  ...extra,
});

interface Painted {
  readonly window: WindowInfo;
  readonly colour: RGB;
}

/** Draw a scene: the root's colour, then each window's frame in its colour, bottom first. */
function draw(width: number, height: number, scene: readonly Painted[]): RawImage {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) data.set([...ROOT, 255], i);
  for (const { window: w, colour } of scene) {
    if (!w.visible) continue;
    const b = w.frameBounds ?? w.bounds;
    for (let y = Math.max(0, b.y); y < Math.min(height, b.y + b.height); y += 1) {
      for (let x = Math.max(0, b.x); x < Math.min(width, b.x + b.width); x += 1) data.set([...colour, 255], (y * width + x) * 4);
    }
  }
  return { width, height, data };
}

function source(width: number, height: number, listings: () => { listed: Painted[]; grabbed: Painted[] }): FrameSource {
  const monitor: Monitor = { id: "primary", name: "Screen 0", bounds: { x: 0, y: 0, width, height }, scaleFactor: 1 };
  let current: { listed: Painted[]; grabbed: Painted[] } | undefined;
  return {
    monitors: async () => [monitor],
    windows: async () => {
      current = listings();
      return current.listed.map((one) => one.window);
    },
    capture: async () => {
      const scene = current!.grabbed;
      return { image: draw(width, height, scene), windows: scene.map((one) => one.window) };
    },
  };
}

const GUARD: GuardSet = { view: { executables: ["/usr/bin/editor"] }, pointer: {}, keyboard: {}, excluded: { executables: ["/opt/Yam/yam"] } };

/** The in-scope editor, with the out-of-scope and the unattributable canaries over part of it. */
function scene(red: RGB, blue: RGB, width: number, _height: number): Painted[] {
  const s = width / 1280;
  return [
    { window: window("0xe", IN_SCOPE, { x: 50 * s, y: 50 * s, width: 800 * s, height: 600 * s }), colour: GREEN },
    { window: window("0xc1", OTHER, { x: 100 * s, y: 100 * s, width: 200 * s, height: 150 * s }), colour: red },
    { window: window("0xc2", undefined, { x: 400 * s, y: 300 * s, width: 180 * s, height: 120 * s }), colour: blue },
  ];
}

describe.each([
  ["scale 1.0, 1280×800", 1280, 800, {}],
  ["the computer profile's budget, 2560×1600", 2560, 1600, { maxLongEdge: 1568, maxPixels: 1_150_000 }],
] as const)("the canaries contribute zero pixels (CC-09) at %s", (_name, width, height, limits) => {
  it("the out-of-scope and the unattributable canary: none of their colour, and a frame that does not change with it", async () => {
    const shoot = async (red: RGB, blue: RGB) => {
      const fixed = scene(red, blue, width, height);
      const taken = await takeFrame(source(width, height, () => ({ listed: fixed, grabbed: fixed })), { ...limits }, GUARD);
      return { taken, image: decodePng(taken.png) };
    };
    const a = await shoot(RED, BLUE);
    expect(countColour(a.image, RED)).toBe(0);
    expect(countColour(a.image, BLUE)).toBe(0);
    // The editor is still there, so the mask did not just blank everything.
    if (width === 1280) expect(countColour(a.image, GREEN)).toBeGreaterThan(400_000);
    else expect(countColour(a.image, GREEN)).toBeGreaterThan(300_000);
    // The differential: other canary colours, the same bytes.
    const b = await shoot(YELLOW, PURPLE);
    expect(Buffer.from(b.taken.png).equals(Buffer.from(a.taken.png))).toBe(true);
    // The frame lists the masked regions with their reason, and names nothing.
    expect(a.taken.record.frame.masked.length).toBeGreaterThanOrEqual(3);
    for (const region of a.taken.record.frame.masked) expect(Object.keys(region).sort()).toEqual(["box", "reason"]);
    expect(new Set(a.taken.record.frame.masked.map((one) => one.reason))).toEqual(new Set(["not shared"]));
    expect(JSON.stringify(a.taken.record.frame)).not.toMatch(/mail|editor|0xc1|0xc2/);
  });

  it("the canary that appears between the listing and the grab: retried, then masked like any other", async () => {
    const shoot = async (colour: RGB) => {
      const base = scene(RED, BLUE, width, height);
      const s = width / 1280;
      const appearing: Painted = { window: window("0xc3", OTHER, { x: 600 * s, y: 100 * s, width: 160 * s, height: 160 * s }), colour };
      let call = 0;
      // The first listing is taken before it maps; the grab sees it. Every later listing has it.
      const taken = await takeFrame(source(width, height, () => (call++ === 0 ? { listed: base, grabbed: [...base, appearing] } : { listed: [...base, appearing], grabbed: [...base, appearing] })), { ...limits }, GUARD);
      return taken;
    };
    const a = await shoot(MAGENTA);
    expect(a.attempts).toBe(2);
    expect(countColour(decodePng(a.png), MAGENTA)).toBe(0);
    const b = await shoot(YELLOW);
    expect(Buffer.from(b.png).equals(Buffer.from(a.png))).toBe(true);
  });
});

describe("masking's other cases (design §11.4)", () => {
  const width = 400;
  const height = 300;
  const shoot = (painted: Painted[], guard: GuardSet = GUARD) => maskImage(draw(width, height, painted), { x: 0, y: 0 }, painted.map((one) => one.window), guard);
  const editor: Painted = { window: window("0xe", IN_SCOPE, { x: 0, y: 0, width: 400, height: 300 }), colour: GREEN };

  it("keeps a translucent window's region opaque, even an in-scope one's", () => {
    const glass: Painted = { window: window("0xg", IN_SCOPE, { x: 10, y: 10, width: 50, height: 50 }, { opaque: false }), colour: RED };
    const masked = shoot([editor, glass]);
    expect(countColour(masked.image, RED)).toBe(0);
    expect(countColour(masked.image, MASK_COLOUR.slice(0, 3) as unknown as RGB)).toBe(2500);
  });

  it("reveals the parts a window that may blend says it draws opaque, and masks the rest of it (W3A-93)", () => {
    // GTK under a compositor: a depth-32 window, its shadow translucent, its body named by _NET_WM_OPAQUE_REGION.
    const body = { x: 20, y: 20, width: 30, height: 30 };
    const gtk: Painted = { window: window("0xg", IN_SCOPE, { x: 10, y: 10, width: 50, height: 50 }, { opaque: false, opaqueParts: [body] }), colour: RED };
    const masked = shoot([editor, gtk]);
    expect(countColour(masked.image, RED), "its body, revealed").toBe(30 * 30);
    expect(countColour(masked.image, MASK_COLOUR.slice(0, 3) as unknown as RGB), "the rest of it, masked").toBe(2500 - 900);
    // Another application's window that says the same is not shown at all.
    const theirs: Painted = { window: window("0xt", OTHER, { x: 10, y: 10, width: 50, height: 50 }, { opaque: false, opaqueParts: [body] }), colour: RED };
    expect(countColour(shoot([editor, theirs]).image, RED)).toBe(0);
  });

  it("keeps another application's override-redirect menu over an in-scope window opaque", () => {
    const menu: Painted = { window: window("0xm", OTHER, { x: 100, y: 100, width: 80, height: 120 }, { overrideRedirect: true }), colour: RED };
    expect(countColour(shoot([editor, menu]).image, RED)).toBe(0);
  });

  it("reveals the in-scope application's own menu", () => {
    const menu: Painted = { window: window("0xm", IN_SCOPE, { x: 100, y: 100, width: 80, height: 120 }, { overrideRedirect: true, transientFor: "0xe" }), colour: YELLOW };
    expect(countColour(shoot([editor, menu]).image, YELLOW)).toBe(80 * 120);
  });

  it("keeps the root opaque: nothing reveals it", () => {
    const small: Painted = { window: window("0xe", IN_SCOPE, { x: 0, y: 0, width: 100, height: 100 }), colour: GREEN };
    const masked = shoot([small]);
    expect(countColour(masked.image, ROOT)).toBe(0);
    expect(masked.revealed).toBe(100 * 100);
  });

  it("keeps Yam's windows opaque under a scope of `*` (W2-39's part in this wave)", () => {
    const yam: Painted = { window: window("0xy", YAM, { x: 20, y: 20, width: 60, height: 60 }), colour: RED };
    const everything: GuardSet = { ...GUARD, view: { all: true } };
    const masked = shoot([editor, yam], everything);
    expect(countColour(masked.image, RED)).toBe(0);
    expect(countColour(masked.image, GREEN)).toBe(400 * 300 - 60 * 60);
    // And a new copy of Yam, a pid the set never named, is the same executable.
    const another: Painted = { window: window("0xy2", { ...YAM, pid: 999, start: "t999" }, { x: 200, y: 20, width: 60, height: 60 }), colour: RED };
    expect(countColour(shoot([editor, another], everything).image, RED)).toBe(0);
  });

  it("masks a window's decorations with it: the frame, not only the client area", () => {
    const framed: Painted = {
      window: window("0xc", OTHER, { x: 105, y: 125, width: 90, height: 70 }, { frameId: "0xf", frameBounds: { x: 100, y: 100, width: 100, height: 100 } }),
      colour: RED,
    };
    expect(countColour(shoot([editor, framed]).image, RED)).toBe(0);
  });

  /* Beyond a window's box (W3A-11): what the X11 driver now reports, painted as the mask must. */
  const fill = (image: RawImage, box: Box, colour: RGB): void => {
    for (let y = box.y; y < box.y + box.height; y += 1) for (let x = box.x; x < box.x + box.width; x += 1) image.data.set([...colour, 255], (y * image.width + x) * 4);
  };

  const inner = (id: string, owner: WindowInfo["owner"], box: Box) => ({ id, box, ...(owner === undefined ? {} : { owner }), opaque: true });
  const both: GuardSet = { ...GUARD, view: { executables: ["/usr/bin/editor", "/usr/bin/mail"] } };

  it("masks a window another application made inside an in-scope one (W3A-11)", () => {
    const inside = { x: 100, y: 100, width: 80, height: 60 };
    const image = draw(width, height, [editor]);
    fill(image, inside, RED);
    const masked = maskImage(image, { x: 0, y: 0 }, [window("0xe", IN_SCOPE, { x: 0, y: 0, width: 400, height: 300 }, { embedded: [inner("0xi", OTHER, inside)] })], GUARD);
    expect(countColour(masked.image, RED)).toBe(0);
    expect(countColour(masked.image, GREEN)).toBe(400 * 300 - 80 * 60);
    expect(masked.masked).toEqual([{ box: inside, reason: "not shared" }]);
  });

  it("reveals it when the scope covers its application too: a browser's GPU process draws into a window inside the browser's (W3A-11)", () => {
    const inside = { x: 100, y: 100, width: 80, height: 60 };
    const image = draw(width, height, [editor]);
    fill(image, inside, RED);
    const table = [window("0xe", IN_SCOPE, { x: 0, y: 0, width: 400, height: 300 }, { embedded: [inner("0xi", OTHER, inside)] })];
    expect(countColour(maskImage(image, { x: 0, y: 0 }, table, both).image, RED)).toBe(80 * 60);
    // Never inside a window that is not revealed, nor when it may blend with what is under it.
    const around = [window("0xo", OTHER, { x: 0, y: 0, width: 400, height: 300 }, { embedded: [inner("0xi", IN_SCOPE, inside)] })];
    expect(countColour(maskImage(image, { x: 0, y: 0 }, around, GUARD).image, RED)).toBe(0);
    const glass = [window("0xe", IN_SCOPE, { x: 0, y: 0, width: 400, height: 300 }, { embedded: [{ ...inner("0xi", OTHER, inside), opaque: false }] })];
    expect(countColour(maskImage(image, { x: 0, y: 0 }, glass, both).image, RED)).toBe(0);
  });

  it("reveals it inside an in-scope window that may blend but names its opaque parts, as GNOME's frames do (W5-415)", () => {
    const inside = { x: 100, y: 100, width: 80, height: 60 };
    const image = draw(width, height, [editor]);
    fill(image, inside, RED);
    // mutter's frame is depth 32, for its shadow: its body is opaque by _NET_WM_OPAQUE_REGION (W3A-93).
    const body = { x: 10, y: 10, width: 380, height: 280 };
    const framed = [window("0xe", IN_SCOPE, { x: 0, y: 0, width: 400, height: 300 }, { opaque: false, opaqueParts: [body], embedded: [inner("0xi", OTHER, inside)] })];
    expect(countColour(maskImage(image, { x: 0, y: 0 }, framed, both).image, RED)).toBe(80 * 60);
    // Masked still when its application is not in the view, when it may blend, or inside another application's window.
    expect(countColour(maskImage(image, { x: 0, y: 0 }, framed, GUARD).image, RED)).toBe(0);
    const glass = [{ ...framed[0]!, embedded: [{ ...inner("0xi", OTHER, inside), opaque: false }] }];
    expect(countColour(maskImage(image, { x: 0, y: 0 }, glass, both).image, RED)).toBe(0);
    const around = [window("0xo", OTHER, { x: 0, y: 0, width: 400, height: 300 }, { opaque: false, opaqueParts: [body], embedded: [inner("0xi", IN_SCOPE, inside)] })];
    expect(countColour(maskImage(image, { x: 0, y: 0 }, around, GUARD).image, RED)).toBe(0);
  });

  it("masks what a third application made inside a revealed one, and one that may not be shown wherever two overlap (W3A-11)", () => {
    const outer = { x: 100, y: 100, width: 120, height: 100 };
    const third = { x: 140, y: 130, width: 40, height: 40 };
    const image = draw(width, height, [editor]);
    fill(image, outer, YELLOW);
    fill(image, third, RED);
    const nested = [window("0xe", IN_SCOPE, { x: 0, y: 0, width: 400, height: 300 }, { embedded: [inner("0xi", OTHER, outer), inner("0xj", YAM, third)] })];
    const masked = maskImage(image, { x: 0, y: 0 }, nested, both);
    expect(countColour(masked.image, RED)).toBe(0);
    expect(countColour(masked.image, YELLOW)).toBe(120 * 100 - 40 * 40);
    // Listed the other way round, as a table that cannot say which is on top might: the one that may not be shown still wins.
    const reversed = [window("0xe", IN_SCOPE, { x: 0, y: 0, width: 400, height: 300 }, { embedded: [inner("0xj", YAM, third), inner("0xi", OTHER, outer)] })];
    expect(countColour(maskImage(image, { x: 0, y: 0 }, reversed, both).image, RED)).toBe(0);
  });

  it("gives what shows through a shaped window's hole to the window below it, masked when that is another application's (W3A-11)", () => {
    const below = { x: 100, y: 80, width: 200, height: 150 };
    const shaped = { x: 80, y: 60, width: 240, height: 190 };
    // Its parts: the box less a hole at (120, 100), 160×110.
    const parts = [
      { x: 80, y: 60, width: 240, height: 40 },
      { x: 80, y: 210, width: 240, height: 40 },
      { x: 80, y: 100, width: 40, height: 110 },
      { x: 280, y: 100, width: 40, height: 110 },
    ];
    const image = draw(width, height, []);
    fill(image, below, RED);
    for (const part of parts) fill(image, part, GREEN);
    const table = [window("0xo", OTHER, below), window("0xs", IN_SCOPE, shaped, { shape: parts })];
    const masked = maskImage(image, { x: 0, y: 0 }, table, GUARD);
    expect(countColour(masked.image, RED)).toBe(0);
    expect(countColour(masked.image, GREEN)).toBe(240 * 190 - 160 * 110);
    // The pixels in the hole are the window's below: shown when it may be.
    const shown = maskImage(image, { x: 0, y: 0 }, table, { ...GUARD, view: { all: true } });
    expect(countColour(shown.image, RED)).toBe(160 * 110);
    // A window inside the shaped one that may be shown claims nothing of the hole: it is clipped to the window's parts.
    const over = [window("0xo", OTHER, below), window("0xs", IN_SCOPE, shaped, { shape: parts, embedded: [inner("0xg", IN_SCOPE, { x: 100, y: 90, width: 200, height: 120 })] })];
    expect(countColour(maskImage(image, { x: 0, y: 0 }, over, GUARD).image, RED)).toBe(0);
  });

  it("takes a table that differs only in a window inside another, or a shape, for a changed one (W3A-11)", () => {
    const plain = [window("0xe", IN_SCOPE, { x: 0, y: 0, width: 400, height: 300 })];
    expect(sameTable(plain, [window("0xe", IN_SCOPE, { x: 0, y: 0, width: 400, height: 300 })])).toBe(true);
    expect(sameTable(plain, [window("0xe", IN_SCOPE, { x: 0, y: 0, width: 400, height: 300 }, { embedded: [inner("0xi", OTHER, { x: 1, y: 1, width: 5, height: 5 })] })])).toBe(false);
    expect(sameTable(plain, [window("0xe", IN_SCOPE, { x: 0, y: 0, width: 400, height: 300 }, { shape: [{ x: 0, y: 0, width: 400, height: 100 }] })])).toBe(false);
  });

  it("compares without shapes for a source that reads them from the capture's pixels, as macOS does an overlay's, and still sees a moved window", async () => {
    const box = { x: 0, y: 0, width: 400, height: 300 };
    const listed = [window("0xe", IN_SCOPE, box)];
    const painted = [window("0xe", IN_SCOPE, box, { shape: [{ x: 0, y: 0, width: 400, height: 100 }] })];
    expect(sameTable(listed, painted, { withoutShapes: true })).toBe(true);
    expect(sameTable(listed, [window("0xe", IN_SCOPE, { ...box, x: 1 })], { withoutShapes: true })).toBe(false);
    const image = { width: 400, height: 300, data: Buffer.alloc(400 * 300 * 4) };
    const from = (shapesFromCapture: boolean): FrameSource => ({
      monitors: async () => [{ id: "primary", name: "Screen 0", bounds: box, scaleFactor: 1 }],
      windows: async () => listed,
      capture: async () => ({ image, windows: painted }),
      shapesFromCapture,
    });
    expect((await takeFrame(from(true), {}, GUARD)).attempts).toBe(1);
    await expect(takeFrame(from(false), {}, GUARD)).rejects.toBeInstanceOf(FrameRefused);
  });

  it("names the windows the frame shows to a source that reads shapes from the capture, so one with a transparent part paints only its part", async () => {
    const box = { x: 0, y: 0, width: 400, height: 300 };
    const listed = [window("0xo", OTHER, box), window("0xe", IN_SCOPE, box)];
    const asked: Array<readonly string[] | undefined> = [];
    const from = (shapesFromCapture: boolean): FrameSource => ({
      monitors: async () => [{ id: "primary", name: "Screen 0", bounds: box, scaleFactor: 1 }],
      windows: async () => listed,
      capture: async (_monitor, options) => {
        asked.push(options?.revealed);
        return { image: { width: 400, height: 300, data: Buffer.alloc(400 * 300 * 4) }, windows: listed };
      },
      shapesFromCapture,
    });
    await takeFrame(from(true), {}, GUARD);
    await takeFrame(from(false), {}, GUARD);
    expect(asked).toEqual([["0xe"], undefined]);
  });

  /*
   * A window outside the region has no pixel in the frame, so its shape is
   * not read (2026-12-29). The source below is macOS's: it answers the shape
   * of each window it is asked for, and the whole box of every other, and it
   * may be told to answer every one that may be shown, as it was asked to before.
   */
  describe("reads no shape of a window outside the region", () => {
    const LEFT: Box = { x: 0, y: 0, width: 200, height: 150 };
    const RIGHT: Box = { x: 200, y: 0, width: 200, height: 150 };
    const cut = (b: Box): Box[] => [{ x: b.x + 4, y: b.y, width: Math.max(1, b.width - 8), height: b.height }, { x: b.x, y: b.y + 4, width: b.width, height: Math.max(1, b.height - 8) }];
    const mac = (listed: WindowInfo[], everyShape: boolean, asked: string[][] = []): FrameSource => ({
      monitors: async () => [
        { id: "primary", name: "Left", bounds: LEFT, scaleFactor: 1 },
        { id: "right", name: "Right", bounds: RIGHT, scaleFactor: 1 },
      ],
      windows: async () => listed,
      shapesFromCapture: true,
      capture: async (monitor, options) => {
        const revealed = options?.revealed ?? [];
        asked.push([...revealed]);
        const m = monitor === "right" ? RIGHT : LEFT;
        const data = new Uint8Array(m.width * m.height * 4);
        for (let i = 0; i < data.length; i += 1) data[i] = i % 4 === 3 ? 255 : (i * 7) % 251;
        return { image: { width: m.width, height: m.height, data }, windows: listed.map((one) => ((everyShape && one.owner === IN_SCOPE) || revealed.includes(one.id) ? { ...one, shape: cut(one.bounds) } : one)) };
      },
    });

    it("on another display or outside a zoom, and reads one that only reaches over the edge", async () => {
      const listed = [
        window("in", IN_SCOPE, { x: 60, y: 60, width: 30, height: 30 }),
        window("over", IN_SCOPE, { x: 99, y: 10, width: 40, height: 60 }),
        window("touching", IN_SCOPE, { x: 100, y: 80, width: 40, height: 40 }),
        window("across", IN_SCOPE, { x: 180, y: 100, width: 60, height: 30 }),
        window("far", IN_SCOPE, { x: 300, y: 20, width: 40, height: 40 }),
        window("theirs", OTHER, { x: 60, y: 10, width: 20, height: 20 }),
      ];
      const asked: string[][] = [];
      await takeFrame(mac(listed, false, asked), {}, GUARD);
      await takeFrame(mac(listed, false, asked), { display: "right" }, GUARD);
      const zoom = await takeFrame(mac(listed, false, asked), { region: [50, 0, 50, 100] }, GUARD);
      expect(asked).toEqual([["in", "over", "touching", "across"], ["across", "far"], ["in", "over"]]);
      // The table kept with the frame says whose shape was not read: those that may be shown, and no other.
      expect(zoom.record.windows.filter((one) => one.shapeUnread === true).map((one) => one.id)).toEqual(["touching", "across", "far"]);
    });

    it("and gives the same picture and the same masked list as when every shape was read, whatever the windows", async () => {
      let seed = 20261229;
      const next = (n: number): number => (seed = (seed * 48271) % 2147483647) % n;
      let left = 0;
      for (let scene = 0; scene < 60; scene += 1) {
        const listed = Array.from({ length: 1 + next(7) }, (_, i) => window(`w${String(i)}`, next(3) === 0 ? OTHER : IN_SCOPE, { x: next(380) - 10, y: next(140) - 10, width: 10 + next(120), height: 10 + next(90) }));
        const display = next(2) === 0 ? "primary" : "right";
        const m = display === "right" ? RIGHT : LEFT;
        const x = next(150);
        const y = next(100);
        const region: [number, number, number, number] = [m.x + x, m.y + y, 1 + next(m.width - x), 1 + next(m.height - y)];
        const request = next(3) === 0 ? { display } : { display, region };
        const asked: string[][] = [];
        const few = await takeFrame(mac(listed, false, asked), request, GUARD);
        const all = await takeFrame(mac(listed, true), request, GUARD);
        expect(few.png.equals(all.png), `scene ${String(scene)}`).toBe(true);
        expect(few.record.frame.masked).toEqual(all.record.frame.masked);
        left += listed.filter((one) => one.owner === IN_SCOPE).length - asked[0]!.length;
      }
      expect(left, "windows left out over the scenes").toBeGreaterThan(50);
    });

    it("and marks nothing for a source whose table has the shapes itself", async () => {
      const listed = [window("far", IN_SCOPE, { x: 300, y: 20, width: 40, height: 40 })];
      const taken = await takeFrame({ ...mac(listed, false), shapesFromCapture: false }, {}, GUARD);
      expect(taken.record.windows).toEqual(listed);
    });
  });

  /* The masked list (W3A-13): the masked area, not its windows. */
  const masks = (image: RawImage): boolean[] => {
    const at: boolean[] = [];
    for (let o = 0; o < image.data.length; o += 4) at.push(image.data[o] === MASK_COLOUR[0] && image.data[o + 1] === MASK_COLOUR[1] && image.data[o + 2] === MASK_COLOUR[2]);
    return at;
  };
  const frameOf = async (painted: Painted[], width_: number, height_: number, limits: { maxLongEdge?: number; maxPixels?: number } = {}) => {
    const taken = await takeFrame(source(width_, height_, () => ({ listed: painted, grabbed: painted })), limits, GUARD);
    return { frame: taken.record.frame, image: decodePng(taken.png) };
  };

  it("lists the masked area, not its windows: one window or two side by side over it give the same list (W3A-13)", async () => {
    const editorWide: Painted = { window: window("0xe", IN_SCOPE, { x: 0, y: 0, width: 1280, height: 800 }), colour: GREEN };
    const one = await frameOf([editorWide, { window: window("0xa", OTHER, { x: 100, y: 100, width: 300, height: 200 }), colour: RED }], 1280, 800);
    const two = await frameOf([editorWide, { window: window("0xa", OTHER, { x: 100, y: 100, width: 150, height: 200 }), colour: RED }, { window: window("0xb", undefined, { x: 250, y: 100, width: 150, height: 200 }), colour: BLUE }], 1280, 800);
    expect(two.frame.masked).toEqual(one.frame.masked);
    expect(one.frame.masked).toEqual([{ box: [100, 100, 300, 200], reason: "not shared" }]);
    // And a masked window under another: no box says where the one beneath is.
    const under = await frameOf([editorWide, { window: window("0xa", OTHER, { x: 100, y: 100, width: 300, height: 200 }), colour: RED }, { window: window("0xb", OTHER, { x: 120, y: 120, width: 60, height: 60 }), colour: BLUE }], 1280, 800);
    expect(under.frame.masked).toEqual(one.frame.masked);
  });

  it("lists disjoint rectangles: exactly the masked pixels at 1.0, and at the budget every frame pixel a masked one is in (W3A-13)", async () => {
    const shapedOther: Painted = {
      window: window("0xs", OTHER, { x: 1500, y: 300, width: 400, height: 400 }, { shape: Array.from({ length: 100 }, (_, i) => ({ x: 1700 - i * 2, y: 300 + i * 4, width: i * 4 + 1, height: 4 })) }),
      colour: RED,
    };
    const cases = [
      ["the canaries at 1.0", scene(RED, BLUE, 2560, 1600), {}, true],
      ["the canaries at the budget", scene(RED, BLUE, 2560, 1600), { maxLongEdge: 1568, maxPixels: 1_150_000 }, false],
      // A shaped window's curve is a rectangle a row: past MASKED_REGIONS_MAX the area is cut on a coarser grid, never smaller.
      ["a shaped window too, at 1.0", [...scene(RED, BLUE, 2560, 1600), shapedOther], {}, false],
      ["a shaped window too, at the budget", [...scene(RED, BLUE, 2560, 1600), shapedOther], { maxLongEdge: 1568, maxPixels: 1_150_000 }, false],
    ] as const;
    for (const [what, painted, limits, exact] of cases) {
      const { frame, image } = await frameOf([...painted], 2560, 1600, limits);
      const boxes = frame.masked.map((one) => one.box);
      for (const [i, a] of boxes.entries()) {
        for (const b of boxes.slice(i + 1)) expect(a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3], `${what}: ${JSON.stringify(a)} and ${JSON.stringify(b)} overlap`).toBe(false);
      }
      expect(boxes.length, what).toBeLessThanOrEqual(MASKED_REGIONS_MAX);
      const listed = new Array<boolean>(frame.width * frame.height).fill(false);
      for (const [x, y, bw, bh] of boxes) for (let yy = y; yy < y + bh; yy += 1) for (let xx = x; xx < x + bw; xx += 1) listed[yy * frame.width + xx] = true;
      const shown = masks(image);
      expect(shown.every((masked, p) => !masked || listed[p]), `${what}: a masked pixel is not listed`).toBe(true);
      if (exact) expect(listed.every((one, p) => one === shown[p]), `${what}: the list is not exactly the masked pixels`).toBe(true);
    }
  });

  it("keeps a menu bar's masked gaps to a short list, still covering every masked pixel (YB-09)", () => {
    // A 1512 x 24 menu bar: sixty items it shares, five pixels apart, every gap masked.
    const width = 1512;
    const height = 24;
    const withheld = new Uint8Array(width * height);
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (x % 25 >= 20) withheld[y * width + x] = 1;
    const listed = frameMasked({ withheld, image: { width, height } }, { x: 0, y: 0 }, { x: 0, y: 0, width, height }, { scale: 1, width, height });
    expect(listed.length).toBeLessThanOrEqual(16);
    const covered = new Uint8Array(width * height);
    for (const { box: [x, y, w, h] } of listed) for (let yy = y; yy < y + h; yy += 1) for (let xx = x; xx < x + w; xx += 1) covered[yy * width + xx] = 1;
    expect(withheld.every((one, p) => one === 0 || covered[p] === 1)).toBe(true);
  });

  it("refuses after the table changed four times running: listing and grab never agreed", async () => {
    const fixed = scene(RED, BLUE, 1280, 800);
    let call = 0;
    const flicker = source(1280, 800, () => {
      call += 1;
      const appearing: Painted = { window: window("0xc3", OTHER, { x: 600, y: 100, width: 160, height: 160 }), colour: MAGENTA };
      return call % 2 === 1 ? { listed: fixed, grabbed: [...fixed, appearing] } : { listed: [...fixed, appearing], grabbed: fixed };
    });
    await expect(takeFrame(flicker, {}, GUARD)).rejects.toMatchObject({ name: "FrameRefused", reason: "changed during capture", attempts: 4 });
    expect(call).toBe(4);
  });

  /*
   * macOS's own capture indicator (guest check, 2026-12-24): on macOS 27.2.1
   * every capture made WindowServer add two small windows at the menu bar's
   * top-right corner, with new ids each time, so the listing before a capture
   * never had them and the table from the capture always did: four tries,
   * every time. The macOS helper marks those rows (`captureIndicator`), and a
   * marked row is not a change. Nothing else is let through.
   */
  const SERVER = { pid: 165 };
  const AT_CORNER: Box = { x: 1256, y: 1, width: 28, height: 28 };
  const indicator = (id: string): Painted => ({ window: window(id, SERVER, AT_CORNER, { overrideRedirect: true, captureIndicator: true }), colour: PURPLE });

  it("takes the frame at the first try when the capture's only new windows are macOS's capture indicator", async () => {
    const fixed = scene(RED, BLUE, 1280, 800);
    let call = 0;
    const withIndicator = source(1280, 800, () => {
      call += 1;
      return { listed: fixed, grabbed: [...fixed, indicator(`0x${String(170 + call * 2)}`), indicator(`0x${String(171 + call * 2)}`)] };
    });
    const taken = await takeFrame(withIndicator, {}, GUARD);
    expect(taken.attempts).toBe(1);
    expect(call).toBe(1);
    // The indicator stays in the frame's table, so the mask treats it as any window the view does not cover.
    expect(taken.record.windows.filter((one) => one.captureIndicator === true)).toHaveLength(2);
    expect(taken.record.frame.masked.some(({ box: [x, y, w, h] }) => x <= 1260 && 1260 < x + w && y <= 5 && 5 < y + h)).toBe(true);
  });

  it("still refuses when the same small window at the corner is not marked as the indicator", async () => {
    const fixed = scene(RED, BLUE, 1280, 800);
    const unmarked = source(1280, 800, () => ({ listed: fixed, grabbed: [...fixed, { window: window("0xb0", SERVER, AT_CORNER, { overrideRedirect: true }), colour: PURPLE }] }));
    await expect(takeFrame(unmarked, {}, GUARD)).rejects.toMatchObject({ name: "FrameRefused", reason: "changed during capture", attempts: 4 });
  });

  it("still refuses when another window appears with the indicator", async () => {
    const fixed = scene(RED, BLUE, 1280, 800);
    const appearing: Painted = { window: window("0xc3", OTHER, { x: 600, y: 100, width: 160, height: 160 }), colour: MAGENTA };
    const both = source(1280, 800, () => ({ listed: fixed, grabbed: [...fixed, appearing, indicator("0xb0")] }));
    await expect(takeFrame(both, {}, GUARD)).rejects.toMatchObject({ name: "FrameRefused", reason: "changed during capture", attempts: 4 });
  });

  it("sameTable leaves out marked rows on either side and nothing else", () => {
    const a = [window("0x1", IN_SCOPE, { x: 0, y: 0, width: 400, height: 300 })];
    expect(sameTable(a, [...a, indicator("0xb0").window])).toBe(true);
    expect(sameTable([...a, indicator("0xb0").window], [...a, indicator("0xb2").window, indicator("0xb3").window])).toBe(true);
    expect(sameTable(a, [...a, window("0xb0", SERVER, AT_CORNER, { overrideRedirect: true })])).toBe(false);
    expect(sameTable(a, [window("0x1", IN_SCOPE, { x: 1, y: 0, width: 400, height: 300 }), indicator("0xb0").window])).toBe(false);
  });

  it("refuses a display that is not there and a region off it", async () => {
    const fixed = scene(RED, BLUE, 1280, 800);
    const steady = source(1280, 800, () => ({ listed: fixed, grabbed: fixed }));
    await expect(takeFrame(steady, { display: "second" }, GUARD)).rejects.toBeInstanceOf(FrameRefused);
    await expect(takeFrame(steady, { region: [1200, 700, 200, 200] }, GUARD)).rejects.toMatchObject({ reason: "region off the display" });
    const part = await takeFrame(steady, { region: [100, 100, 200, 150] }, GUARD);
    expect(part.record.frame.origin).toEqual({ x: 100, y: 100 });
    expect([part.record.frame.width, part.record.frame.height]).toEqual([200, 150]);
    // The out-of-scope canary filled that whole region.
    expect(countColour(decodePng(part.png), RED)).toBe(0);
  });
});

/*
 * The mask is made a pixel's word at a time (2026-12-28). Every pixel of a
 * random image under a random pile of windows, against the rule written
 * plainly: the topmost visible window's pixel when it may be shown, the mask
 * colour everywhere else, and always opaque.
 */
describe("every pixel is the topmost shared window's or the mask colour", () => {
  let state = 5;
  const next = (below: number): number => {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0;
    return (state >>> 8) % below;
  };
  it.each([0, 1, 2, 3])("whatever the windows are, and wherever the image's bytes start (offset %i)", (offset) => {
    for (let round = 0; round < 20; round += 1) {
      const [width, height] = [31, 23];
      const bytes = new Uint8Array(width * height * 4 + offset);
      for (let i = 0; i < bytes.length; i += 1) bytes[i] = next(256);
      const image: RawImage = { width, height, data: bytes.subarray(offset) };
      const windows = Array.from({ length: next(6) }, (_, i) =>
        window(String(i), [IN_SCOPE, OTHER, YAM, undefined][next(4)], { x: next(40) - 8, y: next(30) - 6, width: 1 + next(25), height: 1 + next(20) }, { visible: next(5) > 0, opaque: next(5) > 0 }),
      );
      const origin = { x: next(3) - 1, y: next(3) - 1 };
      const got = maskImage(image, origin, windows, { view: { executables: ["/usr/bin/editor"] }, excluded: { executables: ["/opt/Yam/yam"] } });
      let revealed = 0;
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          const [dx, dy] = [x + origin.x, y + origin.y];
          const top = windows.filter((one) => one.visible && dx >= one.bounds.x && dy >= one.bounds.y && dx < one.bounds.x + one.bounds.width && dy < one.bounds.y + one.bounds.height).at(-1);
          const shown = top !== undefined && top.opaque && top.owner === IN_SCOPE;
          const at = (y * width + x) * 4;
          if (shown) revealed += 1;
          expect([...got.image.data.subarray(at, at + 4)]).toEqual(shown ? [...image.data.subarray(at, at + 3), 255] : [...MASK_COLOUR]);
          expect(got.withheld[y * width + x]).toBe(shown ? 0 : 1);
        }
      }
      expect(got.revealed).toBe(revealed);
    }
  });
});
