/**
 * The macOS driver's clipboard, windows and element at a point (CA-D06).
 *
 * On any host: the driver against a fake `osascript` that speaks the helper's
 * protocol, for what it sends and how it reads the answers; and the helper's
 * own program run under a stand-in for the Objective-C bridge, for the rule
 * that a window of an application out of scope, excluded or unattributable
 * is refused before anything reaches it. What only the real pasteboard and
 * AX can show runs in a macOS guest only (`YAM_MACOS_GUEST=1` or
 * `YAM_MACOS_LIVE=1`, and `kern.hv_vmm_present` 1). Nothing here touches the
 * pasteboard, a window, a key or the pointer of the Mac it runs on.
 */
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MACOS_HELPER } from "../src/drivers/macos-helper.js";
import { MacDriver } from "../src/drivers/macos.js";
import type { GuardSet } from "../src/scope.js";

/*
 * The fake: answers each CA-D06 request from `fake-answers.json` in the state
 * folder, by its `op`, and logs every request beside it.
 */
const FAKE_HELPER = String.raw`
const fs = require("node:fs"), path = require("node:path");
const args = process.argv.slice(2);
const config = JSON.parse(args[args.length - 1] || "{}");
const state = config.state;
const log = (one) => fs.appendFileSync(path.join(state, "fake-helper.log"), JSON.stringify(one) + "\n");
const say = (one) => process.stdout.write(JSON.stringify(one) + "\n");
say({ hello: true, ok: true, pid: process.pid, start: "1.000000", accessibility: true, postEvent: true, screenRecording: true, inputMonitoring: true, secureInput: false,
  responsible: { pid: 1, executable: "/Applications/Yam.app/Contents/MacOS/Yam", name: "Yam" }, screen: { width: 4, height: 2, scaleFactor: 2 } });
let buffer = "";
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  for (let at = buffer.indexOf("\n"); at >= 0; at = buffer.indexOf("\n")) {
    const request = JSON.parse(buffer.slice(0, at));
    buffer = buffer.slice(at + 1);
    log(request);
    const answers = JSON.parse(fs.readFileSync(path.join(state, "fake-answers.json"), "utf8"));
    say({ id: request.id, ok: true, ...(answers[request.op] ?? {}) });
  }
});
process.stdin.on("end", () => process.exit(0));
`;

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function fake(answers: Record<string, Record<string, unknown>>): {
  driver: MacDriver;
  answer: (next: Record<string, Record<string, unknown>>) => void;
  log: () => Array<Record<string, unknown>>;
} {
  const dir = mkdtempSync(join(tmpdir(), "yam-macos-d06-"));
  dirs.push(dir);
  const osascript = join(dir, "osascript");
  writeFileSync(osascript, `#!${process.execPath}\n${FAKE_HELPER}`);
  chmodSync(osascript, 0o755);
  const state = join(dir, "state");
  mkdirSync(state);
  writeFileSync(join(state, "fake-answers.json"), JSON.stringify(answers));
  const file = join(state, "fake-helper.log");
  return {
    driver: new MacDriver({ osascript, stateDir: state }),
    answer: (next: Record<string, Record<string, unknown>>) => writeFileSync(join(state, "fake-answers.json"), JSON.stringify(next)),
    log: () => (existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").filter((line) => line !== "").map((line) => JSON.parse(line) as Record<string, unknown>) : []),
  };
}

const GUARD: GuardSet = { view: {}, pointer: {}, keyboard: {}, excluded: {}, windows: { names: ["notes"] } };

// The stand-in osascript is a script run by its #! line, which Windows does not run.
describe.skipIf(process.platform === "win32")("the macOS driver's clipboard (CA-D06)", () => {
  it("reads the pasteboard's text", async () => {
    const { driver, log } = fake({ clipboard: { text: "hello" } });
    try {
      expect(await driver.clipboard({ action: "read" })).toEqual({ text: "hello" });
      expect(log().find((one) => one["op"] === "clipboard")).toMatchObject({ action: "read" });
    } finally {
      await driver.close();
    }
  });

  it("reads nothing out of what a password manager marked concealed", async () => {
    const { driver } = fake({ clipboard: { concealed: true } });
    try {
      expect(await driver.clipboard({ action: "read" })).toEqual({ concealed: true });
    } finally {
      await driver.close();
    }
  });

  it("writes the text, and says the pasteboard keeps it", async () => {
    const { driver, log } = fake({ clipboard: { kept: "Until something else is copied: the pasteboard keeps it, not Yam." } });
    try {
      const wrote = await driver.clipboard({ action: "write", text: "copied by an agent" });
      expect(wrote.kept).toMatch(/pasteboard keeps it/);
      expect(wrote.text).toBeUndefined();
      expect(log().find((one) => one["op"] === "clipboard")).toMatchObject({ action: "write", text: "copied by an agent" });
    } finally {
      await driver.close();
    }
  });
  /*
   * A write's read-back asked the pasteboard for its text whoever held it: a
   * program that had copied since was asked for its data, as on X11 the
   * holder of CLIPBOARD was sent a SelectionRequest (W4-75). The write
   * answers the pasteboard's change count, and the read-back sends it.
   */
  it("reads a write back only while the pasteboard still holds what Yam wrote (W4-75)", async () => {
    const { driver, answer, log } = fake({ clipboard: { kept: "Until something else is copied: the pasteboard keeps it, not Yam.", changeCount: 7 } });
    try {
      await driver.clipboard({ action: "write", text: "copied by an agent" });
      answer({ clipboard: { elsewhere: true } });
      expect(await driver.clipboard({ action: "read", ownOnly: true })).toEqual({ elsewhere: true });
      expect(log().filter((one) => one["op"] === "clipboard")[1]).toMatchObject({ action: "read", own: 7 });
      answer({ clipboard: { text: "hello" } });
      await driver.clipboard({ action: "read" });
      expect(log().filter((one) => one["op"] === "clipboard")[2]).not.toHaveProperty("own");
    } finally {
      await driver.close();
    }
  });
});

// The stand-in osascript is a script run by its #! line, which Windows does not run.
describe.skipIf(process.platform === "win32")("the macOS driver's windows (CA-D06)", () => {
  it("reads a window's box and state", async () => {
    const window = { id: "42", owner: { pid: 7, name: "Notes" }, bounds: { x: 10, y: 20, width: 300, height: 200 }, overrideRedirect: false, opaque: true, visible: true };
    const { driver, log } = fake({ windowStatus: { window, state: "maximized", focused: true } });
    try {
      expect(await driver.windowStatus("42")).toEqual({ window, state: "maximized", focused: true });
      expect(log().find((one) => one["op"] === "windowStatus")).toMatchObject({ window: "42" });
    } finally {
      await driver.close();
    }
  });

  it("reads a window that is gone as closed", async () => {
    const { driver } = fake({ windowStatus: { state: "closed", focused: false } });
    try {
      expect(await driver.windowStatus("42")).toEqual({ state: "closed", focused: false });
    } finally {
      await driver.close();
    }
  });

  it("sends a change with the guard set, for the helper to check where it sends it", async () => {
    const { driver, log } = fake({ changeWindow: { sent: true } });
    try {
      expect(await driver.changeWindow("42", { action: "move", to: { x: 5, y: 6 } }, GUARD)).toEqual({ sent: true });
      expect(log().find((one) => one["op"] === "changeWindow")).toMatchObject({ window: "42", change: { action: "move", to: { x: 5, y: 6 } }, guard: { windows: { names: ["notes"] } } });
    } finally {
      await driver.close();
    }
  });

  /*
   * W4-98. The helper cannot tell a window the agent made full screen, on a
   * Space not showing, from a closed one; the driver remembers which it made
   * full screen and says so with each look at it and each change to it,
   * until a look reads it as anything but maximised.
   */
  it("says which windows it made full screen with each look and change, until one reads back otherwise (W4-98)", async () => {
    const { driver, answer, log } = fake({ changeWindow: { sent: true }, windowStatus: { state: "maximized", focused: false } });
    try {
      await driver.changeWindow("42", { action: "maximize" }, GUARD);
      await driver.windowStatus("42");
      await driver.windowStatus("43");
      await driver.changeWindow("42", { action: "restore" }, GUARD);
      answer({ changeWindow: { sent: true }, windowStatus: { state: "normal", focused: false } });
      await driver.windowStatus("42");
      await driver.windowStatus("42");
      const sent = log().filter((one) => one["op"] === "windowStatus" || one["op"] === "changeWindow").map((one) => [one["op"], one["window"], one["fullScreen"] === true]);
      expect(sent).toEqual([
        ["changeWindow", "42", false],
        ["windowStatus", "42", true],
        ["windowStatus", "43", false],
        ["changeWindow", "42", true],
        ["windowStatus", "42", true],
        ["windowStatus", "42", false],
      ]);
    } finally {
      await driver.close();
    }
  });

  /*
   * W4-98, found again in the guest (g3): the maximise's own read-back saw the
   * window still animating, "normal", and the driver forgot it; once the person
   * switched Space, restore found no window. Until a look has read it as
   * maximised, a look that reads it otherwise is the animation, not the end.
   */
  it("keeps a window it made full screen through the animation, and forgets it once it is closed or a later change has been read back (W4-98)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { driver, answer, log } = fake({ changeWindow: { sent: true }, windowStatus: { state: "normal", focused: false } });
    try {
      await driver.changeWindow("42", { action: "maximize" }, GUARD);
      await driver.windowStatus("42");
      answer({ changeWindow: { sent: true }, windowStatus: { state: "maximized", focused: false } });
      await driver.windowStatus("42");
      answer({ changeWindow: { sent: true }, windowStatus: { state: "normal", focused: false } });
      await driver.windowStatus("42");
      await driver.windowStatus("42");
      await driver.changeWindow("44", { action: "maximize" }, GUARD);
      await driver.changeWindow("44", { action: "restore" }, GUARD);
      await driver.windowStatus("44");
      await driver.windowStatus("44");
      await driver.changeWindow("45", { action: "maximize" }, GUARD);
      answer({ changeWindow: { sent: true }, windowStatus: { state: "closed", focused: false } });
      vi.setSystemTime(Date.now() + 5_100); // closed within five seconds of the maximise is the animation (W4-98's root, below)
      await driver.windowStatus("45");
      await driver.windowStatus("45");
      const sent = log().filter((one) => one["op"] === "windowStatus" || one["op"] === "changeWindow").map((one) => [one["op"], one["window"], one["fullScreen"] === true]);
      expect(sent).toEqual([
        ["changeWindow", "42", false],
        ["windowStatus", "42", true],
        ["windowStatus", "42", true],
        ["windowStatus", "42", true],
        ["windowStatus", "42", false],
        ["changeWindow", "44", false],
        ["changeWindow", "44", true],
        ["windowStatus", "44", true],
        ["windowStatus", "44", false],
        ["changeWindow", "45", false],
        ["windowStatus", "45", true],
        ["windowStatus", "45", false],
      ]);
    } finally {
      await driver.close();
      vi.useRealTimers();
    }
  });

  /*
   * W4-122. A maximise that never took (the person pressed Esc during the
   * animation, or the application declined full screen) is not animating for
   * good: from five seconds after it was sent, a look that reads the window
   * otherwise forgets it. Otherwise, once that window is on a Space not
   * showing, it reads as maximised, and a restore brings its application
   * forward.
   */
  it("forgets a window whose full screen never took, at the first look that reads it otherwise five seconds after the maximise was sent (W4-122)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { driver, log } = fake({ changeWindow: { sent: true }, windowStatus: { state: "normal", focused: false } });
    try {
      await driver.changeWindow("42", { action: "maximize" }, GUARD);
      for (let look = 0; look < 3; look += 1) await driver.windowStatus("42");
      vi.setSystemTime(Date.now() + 4_900);
      await driver.windowStatus("42");
      await driver.changeWindow("42", { action: "maximize" }, GUARD);
      vi.setSystemTime(Date.now() + 4_900);
      await driver.windowStatus("42");
      vi.setSystemTime(Date.now() + 200);
      await driver.windowStatus("42");
      await driver.windowStatus("42");
      const sent = log().filter((one) => one["op"] === "windowStatus" || one["op"] === "changeWindow").map((one) => [one["op"], one["fullScreen"] === true]);
      expect(sent).toEqual([
        ["changeWindow", false],
        ["windowStatus", true],
        ["windowStatus", true],
        ["windowStatus", true],
        ["windowStatus", true],
        ["changeWindow", true],
        ["windowStatus", true],
        ["windowStatus", true],
        ["windowStatus", false],
      ]);
    } finally {
      await driver.close();
      vi.useRealTimers();
    }
  });

  /*
   * W4-98, its root, found in the guest (g3d): while the window slides to its
   * own Space the helper could not find it and read it closed, and the driver
   * forgot it at once; once the person switched Space, a restore found no
   * window. Before any look has read it maximised, a look that reads it
   * closed is the animation too, within W4-122's five seconds; after them,
   * closed forgets it as normal does, and after a look read it maximised, at
   * once.
   */
  it("keeps a window it made full screen through looks that read it closed mid-animation, for five seconds (W4-98)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { driver, answer, log } = fake({ changeWindow: { sent: true }, windowStatus: { state: "closed", focused: false } });
    try {
      await driver.changeWindow("42", { action: "maximize" }, GUARD);
      await driver.windowStatus("42");
      await driver.windowStatus("42");
      vi.setSystemTime(Date.now() + 5_100);
      await driver.windowStatus("42");
      await driver.windowStatus("42");
      await driver.changeWindow("43", { action: "maximize" }, GUARD);
      answer({ changeWindow: { sent: true }, windowStatus: { state: "maximized", focused: false } });
      await driver.windowStatus("43");
      answer({ changeWindow: { sent: true }, windowStatus: { state: "closed", focused: false } });
      await driver.windowStatus("43");
      await driver.windowStatus("43");
      const sent = log().filter((one) => one["op"] === "windowStatus" || one["op"] === "changeWindow").map((one) => [one["op"], one["window"], one["fullScreen"] === true]);
      expect(sent).toEqual([
        ["changeWindow", "42", false],
        ["windowStatus", "42", true],
        ["windowStatus", "42", true],
        ["windowStatus", "42", true],
        ["windowStatus", "42", false],
        ["changeWindow", "43", false],
        ["windowStatus", "43", true],
        ["windowStatus", "43", true],
        ["windowStatus", "43", false],
      ]);
    } finally {
      await driver.close();
      vi.useRealTimers();
    }
  });

  /*
   * W4-138. Since the helper looks a window up in the window server's full
   * list, it also finds a window its application keeps after it is closed,
   * off screen with no AX window. A window the driver made full screen and
   * then closed kept its flag (a sent close counted as a later change), so the
   * helper read the kept window as full screen, and every look read it back
   * maximised, which kept the flag for good. A sent close forgets it, before
   * or after a look read it maximised.
   */
  it("forgets a window it made full screen once a close of it has been sent (W4-138)", async () => {
    const { driver, log } = fake({ changeWindow: { sent: true }, windowStatus: { state: "maximized", focused: false } });
    try {
      await driver.changeWindow("42", { action: "maximize" }, GUARD);
      await driver.windowStatus("42");
      await driver.changeWindow("42", { action: "close" }, GUARD);
      await driver.windowStatus("42");
      await driver.windowStatus("42");
      await driver.changeWindow("43", { action: "maximize" }, GUARD);
      await driver.changeWindow("43", { action: "close" }, GUARD);
      await driver.windowStatus("43");
      const sent = log().filter((one) => one["op"] === "windowStatus" || one["op"] === "changeWindow").map((one) => [one["op"], one["window"], one["fullScreen"] === true]);
      expect(sent).toEqual([
        ["changeWindow", "42", false],
        ["windowStatus", "42", true],
        ["changeWindow", "42", true],
        ["windowStatus", "42", false],
        ["windowStatus", "42", false],
        ["changeWindow", "43", false],
        ["changeWindow", "43", true],
        ["windowStatus", "43", false],
      ]);
    } finally {
      await driver.close();
    }
  });

  it("passes on a refusal in the helper's words, with its code", async () => {
    const { driver } = fake({ changeWindow: { sent: false, code: "NOT_TAKEN", reason: "That window has no close button, so Yam cannot close it. Nothing was changed." } });
    try {
      expect(await driver.changeWindow("42", { action: "close" }, GUARD)).toEqual({ sent: false, code: "NOT_TAKEN", reason: "That window has no close button, so Yam cannot close it. Nothing was changed." });
    } finally {
      await driver.close();
    }
  });
});

