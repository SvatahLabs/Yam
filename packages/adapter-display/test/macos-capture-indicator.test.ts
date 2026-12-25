/**
 * macOS's own mark that the screen is being captured does not count as a
 * window that changed during a screenshot (guest check, 2026-12-24).
 *
 * On macOS 27.2.1 every screenshot failed with "The windows on the screen
 * kept changing while the screenshot was taken (4 tries)". A diagnostic build
 * named what differed, every try: two windows the listing before the capture
 * did not have, 28 x 28 at (1256, 1) on a 1280-wide display, above the
 * applications, owned by pid 165, WindowServer, with new ids each try, while
 * WindowServer's log said `[com.apple.SkyLight:StatusIndicator] ... delaying
 * indicator removal`. The capture makes the window server show its indicator,
 * so the table after a capture could never equal the one before it.
 *
 * The helper marks such a row, and the two comparisons leave marked rows out.
 * The mark is narrow, because the comparison is what keeps a window that
 * appears during a capture out of a picture: the owner is WindowServer by the
 * kernel's word (its user id and its path; the helper cannot read its other
 * facts), the window is above the applications, small, and at a display's
 * top-right corner. Anything else still counts as a change.
 *
 * The helper's program runs here under a stand-in for the bridge: the window
 * server's list, the displays and the kernel's answers are the test's.
 */
import { describe, expect, it } from "vitest";
import { MACOS_HELPER } from "../src/drivers/macos-helper.js";

type Row = Record<string, unknown>;
interface HelperFns {
  table: (withTitles: boolean) => Row[];
  steady: (rows: Row[]) => Row[];
  same: (a: unknown, b: unknown) => boolean;
  set: (overrides: Record<string, unknown>) => void;
}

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
    `${MACOS_HELPER}\nreturn { table: table, steady: steady, same: same, set: function (o) { cgList = o.cgList; identity = o.identity; responsible = o.responsible; displays = o.displays; shortBsd = o.shortBsd; pidPath = o.pidPath; } };`,
  ) as (bridge: unknown, objc: unknown, ref: () => unknown[]) => HelperFns;
  return make(bridge, objc, () => []);
}

const WINDOW_SERVER = "/System/Library/PrivateFrameworks/SkyLight.framework/Versions/A/Resources/WindowServer";
const SERVER_PID = 165;
const APP_PID = 900;
/** A person's own process started from a copy of, or the path of, WindowServer. */
const COPY_PID = 901;
/** A system process of WindowServer's user that is not WindowServer. */
const OTHER_SYSTEM_PID = 902;

const kernel = {
  shortBsd: (pid: number): { uid: number } | null =>
    pid === SERVER_PID || pid === OTHER_SYSTEM_PID ? { uid: 88 } : pid === APP_PID || pid === COPY_PID ? { uid: 501 } : null,
  pidPath: (pid: number): string | null =>
    pid === SERVER_PID || pid === COPY_PID ? WINDOW_SERVER : pid === OTHER_SYSTEM_PID ? "/usr/libexec/other" : pid === APP_PID ? "/Applications/Other.app/Contents/MacOS/Other" : null,
};
/** The helper cannot read WindowServer's process facts (another user's), so its identity is the pid alone. */
const identity = (pid: number): Row => (pid === SERVER_PID || pid === OTHER_SYSTEM_PID ? { pid } : { pid, start: "1.000000", executable: kernel.pidPath(pid) ?? undefined });
const MAIN = { id: "primary", bounds: { x: 0, y: 0, width: 1280, height: 800 } };
const SECOND = { id: "2", bounds: { x: 1280, y: 0, width: 1920, height: 1080 } };

const cg = (number: number, pid: number, box: [number, number, number, number], layer = 2147483630): Row => ({
  kCGWindowNumber: number,
  kCGWindowOwnerPID: pid,
  kCGWindowSharingState: 1,
  kCGWindowLayer: layer,
  kCGWindowAlpha: 1,
  kCGWindowBounds: { X: box[0], Y: box[1], Width: box[2], Height: box[3] },
});

