/**
 * A window made full screen by a person or another session, on a Space not
 * showing (W4-98's residual). Accessibility lists only the Space showing, and
 * the window server lists the window off screen at its display's whole box, so
 * the helper read it as closed unless the driver itself had made it full
 * screen. The window server also says which Spaces a window is on, and which
 * Spaces are full-screen ones: a window on one is maximised, wherever the
 * Space is. A window kept after it was closed at a whole display's box is on
 * no full-screen Space, and stays closed (W4-138). The helper's program runs
 * here under a stand-in for the bridge: nothing reaches the Mac it runs on.
 */
import { describe, expect, it } from "vitest";
import { MACOS_HELPER } from "../src/drivers/macos-helper.js";

type Status = { state: string; window?: { id: string } };
type Fns = { windowStatus: (request: Record<string, unknown>) => Status };

function helperWith(onFullScreen: boolean): Fns {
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
    "stand",
    `${MACOS_HELPER}
    cgWindow = function (id) { return { kCGWindowNumber: Number(id), kCGWindowOwnerPID: 500, kCGWindowLayer: 0, kCGWindowAlpha: 1, kCGWindowIsOnscreen: false, kCGWindowBounds: { X: 0, Y: 0, Width: 1280, Height: 800 } }; };
    axWindowOf = function () { return null; };
    displays = function () { return [{ bounds: { x: 0, y: 0, width: 1280, height: 800 }, scaleFactor: 2 }]; };
    identity = function (pid) { return { pid: pid, name: 'TextEdit' }; };
    onFullScreenSpace = function () { return stand.onFullScreen; };
    return { windowStatus: windowStatus };`,
  ) as (bridge: unknown, objc: unknown, ref: () => unknown[], stand: { onFullScreen: boolean }) => Fns;
  return make(bridge, objc, () => [], { onFullScreen });
}

describe("a full-screen window on a Space not showing (W4-98's residual)", () => {
  it("reads maximised when the window server puts it on a full-screen Space, though the driver did not make it so", () => {
    expect(helperWith(true).windowStatus({ window: "104" }).state).toBe("maximized");
  });

  it("stays closed when it is on no full-screen Space, a closed window its application kept (W4-138)", () => {
    expect(helperWith(false).windowStatus({ window: "104" }).state).toBe("closed");
  });
});
