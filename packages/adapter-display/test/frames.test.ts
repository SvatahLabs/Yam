/**
 * Frames and coordinates (CC-02, CC-08, CC-17; design §11.1–§11.3).
 *
 * The property CC-02 accepts: every point of a frame maps to display
 * coordinates and back within one pixel, at scale 1.0, 1.25, 1.5 and 2.0,
 * over synthetic display configurations — monitors at the origin and away
 * from it, with negative origins, at sizes that do and do not divide by the
 * scale. Shown failing by breaking the rounding: `toDisplay` truncating
 * * instead of rounding fails it at 1.25 (progress/wave-3a.md).
 */
import { describe, expect, it } from "vitest";
import { FrameStore, FRAME_TTL_MS, displayConfiguration, inFrame, onMonitor, planFrame, staleness, toDisplay, toFrame, windowAt, type FrameRecord } from "../src/frames.js";
import type { Monitor, WindowInfo } from "../src/types.js";

/** A small, seeded generator, so a failure names a case that can be run again. */
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

const SCALES = [1.0, 1.25, 1.5, 2.0] as const;

describe("frame ↔ display, within one pixel (CC-02)", () => {
  it.each(SCALES)("holds for every point of 200 synthetic frames at scale %s", (scale) => {
    const next = random(Math.round(scale * 1000));
    const misses: string[] = [];
    let points = 0;
    for (let n = 0; n < 200; n += 1) {
      const origin = { x: Math.floor(next() * 6000) - 3000, y: Math.floor(next() * 4000) - 2000 };
      const width = 1 + Math.floor(next() * 300);
      const height = 1 + Math.floor(next() * 200);
      const frame = { origin, scale };
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          points += 1;
          const display = toDisplay(frame, { x, y });
          const back = toFrame(frame, display);
          const whole = Number.isInteger(display.x) && Number.isInteger(display.y);
          // Where the frame pixel lies on the display, within half a unit; and back to the same frame point, within one.
          const near = Math.abs(display.x - (origin.x + x * scale)) <= 0.5 && Math.abs(display.y - (origin.y + y * scale)) <= 0.5;
          const returns = Math.abs(back.x - x) <= 1 && Math.abs(back.y - y) <= 1;
          if (!(whole && near && returns) && misses.length < 5) misses.push(`(${String(x)},${String(y)}) → (${String(display.x)},${String(display.y)}) → (${String(back.x)},${String(back.y)})`);
        }
      }
    }
    expect(points).toBeGreaterThan(1_000_000);
    expect(misses, `scale ${String(scale)}`).toEqual([]);
  });

  it.each(SCALES)("holds for every display point of a frame at scale %s, display → frame → display within one frame pixel", (scale) => {
    const frame = { origin: { x: -1280, y: 0 }, scale };
    const limit = Math.ceil(scale / 2);
    const misses: string[] = [];
    for (let y = 0; y < 300; y += 1) {
      for (let x = -1280; x < -1280 + 400; x += 1) {
        const there = toDisplay(frame, toFrame(frame, { x, y }));
        if ((Math.abs(there.x - x) > limit || Math.abs(there.y - y) > limit) && misses.length < 5) misses.push(`(${String(x)},${String(y)}) → (${String(there.x)},${String(there.y)})`);
      }
    }
    expect(misses).toEqual([]);
  });

  it("is exact at scale 1", () => {
    const frame = { origin: { x: 100, y: 50 }, scale: 1 };
    expect(toDisplay(frame, { x: 7, y: 9 })).toEqual({ x: 107, y: 59 });
    expect(toFrame(frame, { x: 107, y: 59 })).toEqual({ x: 7, y: 9 });
  });

  /*
   * Every frame point comes back to itself, exactly (W3A-14). With an origin
   * of whole pixels and a scale of at least one, (round(o + p·s) − o) / s lies
   * within half a unit of p, so rounding it gives p. The cases above allow one
   * pixel either way, so a toFrame that floors or truncates passed them (the
   * verification's checker showed it); and they used four round scales, never
   * the ones planFrame gives a real display, such as 2560/1356.
   */
  const PLANNED = [
    { width: 2560, height: 1600 },
    { width: 1920, height: 1080 },
    { width: 3840, height: 2160 },
    { width: 1366, height: 768 },
    { width: 3024, height: 1964 },
    { width: 5120, height: 2880 },
  ].map((size) => planFrame(size, { maxLongEdge: 1568, maxPixels: 1_150_000 }).scale);

  it.each([...SCALES, ...PLANNED])("brings every frame point back to itself exactly at scale %s", (scale) => {
    const next = random(Math.round(scale * 7919));
    const misses: string[] = [];
    for (let n = 0; n < 60; n += 1) {
      const frame = { origin: { x: Math.floor(next() * 6000) - 3000, y: Math.floor(next() * 4000) - 2000 }, scale };
      for (let y = 0; y < 120; y += 1) {
        for (let x = 0; x < 200; x += 1) {
          const back = toFrame(frame, toDisplay(frame, { x, y }));
          if ((back.x !== x || back.y !== y) && misses.length < 5) misses.push(`(${String(x)},${String(y)}) → (${String(back.x)},${String(back.y)})`);
        }
      }
    }
    expect(misses, `scale ${String(scale)}`).toEqual([]);
  });
});

