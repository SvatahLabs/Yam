/**
 * How much a refused typing batch typed first, on macOS (CC-16; CA-D04): a
 * person's hand during the wait between characters, where a slow batch spends
 * most of its time, refused it saying none were typed (the guest's bench8).
 * The helper's program runs here under a stand-in for the bridge, with its
 * clock and its sending the test's: nothing reaches the Mac it runs on.
 */
import { describe, expect, it } from "vitest";
import { MACOS_HELPER } from "../src/drivers/macos-helper.js";

type Typing = { type: (text: string, delayMs: number) => { typed?: number; refused?: string; extra?: Record<string, unknown> } };

function typingUnderStandIn(personAfter: number): Typing {
  const inert: unknown = new Proxy(function () {}, {
    get: (_target, key) => (key === Symbol.toPrimitive ? () => 0 : key === "isNil" ? () => true : inert),
    apply: () => inert,
    construct: () => inert as object,
  });
  const bridge = new Proxy({}, { get: () => inert });
  const objc = { import() {}, bindFunction() {}, registerSubclass() {}, deepUnwrap: () => [], unwrap: () => undefined, castRefToObject: () => inert };
  const make = new Function(
    "$",
    "ObjC",
    "Ref",
    "__after",
    `${MACOS_HELPER}
var __t = 1000, __sent = 0;
say = function () {};
now = function () { return __t; };
sleepMs = function (ms) { if (ms > 0) __t += ms / 1000; };
pump = function () {};
stoppedByFile = function () { return false; };
heldByOthers = function () { return false; };
checkKeys = function () { return 1; };
postText = function () { __sent++; if (__sent === __after) PHYSICAL.last = __t; };
return { type: function (text, delayMs) {
  BATCH.since = __t;
  try { return { typed: typeText(text, {}, delayMs) }; }
  catch (e) { return { refused: e.code, extra: e.extra }; }
  finally { BATCH.since = null; }
} };`,
  ) as (bridge: unknown, objc: unknown, ref: () => unknown[], after: number) => Typing;
  return make(bridge, objc, () => [], personAfter);
}

describe("a typing batch a person's hand stops on macOS", () => {
  it("says how many characters it typed when the hand comes in the wait between characters", () => {
    expect(typingUnderStandIn(3).type("a".repeat(10), 40)).toEqual({ refused: "CONTROL_BUSY", extra: { typed: 3 } });
  });

  it("says the same with no wait between characters", () => {
    expect(typingUnderStandIn(4).type("a".repeat(10), 0)).toEqual({ refused: "CONTROL_BUSY", extra: { typed: 4 } });
  });
});
