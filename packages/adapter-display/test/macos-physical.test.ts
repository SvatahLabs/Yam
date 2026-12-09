/**
 * A person's hand wins on macOS (CC-16; CA-D04), on any host.
 *
 * The helper's program runs here under a stand-in for the bridge: AppKit's
 * monitor, the event's stamp, the clock and the preflight are the test's, so
 * nothing reaches the Mac it runs on — no monitor, no tap, no event, no
 * permission asked. The driver's half runs against a fake `osascript` that
 * speaks the helper's protocol. What only a real monitor can show runs in a
 * macOS guest (`test/macos/physical.test.ts`).
 */
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { PhysicalInput } from "../src/driver.js";
import { MACOS_HELPER } from "../src/drivers/macos-helper.js";
import { MacDriver } from "../src/drivers/macos.js";

type Said = Record<string, unknown>;
type NsEvent = { type: number; CGEvent: Record<number, number> };
interface Clock {
  t: number;
  onPump?: () => void;
  responsible?: { pid: number; executable?: string; name?: string } | null;
}
interface Helper {
  answer(request: Record<string, unknown>): void;
  heard(line: string): void;
  heldWhy(): string | null;
  sensed(event: NsEvent): void;
  physical: { last: number | null };
  hold: { idle: number | null; since: number | null };
  input: { queue: Array<Record<string, unknown>> };
  lastRequest: number[];
  press(keys: number[], buttons: number[]): void;
  pressed(): { keys: number[]; buttons: number[] };
}

const STAMP = 0x59414d;
const T0 = 1_000_000;

function helperUnderStandIn(custom: Record<string, unknown> = {}): { helper: Helper; said: Said[]; clock: Clock } {
  const inert: unknown = new Proxy(function () {}, {
    get: (_target, key) => (key === Symbol.toPrimitive ? () => 0 : key === "isNil" ? () => true : inert),
    apply: () => inert,
    construct: () => inert as object,
  });
  const bridge = new Proxy({}, { get: (_target, key) => (typeof key === "string" && key in custom ? custom[key] : inert) });
  const objc = { import() {}, bindFunction() {}, registerSubclass() {}, deepUnwrap: () => [], unwrap: () => undefined, castRefToObject: () => inert };
  const said: Said[] = [];
  const clock: Clock = { t: T0 };
  const make = new Function(
    "$",
    "ObjC",
    "Ref",
    "__said",
    "__clock",
    `${MACOS_HELPER}
say = function (o) { __said.push(o); };
now = function () { return __clock.t; };
sleepMs = function (ms) { if (ms > 0) __clock.t += ms / 1000; };
pump = function () { if (__clock.onPump) __clock.onPump(); };
responsible = function () { return __clock.responsible || null; };
return {
  answer: answer, heard: heard, heldWhy: heldWhy, sensed: sensed, physical: PHYSICAL, hold: HOLD, input: INPUT, lastRequest: LAST_REQUEST,
  press: function (keys, buttons) { PRESSED_KEYS = keys; PRESSED_BUTTONS = buttons; },
  pressed: function () { return { keys: PRESSED_KEYS, buttons: PRESSED_BUTTONS }; }
};`,
  ) as (bridge: unknown, objc: unknown, ref: () => unknown[], said: Said[], clock: Clock) => Helper;
  return { helper: make(bridge, objc, () => [], said, clock), said, clock };
}

/** The stand-in with a monitor that may be added: what the helper asked AppKit for, and the handler it gave. */
function watched(preflight = true): { helper: Helper; said: Said[]; clock: Clock; monitor: { mask?: number; handler?: (event: NsEvent) => void; added: number } } {
  const monitor: { mask?: number; handler?: (event: NsEvent) => void; added: number } = { added: 0 };
  const stand = helperUnderStandIn({
    CGPreflightListenEventAccess: () => preflight,
    CGRequestListenEventAccess: () => {
      throw new Error("asked for Input Monitoring");
    },
    CGEventGetIntegerValueField: (cg: Record<number, number>, field: number) => cg[field] ?? 0,
    AXIsProcessTrusted: () => true,
    NSEvent: {
      addGlobalMonitorForEventsMatchingMaskHandler: (mask: number, handler: (event: NsEvent) => void) => {
        monitor.added += 1;
        monitor.mask = mask;
        monitor.handler = handler;
        return { isNil: () => false };
      },
    },
  });
  return { ...stand, monitor };
}

