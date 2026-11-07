/**
 * The window with the keyboard on macOS (W5-1021): the helper's window table
 * is bottom first, and `focused` took the first of the application's rows, so
 * with several windows it named the application's backmost one. A batch then
 * planned to give the keyboard back to that window: Yam raised a window the
 * person was not typing in, and its read-back named the next backmost one, so
 * the give-back failed closed ("TextEdit did not take it within 1 s"; the
 * guest's give1021 probe, p2e continuation 2, with TextEdit holding a restored
 * document). The helper's program runs here under a stand-in for the bridge:
 * nothing reaches the Mac it runs on.
 */
import { describe, expect, it } from "vitest";
import { MACOS_HELPER } from "../src/drivers/macos-helper.js";

type Row = { kCGWindowNumber: number; kCGWindowOwnerPID: number; kCGWindowLayer: number; kCGWindowAlpha: number; kCGWindowBounds: { X: number; Y: number; Width: number; Height: number } };
type Window = { id: string; owner?: { pid: number } } | null;

const TEXTEDIT = 847, TERMINAL = 368;
const row = (id: number, pid: number, layer = 0): Row => ({ kCGWindowNumber: id, kCGWindowOwnerPID: pid, kCGWindowLayer: layer, kCGWindowAlpha: 1, kCGWindowBounds: { X: 100, Y: 100, Width: 600, Height: 400 } });

function focusedWith(list: Row[], focus: number | null): Window {
  const inert: unknown = new Proxy(function () {}, {
    get: (_target, key) => (key === Symbol.toPrimitive ? () => 0 : key === "isNil" ? () => true : inert),
    apply: () => inert,
    construct: () => inert as object,
  });
  const bridge = new Proxy({}, { get: () => inert });
  const objc = { import() {}, bindFunction() {}, registerSubclass() {}, deepUnwrap: () => [], unwrap: () => undefined, castRefToObject: () => inert };
  const make = new Function(
    "$", "ObjC", "Ref",
    `${MACOS_HELPER}\nreturn function (o) { cgList = o.cgList; focusPid = o.focusPid; identity = o.identity; isYamsMark = function () { return false; }; return focusedWindow(); };`,
  ) as (bridge: unknown, objc: unknown, ref: () => unknown[]) => (o: { cgList: () => Row[]; focusPid: () => number | null; identity: (pid: number) => { pid: number } }) => Window;
  return make(bridge, objc, () => [])({ cgList: () => list, focusPid: () => focus, identity: (pid) => ({ pid }) });
}

describe("the window with the keyboard on macOS", () => {
  // The window server's order, front first: the menu bar's, then TextEdit's two windows, then Terminal's.
  const twoDocuments = [row(38, 400, 24), row(338, TEXTEDIT), row(337, TEXTEDIT), row(40, TERMINAL)];

  it("is the frontmost window of the application with the keyboard, not its backmost", () => {
    expect(focusedWith(twoDocuments, TEXTEDIT)?.id).toBe("338");
  });

  it("is that application's own window when another application's is in front", () => {
    expect(focusedWith([row(40, TERMINAL), row(338, TEXTEDIT), row(337, TEXTEDIT)], TEXTEDIT)?.id).toBe("338");
  });

  it("is the one window of an application that has one", () => {
    expect(focusedWith([row(38, 400, 24), row(97, TEXTEDIT), row(40, TERMINAL)], TEXTEDIT)?.id).toBe("97");
  });

  it("is none when no application has the keyboard", () => {
    expect(focusedWith(twoDocuments, null)).toBeNull();
  });
});