describe("the frame a display is scaled to (design §11.2)", () => {
  it("keeps 1280×800 whole under the computer profile's limits", () => {
    expect(planFrame({ width: 1280, height: 800 }, { maxLongEdge: 1568, maxPixels: 1_150_000 })).toEqual({ scale: 1, width: 1280, height: 800 });
  });

  it("lets the pixel budget win at 2560×1600, where the long edge alone would allow more", () => {
    const plan = planFrame({ width: 2560, height: 1600 }, { maxLongEdge: 1568, maxPixels: 1_150_000 });
    expect(plan.width).toBe(1356);
    expect(plan.height).toBe(847);
    expect(plan.width * plan.height).toBeLessThanOrEqual(1_150_000);
    expect(plan.scale).toBeCloseTo(2560 / 1356, 10);
  });

  it("lets the long edge win when it is the tighter", () => {
    const plan = planFrame({ width: 3000, height: 300 }, { maxLongEdge: 1500, maxPixels: 10_000_000 });
    expect(plan).toEqual({ scale: 2, width: 1500, height: 150 });
  });

  it("never scales up, and holds both limits over many sizes", () => {
    const next = random(7);
    for (let n = 0; n < 2000; n += 1) {
      const width = 1 + Math.floor(next() * 6000);
      const height = 1 + Math.floor(next() * 4000);
      const maxLongEdge = 100 + Math.floor(next() * 3000);
      const maxPixels = 10_000 + Math.floor(next() * 4_000_000);
      const needed = Math.max(1, Math.max(width, height) / maxLongEdge, Math.sqrt((width * height) / maxPixels));
      if (Math.min(width, height) < needed) {
        // A sliver too thin for one scale is refused, not stretched.
        expect(() => planFrame({ width, height }, { maxLongEdge, maxPixels })).toThrow(/too thin/);
        continue;
      }
      const plan = planFrame({ width, height }, { maxLongEdge, maxPixels });
      expect(plan.scale).toBeGreaterThanOrEqual(1);
      expect(Math.max(plan.width, plan.height)).toBeLessThanOrEqual(maxLongEdge);
      expect(plan.width * plan.height).toBeLessThanOrEqual(maxPixels);
      expect(plan.width * plan.scale).toBeLessThanOrEqual(width + 1e-6);
      expect(plan.height * plan.scale).toBeLessThanOrEqual(height + 1e-6);
    }
  });

  it("refuses a region that is not whole and positive", () => {
    expect(() => planFrame({ width: 0, height: 10 })).toThrow(RangeError);
    expect(() => planFrame({ width: 10.5, height: 10 })).toThrow(RangeError);
  });
});

const monitor: Monitor = { id: "primary", name: "Screen 0", bounds: { x: 0, y: 0, width: 1280, height: 800 }, scaleFactor: 1 };

describe("points that are not on the display or in the frame are refused (verification step 14)", () => {
  it("refuses negative, past the edge, fractional, NaN and Infinity", () => {
    for (const point of [{ x: -1, y: 0 }, { x: 1280, y: 0 }, { x: 0, y: 800 }, { x: 0.5, y: 0 }, { x: Number.NaN, y: 0 }, { x: Number.POSITIVE_INFINITY, y: 0 }, { x: 1e9, y: 0 }]) {
      expect(onMonitor(monitor, point), JSON.stringify(point)).toBe(false);
      expect(inFrame({ width: 1280, height: 800 }, point), JSON.stringify(point)).toBe(false);
    }
    expect(onMonitor(monitor, { x: 1279, y: 799 })).toBe(true);
  });
});

