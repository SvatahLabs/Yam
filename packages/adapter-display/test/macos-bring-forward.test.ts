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
type Rig = { bringForward: (pid: number) => void; activated: number[]; opened: string[][] };

const TEXTEDIT: Running = { pid: 847, bundle: "com.apple.TextEdit", path: "/System/Applications/TextEdit.app" };

function rig(apps: Running[], frontAfterActivate: boolean): Rig {
  const inert: unknown = new Proxy(function () {}, {
    get: (_target, key) => (key === Symbol.toPrimitive ? () => 0 : key === "isNil" ? () => true : inert),
    apply: () => inert,
    construct: () => inert as object,
  });
  const activated: number[] = [], opened: string[][] = [];
  let front = 368; // Terminal
  const nil = { isNil: () => true };
  const str = (s: string | undefined) => (s === undefined ? nil : { isNil: () => false, js: s, path: { js: s } });
  const running = (one: Running) => ({
    isNil: () => false,
    bundleIdentifier: str(one.bundle),
    bundleURL: one.path === undefined ? nil : { isNil: () => false, path: { js: one.path } },
    activateWithOptions: () => { activated.push(one.pid); if (frontAfterActivate) front = one.pid; return true; },
  });
  const NSRunningApplication = {
    runningApplicationWithProcessIdentifier: (pid: number) => { const one = apps.find((a) => a.pid === pid); return one === undefined ? nil : running(one); },
    runningApplicationsWithBundleIdentifier: (bundle: { js: string }) => ({ count: apps.filter((a) => a.bundle === bundle.js).length }),
  };
  const bridge = new Proxy({} as Record<string, unknown>, { get: (_t, key) => (key === "NSRunningApplication" ? NSRunningApplication : inert) });
  const objc = { import() {}, bindFunction() {}, registerSubclass() {}, deepUnwrap: () => [], unwrap: () => undefined, castRefToObject: () => inert };
  const make = new Function(
    "$", "ObjC", "Ref",
    `${MACOS_HELPER}\nreturn function (o) { frontPid = o.frontPid; spawnTool = o.spawnTool; return bringForward; };`,
  ) as (bridge: unknown, objc: unknown, ref: () => unknown[]) => (o: { frontPid: () => number; spawnTool: (path: string, args: string[]) => number }) => (pid: number) => void;
  const bringForward = make(bridge, objc, () => [])({
    frontPid: () => front,
    spawnTool: (path, args) => { opened.push([path, ...args]); front = TEXTEDIT.pid; return 0; },
  });
  return { bringForward, activated, opened };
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
});
