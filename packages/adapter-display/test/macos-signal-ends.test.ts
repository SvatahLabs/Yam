/**
 * A macOS helper told to end lets go of what it held (W5-70, design §8,
 * W4-77). It is a script: it cannot take a signal, so `SIGTERM` (and `SIGINT`
 * or `SIGHUP`, from the terminal a broker was started in) killed it outright,
 * and a button it held for a drag stayed down in the window server (the
 * guest, p2: still down 100 s after the helper and the broker were sent
 * `SIGTERM`). It now watches those signals through a kqueue, which records a
 * signal even when it is ignored, ignores them, and its loop lets go and ends
 * when one has come. The helper's program runs here under a stand-in for the
 * bridge: nothing reaches the Mac it runs on.
 */
import { describe, expect, it } from "vitest";
import { MACOS_HELPER } from "../src/drivers/macos-helper.js";

type HelperFns = { main: () => void; checkpoint: () => void; hold: (button: number) => void };

const EXIT = new Error("exit");
/** The helper's loop turned this often without ending: it never read that it was told to end. */
const NEVER_ENDED = new Error("the loop went on");

function helperUnderStandIn(kq: { open: number; register: number; poll: () => number }): {
  helper: HelperFns;
  exits: number[];
  signals: Array<[number, number]>;
  kevents: Array<{ changes: number; events: number }>;
  posts: { n: number };
} {
  const exits: number[] = [];
  const signals: Array<[number, number]> = [];
  const kevents: Array<{ changes: number; events: number }> = [];
  const posts = { n: 0 };
  let pumps = 0;
  const inert: unknown = new Proxy(function () {}, {
    get: (_target, key) => (key === Symbol.toPrimitive ? () => 0 : key === "isNil" ? () => true : inert),
    apply: () => inert,
    construct: () => inert as object,
  });
  const bridge = new Proxy(function () {}, {
    apply: () => inert,
    get: (_target, key) => {
      if (key === "exit") {
        return (code: number) => {
          exits.push(code);
          throw EXIT;
        };
      }
      if (key === "signal") return (signal: number, how: number) => signals.push([signal, how]);
      if (key === "kqueue") return () => kq.open;
      if (key === "kevent") {
        return (_kq: number, _changes: unknown, nChanges: number, _events: unknown, nEvents: number) => {
          kevents.push({ changes: nChanges, events: nEvents });
          return nChanges > 0 ? kq.register : kq.poll();
        };
      }
      if (key === "CGEventPost" || key === "CGEventPostToPid") return () => posts.n++;
      if (key === "NSRunLoop") {
        return {
          currentRunLoop: {
            runModeBeforeDate: () => {
              if (++pumps > 50) throw NEVER_ENDED;
              return inert;
            },
          },
        };
      }
      return inert;
    },
  });
  const objc = { import() {}, bindFunction() {}, registerSubclass() {}, deepUnwrap: () => [], unwrap: () => undefined, castRefToObject: () => inert };
  const make = new Function(
    "$",
    "ObjC",
    "Ref",
    `${MACOS_HELPER}\nreturn { main: main, checkpoint: checkpoint, hold: function (b) { PRESSED_BUTTONS = [b]; HOLD.idle = 10; } };`,
  ) as (bridge: unknown, objc: unknown, ref: () => unknown[]) => HelperFns;
  return { helper: make(bridge, objc, () => []), exits, signals, kevents, posts };
}

describe("a macOS helper told to end (SIGTERM, SIGINT, SIGHUP)", () => {
  it("watches the three signals through a kqueue, then ignores them, so none kills it holding a button", () => {
    const { signals, kevents } = helperUnderStandIn({ open: 7, register: 0, poll: () => 0 });
    expect(kevents[0]).toEqual({ changes: 3, events: 0 });
    for (const signal of [15, 2, 1]) expect(signals).toContainEqual([signal, 1]);
  });

  it("keeps their default when the kqueue cannot be had, so it is never deaf to them", () => {
    for (const kq of [
      { open: -1, register: 0, poll: () => 0 },
      { open: 7, register: -1, poll: () => 0 },
    ]) {
      const { signals } = helperUnderStandIn(kq);
      for (const signal of [15, 2, 1]) expect(signals).not.toContainEqual([signal, 1]);
    }
  });

  it("lets go of the button it holds and ends, once one has come", () => {
    let polls = 0;
    const { helper, exits, posts } = helperUnderStandIn({ open: 7, register: 0, poll: () => (++polls >= 3 ? 1 : 0) });
    helper.hold(1);
    expect(() => helper.main()).toThrow(EXIT);
    expect(exits).toEqual([0]);
    expect(posts.n).toBeGreaterThan(0);
  });

  it("stops a batch between its events once one has come", () => {
    let come = 0;
    const { helper } = helperUnderStandIn({ open: 7, register: 0, poll: () => come });
    expect(() => helper.checkpoint()).not.toThrow();
    come = 1;
    expect(() => helper.checkpoint()).toThrow(expect.objectContaining({ code: "DRIVER_FAILED" }));
  });
});