// The stand-in osascript is a script run by its #! line, which Windows does not run.
describe.skipIf(process.platform === "win32")("the macOS driver's element at a point (CA-D06)", () => {
  const window = { id: "42", owner: { pid: 7, name: "Notes" }, bounds: { x: 0, y: 0, width: 300, height: 200 }, overrideRedirect: false, opaque: true, visible: true };

  it("names the element, asking only about the window's own application", async () => {
    const { driver, log } = fake({ elementAt: { element: { role: "AXButton", name: "Save", description: "" } } });
    try {
      expect(await driver.elementAt({ x: 3, y: 4 }, window)).toEqual({ element: { role: "AXButton", name: "Save" } });
      expect(log().find((one) => one["op"] === "elementAt")).toMatchObject({ x: 3, y: 4, pid: 7 });
    } finally {
      await driver.close();
    }
  });

  it("names the nearest actionable element at or above it too, as the helper answers it (W4-71)", async () => {
    const { driver } = fake({ elementAt: { element: { role: "AXStaticText", name: "Send report" }, actionable: { role: "AXButton", name: "Send report", description: "" } } });
    try {
      expect(await driver.elementAt({ x: 3, y: 4 }, window)).toEqual({ element: { role: "AXStaticText", name: "Send report" }, actionable: { role: "AXButton", name: "Send report" } });
    } finally {
      await driver.close();
    }
  });

  it("says why it names none", async () => {
    const { driver } = fake({ elementAt: { unavailable: "macOS has not given Yam Accessibility, so it cannot say which element is there." } });
    try {
      expect(await driver.elementAt({ x: 3, y: 4 }, window)).toEqual({ unavailable: "macOS has not given Yam Accessibility, so it cannot say which element is there." });
    } finally {
      await driver.close();
    }
  });

  it("asks nothing about a window it cannot attribute", async () => {
    const { driver, log } = fake({});
    try {
      const { owner: _owner, ...unowned } = window;
      expect((await driver.elementAt({ x: 3, y: 4 }, unowned)).unavailable).toMatch(/cannot tell which application/);
      expect(log().some((one) => one["op"] === "elementAt")).toBe(false);
    } finally {
      await driver.close();
    }
  });
});

