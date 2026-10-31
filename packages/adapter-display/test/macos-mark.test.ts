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

/*
 * W4-107: with a second Yam app up (the guest's g3: the mark drawn by one Yam
 * Test while the broker's helper answered to another), its mark was listed as
 * a window, and a click aimed by a screenshot under it was refused `excluded`.
 * A mark is recognised whichever copy of the Yam app draws it, by the
 * fingerprint of the app the helper answers to (its executable's content), as
 * well as by its pid; a program elsewhere, or a Yam app built otherwise, is
 * any other window.
 */
describe("Yam's mark is left out whichever copy of the Yam app draws it (W4-107)", () => {
  const PRINT = "sha256:yam-build";
  const prints = (pid: number): Row =>
    pid === 500 || pid === 501
      ? { pid, executable: pid === 500 ? YAM : "/Users/lume/Applications/Yam.app/Contents/MacOS/Yam", fingerprint: PRINT }
      : pid === 502
        ? { pid, executable: "/Users/lume/Downloads/Yam.app/Contents/MacOS/Yam", fingerprint: "sha256:another-build" }
        : { pid, executable: "/Applications/Other.app/Contents/MacOS/Other", fingerprint: PRINT };

  it("leaves out another copy's mark, the same app by its fingerprint", () => {
    const helper = helperUnderStandIn();
    helper.set({ cgList: () => [window(1, 501, 0), window(2, 501, 1)], identity: prints, responsible: () => ({ pid: 500, executable: YAM, fingerprint: PRINT }) });
    expect(helper.table(false).map((row) => row["id"])).toEqual(["2"]);
  });

  it("lists a window kept out of captures by a Yam app built otherwise, or by a program that is not a Yam app", () => {
    const helper = helperUnderStandIn();
    helper.set({ cgList: () => [window(3, 502, 0), window(4, 600, 0)], identity: prints, responsible: () => ({ pid: 500, executable: YAM, fingerprint: PRINT }) });
    expect(helper.table(false).map((row) => row["id"])).toEqual(["4", "3"]);
  });

  it("recognises no other copy when the app it answers to has no fingerprint", () => {
    const helper = helperUnderStandIn();
    helper.set({ cgList: () => [window(1, 501, 0)], identity: prints, responsible: () => ({ pid: 500, executable: YAM }) });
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
