/**
 * Which application has the keyboard on macOS (design §12.4): Accessibility's
 * focused element. A moment after an application came forward, the
 * system-wide element answered that nothing had the keyboard, and a key was
 * refused as reaching no window with the oracle's window in front and key
 * (the guest's bench7). The helper's program runs here under a stand-in for
 * the bridge, with Accessibility's answers and the window list the test's:
 * nothing reaches the Mac it runs on.
 */
import { describe, expect, it } from "vitest";
import { MACOS_HELPER } from "../src/drivers/macos-helper.js";

type Answer = { error: number | string; pid?: number | null };
type HelperFns = { focusPid: () => number | null | false; set: (overrides: Record<string, unknown>) => void };

function helperUnderStandIn(): HelperFns {
  const inert: unknown = new Proxy(function () {}, {
    get: (_target, key) => (key === Symbol.toPrimitive ? () => 0 : key === "isNil" ? () => true : inert),
    apply: () => inert,
    construct: () => inert as object,
  });
  const bridge = new Proxy({}, { get: () => inert });
  const objc = { import() {}, bindFunction() {}, registerSubclass() {}, deepUnwrap: () => [], unwrap: () => undefined, castRefToObject: () => inert };
  const make = new Function("$", "ObjC", "Ref", `${MACOS_HELPER}\nreturn { focusPid: focusPid, set: function (o) { cgList = o.cgList; axFocused = o.axFocused; } };`) as (
    bridge: unknown,
    objc: unknown,
    ref: () => unknown[],
  ) => HelperFns;
  return make(bridge, objc, () => []);
}

const ORACLE = 500;
// The window server's order, front first: the menu bar's, then the oracle's window.
const list = () => [
  { kCGWindowNumber: 38, kCGWindowOwnerPID: 400, kCGWindowLayer: 24, kCGWindowAlpha: 1 },
  { kCGWindowNumber: 227, kCGWindowOwnerPID: ORACLE, kCGWindowLayer: 0, kCGWindowAlpha: 1 },
];
/** The system-wide element answers `whole`; an application's, `app`. */
const answering = (whole: Answer, app: Answer) => {
  let asked = 0;
  return (): Answer => (asked++ === 0 ? whole : app);
};

describe("which application has the keyboard on macOS", () => {
  it("asks the frontmost application when the system-wide element says nothing has it", () => {
    const helper = helperUnderStandIn();
    helper.set({ cgList: list, axFocused: answering({ error: -25212 }, { error: 0, pid: ORACLE }) });
    expect(helper.focusPid()).toBe(ORACLE);
  });

  it("says none has it when the frontmost application agrees", () => {
    const helper = helperUnderStandIn();
    helper.set({ cgList: list, axFocused: answering({ error: -25212 }, { error: -25212 }) });
    expect(helper.focusPid()).toBeNull();
  });

  it("takes the system-wide answer when it gives one", () => {
    const helper = helperUnderStandIn();
    helper.set({ cgList: list, axFocused: answering({ error: 0, pid: 321 }, { error: 0, pid: ORACLE }) });
    expect(helper.focusPid()).toBe(321);
  });

  // YB-62: macOS 27's guest refused every key with TextEdit in front, "Yam cannot tell which window has the keyboard":
  // the fallback ran only for -25204 and "no focus". Keys go to the process by pid, so any answer may fall back.
  it.each([["threw"], [-25201], [-25211], [-25204], [-25200]])("asks the frontmost application whatever the system-wide element answers (%s)", (error) => {
    const helper = helperUnderStandIn();
    helper.set({ cgList: list, axFocused: answering({ error }, { error: 0, pid: ORACLE }) });
    expect(helper.focusPid()).toBe(ORACLE);
  });

  it("takes the frontmost application when it cannot say either, since the keys go to it alone", () => {
    const helper = helperUnderStandIn();
    helper.set({ cgList: list, axFocused: answering({ error: -25201 }, { error: -25204 }) });
    expect(helper.focusPid()).toBe(ORACLE);
    helper.set({ cgList: list, axFocused: answering({ error: 0, pid: null }, { error: "threw" }) });
    expect(helper.focusPid()).toBe(ORACLE);
  });

  it("says none has it with no ordinary window in front", () => {
    const helper = helperUnderStandIn();
    helper.set({ cgList: () => [list()[0]], axFocused: answering({ error: -25201 }, { error: 0, pid: ORACLE }) });
    expect(helper.focusPid()).toBeNull();
  });
});