function marked(list: Row[], displays: unknown[] = [MAIN]): Record<string, boolean> {
  const helper = helperUnderStandIn();
  helper.set({ cgList: () => list, identity, responsible: () => null, displays: () => displays, ...kernel });
  return Object.fromEntries(helper.table(false).map((row) => [String(row["id"]), row["captureIndicator"] === true]));
}

const AT_CORNER: [number, number, number, number] = [1256, 1, 28, 28];

describe("macOS's capture indicator is marked in the window table, and nothing else is", () => {
  it("marks WindowServer's small window at the display's top-right corner, as the guest showed it", () => {
    expect(marked([cg(176, SERVER_PID, AT_CORNER), cg(177, SERVER_PID, AT_CORNER)])).toEqual({ "176": true, "177": true });
  });

  it("marks it at the corner of whichever display it is on", () => {
    expect(marked([cg(1, SERVER_PID, [1280 + 1920 - 24, 1, 28, 28])], [MAIN, SECOND])).toEqual({ "1": true });
  });

  it("does not mark another program's window of the same size in the same place", () => {
    expect(marked([cg(2, APP_PID, AT_CORNER)])).toEqual({ "2": false });
  });

  it("does not mark a person's own process that runs from WindowServer's path, nor a process of its user that is not WindowServer", () => {
    expect(marked([cg(3, COPY_PID, AT_CORNER), cg(4, OTHER_SYSTEM_PID, AT_CORNER)])).toEqual({ "3": false, "4": false });
  });

  it("does not mark a window whose owner the kernel will not name", () => {
    expect(marked([cg(5, 4242, AT_CORNER)])).toEqual({ "5": false });
  });

  it("does not mark WindowServer's other windows: the menu bar, a large one, one elsewhere, one among the applications", () => {
    expect(
      marked([
        cg(10, SERVER_PID, [0, 0, 1280, 30]),
        cg(11, SERVER_PID, [1200, 0, 80, 80]),
        cg(12, SERVER_PID, [600, 400, 28, 28]),
        cg(13, SERVER_PID, [1, 1, 28, 28]),
        cg(14, SERVER_PID, [1256, 700, 28, 28]),
        cg(15, SERVER_PID, AT_CORNER, 0),
      ]),
    ).toEqual({ "10": false, "11": false, "12": false, "13": false, "14": false, "15": false });
  });
});

describe("the helper's own before-and-after comparison leaves out the indicator alone", () => {
  const helper = helperUnderStandIn();
  const row = (id: string, extra: Row = {}): Row => ({ id, owner: { pid: APP_PID }, bounds: { x: 0, y: 0, width: 400, height: 300 }, overrideRedirect: false, opaque: true, visible: true, layer: 0, ...extra });
  const indicator = (id: string): Row => row(id, { owner: { pid: SERVER_PID }, bounds: { x: 1256, y: 1, width: 28, height: 28 }, overrideRedirect: true, layer: 2147483630, captureIndicator: true });

  it("is the same table when only the indicator came, went, or came back with another id", () => {
    const before = [row("1"), row("2")];
    expect(helper.same(helper.steady(before), helper.steady([...before, indicator("176")]))).toBe(true);
    expect(helper.same(helper.steady([...before, indicator("176")]), helper.steady([...before, indicator("186"), indicator("187")]))).toBe(true);
  });

  it("is still a changed table when any other window came, went or moved, with or without the indicator", () => {
    const before = [row("1"), row("2")];
    expect(helper.same(helper.steady(before), helper.steady([...before, row("3"), indicator("176")]))).toBe(false);
    expect(helper.same(helper.steady(before), helper.steady([row("1"), indicator("176")]))).toBe(false);
    expect(helper.same(helper.steady(before), helper.steady([row("1"), row("2", { bounds: { x: 10, y: 0, width: 400, height: 300 } })]))).toBe(false);
    // The same small window at the corner, not marked: it counts.
    const unmarked = { ...indicator("176") };
    delete unmarked["captureIndicator"];
    expect(helper.same(helper.steady(before), helper.steady([...before, unmarked]))).toBe(false);
  });

  it("is what the capture compares, in the helper's own loop", () => {
    expect(MACOS_HELPER).toContain("if (same(steady(before), steady(after))) break;");
  });
});