/*
 * The helper's program under a stand-in for the bridge: every Objective-C
 * call answers an inert value, and the window server's and AX's answers are
 * the test's. It shows the guard sits in the helper, before AX is reached.
 * With windowServer, the window server's list itself is the test's, asked
 * with the option and the window it was asked for, for the helper's own
 * cgWindow to read. Its one display is the guest's, 1280 by 800 at the
 * origin, unless the test gives its own (W4-138).
 */
type HelperFns = {
  changeWindow: (request: Record<string, unknown>) => Record<string, unknown>;
  windowStatus: (request: Record<string, unknown>) => Record<string, unknown>;
  secureInput: (typed?: number, carrying?: string) => void;
  judge: (owner: unknown, matcher: unknown, rule: unknown, sensitive: unknown, typed?: number) => void;
  checkKeys: (guard: Record<string, unknown>, typed?: number) => void;
  set: (overrides: Record<string, unknown>) => void;
};
function helperUnderStandIn(trusted = true, windowServer?: (option: number, id: number) => Array<Record<string, unknown>>): HelperFns {
  const inert: unknown = new Proxy(function () {}, {
    get: (_target, key) => (key === Symbol.toPrimitive ? () => 0 : key === "isNil" ? () => true : inert),
    apply: () => inert,
    construct: () => inert as object,
  });
  const listed = (value: unknown): value is { listed: unknown[] } => typeof value === "object" && value !== null && "listed" in value;
  const copyWindowInfo = (option: unknown, id: unknown): unknown => (windowServer ? { listed: windowServer(Number(option), Number(id)) } : inert);
  const bridge = new Proxy({}, { get: (_target, key) => (key === "AXIsProcessTrusted" ? () => trusted : key === "CGWindowListCopyWindowInfo" ? copyWindowInfo : inert) });
  const objc = { import() {}, bindFunction() {}, registerSubclass() {}, deepUnwrap: (value: unknown) => (listed(value) ? value.listed : []), unwrap: () => undefined, castRefToObject: (value: unknown) => (listed(value) ? value : inert) };
  const make = new Function("$", "ObjC", "Ref", `${MACOS_HELPER}\ndisplays = function () { return [{ id: "primary", bounds: { x: 0, y: 0, width: 1280, height: 800 } }]; };\nreturn { changeWindow: changeWindow, windowStatus: windowStatus, secureInput: secureInput, judge: judge, checkKeys: checkKeys, set: function (o) { if (o.secureInput) secureInput = o.secureInput; if (o.focusPid) focusPid = o.focusPid; if (o.cgWindow) cgWindow = o.cgWindow; identity = o.identity; axWindowOf = o.axWindowOf; if (o.axBool) axBool = o.axBool; if (o.axSet) axSet = o.axSet; if (o.bringForward) bringForward = o.bringForward; if (o.sleepMs) sleepMs = o.sleepMs; if (o.displays) displays = o.displays; } };`) as (
    bridge: unknown,
    objc: unknown,
    ref: () => unknown[],
  ) => HelperFns;
  return make(bridge, objc, () => []);
}

