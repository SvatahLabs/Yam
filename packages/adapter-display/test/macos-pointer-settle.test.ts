/**
 * Where the pointer is, after the helper's own event at a point (W4-88). The
 * window server applies a posted event a few milliseconds later, and the
 * helper read the pointer's place about 5 ms after posting a move: a batch
 * [move (700,480), down, up] pressed where the pointer had been, was judged
 * there, and said "succeeded" (wave 4's verification, the guest's
 * `rx-fresh-helper`: 5 of 5 on a fresh helper). The same read let go of every
 * button and placed the drag let-go. A read now waits, bounded, until the
 * window server reports the point the helper posted, and takes what it
 * reports: a person who moved the pointer meanwhile moved it, and that is
 * where the guard judges. Here the helper's program runs under a stand-in for
 * the bridge whose pointer lags each posted event for a few reads: nothing
 * reaches the Mac it runs on.
 */
import { describe, expect, it } from "vitest";
import { MACOS_HELPER } from "../src/drivers/macos-helper.js";

type Posted = { type?: number; x?: number; y?: number };
type Outcome = { index: number; type: string; status: string; code?: string };
type HelperFns = {
  runBatch: (request: Record<string, unknown>) => { ok: boolean; outcomes: Outcome[] };
  fakeButton: (button: number, down: boolean, x: number, y: number) => void;
  moveTo: (x: number, y: number) => void;
  releaseAll: (keep?: number[]) => unknown;
  set: (overrides: Record<string, unknown>) => void;
};

const MOVED = 5;
const LEFT_DOWN = 1;
const LEFT_UP = 2;
const LEFT_DRAGGED = 6;
const BEFORE: [number, number] = [350, 300];

/*
 * The window server's pointer: each event posted at a point reaches it after `lag` reads of its place; a person's
 * hand, when there is one, puts it where the hand is and keeps it there.
 */
function helperWithLaggingPointer(lag: number, hand?: [number, number]) {
  const posted: Posted[] = [];
  const judged: Array<[number, number]> = [];
  const waits: number[] = [];
  const server = { at: BEFORE as [number, number], pending: null as null | { to: [number, number]; reads: number } };
  const read = (): { x: number; y: number } => {
    if (server.pending !== null) {
      if (server.pending.reads > 0) server.pending.reads -= 1;
      else {
        server.at = hand ?? server.pending.to;
        server.pending = null;
      }
    }
    return { x: server.at[0], y: server.at[1] };
  };
  const inert: unknown = new Proxy(function () {}, {
    get: (_target, key) => (key === Symbol.toPrimitive ? () => 0 : key === "isNil" ? () => true : inert),
    apply: () => inert,
    construct: () => inert as object,
  });
  const events = new Map<object, Posted>();
  const event = (fields: Posted = {}): object => {
    const one = {};
    events.set(one, fields);
    return one;
  };
  const calls: Record<string, (...args: unknown[]) => unknown> = {
    CGPointMake: (x, y) => ({ x, y }),
    CGEventCreate: () => event(),
    CGEventCreateKeyboardEvent: () => event(),
    CGEventCreateMouseEvent: (_source, type, point) => event({ type: type as number, x: (point as { x: number }).x, y: (point as { y: number }).y }),
    CGEventGetLocation: () => read(),
    CGEventPost: (_tap, e) => {
      const one = events.get(e as object)!;
      posted.push({ ...one });
      if (one.x !== undefined && one.y !== undefined) server.pending = { to: [one.x, one.y], reads: lag };
    },
    CGEventPostToPid: () => undefined,
    AXIsProcessTrusted: () => true,
    IsSecureEventInputEnabled: () => false,
    CGEventSourceFlagsState: () => 0,
  };
  const bridge = new Proxy(function () {}, { get: (_target, key) => calls[key as string] ?? inert, apply: () => inert });
  const objc = { import() {}, bindFunction() {}, registerSubclass() {}, deepUnwrap: () => [], unwrap: () => undefined, castRefToObject: () => inert };
  const make = new Function(
    "$",
    "ObjC",
    "Ref",
    `${MACOS_HELPER}\nreturn { runBatch: runBatch, fakeButton: fakeButton, moveTo: moveTo, releaseAll: releaseAll, set: function (o) { checkPointer = o.checkPointer; axAt = o.axAt; sleepMs = o.sleepMs; displays = o.displays; } };`,
  ) as (bridge: unknown, objc: unknown, ref: () => unknown[]) => HelperFns;
  const helper = make(bridge, objc, () => []);
  helper.set({
    checkPointer: (x: number, y: number) => (judged.push([x, y]), { pid: 500, window: null }),
    axAt: () => null,
    sleepMs: (ms: number) => void waits.push(ms),
    displays: () => [{ id: "primary", cg: 1, index: 1, name: "Main display", bounds: { x: 0, y: 0, width: 1280, height: 800 }, scaleFactor: 2 }],
  });
  return { helper, posted, judged, waits };
}

