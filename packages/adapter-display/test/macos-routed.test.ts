/**
 * Where macOS routed Yam's own click (W4-102; design §12.4's residual). In
 * the guest, 1 of 100 clicks reached an ungranted window that jumped under
 * the pointer every 28 ms, between the helper's check and the window
 * server's routing, and Yam answered "succeeded". The helper's monitor sees
 * its own stamped press as the window server delivered it, with the window it
 * went to; a click that went to another window than the one checked is said.
 * The helper's program runs here under a stand-in for the bridge: nothing
 * reaches the Mac it runs on.
 */
import { describe, expect, it } from "vitest";
import { MACOS_HELPER } from "../src/drivers/macos-helper.js";

const STAMP = 0x59414d;
type Routed = { checked: string; window: number } | null | undefined;
type Fns = { click: (button: number, count: number, x: number, y: number, guard: object, expect: unknown) => Routed; sensed: (event: unknown) => void };

function helperRoutingTo(routedTo: number, watching = true): Fns {
  const inert: unknown = new Proxy(function () {}, {
    get: (_target, key) => (key === Symbol.toPrimitive ? () => 0 : key === "isNil" ? () => true : inert),
    apply: () => inert,
    construct: () => inert as object,
  });
  const bridge = new Proxy({}, { get: (_target, key) => (key === "CGEventGetIntegerValueField" ? (cg: Record<number, number>, field: number) => cg[field] ?? 0 : inert) });
  const objc = { import() {}, bindFunction() {}, registerSubclass() {}, deepUnwrap: () => [], unwrap: () => undefined, castRefToObject: () => inert };
  const make = new Function(
    "$",
    "ObjC",
    "Ref",
    "stand",
    `${MACOS_HELPER}
    var pending = [];
    checkPointer = function () { return { pid: 500, window: { id: '64' } }; };
    fakeButton = function (button, down) { if (down) pending.push({ type: 1, CGEvent: { 42: ${STAMP}, 92: stand.routedTo } }); };
    drainEvents = function () { pending.splice(0).forEach(function (one) { sensed(one); }); };
    sleepMs = function () {};
    pause = function () {};
    PHYSICAL.watching = stand.watching;
    return { click: click, sensed: sensed };`,
  ) as (bridge: unknown, objc: unknown, ref: () => unknown[], stand: { routedTo: number; watching: boolean }) => Fns;
  return make(bridge, objc, () => [], { routedTo, watching });
}

describe("where macOS routed Yam's own click (W4-102)", () => {
  it("says the window the click went to when it is not the one checked", () => {
    expect(helperRoutingTo(38).click(1, 1, 120, 140, {}, null)).toEqual({ checked: "64", window: 38 });
  });

  it("says nothing when the click went to the window checked", () => {
    expect(helperRoutingTo(64).click(1, 1, 120, 140, {}, null)).toBeNull();
  });

  it("says nothing it cannot know: without Input Monitoring there is no monitor to read the routing", () => {
    expect(helperRoutingTo(38, false).click(1, 1, 120, 140, {}, null)).toBeNull();
  });
});