/*
 * The helper's clipboard under a stand-in for the bridge, with a pasteboard
 * of the test's: its change count, its text, how often it was asked for it,
 * whether it takes a write, and another program copying right after the
 * helper looks at the count.
 */
function pasteboardUnderStandIn(changeCount: number, takes = true): { clipboard: (request: Record<string, unknown>) => Record<string, unknown>; asked: () => number; copied: () => void; copiesRightAfterTheLook: () => void } {
  let count = changeCount;
  let asked = 0;
  let racing = false;
  const inert: unknown = new Proxy(function () {}, {
    get: (_target, key) => (key === Symbol.toPrimitive ? () => 0 : key === "isNil" ? () => true : inert),
    apply: () => inert,
    construct: () => inert as object,
  });
  const pasteboard = {
    get changeCount() {
      const now = count;
      if (racing) {
        racing = false;
        count += 1;
      }
      return now;
    },
    get clearContents() {
      count += 1;
      return 0;
    },
    types: [],
    setStringForType: () => takes,
    stringForType: () => {
      asked += 1;
      return { isNil: () => false, js: "theirs" };
    },
  };
  const bridge = new Proxy(function () {}, { get: (_target, key) => (key === "NSPasteboard" ? { generalPasteboard: pasteboard } : inert), apply: () => inert });
  const objc = { import() {}, bindFunction() {}, registerSubclass() {}, deepUnwrap: (value: unknown) => value, unwrap: () => undefined, castRefToObject: () => inert };
  const make = new Function("$", "ObjC", "Ref", `${MACOS_HELPER}\nreturn { clipboard: clipboard };`) as (bridge: unknown, objc: unknown, ref: () => unknown[]) => { clipboard: (request: Record<string, unknown>) => Record<string, unknown> };
  return { ...make(bridge, objc, () => []), asked: () => asked, copied: () => (count += 1), copiesRightAfterTheLook: () => (racing = true) };
}

