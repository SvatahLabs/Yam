/**
 * A screenshot on macOS is `/usr/sbin/screencapture`, run by the helper. The
 * helper waited for it with `waitUntilExit` and said nothing meanwhile, so a
 * slow first capture (3.5 s in the guest) passed the broker's 2 s watchdog
 * (MACOS_WATCHDOG_MS) and a healthy helper was ended with OUTCOME_UNKNOWN
 * (W4-90, wave 4's verification). It now waits in a loop that keeps saying it
 * is alive, and ends a tool that runs past a bound of its own, so a hung
 * `screencapture` cannot keep the helper from answering. Here the helper's
 * program runs under a stand-in for the bridge, its clock and its NSTask the
 * test's: nothing runs on the Mac it runs on.
 */
import { describe, expect, it } from "vitest";
import { MACOS_HELPER } from "../src/drivers/macos-helper.js";
import { MACOS_WATCHDOG_MS } from "../src/drivers/macos.js";

type HelperFns = { capture: (request: Record<string, unknown>) => Record<string, unknown>; set: (overrides: Record<string, unknown>) => void };
type Tool = { launchedAt: number | null; endedAt: number | null; terminatedAt: number | null; killedAt: number | null; polls: number };

/*
 * `runsFor`: the seconds the tool runs, by the helper's clock; Infinity for one that never ends of itself.
 * `deaf`: it goes on running after it is told to end (SIGTERM ignored); "stuck": after SIGKILL too, as a
 * process in an uninterruptible wait does.
 */
function helperWithTool(runsFor: number, deaf: boolean | "stuck" = false) {
  const clock = { t: 1000 };
  const beats: number[] = [];
  const tool: Tool = { launchedAt: null, endedAt: null, terminatedAt: null, killedAt: null, polls: 0 };
  const running = (): boolean => {
    if (tool.launchedAt === null) return false;
    if (tool.terminatedAt !== null && !deaf) return false;
    if (tool.killedAt !== null && deaf !== "stuck") return false;
    return clock.t < tool.launchedAt + runsFor;
  };
  const task = (): Record<string, unknown> => ({
    get launch() {
      tool.launchedAt = clock.t;
      return undefined;
    },
    get isRunning() {
      tool.polls += 1;
      const yes = running();
      if (!yes && tool.endedAt === null) tool.endedAt = clock.t;
      return yes;
    },
    get terminate() {
      tool.terminatedAt = clock.t;
      return undefined;
    },
    get processIdentifier() {
      return 4242;
    },
    get terminationStatus() {
      return tool.terminatedAt !== null ? 15 : 0;
    },
    // What the helper called before W4-90: it returns when the tool has ended, and the helper says nothing meanwhile.
    get waitUntilExit() {
      if (!Number.isFinite(runsFor)) throw new Error("waitUntilExit would never return: the tool never ends");
      clock.t = Math.max(clock.t, tool.launchedAt! + runsFor);
      tool.endedAt = clock.t;
      return undefined;
    },
  });
  const inert: unknown = new Proxy(function () {}, {
    get: (_target, key) => (key === Symbol.toPrimitive ? () => 0 : key === "isNil" ? () => true : inert),
    apply: () => inert,
    construct: () => inert as object,
  });
  const image = { isNil: () => false, length: 6, base64EncodedStringWithOptions: () => ({ js: "iVBORw" }) };
  const calls: Record<string, unknown> = {
    NSTask: {
      get alloc() {
        return { init: task() };
      },
    },
    NSData: { dataWithContentsOfFile: () => image },
    CGPreflightScreenCaptureAccess: () => true,
    kill: (pid: number, signal: number) => {
      if (pid === 4242 && signal === 9 && tool.killedAt === null) tool.killedAt = clock.t;
      return 0;
    },
  };
  const bridge = new Proxy(function () {}, { get: (_target, key) => calls[key as string] ?? inert, apply: () => inert });
  const objc = { import() {}, bindFunction() {}, registerSubclass() {}, deepUnwrap: () => [], unwrap: () => undefined, castRefToObject: () => inert };
  const make = new Function(
    "$",
    "ObjC",
    "Ref",
    `${MACOS_HELPER}\nreturn { capture: capture, set: function (o) { say = o.say; now = o.now; sleepMs = o.sleepMs; displays = o.displays; table = o.table; privateFolder = o.privateFolder; } };`,
  ) as (bridge: unknown, objc: unknown, ref: () => unknown[]) => HelperFns;
  const helper = make(bridge, objc, () => []);
  helper.set({
    say: (line: Record<string, unknown>) => void (line["beat"] !== undefined && beats.push(clock.t)),
    now: () => clock.t,
    sleepMs: (ms: number) => void (clock.t += ms / 1000),
    displays: () => [{ id: "primary", cg: 1, index: 1, name: "Main display", bounds: { x: 0, y: 0, width: 1280, height: 800 }, scaleFactor: 2 }],
    table: () => [],
    privateFolder: () => "/private/folder",
  });
  return { helper, tool, beats, clock };
}

