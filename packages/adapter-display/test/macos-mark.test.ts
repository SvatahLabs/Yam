/**
 * Yam's mark on the screen is not in the macOS window table (CA-D05).
 *
 * The mark is a window over the whole display, Yam's own, kept out of
 * captures (sharing state none). Listed, it would be masked as Yam's and
 * black out the frame it is not in. The helper's program runs here under a
 * stand-in for the bridge, the window server's list and the responsible
 * process being the test's: nothing reaches the Mac it runs on.
 */
import { describe, expect, it } from "vitest";
import { MACOS_HELPER } from "../src/drivers/macos-helper.js";

type Row = Record<string, unknown>;
type HelperFns = { table: (withTitles: boolean) => Row[]; set: (overrides: Record<string, unknown>) => void };

function helperUnderStandIn(): HelperFns {
  const inert: unknown = new Proxy(function () {}, {
    get: (_target, key) => (key === Symbol.toPrimitive ? () => 0 : key === "isNil" ? () => true : inert),
    apply: () => inert,
    construct: () => inert as object,
  });
  const bridge = new Proxy({}, { get: () => inert });
  const objc = { import() {}, bindFunction() {}, registerSubclass() {}, deepUnwrap: () => [], unwrap: () => undefined, castRefToObject: () => inert };
  const make = new Function("$", "ObjC", "Ref", `${MACOS_HELPER}\nreturn { table: table, set: function (o) { cgList = o.cgList; identity = o.identity; responsible = o.responsible; } };`) as (
    bridge: unknown,
    objc: unknown,
    ref: () => unknown[],
  ) => HelperFns;
  return make(bridge, objc, () => []);
}

const YAM = "/Applications/Yam.app/Contents/MacOS/Yam";
const window = (number: number, pid: number, sharing: number): Row => ({
  kCGWindowNumber: number,
  kCGWindowOwnerPID: pid,
  kCGWindowSharingState: sharing,
  kCGWindowLayer: 1000,
  kCGWindowAlpha: 1,
  kCGWindowBounds: { X: 0, Y: 0, Width: 1440, Height: 900 },
});
const identity = (pid: number): Row => ({ pid, executable: pid === 500 ? YAM : "/Applications/Other.app/Contents/MacOS/Other" });

describe("Yam's mark is left out of the macOS window table (CA-D05)", () => {
  it("leaves out a window of the Yam app the helper answers to that is kept out of captures, and lists its others", () => {
    const helper = helperUnderStandIn();
    helper.set({ cgList: () => [window(1, 500, 0), window(2, 500, 1)], identity, responsible: () => ({ pid: 500, executable: YAM }) });
    expect(helper.table(false).map((row) => row["id"])).toEqual(["2"]);
  });

  it("lists another program's window that asks the same, so it is masked as any other", () => {
    const helper = helperUnderStandIn();
    helper.set({ cgList: () => [window(3, 600, 0)], identity, responsible: () => ({ pid: 500, executable: YAM }) });
    expect(helper.table(false).map((row) => row["id"])).toEqual(["3"]);
  });

  it("leaves nothing out when the helper does not answer to a Yam app (a terminal started the broker)", () => {
    const helper = helperUnderStandIn();
    helper.set({ cgList: () => [window(1, 500, 0)], identity, responsible: () => ({ pid: 500, executable: "/System/Applications/Utilities/Terminal.app/Contents/MacOS/Terminal" }) });
    expect(helper.table(false).map((row) => row["id"])).toEqual(["1"]);
  });
});

describe("the macOS window table, bottom first as every table is read", () => {
  it("lists the window server's front window last", () => {
    const helper = helperUnderStandIn();
    // The window server's order: front first.
    helper.set({ cgList: () => [window(7, 600, 1), window(8, 600, 1), window(9, 600, 1)], identity, responsible: () => null });
    expect(helper.table(false).map((row) => row["id"])).toEqual(["9", "8", "7"]);
  });
});