const person = (type: number): NsEvent => ({ type, CGEvent: { 42: 0 } });
const yams = (type: number): NsEvent => ({ type, CGEvent: { 42: STAMP } });
const physicalSaid = (said: Said[]): Said[] => said.filter((one) => one["event"] === "physical");
const answered = (said: Said[], id: number): Said => said.find((one) => one["id"] === id)!;
const REASON = "Someone is using this computer's keyboard or mouse, so Yam stopped. Nothing more was sent; try again when they have stopped for 3 seconds.";

describe("the macOS helper tells a person's hand from Yam's (CA-D04)", () => {
  it("watches with a monitor once Input Monitoring is there, asking for each kind it reports", () => {
    const { helper, said, monitor } = watched();
    helper.answer({ op: "watchPhysical", id: 1 });
    expect(answered(said, 1)).toEqual({ id: 1, ok: true, watching: true });
    expect(monitor.added).toBe(1);
    for (const type of [1, 3, 5, 6, 7, 10, 12, 22, 25, 27]) expect(Math.floor(monitor.mask! / 2 ** type) % 2).toBe(1);
    // A key going up is not asked for: a person's hand is seen when it goes down.
    expect(Math.floor(monitor.mask! / 2 ** 11) % 2).toBe(0);
  });

  it("answers not-watching, naming the program, when the preflight says no — and asks macOS for nothing", () => {
    const { helper, said, clock, monitor } = watched(false);
    clock.responsible = { pid: 1, executable: "/Applications/Yam.app/Contents/MacOS/Yam", name: "Yam" };
    helper.answer({ op: "watchPhysical", id: 1 });
    expect(answered(said, 1)).toEqual({
      id: 1,
      ok: true,
      watching: false,
      reason: "Yam does not have Input Monitoring. Turn on Yam in System Settings → Privacy & Security → Input Monitoring.",
    });
    expect(monitor.added).toBe(0);
  });

  /*
   * W4-137: a program nested in another application's folder was named by
   * the first ".app" in its path ("Xcode" for Xcode's Simulator), while the
   * driver's holder path and the accessibility adapter named Simulator. It is
   * named from the folder its executable runs from, as the driver names it.
   */
  it("names a program nested in another application's folder by its own folder (W4-137)", () => {
    const { helper, said, clock } = watched(false);
    clock.responsible = { pid: 1, executable: "/Applications/Xcode.app/Contents/Developer/Applications/Simulator.app/Contents/MacOS/Simulator", name: "Simulator" };
    helper.answer({ op: "watchPhysical", id: 1 });
    expect(answered(said, 1)).toEqual({
      id: 1,
      ok: true,
      watching: false,
      reason: "Simulator does not have Input Monitoring. Turn on Simulator in System Settings → Privacy & Security → Input Monitoring.",
    });
  });

  /*
   * W4-136: with no holder named (no responsibility call, or a process macOS
   * gives neither a path nor a name for), the helper said "a program macOS did
   * not name does not have Input Monitoring. Turn on a program macOS did not
   * name in System Settings", which cannot be followed, and "macOS did not let
   * a program macOS did not name watch". It says the program running Yam, and
   * which programs to turn on; a name macOS gives is said as it is.
   */
  it("says what to turn on when macOS names no holder, and a holder's name as macOS gives it (W4-136)", () => {
    for (const responsible of [null, { pid: 4242 }]) {
      const { helper, said, clock } = watched(false);
      clock.responsible = responsible;
      helper.answer({ op: "watchPhysical", id: 1 });
      expect(answered(said, 1)).toEqual({
        id: 1,
        ok: true,
        watching: false,
        reason: "The program running Yam does not have Input Monitoring. Turn on Yam, or the terminal or app you started it from, in System Settings → Privacy & Security → Input Monitoring.",
      });
    }
    const refused = (responsible: Clock["responsible"]): string => {
      const { helper, said, clock } = helperUnderStandIn({ CGPreflightListenEventAccess: () => true, NSEvent: { addGlobalMonitorForEventsMatchingMaskHandler: () => ({ isNil: () => true }) } });
      clock.responsible = responsible;
      helper.answer({ op: "watchPhysical", id: 1 });
      return String(answered(said, 1)["reason"]);
    };
    expect(refused(null)).toBe("macOS did not let the program running Yam watch the keyboard and mouse.");
    expect(refused({ pid: 1, executable: "/Applications/The Unarchiver.app/Contents/MacOS/The Unarchiver", name: "The Unarchiver" })).toBe("macOS did not let The Unarchiver watch the keyboard and mouse.");
  });

  it("counts an event without Yam's stamp as a person's, and one with it as Yam's", () => {
    const { helper, said, monitor } = watched();
    helper.answer({ op: "watchPhysical", id: 1 });
    monitor.handler!(yams(5));
    expect(helper.physical.last).toBeNull();
    expect(physicalSaid(said)).toEqual([]);
    monitor.handler!(person(5));
    expect(helper.physical.last).toBe(T0);
    expect(physicalSaid(said)).toEqual([{ event: "physical", kind: "motion", at: T0 * 1000 }]);
  });

  it("says each kind, never the key, and at most every 100 ms", () => {
    const { helper, said, clock, monitor } = watched();
    helper.answer({ op: "watchPhysical", id: 1 });
    const kinds: Array<[number, string]> = [[10, "key"], [12, "key"], [1, "button"], [3, "button"], [25, "button"], [5, "motion"], [6, "motion"], [7, "motion"], [27, "motion"], [22, "scroll"]];
    for (const [type] of kinds) {
      monitor.handler!(person(type));
      clock.t += 0.2;
    }
    expect(physicalSaid(said).map((one) => one["kind"])).toEqual(kinds.map(([, kind]) => kind));
    expect(physicalSaid(said).every((one) => Object.keys(one).sort().join() === "at,event,kind")).toBe(true);
    said.length = 0;
    monitor.handler!(person(10)); // said
    clock.t += 0.05;
    monitor.handler!(person(10)); // within 100 ms: kept as the last, not said
    expect(helper.physical.last).toBe(clock.t);
    clock.t += 0.06;
    monitor.handler!(person(10)); // 110 ms after the last said
    expect(physicalSaid(said)).toHaveLength(2);
    monitor.handler!(person(11)); // a key going up: not one the monitor asked for
    expect(physicalSaid(said)).toHaveLength(2);
  });
});