const win = (id: string, pid: number, x: number, y: number, w = 100, h = 100): WindowInfo => ({
  id,
  owner: { pid, start: `t${String(pid)}`, executable: `/usr/bin/app${String(pid)}` },
  bounds: { x, y, width: w, height: h },
  overrideRedirect: false,
  opaque: true,
  visible: true,
});

describe("staleness: a point belongs to the frame it was read from (CC-08, design §11.3)", () => {
  const configuration = displayConfiguration([monitor]);
  const windows = [win("0x1", 10, 0, 0, 400, 400), win("0x2", 20, 100, 100)];
  const record: FrameRecord = {
    frame: { id: "f_1", display: "primary", origin: { x: 0, y: 0 }, scale: 1, width: 1280, height: 800, takenAt: "2026-10-12T00:00:00.000Z", masked: [] },
    configuration,
    windows,
    takenAtMs: 1_000,
  };

  it("passes the same application under the point", () => {
    expect(staleness(record, { x: 150, y: 150 }, { configuration, under: windowAt(windows, { x: 150, y: 150 }), atMs: 2_000 })).toBeUndefined();
  });

  it("refuses with next: screenshot when another application moved into the point", () => {
    const moved = win("0x3", 30, 120, 120);
    const answer = staleness(record, { x: 150, y: 150 }, { configuration, under: moved, atMs: 2_000 });
    expect(answer).toMatchObject({ code: "STALE_REFERENCE", kind: "frame", changed: "application", next: { kind: "screenshot" } });
  });

  it("passes another window of the same application by default, and refuses it in strict mode", () => {
    const sibling: WindowInfo = { ...win("0x9", 20, 100, 100), owner: windows[1]!.owner! };
    expect(staleness(record, { x: 150, y: 150 }, { configuration, under: sibling, atMs: 2_000 })).toBeUndefined();
    expect(staleness(record, { x: 150, y: 150 }, { configuration, under: sibling, atMs: 2_000 }, "window")?.changed).toBe("window");
  });

  it("refuses every point after the display configuration changed", () => {
    const changed = displayConfiguration([{ ...monitor, bounds: { ...monitor.bounds, width: 1920 } }]);
    expect(staleness(record, { x: 150, y: 150 }, { configuration: changed, under: windowAt(windows, { x: 150, y: 150 }), atMs: 2_000 })?.changed).toBe("configuration");
  });

  it("finds what is below a shaped window's hole, and the shaped window on its parts (W3A-11)", () => {
    const shaped: WindowInfo = { ...win("0x5", 50, 80, 80, 200, 200), shape: [{ x: 80, y: 80, width: 200, height: 50 }, { x: 80, y: 230, width: 200, height: 50 }] };
    const table = [...windows, shaped];
    expect(windowAt(table, { x: 150, y: 150 })?.id).toBe("0x2");
    expect(windowAt(table, { x: 150, y: 100 })?.id).toBe("0x5");
    expect(windowAt(table, { x: 90, y: 150 })?.id).toBe("0x1");
  });

  it("refuses a frame older than ten minutes", () => {
    expect(staleness(record, { x: 150, y: 150 }, { configuration, under: windowAt(windows, { x: 150, y: 150 }), atMs: 1_000 + FRAME_TTL_MS + 1 })?.changed).toBe("expired");
  });

  it("keeps frames ten minutes and drops a display's when its configuration changes", () => {
    let now = 1_000;
    const store = new FrameStore(() => now);
    store.add(record);
    store.add({ ...record, frame: { ...record.frame, id: "f_2" }, takenAtMs: 5_000 });
    expect(store.latest("primary")?.frame.id).toBe("f_2");
    expect(store.configurationIs("primary", "other")).toBe(2);
    expect(store.size).toBe(0);
    store.add(record);
    now = 1_000 + FRAME_TTL_MS + 1;
    expect(store.get("f_1")).toBeUndefined();
  });
});