// The longest the helper said nothing while the tool ran, in seconds: from its launch to the first beat, between
// beats, and from the last beat to its end.
function longestSilence(tool: Tool, beats: number[]): number {
  const marks = [tool.launchedAt!, ...beats.filter((t) => t >= tool.launchedAt! && t <= tool.endedAt!), tool.endedAt!];
  return Math.max(...marks.slice(1).map((t, i) => t - marks[i]!));
}

describe("a screenshot's tool is waited for with the helper still answering (W4-90)", () => {
  it("keeps saying it is alive while a slow screencapture runs, and takes its image", () => {
    const { helper, tool, beats } = helperWithTool(3.5);
    const shot = helper.capture({ monitor: "primary" });
    expect(shot).toMatchObject({ ok: true, png: "iVBORw" });
    expect(tool.terminatedAt).toBeNull();
    expect(tool.endedAt! - tool.launchedAt!).toBeGreaterThanOrEqual(3.5);
    // A beat every quarter second or so: far inside the broker's watchdog.
    expect(longestSilence(tool, beats)).toBeLessThanOrEqual(0.3);
    expect(longestSilence(tool, beats) * 1000).toBeLessThan(MACOS_WATCHDOG_MS);
  });

  it("ends a screencapture that never ends at its bound, says the capture failed, and stays alive meanwhile", () => {
    const { helper, tool, beats } = helperWithTool(Infinity);
    const shot = helper.capture({ monitor: "primary" });
    expect(shot).toEqual({ ok: false, error: "capture", message: "macOS did not give an image of the screen." });
    expect(tool.terminatedAt).not.toBeNull();
    expect(tool.terminatedAt! - tool.launchedAt!).toBeGreaterThanOrEqual(10);
    expect(tool.terminatedAt! - tool.launchedAt!).toBeLessThan(10.1);
    expect(longestSilence(tool, beats)).toBeLessThanOrEqual(0.3);
  });

  /*
   * W4-90's residual: a screencapture that ignores SIGTERM was left running
   * after the helper answered. Past a second bound it is killed, and the
   * answer says so; one that outlives even that is said to be running still.
   */
  it("kills a tool that goes on running after it is told to end, past a second bound, and says so (W4-90)", () => {
    const { helper, tool, clock } = helperWithTool(Infinity, true);
    const shot = helper.capture({ monitor: "primary" });
    expect(shot).toEqual({ ok: false, error: "capture", message: "macOS did not give an image of the screen: its screenshot tool did not end when told to, so Yam ended it." });
    expect(tool.terminatedAt).not.toBeNull();
    expect(tool.killedAt).not.toBeNull();
    expect(tool.killedAt! - tool.terminatedAt!).toBeGreaterThanOrEqual(1);
    expect(tool.killedAt! - tool.terminatedAt!).toBeLessThan(1.1);
    expect(tool.endedAt).not.toBeNull();
    expect(clock.t - tool.launchedAt!).toBeLessThanOrEqual(12.1);
  });

  it("says a tool that outlives even being killed is still running, and answers within the bounds (W4-90)", () => {
    const { helper, tool, clock } = helperWithTool(Infinity, "stuck");
    const shot = helper.capture({ monitor: "primary" });
    expect(shot).toEqual({
      ok: false,
      error: "capture",
      message: "macOS did not give an image of the screen: its screenshot tool did not end when told to, or when Yam ended it, and was still running when Yam answered.",
    });
    expect(tool.killedAt).not.toBeNull();
    expect(clock.t - tool.launchedAt!).toBeLessThanOrEqual(12.1);
  });
});

