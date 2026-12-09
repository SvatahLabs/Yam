/**
 * A key the computer keeps for itself goes to the computer (YB-29; the owner's
 * UAT 2 re-run, 2026-11-11, audit seq 457).
 *
 * The agent pressed Command-Space to open Spotlight. Yam judged it
 * `input.system`, which the handover allowed, and the macOS helper posted it
 * to the process that had the keyboard (`CGEventPostToPid`, iTerm2's), as it
 * posts every key: a process never hands a key posted to it on to the
 * system, so it went into iTerm2 and Spotlight never opened (`verified:
 * false`). A chord the computer keeps for itself is now marked as such in the
 * resolved batch (`system`) and posted through the HID tap, where macOS acts
 * on it, and no window's scope judges it — it reaches none. A password
 * field's Secure Event Input still refuses it. The X11 helper (XTEST) and the
 * Windows helper (SendInput) already inject where the system acts; they
 * refused or failed such a chord by the window with the keyboard (and, on
 * X11, by the window manager's own claim on it), which they no longer do.
 *
 * The macOS helper's program runs here under a stand-in for the bridge, with
 * its posting recorded: nothing reaches the Mac it runs on. The X11 helper's
 * `press_chord` runs in python3 under stand-ins for Xlib and XTEST. Shown
 * failing on the code before: the chord went to pid 4242 and checkKeys was
 * asked; the resolved batch carried no `system`; the X11 chord was judged by
 * the window with the keyboard and refused for the window manager's claim.
 */
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { MACOS_HELPER } from "../src/drivers/macos-helper.js";
import { X11_HELPER } from "../src/drivers/x11-helper.js";
import { WINDOWS_HELPER_SOURCE } from "../src/drivers/windows-helper.js";
import { findPython } from "../src/drivers/x11.js";
import { resolveBatch } from "../src/resolve.js";
import type { DriverEvent } from "../src/driver.js";
import type { GuardSet } from "../src/scope.js";

/** One key event as the window server would get it: where it was posted, its key code, up or down, and its modifiers. */
interface Posted {
  readonly to: "hid" | number;
  readonly kc: number;
  readonly down: boolean;
  readonly flags: number;
}

interface Run {
  readonly posted: Posted[];
  /** How often the helper asked which process has the keyboard, to judge it. */
  readonly judged: number;
  readonly refused?: string;
}

/** The terminal that has the keyboard, as in the owner's run. */
const TERMINAL_PID = 4242;

function helperUnderStandIn(options: { secureInput?: boolean } = {}): (events: unknown[]) => Run {
  const inert: unknown = new Proxy(function () {}, {
    get: (_target, key) => (key === Symbol.toPrimitive ? () => 0 : key === "isNil" ? () => true : inert),
    apply: () => inert,
    construct: () => inert as object,
  });
  const posted: Posted[] = [];
  type Made = { kc: number; down: boolean; flags: number };
  const own: Record<string, (...args: never[]) => unknown> = {
    CGEventCreateKeyboardEvent: (_source: unknown, kc: number, down: boolean): Made => ({ kc, down, flags: 0 }),
    CGEventSetFlags: (event: Made, flags: number): void => {
      if (typeof event === "object" && event !== null && "kc" in event) event.flags = flags;
    },
    CGEventPostToPid: (pid: number, event: Made): void => {
      if (typeof event === "object" && event !== null && "kc" in event) posted.push({ to: pid, kc: event.kc, down: event.down, flags: event.flags });
    },
    CGEventPost: (_tap: number, event: Made): void => {
      if (typeof event === "object" && event !== null && "kc" in event) posted.push({ to: "hid", kc: event.kc, down: event.down, flags: event.flags });
    },
    IsSecureEventInputEnabled: (): boolean => options.secureInput === true,
  };
  const bridge = new Proxy({}, { get: (_target, key) => (typeof key === "string" && key in own ? own[key] : inert) });
  const objc = { import() {}, bindFunction() {}, registerSubclass() {}, deepUnwrap: () => [], unwrap: () => undefined, castRefToObject: () => inert };
  const make = new Function(
    "$",
    "ObjC",
    "Ref",
    "__pid",
    `${MACOS_HELPER}
var __judged = 0;
say = function () {};
pump = function () {};
ended = function () { return false; };
stoppedByFile = function () { return false; };
notePressed = function () {};
checkKeys = function () { __judged++; return __pid; };
return function (events) {
  __judged = 0;
  try {
    for (var i = 0; i < events.length; i++) runEvent(i, events[i], {}, 0);
    return { judged: __judged };
  } catch (e) {
    return { judged: __judged, refused: e.code };
  }
};`,
  ) as (bridge: unknown, objc: unknown, ref: () => unknown[], pid: number) => (events: unknown[]) => Omit<Run, "posted">;
  const run = make(bridge, objc, () => [], TERMINAL_PID);
  return (events) => {
    posted.length = 0;
    const answer = run(events);
    return { ...answer, posted: [...posted] };
  };
}