describe("the macOS helper's pasteboard (CA-D06)", () => {
  it("answers a write with the change count, and reads it back only at that count, asking no other program for its text (W4-75)", () => {
    const pasteboard = pasteboardUnderStandIn(6);
    const wrote = pasteboard.clipboard({ action: "write", text: "copied by an agent" });
    expect(wrote).toMatchObject({ ok: true, changeCount: 7 });
    expect(pasteboard.clipboard({ action: "read", own: 7 })).toEqual({ ok: true, text: "copied by an agent" });
    pasteboard.copied();
    expect(pasteboard.clipboard({ action: "read", own: 7 })).toEqual({ ok: true, elsewhere: true });
    expect(pasteboard.asked(), "the program that copied since was asked for its text").toBe(0);
    expect(pasteboard.clipboard({ action: "read" })).toEqual({ ok: true, text: "theirs" });
    expect(pasteboard.asked()).toBe(1);
  });

  /*
   * W4-95. The read-back looked at the change count and then asked the
   * pasteboard for its text, so a program that copied between the two was
   * asked for its data: g2's lazy provider, once in seven raced writes. The
   * helper answers a read-back from what it wrote at that count, as the X11
   * helper answers from the selection it holds, and asks the pasteboard for
   * no text at all.
   */
  it("answers a write's read-back from what it wrote, so a program that copies between the look and the answer is asked for nothing (W4-95)", () => {
    const pasteboard = pasteboardUnderStandIn(6);
    pasteboard.clipboard({ action: "write", text: "copied by an agent" });
    pasteboard.copiesRightAfterTheLook();
    expect(pasteboard.clipboard({ action: "read", own: 7 })).toEqual({ ok: true, text: "copied by an agent" });
    expect(pasteboard.asked(), "the program that copied after the look was asked for its text").toBe(0);
  });

  it("reads back no text when the pasteboard did not take the write (W4-95)", () => {
    const pasteboard = pasteboardUnderStandIn(6, false);
    pasteboard.clipboard({ action: "write", text: "copied by an agent" });
    expect(pasteboard.clipboard({ action: "read", own: 7 })).toEqual({ ok: true });
    expect(pasteboard.asked()).toBe(0);
  });

  it("says a read-back at a count it did not write is elsewhere, asking for nothing (W4-95)", () => {
    const pasteboard = pasteboardUnderStandIn(7);
    expect(pasteboard.clipboard({ action: "read", own: 7 })).toEqual({ ok: true, elsewhere: true });
    expect(pasteboard.asked()).toBe(0);
  });
});