/*
 * One frame needs a picture of the display and one of each window it shows,
 * each a `screencapture` of its own, and they ran one after another
 * (2026-12-28). They now run a few at a time, still between the same two
 * readings of the window table. The bridge here gives each tool a run time of
 * its own, by its file's name.
 */
describe("the pictures of one frame are taken a few at a time", () => {
  type Row = { id: string; owner?: { pid: number }; bounds: { x: number; y: number; width: number; height: number }; layer: number };
  const DISPLAY = { x: 0, y: 0, width: 1280, height: 800 };
  const row = (id: string, extra: Partial<Row> = {}): Row => ({ id, owner: { pid: 900 }, bounds: { x: 0, y: 0, width: 200, height: 100 }, layer: 0, ...extra });

  function helperWithTools(rows: Row[], runs: Record<string, number>, fallback = 0.1) {
    const clock = { t: 1000 };
    const log: Array<{ what: "table" | "start" | "end"; name?: string; at: number }> = [];
    const beats: number[] = [];
    const removed: string[] = [];
    let most = 0;
    let live = 0;
    const nameOf = (args: string[]): string => args.at(-1)!.replace("/private/folder/", "").replace(".png", "");
    const task = (): Record<string, unknown> => {
      const one = { arguments: [] as string[], from: 0, over: false, told: false };
      const finish = (): void => {
        if (one.over) return;
        one.over = true;
        live -= 1;
        log.push({ what: "end", name: nameOf(one.arguments), at: clock.t });
      };
      return {
        set arguments(args: string[]) {
          one.arguments = args;
        },
        get launch() {
          one.from = clock.t;
          live += 1;
          most = Math.max(most, live);
          log.push({ what: "start", name: nameOf(one.arguments), at: clock.t });
          return undefined;
        },
        get isRunning() {
          const yes = !one.told && clock.t < one.from + (runs[nameOf(one.arguments)] ?? fallback);
          if (!yes) finish();
          return yes;
        },
        get terminate() {
          one.told = true;
          return undefined;
        },
        get terminationStatus() {
          return 0;
        },
      };
    };
    const inert: unknown = new Proxy(function () {}, {
      get: (_target, key) => (key === Symbol.toPrimitive ? () => 0 : key === "isNil" ? () => true : inert),
      apply: () => inert,
      construct: () => inert as object,
    });
    const calls: Record<string, unknown> = {
      NSTask: {
        get alloc() {
          return { init: task() };
        },
      },
      NSData: { dataWithContentsOfFile: (file: string) => ({ isNil: () => false, length: 1, base64EncodedStringWithOptions: () => ({ js: `picture of ${nameOf([file])}` }) }) },
      NSFileManager: { defaultManager: { removeItemAtPathError: (file: string) => void removed.push(file) } },
      CGPreflightScreenCaptureAccess: () => true,
    };
    const bridge = new Proxy(function () {}, { get: (_target, key) => calls[key as string] ?? inert, apply: (_target, _this, args: unknown[]) => (args.length === 0 ? inert : args[0]) });
    const objc = { import() {}, bindFunction() {}, registerSubclass() {}, deepUnwrap: () => [], unwrap: () => undefined, castRefToObject: () => inert };
    const make = new Function(
      "$",
      "ObjC",
      "Ref",
      `${MACOS_HELPER}\nreturn { capture: capture, look: look, set: function (o) { say = o.say; now = o.now; sleepMs = o.sleepMs; displays = o.displays; table = o.table; privateFolder = o.privateFolder; } };`,
    ) as (bridge: unknown, objc: unknown, ref: () => unknown[]) => HelperFns & { look: HelperFns["capture"] };
    const helper = make(bridge, objc, () => []);
    helper.set({
      say: (line: Record<string, unknown>) => void (line["beat"] !== undefined && beats.push(clock.t)),
      now: () => clock.t,
      sleepMs: (ms: number) => void (clock.t += ms / 1000),
      displays: () => [{ id: "primary", cg: 1, index: 1, name: "Main display", bounds: DISPLAY, scaleFactor: 2 }],
      table: () => {
        log.push({ what: "table", at: clock.t });
        return rows;
      },
      privateFolder: () => "/private/folder",
    });
    return { helper, log, beats, removed, clock, most: () => most };
  }

  const shown = Array.from({ length: 9 }, (_, i) => row(String(i + 1)));
  const ids = shown.map((one) => one.id);

  it("runs at most four at once, every one between the two readings of the table, in far less time than one after another", () => {
    const { helper, log, removed, clock, most } = helperWithTools(shown, {});
    const began = clock.t;
    const shot = helper.capture({ monitor: "primary", revealed: ids });
    expect(most()).toBe(4);
    expect(log[0]!.what).toBe("table");
    expect(log.at(-1)!.what).toBe("table");
    expect(log.filter((one) => one.what === "table")).toHaveLength(2);
    expect(log.filter((one) => one.what === "end")).toHaveLength(10);
    // Ten of 0.1 s: three rounds of four, not ten.
    expect(clock.t - began).toBeLessThan(0.35);
    for (const name of ["display", ...ids.map((id) => `window-${id}`)]) expect(removed).toContain(`/private/folder/${name}.png`);
    expect(shot["ok"]).toBe(true);
  });

  it("gives each window its own picture, whichever ends first, and the display its own", () => {
    const { helper } = helperWithTools(shown, { display: 0.9, "window-1": 0.7, "window-2": 0.05, "window-5": 0.4 });
    expect(helper.capture({ monitor: "primary", revealed: ids })).toMatchObject({ png: "picture of display", overlays: Object.fromEntries(ids.map((id) => [id, `picture of window-${id}`])) });
  });

  it("takes the windows named and an overlay over the display, and no other", () => {
    // Here the window server gives the helper no picture itself, so each window named is asked of the tool, after the rest.
    const rows = [row("1"), row("2"), row("dock", { bounds: DISPLAY, layer: 20 }), row("small", { layer: 25 }), { ...row("nobody", { bounds: DISPLAY, layer: 30 }), owner: undefined } as unknown as Row];
    const { helper, log } = helperWithTools(rows, {});
    expect(Object.keys(helper.capture({ monitor: "primary", revealed: ["2", "nobody"] })["overlays"] as object).sort()).toEqual(["2", "dock"]);
    expect(log.filter((one) => one.what === "start").map((one) => one.name)).toEqual(["display", "window-dock", "window-2"]);
  });

  it("leaves out the window whose tool hangs, keeps the others, and says it is alive throughout", () => {
    const { helper, beats, clock } = helperWithTools(shown, { "window-3": Infinity });
    const began = clock.t;
    const shot = helper.capture({ monitor: "primary", revealed: ids });
    expect(shot).toMatchObject({ ok: true, png: "picture of display" });
    expect(Object.keys(shot["overlays"] as object).sort()).toEqual(ids.filter((id) => id !== "3"));
    expect(clock.t - began).toBeGreaterThanOrEqual(10);
    expect(clock.t - began).toBeLessThan(10.5);
    const marks = [began, ...beats, clock.t];
    expect(Math.max(...marks.slice(1).map((t, i) => t - marks[i]!))).toBeLessThanOrEqual(0.3);
  });

  it("looks at the display alone: one picture, and no reading of the window table", () => {
    const { helper, log, removed } = helperWithTools([row("dock", { bounds: DISPLAY, layer: 20 })], {});
    expect(helper.look({ monitor: "primary" })).toEqual({ ok: true, png: "picture of display", scaleFactor: 2, bounds: DISPLAY });
    expect(log.map((one) => one.what)).toEqual(["start", "end"]);
    expect(removed).toContain("/private/folder/display.png");
  });
});