// macOS's virtual key codes and modifier flags, as the helper's table has them.
const COMMAND = 55;
const SPACE = 49;
const COMMAND_FLAG = 0x100008;

const EVERYTHING: GuardSet = { view: { all: true }, pointer: { all: true }, keyboard: { all: true }, excluded: {}, system: true, clipboardRead: true, clipboardWrite: true };

describe("a key the computer keeps for itself, on macOS (YB-29)", () => {
  it("posts Command-Space through the HID tap, where macOS acts on it, not to the process with the keyboard", () => {
    const run = helperUnderStandIn()([{ type: "key", chords: [["Super_L", "space"]], repeat: 1, system: [true] }]);
    expect(run.refused).toBeUndefined();
    expect(run.posted).toEqual([
      { to: "hid", kc: COMMAND, down: true, flags: COMMAND_FLAG },
      { to: "hid", kc: SPACE, down: true, flags: COMMAND_FLAG },
      { to: "hid", kc: SPACE, down: false, flags: COMMAND_FLAG },
      { to: "hid", kc: COMMAND, down: false, flags: 0 },
    ]);
    // It reaches no window, so the window with the keyboard (iTerm2's, in the owner's run) does not judge it.
    expect(run.judged).toBe(0);
  });

  it("still posts an ordinary chord to the process with the keyboard, judged by its scope", () => {
    const run = helperUnderStandIn()([{ type: "key", chords: [["Super_L", "c"]], repeat: 1 }]);
    expect(run.judged).toBe(1);
    expect(run.posted.map((one) => one.to)).toEqual([TERMINAL_PID, TERMINAL_PID, TERMINAL_PID, TERMINAL_PID]);
  });

  it("posts only the marked chord of a sequence to the system", () => {
    const run = helperUnderStandIn()([{ type: "key", chords: [["Super_L", "space"], ["Return"]], repeat: 1, system: [true, false] }]);
    expect(run.posted.map((one) => one.to)).toEqual(["hid", "hid", "hid", "hid", TERMINAL_PID, TERMINAL_PID]);
    expect(run.judged).toBe(1);
  });

  it("presses and lets go of a system chord held with keyDown through the HID tap, its release too", () => {
    const run = helperUnderStandIn()([
      { type: "keyDown", keysym: "Super_L", system: true },
      { type: "keyDown", keysym: "space", system: true },
      { type: "keyUp", keysym: "space" },
      { type: "keyUp", keysym: "Super_L" },
    ]);
    expect(run.posted.map((one) => [one.to, one.kc, one.down])).toEqual([
      ["hid", COMMAND, true],
      ["hid", SPACE, true],
      ["hid", SPACE, false],
      ["hid", COMMAND, false],
    ]);
    expect(run.judged).toBe(0);
  });

  it("refuses a system chord while a password field keeps every key (Secure Event Input), sending nothing", () => {
    const run = helperUnderStandIn({ secureInput: true })([{ type: "key", chords: [["Super_L", "space"]], repeat: 1, system: [true] }]);
    expect(run.refused).toBe("SECURE_INPUT");
    expect(run.posted).toEqual([]);
  });
});

describe("the resolved batch marks what the computer keeps for itself (YB-29)", () => {
  const resolved = (events: Parameters<typeof resolveBatch>[0]): DriverEvent[] => {
    const answer = resolveBatch(events, { monitors: [{ id: "primary", bounds: { x: 0, y: 0, width: 1280, height: 800 }, scaleFactor: 1 }], guard: EVERYTHING } as never);
    if (!("batch" in answer)) throw new Error(JSON.stringify(answer));
    return [...answer.batch.events];
  };

  it("marks cmd+space, and not cmd+c, in a sequence", () => {
    expect(resolved([{ type: "key", keys: "cmd+space cmd+c" }])).toEqual([{ type: "key", chords: [["Super_L", "space"], ["Super_L", "c"]], repeat: 1, system: [true, false] }]);
  });

  it("leaves an ordinary chord unmarked", () => {
    expect(resolved([{ type: "key", keys: "ctrl+a" }])).toEqual([{ type: "key", chords: [["Control_L", "a"]], repeat: 1 }]);
  });

  it("marks a chord made with the keys held down before it", () => {
    const events = resolved([{ type: "keyDown", key: "cmd" }, { type: "key", keys: "space" }, { type: "keyUp", key: "cmd" }, { type: "hold", keys: "ctrl+alt+t", durationMs: 10 }]);
    expect(events[1]).toEqual({ type: "key", chords: [["space"]], repeat: 1, system: [true] });
    expect(events[3]).toMatchObject({ type: "hold", system: true });
  });
});

