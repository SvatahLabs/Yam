/**
 * YB-62: when Accessibility's system-wide hit test cannot say what is at a
 * point (any error), the helper attributes the point by the window server's
 * own list, and asks that window's application, through its own element, for
 * what it has there (design §12.4). An ordinary window has the point; a window
 * above the ordinary ones that its application cannot name there is not
 * looked through, and the refusal says what Accessibility answered. The
 * helper's program runs here under a stand-in for the bridge, with
 * Accessibility's answers and the window list the test's: nothing reaches the
 * Mac it runs on.
 */
import { describe, expect, it } from "vitest";
import { MACOS_HELPER } from "../src/drivers/macos-helper.js";

type Row = Record<string, unknown>;
type AxAnswer = { pid?: number; element?: unknown; error?: number | string };
type Hit = { pid: number; element: unknown; window: { id: string; layer: number } | null } | null;
type Thrown = { code: string; reason: string; extra: Record<string, unknown> };
type HelperFns = {
  under: (x: number, y: number) => Hit;
  checkPointer: (x: number, y: number, guard: unknown, expect: unknown) => Hit;
  elementAt: (request: Record<string, unknown>) => Record<string, unknown>;
  set: (overrides: Record<string, unknown>) => void;
};

function helperUnderStandIn(): HelperFns {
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
    `${MACOS_HELPER}\nreturn { under: under, checkPointer: checkPointer, elementAt: elementAt, set: function (o) {
      cgList = o.cgList; axAt = o.axAt; axAppAt = o.axAppAt; sleepMs = function () {};
      if (o.identity) identity = o.identity; if (o.judge) judge = o.judge; if (o.isYamsMark) isYamsMark = o.isYamsMark;
    } };`,
  ) as (bridge: unknown, objc: unknown, ref: () => unknown[]) => HelperFns;
  return make(bridge, objc, () => []);
}

const MENU_BAR = 400;
const TEXTEDIT = 500;
const OVERLAY = 700;
const SEE_THROUGH = 900;
const window = (number: number, pid: number, layer: number, box: { X: number; Y: number; Width: number; Height: number }, alpha = 1): Row => ({
  kCGWindowNumber: number,
  kCGWindowOwnerPID: pid,
  kCGWindowLayer: layer,
  kCGWindowAlpha: alpha,
  kCGWindowBounds: box,
});
// The window server's order, front first: the menu bar (Window Server's, layer 24), TextEdit's window.
const list = (): Row[] => [window(3, MENU_BAR, 24, { X: 0, Y: 0, Width: 1280, Height: 33 }), window(64, TEXTEDIT, 0, { X: 118, Y: 57, Width: 603, Height: 505 })];
const SYSTEM_FAILS = (): AxAnswer => ({ error: -25201 });
const ELEMENT = { textArea: true };

function thrown(run: () => unknown): Thrown {
  try {
    run();
  } catch (e) {
    return e as Thrown;
  }
  throw new Error("nothing was thrown");
}