describe("the macOS helper's guard on windows (CA-D06)", () => {
  const notes = (pid: number): Record<string, unknown> => ({ pid, name: "Notes", executable: "/System/Applications/Notes.app/Contents/MacOS/Notes" });
  const reachedAx = (): never => {
    throw new Error("AX was reached");
  };

  it("refuses a window of an application out of scope, before AX is reached", () => {
    const helper = helperUnderStandIn();
    helper.set({ cgWindow: () => ({ kCGWindowOwnerPID: 7, kCGWindowNumber: 42 }), identity: notes, axWindowOf: reachedAx });
    expect(helper.changeWindow({ window: "42", change: { action: "close" }, guard: { windows: { names: ["textedit"] }, excluded: {} } })).toMatchObject({ sent: false, code: "OUT_OF_SCOPE" });
  });

  it("refuses with no windows matcher at all: window.manage was not allowed", () => {
    const helper = helperUnderStandIn();
    helper.set({ cgWindow: () => ({ kCGWindowOwnerPID: 7, kCGWindowNumber: 42 }), identity: notes, axWindowOf: reachedAx });
    expect(helper.changeWindow({ window: "42", change: { action: "minimize" }, guard: { view: { all: true }, excluded: {} } })).toMatchObject({ sent: false, code: "OUT_OF_SCOPE" });
  });

  it("refuses an excluded application's window whatever the scope says", () => {
    const helper = helperUnderStandIn();
    helper.set({ cgWindow: () => ({ kCGWindowOwnerPID: 7, kCGWindowNumber: 42 }), identity: notes, axWindowOf: reachedAx });
    expect(helper.changeWindow({ window: "42", change: { action: "focus" }, guard: { windows: { all: true }, excluded: { pids: [7] } } })).toMatchObject({ sent: false, code: "EXCLUDED" });
  });

  it("refuses a sensitive application's window under a wildcard", () => {
    const helper = helperUnderStandIn();
    helper.set({ cgWindow: () => ({ kCGWindowOwnerPID: 7, kCGWindowNumber: 42 }), identity: notes, axWindowOf: reachedAx });
    expect(helper.changeWindow({ window: "42", change: { action: "focus" }, guard: { windows: { all: true }, excluded: {}, sensitive: { names: ["notes"] } } })).toMatchObject({ sent: false, code: "OUT_OF_SCOPE" });
  });

  it("refuses a window that is gone, and one AX does not show", () => {
    const helper = helperUnderStandIn();
    helper.set({ cgWindow: () => null, identity: notes, axWindowOf: reachedAx });
    expect(helper.changeWindow({ window: "42", change: { action: "close" }, guard: { windows: { all: true }, excluded: {} } })).toMatchObject({ sent: false, code: "STALE_REFERENCE" });
    helper.set({ cgWindow: () => ({ kCGWindowOwnerPID: 7, kCGWindowNumber: 42 }), identity: notes, axWindowOf: () => null });
    expect(helper.changeWindow({ window: "42", change: { action: "close" }, guard: { windows: { all: true }, excluded: {} } })).toMatchObject({ sent: false, code: "NOT_TAKEN" });
  });

  /*
   * W4-98. A window made full screen is on a Space of its own, and once that
   * Space is not the one showing, AX lists no window for its application and
   * the window server lists it off screen — what a closed window an
   * application keeps also looks like. The helper read it as closed, so the
   * agent could not restore the window it had just maximised. The driver now
   * says which windows it made full screen; one of those is read as
   * maximised, and a change to it brings its application forward (which
   * shows its Space) and waits for AX to show it.
   */
  const away = (): Record<string, unknown> => ({ kCGWindowOwnerPID: 7, kCGWindowNumber: 42, kCGWindowIsOnscreen: false, kCGWindowBounds: { X: 0, Y: 0, Width: 1280, Height: 800 } });

  it("reads a window it made full screen, on a Space not showing, as maximised, and any other such window as closed (W4-98)", () => {
    const helper = helperUnderStandIn();
    helper.set({ cgWindow: away, identity: notes, axWindowOf: () => null });
    expect(helper.windowStatus({ window: "42", fullScreen: true })).toMatchObject({ ok: true, state: "maximized", focused: false, window: { id: "42", bounds: { x: 0, y: 0, width: 1280, height: 800 }, visible: false } });
    expect(helper.windowStatus({ window: "42" })).toEqual({ ok: true, state: "closed", focused: false });
  });

  it("restores a window it made full screen from a Space not showing, bringing its application forward first (W4-98)", () => {
    const helper = helperUnderStandIn();
    const element = {};
    const forward: number[] = [];
    const set: string[] = [];
    helper.set({
      cgWindow: away,
      identity: notes,
      axWindowOf: () => (forward.length > 0 ? element : null),
      bringForward: (pid: number) => void forward.push(pid),
      axBool: (one: unknown, attribute: string) => one === element && attribute === "AXFullScreen",
      axSet: (_one: unknown, attribute: string) => {
        set.push(attribute);
        return null;
      },
      sleepMs: () => undefined,
    });
    expect(helper.changeWindow({ window: "42", change: { action: "restore" }, guard: { windows: { all: true }, excluded: {} }, fullScreen: true })).toEqual({ ok: true, sent: true });
    expect(forward).toEqual([7]);
    expect(set).toEqual(["AXFullScreen"]);
  });

  it("says so when AX still does not show the window after its application came forward, and brings nothing forward for a window it did not make full screen (W4-98)", () => {
    const helper = helperUnderStandIn();
    const forward: number[] = [];
    helper.set({ cgWindow: away, identity: notes, axWindowOf: () => null, bringForward: (pid: number) => void forward.push(pid), sleepMs: () => undefined });
    expect(helper.changeWindow({ window: "42", change: { action: "restore" }, guard: { windows: { all: true }, excluded: {} }, fullScreen: true })).toMatchObject({
      sent: false,
      code: "NOT_TAKEN",
      reason: expect.stringMatching(/full screen on a Space that is not showing.*brought its application forward/) as unknown,
    });
    expect(forward).toEqual([7]);
    forward.length = 0;
    expect(helper.changeWindow({ window: "42", change: { action: "restore" }, guard: { windows: { all: true }, excluded: {} } })).toMatchObject({ sent: false, code: "NOT_TAKEN" });
    expect(forward).toEqual([]);
  });

  /*
   * W4-98, its root, found in the guest (g3d): while the window slides to its
   * own Space, and for 0.3 to 0.5 s, the window server answers nothing for it
   * when asked for that one window (option 8), though its full list (option
   * 0) still has it, off screen at the display's box. The helper read it as
   * closed even with the driver's flag, and the driver forgot it. The helper
   * now looks it up in the full list when the one-window answer is empty.
   */
  const sliding = (option: number): Array<Record<string, unknown>> =>
    option === 8 ? [] : [{ ...away(), kCGWindowNumber: 41 }, away(), { kCGWindowOwnerPID: 7, kCGWindowNumber: 44, kCGWindowIsOnscreen: false, kCGWindowBounds: { X: 0, Y: 0, Width: 1280, Height: 32 } }];

  it("reads a window it made full screen as maximised while the window server lists it only in its full list (W4-98)", () => {
    const helper = helperUnderStandIn(true, sliding);
    helper.set({ identity: notes, axWindowOf: () => null });
    expect(helper.windowStatus({ window: "42", fullScreen: true })).toMatchObject({ ok: true, state: "maximized", window: { id: "42", bounds: { x: 0, y: 0, width: 1280, height: 800 }, visible: false } });
    expect(helper.windowStatus({ window: "42" })).toEqual({ ok: true, state: "closed", focused: false });
    expect(helper.windowStatus({ window: "43", fullScreen: true })).toEqual({ ok: true, state: "closed", focused: false });
  });

  /*
   * W4-135, the same root (g3d): a minimised window, and a hidden
   * application's, is not in the window server's answer for that one window
   * (option 8) at all, only in its full list. The helper read a window the
   * agent had just minimised as closed, and a restore of it by its id was
   * refused as a window no longer there.
   */
  const minimised = (option: number): Array<Record<string, unknown>> => (option === 8 ? [] : [{ kCGWindowOwnerPID: 7, kCGWindowNumber: 42, kCGWindowIsOnscreen: false, kCGWindowBounds: { X: 60, Y: 448, Width: 400, Height: 252 } }]);

  it("reads a minimised window as minimised, and a hidden application's as there, with its window, though the window server lists it only in its full list (W4-135)", () => {
    const helper = helperUnderStandIn(true, minimised);
    const element = {};
    helper.set({ identity: notes, axWindowOf: () => element, axBool: (one: unknown, attribute: string) => one === element && attribute === "AXMinimized" });
    expect(helper.windowStatus({ window: "42" })).toMatchObject({ ok: true, state: "minimized", window: { id: "42", bounds: { x: 60, y: 448, width: 400, height: 252 }, visible: false } });
    // A hidden application's window: AX still lists it, neither minimised nor full screen.
    helper.set({ identity: notes, axWindowOf: () => element, axBool: () => false });
    expect(helper.windowStatus({ window: "42" })).toMatchObject({ ok: true, state: "normal", window: { id: "42", visible: false } });
  });

  it("restores a minimised window by its id, though the window server lists it only in its full list (W4-135)", () => {
    const helper = helperUnderStandIn(true, minimised);
    const element = {};
    const set: string[] = [];
    helper.set({
      identity: notes,
      axWindowOf: () => element,
      axBool: (one: unknown, attribute: string) => one === element && attribute === "AXMinimized",
      axSet: (_one: unknown, attribute: string) => {
        set.push(attribute);
        return null;
      },
    });
    expect(helper.changeWindow({ window: "42", change: { action: "restore" }, guard: { windows: { all: true }, excluded: {} } })).toEqual({ ok: true, sent: true });
    expect(set).toEqual(["AXMinimized"]);
  });

  /*
   * W4-138. The full list also has a window its application keeps after it
   * is closed: off screen, no AX window, its own box (g3d §2). With the
   * driver's flag it was read as full screen, so a window the driver made
   * full screen and then closed read maximised for good. A full-screen window
   * on a Space not showing has its display's whole box; a minimised, hidden
   * or closed-but-kept one keeps its own. With the flag, an away window is
   * full screen only at a display's whole box, the second display's
   * included, and a change to any other brings nothing forward.
   */
  const two = [
    { id: "primary", bounds: { x: 0, y: 0, width: 1280, height: 800 } },
    { id: "2", bounds: { x: 1280, y: -200, width: 1920, height: 1080 } },
  ];
  const kept = (option: number): Array<Record<string, unknown>> =>
    option === 8
      ? []
      : [
          { kCGWindowOwnerPID: 7, kCGWindowNumber: 42, kCGWindowIsOnscreen: false, kCGWindowBounds: { X: 60, Y: 448, Width: 400, Height: 252 } },
          { kCGWindowOwnerPID: 7, kCGWindowNumber: 43, kCGWindowIsOnscreen: false, kCGWindowBounds: { X: 1280, Y: -200, Width: 1920, Height: 1080 } },
          { kCGWindowOwnerPID: 7, kCGWindowNumber: 44, kCGWindowIsOnscreen: false, kCGWindowBounds: { X: 0, Y: 0, Width: 1280, Height: 768 } },
        ];

  it("reads a window it made full screen as closed once it is away at its own box, and as maximised only at a display's whole box (W4-138)", () => {
    const helper = helperUnderStandIn(true, kept);
    helper.set({ identity: notes, axWindowOf: () => null, displays: () => two });
    expect(helper.windowStatus({ window: "42", fullScreen: true })).toEqual({ ok: true, state: "closed", focused: false });
    expect(helper.windowStatus({ window: "44", fullScreen: true })).toEqual({ ok: true, state: "closed", focused: false });
    expect(helper.windowStatus({ window: "43", fullScreen: true })).toMatchObject({ ok: true, state: "maximized", window: { id: "43", bounds: { x: 1280, y: -200, width: 1920, height: 1080 }, visible: false } });
  });

  it("brings nothing forward for a window it made full screen that is away at its own box (W4-138)", () => {
    const helper = helperUnderStandIn(true, kept);
    const forward: number[] = [];
    helper.set({ identity: notes, axWindowOf: () => null, displays: () => two, bringForward: (pid: number) => void forward.push(pid), sleepMs: () => undefined });
    expect(helper.changeWindow({ window: "42", change: { action: "restore" }, guard: { windows: { all: true }, excluded: {} }, fullScreen: true })).toMatchObject({
      sent: false,
      code: "NOT_TAKEN",
      reason: "Accessibility does not show that window, so Yam cannot change it. Nothing was changed.",
    });
    expect(forward).toEqual([]);
  });

  it("refuses everything without Accessibility", () => {
    const helper = helperUnderStandIn(false);
    helper.set({ cgWindow: reachedAx, identity: notes, axWindowOf: reachedAx });
    expect(helper.changeWindow({ window: "42", change: { action: "close" }, guard: { windows: { all: true }, excluded: {} } })).toMatchObject({ sent: false, code: "DRIVER_FAILED" });
  });

  /*
   * A guard that let a covered window through but then reached AX shows the
   * guard is not what stops everything: the stand-in's AX answers no close
   * button, and the refusal says so.
   */
  it("lets a window in scope through to AX", () => {
    const helper = helperUnderStandIn();
    helper.set({ cgWindow: () => ({ kCGWindowOwnerPID: 7, kCGWindowNumber: 42 }), identity: notes, axWindowOf: () => ({}) });
    expect(helper.changeWindow({ window: "42", change: { action: "close" }, guard: { windows: { names: ["notes"] }, excluded: {} } })).toMatchObject({ sent: false, code: "NOT_TAKEN", reason: expect.stringMatching(/close button/) as unknown });
  });
});