describe("the macOS helper's batch gives way to a person (CC-16)", () => {
  const waits = [{ type: "wait", durationMs: 50 }, { type: "wait", durationMs: 50 }, { type: "wait", durationMs: 50 }];

  it("refuses a batch within 3 s of a person's last event before anything is sent, and runs one after", () => {
    const { helper, said, clock, monitor } = watched();
    helper.answer({ op: "watchPhysical", id: 1 });
    monitor.handler!(person(10));
    clock.t += 2.9;
    helper.answer({ op: "run", id: 2, events: waits.slice(0, 2), guard: {} });
    expect(answered(said, 2)["outcomes"]).toEqual([
      { index: 0, type: "wait", status: "refused", code: "CONTROL_BUSY", reason: REASON },
      { index: 1, type: "wait", status: "not-run" },
    ]);
    clock.t += 0.2;
    helper.answer({ op: "run", id: 3, events: waits.slice(0, 2), guard: {} });
    expect((answered(said, 3)["outcomes"] as Said[]).map((one) => one["status"])).toEqual(["succeeded", "succeeded"]);
  });

  it("stops a running batch at the next check after a person's event, letting go of what it pressed", () => {
    const { helper, said, clock, monitor } = watched();
    helper.answer({ op: "watchPhysical", id: 1 });
    helper.press([56], []); // Shift, down from the batch
    let fired = false;
    clock.onPump = () => {
      if (!fired && said.some((one) => one["e"] === 1)) {
        fired = true;
        monitor.handler!(person(1));
      }
    };
    helper.answer({ op: "run", id: 2, events: waits, guard: {} });
    const answer = answered(said, 2);
    expect(answer["outcomes"]).toEqual([
      { index: 0, type: "wait", status: "succeeded" },
      { index: 1, type: "wait", status: "refused", code: "CONTROL_BUSY", reason: REASON },
      { index: 2, type: "wait", status: "not-run" },
    ]);
    expect(answer["released"]).toEqual({ keys: ["56"], buttons: [] });
    expect(helper.pressed()).toEqual({ keys: [], buttons: [] });
  });

  it("does not stop for Yam's own events, stamped", () => {
    const { helper, said, clock, monitor } = watched();
    helper.answer({ op: "watchPhysical", id: 1 });
    clock.onPump = () => monitor.handler!(yams(5));
    helper.answer({ op: "run", id: 2, events: waits, guard: {} });
    expect((answered(said, 2)["outcomes"] as Said[]).map((one) => one["status"])).toEqual(["succeeded", "succeeded", "succeeded"]);
  });

  it("lets go of a button held across calls when a person's hand comes after it went down", () => {
    const { helper, clock } = watched();
    helper.press([], [1]);
    helper.hold.idle = 10;
    helper.hold.since = T0;
    helper.lastRequest[0] = T0;
    helper.physical.last = T0 - 5; // before the batch that pressed it
    clock.t = T0 + 1;
    expect(helper.heldWhy()).toBeNull();
    helper.physical.last = T0 + 0.5;
    expect(helper.heldWhy()).toBe("person");
  });
});