/** One top-level definition of the X11 helper, as it is in the program: from its first line to the next top-level one. */
function definition(head: string): string {
  const from = X11_HELPER.indexOf(`\n${head}`);
  if (from < 0) throw new Error(`the helper has no ${head}`);
  const rest = X11_HELPER.slice(from + 1);
  const end = /\n(?=[A-Za-z_#@])/.exec(rest.slice(1));
  return end === null ? rest : rest.slice(0, end.index + 1);
}

/** The X11 helper's `press_chord` under stand-ins: the window manager claims every combination; the keyboard is free unless said. */
function x11Chord(system: boolean, keyboardGrabbed = false): { sent: number[]; judged: number; refused?: string } {
  const python = findPython();
  if (python === undefined) throw new Error("python3 is needed for the X11 helper's case");
  const program = String.raw`
import json
class Refused(Exception):
    def __init__(self, code, reason, **extra):
        Exception.__init__(self, reason)
        self.code, self.reason, self.extra = code, reason, extra
SENT, JUDGED = [], [0]
class Grabbed:
    def __enter__(self):
        return self
    def __exit__(self, *rest):
        return False
def checkpoint():
    pass
def press_named(chord, guard):
    return [133, 65] if chord == ["Super_L", "space"] else [64, 71]
def check_keys(guard, typed=None, at=None, carrying=None):
    JUDGED[0] += 1
    raise Refused("OUT_OF_SCOPE", "That window belongs to an application you were not allowed to use.")
def check_claimed_keys(codes, at=None, carrying=None, typed=None):
    raise Refused("HELD_BY_ANOTHER_PROGRAM", "Another program has claimed it for itself.")
def grab_held(kind):
    return ${keyboardGrabbed ? "True" : "False"}
def shell_holding():
    return None  # no shell's overview holds it (YB-35): yb35-overview-keys.test.ts has the one that does
def fake_key(kc, down):
    SENT.append(kc if down else -kc)
${definition("def check_system_keys")}
${definition("def press_chord")}
try:
    press_chord(["Super_L", "space"], {}, ${system ? "True" : "False"})
    print(json.dumps({"sent": SENT, "judged": JUDGED[0]}))
except Refused as refused:
    print(json.dumps({"sent": SENT, "judged": JUDGED[0], "refused": refused.code}))
`;
  const out = spawnSync(python, ["-c", program], { encoding: "utf8" });
  if (out.status !== 0) throw new Error(out.stderr);
  return JSON.parse(out.stdout) as { sent: number[]; judged: number; refused?: string };
}

// The X11 helper is a Linux program, run here by a python3 at a POSIX path: there is none on Windows.
describe.skipIf(process.platform === "win32")("a key the computer keeps for itself, on X11 (YB-29)", () => {
  it("sends it through XTEST for the window manager that claimed it, judged by no window", () => {
    expect(x11Chord(true)).toEqual({ sent: [133, 65, -65, -133], judged: 0 });
  });

  it("refuses it while another program holds the keyboard, which would get it in the system's place", () => {
    expect(x11Chord(true, true)).toMatchObject({ sent: [], refused: "HELD_BY_ANOTHER_PROGRAM" });
  });

  it("still judges an ordinary chord by the window with the keyboard", () => {
    expect(x11Chord(false)).toMatchObject({ sent: [], judged: 1, refused: "OUT_OF_SCOPE" });
  });
});

/** The C# with its string literals and comments blanked, as windows-helper-text.test.ts reads it. */
const CODE = WINDOWS_HELPER_SOURCE.replace(/"(?:[^"\\\n]|\\.)*"/g, '""')
  .replace(/'(?:[^'\\\n]|\\.)'/g, "' '")
  .replace(/\/\/[^\n]*/g, "");

describe("a key the computer keeps for itself, on Windows (YB-29)", () => {
  // There is no PowerShell on this Mac: the rule is read in the program, and run in the Windows guest (test/windows/live.test.ts).
  it("judges a marked chord by no window, before or after it is sent (SendInput reaches the shell)", () => {
    const keyCases = CODE.slice(CODE.indexOf("int repeat = Math.Max(1"), CODE.indexOf("default: throw new Stop"));
    expect(keyCases.length).toBeGreaterThan(0);
    // Each of key, keyDown and hold asks whether its chord is the system's, and only an ordinary one is checked and checked again.
    expect(keyCases.match(/SystemChord\(e, /g)?.length).toBe(3);
    expect(keyCases.match(/system \? null : CheckKeys\(index, type, guard\)/g)?.length).toBe(3);
    expect(keyCases.match(/if \(!system\) Recheck\(/g)?.length).toBe(3);
    expect(keyCases).not.toMatch(/var row = CheckKeys\(/);
  });
});