/*
 * W4-106. Secure Event Input coming on part-way through a text was refused
 * "…so Yam typed nothing. Typed 11 characters first.": both cannot be true.
 * The bridge's stand-in answers that Secure Event Input is on.
 */
describe("the macOS helper's words when a password field keeps the keys (W4-106)", () => {
  const refusal = (typed?: number, carrying?: string): { code?: string; reason?: string; extra?: Record<string, unknown> } => {
    try {
      helperUnderStandIn().secureInput(typed, carrying);
    } catch (thrown) {
      return thrown as { code?: string; reason?: string; extra?: Record<string, unknown> };
    }
    return {};
  };

  it("says Yam typed no more, and how much it typed, when it had typed some first", () => {
    expect(refusal(11)).toMatchObject({ code: "SECURE_INPUT", extra: { typed: 11 } });
    expect(refusal(11).reason).toMatch(/\(Secure Event Input\), so Yam typed no more\. Typed 11 characters first\.$/);
  });

  it("says Yam typed nothing when it had typed nothing", () => {
    expect(refusal().reason).toMatch(/\(Secure Event Input\), so Yam typed nothing\.$/);
    expect(refusal(0).reason).toMatch(/\(Secure Event Input\), so Yam typed nothing\.$/);
  });

  /*
   * W4-121. A text whose first chunk met a window out of scope, or no window
   * with the keyboard, was refused "... Typed 0 characters first.". With
   * nothing typed, the refusal says nothing of characters typed.
   */
  const reasonOf = (refuse: () => void): string | undefined => {
    try {
      refuse();
    } catch (thrown) {
      return (thrown as { reason?: string }).reason;
    }
    return undefined;
  };
  const mail = { pid: 5, start: "1", executable: "/x/mail", name: "mail" };

  it("says nothing of characters typed when a text's first chunk meets a window out of scope, or none with the keyboard (W4-121)", () => {
    const helper = helperUnderStandIn();
    expect(reasonOf(() => helper.judge(mail, { names: ["notes"] }, {}, undefined, 0))).not.toMatch(/Typed|characters/);
    expect(reasonOf(() => helper.judge(mail, { names: ["notes"] }, {}, undefined, 3))).toMatch(/ Typed 3 characters first\.$/);
    helper.set({ secureInput: () => undefined, focusPid: () => null, identity: () => mail });
    expect(reasonOf(() => helper.checkKeys({ keyboard: { names: ["notes"] }, excluded: {} }, 0))).toBe("No application window has the keyboard.");
    expect(reasonOf(() => helper.checkKeys({ keyboard: { names: ["notes"] }, excluded: {} }, 3))).toBe("No application window has the keyboard. Typed 3 characters first.");
  });

  it("says one character typed as one (W4-140)", () => {
    expect(refusal(1).reason).toMatch(/so Yam typed no more\. Typed 1 character first\.$/);
    const helper = helperUnderStandIn();
    expect(reasonOf(() => helper.judge(mail, { names: ["notes"] }, {}, undefined, 1))).toMatch(/ Typed 1 character first\.$/);
    helper.set({ secureInput: () => undefined, focusPid: () => null, identity: () => mail });
    expect(reasonOf(() => helper.checkKeys({ keyboard: { names: ["notes"] }, excluded: {} }, 1))).toBe("No application window has the keyboard. Typed 1 character first.");
  });
});

const GUEST = process.platform === "darwin" && (process.env["YAM_MACOS_GUEST"] === "1" || process.env["YAM_MACOS_LIVE"] === "1") && hostIsGuest();

function hostIsGuest(): boolean {
  try {
    return execFileSync("/usr/sbin/sysctl", ["-n", "kern.hv_vmm_present"], { encoding: "utf8" }).trim() === "1";
  } catch {
    return false;
  }
}

/*
 * In the guest only: the real pasteboard written and read back. Skipped here
 * because this is not a virtual machine (or YAM_MACOS_GUEST is not set), and
 * this Mac's pasteboard is its owner's.
 */
describe.skipIf(!GUEST)("the macOS driver's clipboard, live in a guest", () => {
  it("writes the pasteboard and reads the same text back", async () => {
    const state = mkdtempSync(join(tmpdir(), "yam-macos-d06-live-"));
    dirs.push(state);
    mkdirSync(join(state, "access"), { recursive: true });
    const driver = new MacDriver({ stateDir: state });
    try {
      const text = `yam ${String(Date.now())}`;
      await driver.clipboard({ action: "write", text });
      expect((await driver.clipboard({ action: "read" })).text).toBe(text);
    } finally {
      await driver.close();
    }
  }, 30_000);
});
