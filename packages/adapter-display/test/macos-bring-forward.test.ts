/**
 * The keyboard given back on macOS (W5-1021): macOS 26 activates
 * cooperatively, so an application the helper asks to come forward while the
 * person answered in Terminal is given the focused element but not the front
 * (the guest's act1021: activateWithOptions answered true, Terminal stayed
 * frontmost, and the give-back failed "did not take it within 1 s").
 * LaunchServices' `open`, run as a process of its own, brought it forward.
 * The helper's program runs here under a stand-in for the bridge: nothing
 * reaches the Mac it runs on.
 */
import { describe, expect, it } from "vitest";
import { MACOS_HELPER } from "../src/drivers/macos-helper.js";

type Running = { pid: number; bundle?: string; path?: string };
type Rig = { bringForward: (pid: number) => void; focusWindow: (element: unknown, pid: number) => number; activated: number[]; opened: string[][]; calls: string[] };

const TEXTEDIT: Running = { pid: 847, bundle: "com.apple.TextEdit", path: "/System/Applications/TextEdit.app" };

function rig(apps: Running[], frontAfterActivate: boolean, windowServer = false): Rig {
  const inert: unknown = new Proxy(function () {}, {
    get: (_target, key) => (key === Symbol.toPrimitive ? () => 0 : key === "isNil" ? () => true : inert),
    apply: () => inert,
    construct: () => inert as object,
  });
  const activated: number[] = [], opened: string[][] = [], calls: string[] = [];
  let front = 368; // Terminal
  const nil = { isNil: () => true };
  const str = (s: string | undefined) => (s === undefined ? nil : { isNil: () => false, js: s, path: { js: s } });
  const running = (one: Running) => ({
    isNil: () => false,
    bundleIdentifier: str(one.bundle),
    bundleURL: one.path === undefined ? nil : { isNil: () => false, path: { js: one.path } },
    activateWithOptions: () => { activated.push(one.pid); calls.push("activate"); if (frontAfterActivate) front = one.pid; return true; },
  });
  const NSRunningApplication = {
    runningApplicationWithProcessIdentifier: (pid: number) => { const one = apps.find((a) => a.pid === pid); return one === undefined ? nil : running(one); },
    runningApplicationsWithBundleIdentifier: (bundle: { js: string }) => ({ count: apps.filter((a) => a.bundle === bundle.js).length }),
  };
  const ax: Record<string, unknown> = {
    NSRunningApplication,
    AXUIElementPerformAction: (_element: unknown, action: unknown) => { calls.push(String(action)); return 0; },
    AXUIElementSetAttributeValue: (_element: unknown, attribute: unknown) => { calls.push(String(attribute)); return 0; },
  };
  const bridge = new Proxy(Object.assign((name: string) => name, ax), { get: (t, key) => (typeof key === "string" && key in ax ? ax[key] : inert), apply: (_t, _this, args: unknown[]) => args[0] });
  const objc = { import() {}, bindFunction() {}, registerSubclass() {}, deepUnwrap: () => [], unwrap: () => undefined, castRefToObject: () => inert };
  const make = new Function(
    "$", "ObjC", "Ref",
    `${MACOS_HELPER}\nreturn function (o) { if (o.frontPid) frontPid = o.frontPid; if (o.cgList) cgList = o.cgList; spawnTool = o.spawnTool; return { bringForward: bringForward, focusWindow: focusWindow }; };`,
  ) as (bridge: unknown, objc: unknown, ref: () => unknown[]) => (o: { frontPid?: () => number; cgList?: () => unknown[]; spawnTool: (path: string, args: string[]) => number }) => { bringForward: (pid: number) => void; focusWindow: (element: unknown, pid: number) => number };
  // The window server's order, front first: the menu bar's, then the front application's window.
  const order = () => [
    { kCGWindowNumber: 38, kCGWindowOwnerPID: 400, kCGWindowLayer: 24, kCGWindowAlpha: 1 },
    { kCGWindowNumber: 227, kCGWindowOwnerPID: front, kCGWindowLayer: 0, kCGWindowAlpha: 1 },
  ];
  const made = make(bridge, objc, () => [])({
    ...(windowServer ? { cgList: order } : { frontPid: () => front }),
    spawnTool: (path, args) => { opened.push([path, ...args]); calls.push("open"); front = TEXTEDIT.pid; return 0; },
  });
  return { ...made, activated, opened, calls };
}

describe("an application brought forward on macOS", () => {
  it("is opened by LaunchServices when activating it left another application in front", () => {
    const r = rig([TEXTEDIT], false);
    r.bringForward(TEXTEDIT.pid);
    expect(r.activated).toEqual([TEXTEDIT.pid]);
    expect(r.opened).toEqual([["/usr/bin/open", "-a", "/System/Applications/TextEdit.app"]]);
  });

  it("is not opened again when activating it brought it to the front", () => {
    const r = rig([TEXTEDIT], true);
    r.bringForward(TEXTEDIT.pid);
    expect(r.activated).toEqual([TEXTEDIT.pid]);
    expect(r.opened).toEqual([]);
  });

  it("is not opened when `open` could reach another instance, or it has no bundle", () => {
    const two = rig([TEXTEDIT, { ...TEXTEDIT, pid: 900 }], false);
    two.bringForward(TEXTEDIT.pid);
    expect(two.opened).toEqual([]);
    const bare = rig([{ pid: 777 }], false);
    bare.bringForward(777);
    expect(bare.activated).toEqual([777]);
    expect(bare.opened).toEqual([]);
  });
  /*
   * The second live run (c1b): the watch's give-back landed, the cockpit's
   * and the held key's did not. NSWorkspace's frontmost application is kept
   * by notifications the helper's loop never runs, so in a helper that runs
   * for a while it can still name an application no longer in front. What
   * is in front is the window server's order, as the read-back's is.
   */
  it("reads what is in front from the window server's order", () => {
    const behind = rig([TEXTEDIT], false, true);
    behind.bringForward(TEXTEDIT.pid);
    expect(behind.opened).toEqual([["/usr/bin/open", "-a", "/System/Applications/TextEdit.app"]]);
    const ahead = rig([TEXTEDIT], true, true);
    ahead.bringForward(TEXTEDIT.pid);
    expect(ahead.opened).toEqual([]);
  });
  /*
   * The same run's cockpit case: `open` brought TextEdit forward, and with
   * it the window TextEdit chose — another of its windows — not the one
   * raised before it. The keyboard is in that application, in the wrong
   * window, and the read-back says not taken. Once LaunchServices has
   * brought it forward, the window is raised again and made its main one.
   */
  it("raises the window again once LaunchServices brought its application forward", () => {
    const behind = rig([TEXTEDIT], false, true);
    expect(behind.focusWindow({}, TEXTEDIT.pid)).toBe(0);
    expect(behind.calls).toEqual(["AXRaise", "activate", "open", "AXRaise", "AXMain"]);
    const ahead = rig([TEXTEDIT], true, true);
    expect(ahead.focusWindow({}, TEXTEDIT.pid)).toBe(0);
    expect(ahead.calls).toEqual(["AXRaise", "activate"]);
  });
});
