/**
 * What macOS says is at a point (design §12.4): Accessibility's answer, held
 * against the window server's order. A moment after a window came to the
 * front, Accessibility named the application whose window was under it, and a
 * click on a window in scope was refused as Terminal's (the guest's bench).
 * The helper's program runs here under a stand-in for the bridge, with
 * Accessibility's answers and the window list the test's: nothing reaches the
 * Mac it runs on.
 */
import { describe, expect, it } from "vitest";
import { MACOS_HELPER } from "../src/drivers/macos-helper.js";

type Row = Record<string, unknown>;
type Hit = { pid: number; window: { id: string } | null } | null;
type HelperFns = { under: (x: number, y: number) => Hit; set: (overrides: Record<string, unknown>) => void };

function helperUnderStandIn(): HelperFns {
  const inert: unknown = new Proxy(function () {}, {
    get: (_target, key) => (key === Symbol.toPrimitive ? () => 0 : key === "isNil" ? () => true : inert),
    apply: () => inert,
    construct: () => inert as object,
  });
  const bridge = new Proxy({}, { get: () => inert });
  const objc = { import() {}, bindFunction() {}, registerSubclass() {}, deepUnwrap: () => [], unwrap: () => undefined, castRefToObject: () => inert };
  const make = new Function("$", "ObjC", "Ref", `${MACOS_HELPER}\nreturn { under: under, set: function (o) { cgList = o.cgList; axAt = o.axAt; sleepMs = o.sleepMs; } };`) as (
    bridge: unknown,
    objc: unknown,
    ref: () => unknown[],
  ) => HelperFns;
  return make(bridge, objc, () => []);
}

const IN_SCOPE = 500;
const TERMINAL = 600;
const DOCK = 700;
const window = (number: number, pid: number, layer: number, box: { X: number; Y: number; Width: number; Height: number }): Row => ({
  kCGWindowNumber: number,
  kCGWindowOwnerPID: pid,
  kCGWindowLayer: layer,
  kCGWindowAlpha: 1,
  kCGWindowBounds: box,
});
// The window server's order, front first: the Dock's window over the whole display, the window in scope, Terminal's under it.
const list = (): Row[] => [window(6, DOCK, 20, { X: 0, Y: 0, Width: 1280, Height: 800 }), window(64, IN_SCOPE, 0, { X: 100, Y: 100, Width: 400, Height: 300 }), window(38, TERMINAL, 0, { X: 40, Y: 50, Width: 877, Height: 499 })];

describe("what macOS says is at a point", () => {
  it("asks Accessibility again when it names an application whose window is under another's there, and takes the window in front", () => {
    const helper = helperUnderStandIn();
    const answers = [TERMINAL, IN_SCOPE];
    let waited = 0;
    helper.set({ cgList: list, axAt: () => ({ pid: answers.shift() ?? IN_SCOPE, element: {} }), sleepMs: () => void (waited += 1) });
    const hit = helper.under(200, 200);
    expect(hit?.pid).toBe(IN_SCOPE);
    expect(hit?.window?.id).toBe("64");
    expect(waited).toBe(1);
  });

  it("takes Accessibility's answer after a few tries: a window may let a point through where it is clear", () => {
    const helper = helperUnderStandIn();
    let asked = 0;
    helper.set({ cgList: list, axAt: () => ((asked += 1), { pid: TERMINAL, element: {} }), sleepMs: () => undefined });
    expect(helper.under(200, 200)?.window?.id).toBe("38");
    expect(asked).toBe(5);
  });

  it("asks once when no application's window is above the one named: the Dock's over the whole display is not one", () => {
    const helper = helperUnderStandIn();
    let asked = 0;
    helper.set({ cgList: list, axAt: () => ((asked += 1), { pid: IN_SCOPE, element: {} }), sleepMs: () => undefined });
    expect(helper.under(200, 200)?.window?.id).toBe("64");
    expect(asked).toBe(1);
  });
});