describe("a point when the system-wide hit test cannot say (YB-62)", () => {
  it("is the ordinary window's that holds it, with the element its application names there", () => {
    const helper = helperUnderStandIn();
    const askedApps: number[] = [];
    helper.set({ cgList: list, axAt: SYSTEM_FAILS, axAppAt: (pid: number) => (askedApps.push(pid), { pid, element: ELEMENT }) });
    const hit = helper.under(300, 300);
    expect(hit?.pid).toBe(TEXTEDIT);
    expect(hit?.window?.id).toBe("64");
    expect(hit?.element).toBe(ELEMENT);
    expect(askedApps).toEqual([TEXTEDIT]);
  });

  it("is the ordinary window's even when its application cannot name an element there", () => {
    const helper = helperUnderStandIn();
    helper.set({ cgList: list, axAt: SYSTEM_FAILS, axAppAt: () => ({ error: -25204 }) });
    const hit = helper.under(300, 300);
    expect(hit?.pid).toBe(TEXTEDIT);
    expect(hit?.window?.id).toBe("64");
    expect(hit?.element).toBeNull();
  });

  it("is refused over a window above the ordinary ones that its application cannot name, with what Accessibility answered", () => {
    const helper = helperUnderStandIn();
    helper.set({ cgList: list, axAt: SYSTEM_FAILS, axAppAt: () => ({ error: -25204 }) });
    expect(helper.under(136, 14)).toBeNull();
    const refused = thrown(() => helper.checkPointer(136, 14, {}, null));
    expect(refused.code).toBe("UNATTRIBUTABLE");
    expect(refused.reason).toBe("Yam cannot tell which window is at that point, so it sent nothing there.");
    expect(refused.extra).toEqual({ details: { accessibility: { systemWide: -25201, application: -25204 } } });
  });

  it("is refused over such a window when its application names another process's element there", () => {
    const helper = helperUnderStandIn();
    helper.set({ cgList: list, axAt: SYSTEM_FAILS, axAppAt: () => ({ pid: TEXTEDIT, element: ELEMENT }) });
    const refused = thrown(() => helper.checkPointer(136, 14, {}, null));
    expect(refused.extra).toEqual({ details: { accessibility: { systemWide: -25201, application: "another-process" } } });
  });

  it("is the window's above the ordinary ones when its application names its own element there", () => {
    const helper = helperUnderStandIn();
    const rows = (): Row[] => [window(80, OVERLAY, 25, { X: 250, Y: 250, Width: 100, Height: 100 }), ...list()];
    helper.set({ cgList: rows, axAt: SYSTEM_FAILS, axAppAt: (pid: number) => ({ pid, element: ELEMENT }) });
    const hit = helper.under(300, 300);
    expect(hit?.pid).toBe(OVERLAY);
    expect(hit?.window).toEqual({ id: "80", bounds: { x: 250, y: 250, width: 100, height: 100 }, layer: 25 });
  });

  it("passes over a fully transparent window and Yam's own mark", () => {
    const helper = helperUnderStandIn();
    const rows = (): Row[] => [window(90, SEE_THROUGH, 0, { X: 0, Y: 0, Width: 1280, Height: 800 }, 0), window(91, 1, 1000, { X: 0, Y: 0, Width: 1280, Height: 800 }), ...list()];
    helper.set({ cgList: rows, axAt: SYSTEM_FAILS, axAppAt: (pid: number) => ({ pid, element: ELEMENT }), isYamsMark: (w: Row) => w["kCGWindowNumber"] === 91 });
    expect(helper.under(300, 300)?.window?.id).toBe("64");
  });

  it("is refused over no window (the desktop), with the system-wide answer", () => {
    const helper = helperUnderStandIn();
    helper.set({ cgList: list, axAt: () => ({ error: "threw" }), axAppAt: () => ({ pid: 1, element: ELEMENT }) });
    const refused = thrown(() => helper.checkPointer(1000, 700, {}, null));
    expect(refused.code).toBe("UNATTRIBUTABLE");
    expect(refused.extra).toEqual({ details: { accessibility: { systemWide: "threw" } } });
  });

  it("still refuses a point whose window is not the screenshot's as stale", () => {
    const helper = helperUnderStandIn();
    helper.set({ cgList: list, axAt: SYSTEM_FAILS, axAppAt: (pid: number) => ({ pid, element: ELEMENT }), identity: (pid: number) => ({ pid, name: "TextEdit" }), judge: () => undefined });
    expect(thrown(() => helper.checkPointer(300, 300, {}, { window: "99" })).code).toBe("STALE_REFERENCE");
    expect(helper.checkPointer(300, 300, {}, { window: "64" })?.window?.id).toBe("64");
  });

  it("asks no application when the system-wide hit test answers", () => {
    const helper = helperUnderStandIn();
    const askedApps: number[] = [];
    helper.set({ cgList: list, axAt: () => ({ pid: TEXTEDIT, element: ELEMENT }), axAppAt: (pid: number) => (askedApps.push(pid), { pid, element: ELEMENT }) });
    expect(helper.under(300, 300)?.window?.id).toBe("64");
    expect(askedApps).toEqual([]);
  });

  it("names a point's element by the window's own application when the system-wide element cannot say", () => {
    const helper = helperUnderStandIn();
    const askedApps: number[] = [];
    helper.set({ cgList: list, axAt: SYSTEM_FAILS, axAppAt: (pid: number) => (askedApps.push(pid), { pid, element: ELEMENT }) });
    const answer = helper.elementAt({ x: 300, y: 300, pid: TEXTEDIT });
    expect(askedApps).toEqual([TEXTEDIT]);
    expect(answer["unavailable"]).not.toBe("Accessibility did not say what is at that point.");
  });
});