describe("the stand-in for a person's hand, a test's only (CA-D04)", () => {
  it("is no operation without YAM_TEST_PHYSICAL=1 in the helper's environment", () => {
    const { helper, said } = watched();
    helper.heard(JSON.stringify({ op: "physicalForTest", id: 1, kind: "key" }));
    expect(said).toEqual([]); // not answered at once: queued as any other operation
    helper.answer(helper.input.queue.shift()!);
    expect(answered(said, 1)).toMatchObject({ ok: false, error: "unknown-op" });
    expect(helper.physical.last).toBeNull();
  });

  it("with the variable, is one person's event of that kind, answered at once", () => {
    const environment = { objectForKey: (name: string) => (name === "YAM_TEST_PHYSICAL" ? { isNil: () => false, js: "1" } : { isNil: () => true }) };
    const { helper, said } = helperUnderStandIn({ NSProcessInfo: { processInfo: { environment, processIdentifier: 4242 } } });
    helper.heard(JSON.stringify({ op: "physicalForTest", id: 1, kind: "scroll" }));
    expect(said).toEqual([{ event: "physical", kind: "scroll", at: T0 * 1000 }, { id: 1, ok: true }]);
    expect(helper.physical.last).toBe(T0);
  });
});

// ── the driver's half, against a fake osascript ───────────────────────────────

const FAKE = String.raw`
const args = process.argv.slice(2);
const mode = args[args.indexOf("-e") + 1];
const say = (one) => process.stdout.write(JSON.stringify(one) + "\n");
say({ hello: true, ok: true, pid: process.pid, start: "1.000000", accessibility: true, postEvent: true, screenRecording: true, inputMonitoring: mode !== "no-im", secureInput: false, responsible: null, screen: { width: 4, height: 2, scaleFactor: 2 } });
let buffer = "";
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  for (let at = buffer.indexOf("\n"); at >= 0; at = buffer.indexOf("\n")) {
    const request = JSON.parse(buffer.slice(0, at));
    buffer = buffer.slice(at + 1);
    if (request.op === "watchPhysical" && mode === "no-im") say({ id: request.id, ok: true, watching: false, reason: "Terminal does not have Input Monitoring." });
    else if (request.op === "watchPhysical") {
      say({ id: request.id, ok: true, watching: true });
      setTimeout(() => { say({ event: "physical", kind: "button", at: 1234 }); say({ event: "physical", kind: "which-key", at: 1235 }); say({ event: "let-go", why: "person", released: { keys: [], buttons: ["1"] }, at: 1 }); }, 20);
    } else say({ id: request.id, ok: true });
  }
});
process.stdin.on("end", () => process.exit(0));
`;

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
function fakeOsascript(): string {
  const dir = mkdtempSync(join(tmpdir(), "yam-macos-physical-"));
  dirs.push(dir);
  const path = join(dir, "osascript");
  writeFileSync(path, `#!${process.execPath}\n${FAKE}`);
  chmodSync(path, 0o755);
  return path;
}

// The stand-in osascript is a script run by its #! line, which Windows does not run.
describe.skipIf(process.platform === "win32")("MacDriver.watchPhysical (CA-D04)", () => {
  it("answers the helper's watching, hears each physical event of a known kind, and keeps none of them", async () => {
    const driver = new MacDriver({ osascript: fakeOsascript(), script: "watch" });
    try {
      const heard: PhysicalInput[] = [];
      expect(await driver.watchPhysical((input) => heard.push(input))).toEqual({ watching: true });
      for (const until = Date.now() + 2000; heard.length === 0 && Date.now() < until; ) await new Promise((settled) => setTimeout(settled, 10));
      await new Promise((settled) => setTimeout(settled, 50));
      expect(heard).toEqual([{ kind: "button", at: 1234 }]);
      expect(driver.events.filter((one) => one["event"] === "physical")).toEqual([]);
      expect(driver.events.some((one) => one["event"] === "let-go" && one["why"] === "person")).toBe(true);
    } finally {
      await driver.close();
    }
  });

  it("answers not-watching with the helper's reason", async () => {
    const driver = new MacDriver({ osascript: fakeOsascript(), script: "no-im" });
    try {
      expect(await driver.watchPhysical(() => undefined)).toEqual({ watching: false, reason: "Terminal does not have Input Monitoring." });
    } finally {
      await driver.close();
    }
  });
});