const buttons = (posted: Posted[]): Posted[] => posted.filter((one) => one.type !== MOVED);

describe("the pointer's place after the helper's own event at a point (W4-88)", () => {
  it("presses and lets go at the point a batch moved to, and judges there, while the window server is still catching up", () => {
    const { helper, posted, judged, waits } = helperWithLaggingPointer(3);
    const ran = helper.runBatch({ id: 1, events: [{ type: "move", at: { x: 700, y: 480 } }, { type: "down", button: "left" }, { type: "up", button: "left" }], guard: {} });
    expect(ran.outcomes.map((one) => one.status)).toEqual(["succeeded", "succeeded", "succeeded"]);
    expect(buttons(posted)).toEqual([
      { type: LEFT_DOWN, x: 700, y: 480 },
      { type: LEFT_UP, x: 700, y: 480 },
    ]);
    expect(judged).toEqual([
      [700, 480],
      [700, 480],
      [700, 480],
    ]);
    expect(waits.length).toBeGreaterThan(0);
  });

  it("lets go at the point a down with `at` moved the pointer to: that down moved it too", () => {
    const { helper, posted } = helperWithLaggingPointer(3);
    const ran = helper.runBatch({ id: 1, events: [{ type: "down", button: "left", at: { x: 700, y: 480 } }, { type: "up", button: "left" }], guard: {} });
    expect(ran.outcomes.map((one) => one.status)).toEqual(["succeeded", "succeeded"]);
    expect(buttons(posted)).toEqual([
      { type: LEFT_DOWN, x: 700, y: 480 },
      { type: LEFT_UP, x: 700, y: 480 },
    ]);
  });

  it("lets go of a press that never moved where it went down, with no drag back from where the pointer had been", () => {
    const { helper, posted } = helperWithLaggingPointer(3);
    helper.runBatch({ id: 1, events: [{ type: "move", at: { x: 700, y: 480 } }, { type: "down", button: "left" }], guard: {} });
    expect(buttons(posted)).toEqual([
      { type: LEFT_DOWN, x: 700, y: 480 },
      { type: LEFT_UP, x: 700, y: 480 },
    ]);
    expect(posted.some((one) => one.type === LEFT_DRAGGED)).toBe(false);
  });

  it("lets go of every button where the pointer was last moved to", () => {
    const { helper, posted } = helperWithLaggingPointer(3);
    helper.fakeButton(1, true, BEFORE[0], BEFORE[1]);
    helper.moveTo(700, 480);
    posted.length = 0;
    helper.releaseAll();
    expect(buttons(posted)).toEqual([{ type: LEFT_UP, x: 700, y: 480 }]);
  });

  it("takes the place a person's hand moved the pointer to, after a bounded wait, and judges there", () => {
    const { helper, posted, judged, waits } = helperWithLaggingPointer(1, [900, 100]);
    const ran = helper.runBatch({ id: 1, events: [{ type: "move", at: { x: 700, y: 480 } }, { type: "down", button: "left" }, { type: "up", button: "left" }], guard: {} });
    expect(ran.outcomes.map((one) => one.status)).toEqual(["succeeded", "succeeded", "succeeded"]);
    expect(buttons(posted)).toEqual([
      { type: LEFT_DOWN, x: 900, y: 100 },
      { type: LEFT_UP, x: 900, y: 100 },
    ]);
    expect(judged.slice(1)).toEqual([
      [900, 100],
      [900, 100],
    ]);
    // Each read after the helper's own event waits at most about 100 ms for the point it posted.
    const total = waits.reduce((sum, ms) => sum + ms, 0);
    expect(total).toBeLessThanOrEqual(2 * 100);
  });
});
