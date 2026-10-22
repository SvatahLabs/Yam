/**
 * A person's hand on X11 (CC-16; CA-D04), without an X server.
 *
 * The helper's own section for it — from "a person's hand" to its end — runs
 * here in python3 under a stand-in for libX11 and libXi: what it hears as a
 * person's, how often it tells its owner, the grace period, the devices it
 * judges by, and the test-only stand-in that exists only with
 * YAM_TEST_PHYSICAL=1. Then the driver, against a fake helper, passes on what
 * the helper says. What a batch does when a person's hand comes is the live
 * suite's (test/x11/physical.test.ts): it needs the helper's whole program.
 */
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import type { PhysicalInput } from "../src/driver.js";
import { findPython, X11Driver } from "../src/drivers/x11.js";
import { X11_HELPER } from "../src/drivers/x11-helper.js";
import { helperProgram, WRAP_OVER } from "../src/drivers/x11-program.js";
import { inflateSync } from "node:zlib";

const START = "# ── a person's hand (CC-16; CA-D04)";
const END = "# ── end of a person's hand";

/** The helper's section for a person's hand, as it is in the program. */
function section(): string {
  const from = X11_HELPER.indexOf(START);
  const to = X11_HELPER.indexOf(END);
  if (from < 0 || to < from) throw new Error("the helper has no section for a person's hand");
  return X11_HELPER.slice(from, to);
}

/** What the section needs from the rest of the helper: ctypes names, `say` noted, libX11 a stand-in, libXi absent. */
const PRELUDE = String.raw`
import ctypes, json, os, sys, time
c_ulong, c_int, c_uint, c_char_p, c_void_p, POINTER, byref = ctypes.c_ulong, ctypes.c_int, ctypes.c_uint, ctypes.c_char_p, ctypes.c_void_p, ctypes.POINTER, ctypes.byref
Window = c_ulong
SAID = []
def say(obj):
    SAID.append(obj)
class StandIn(object):
    def __getattr__(self, name):
        one = StandIn()
        object.__setattr__(self, name, one)
        return one
    def __call__(self, *args):
        return 0
def proto(f, res, *args):
    return f
x11 = StandIn()
xi = None
dpy = None
root = 0
ERRORS = []
class XIEventMask(ctypes.Structure):
    _fields_ = [("deviceid", c_int), ("mask_len", c_int), ("mask", POINTER(ctypes.c_ubyte))]
`;

const python = findPython();
const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

/** Runs the section, then the scenario, which prints one JSON line; the helper's environment is only `env`. */
function scenario(body: string, env: Record<string, string> = {}): Record<string, unknown> {
  const run = spawnSync(python!, ["-I", "-c", `${PRELUDE}\n${section()}\n${body}`], { encoding: "utf8", env: { PATH: "/usr/bin:/bin", ...env } });
  if (run.status !== 0) throw new Error(run.stderr);
  return JSON.parse(run.stdout.trim().split("\n").at(-1)!) as Record<string, unknown>;
}

describe.skipIf(python === undefined)("the X11 helper's section for a person's hand", () => {
  it("names buttons 4 to 7 a scroll, the others a button, and says only the kind", () => {
    const got = scenario(String.raw`
print(json.dumps({"kinds": [physical_kind(15, d) for d in (1, 2, 3, 4, 5, 6, 7, 8, 9)], "key": physical_kind(13, 38), "motion": physical_kind(17, 0), "release": physical_kind(14, 38)}))`);
    expect(got).toEqual({ kinds: ["button", "button", "button", "scroll", "scroll", "scroll", "scroll", "button", "button"], key: "key", motion: "motion", release: null });
  });

  it("ignores raw events from an XTEST device or a master, and hears every other source as a person's", () => {
    const got = scenario(String.raw`
PHYSICAL["xtest"], PHYSICAL["masters"] = {4, 5}, {2, 3}
kinds = [on_raw(13, 4, 38, 100.0), on_raw(17, 5, 0, 101.0), on_raw(15, 2, 1, 102.0)]
quiet = (PHYSICAL["last"], PHYSICAL["seen"], len(SAID))
kinds.append(on_raw(15, 9, 5, 103.0))
print(json.dumps({"kinds": kinds, "quiet": quiet, "last": PHYSICAL["last"], "said": SAID}))`);
    expect(got).toEqual({ kinds: [null, null, null, "scroll"], quiet: [0, false, 0], last: 103, said: [{ event: "physical", kind: "scroll", at: 103000 }] });
  });

  it("tells its owner at most every 100 ms, while every event starts the grace period again", () => {
    const got = scenario(String.raw`
for at in (1000.0, 1000.03, 1000.06, 1000.09, 1000.15, 1000.2, 1000.3):
    on_raw(17, 9, 0, at)
print(json.dumps({"said": [one["at"] for one in SAID], "last": PHYSICAL["last"]}))`);
    expect(got).toEqual({ said: [1000000, 1000150, 1000300], last: 1000.3 });
  });

  it("is busy for 3 s after a person's last event, and from one during a batch however long ago its clock says", () => {
    const got = scenario(String.raw`
before = person_busy(50.0)
on_physical("key", 100.0)
PHYSICAL["seen"] = False  # a batch begins
during = [person_busy(at) for at in (100.5, 102.99, 103.01, 110.0)]
PHYSICAL["seen"] = True
print(json.dumps({"before": before, "during": during, "seen": person_busy(500.0), "reason": PERSON_REASON}))`);
    expect(got["before"]).toBe(false);
    expect(got["during"]).toEqual([true, true, false, false]);
    expect(got["seen"]).toBe(true);
    expect(got["reason"]).toBe("Someone is using this computer's keyboard or mouse, so Yam stopped. Nothing more was sent; try again when they have stopped for 3 seconds.");
  });

  it("has no stand-in for a person's hand unless YAM_TEST_PHYSICAL=1 is in its own environment", () => {
    const ask = String.raw`
answer = test_hook({"op": "physicalForTest", "id": 7, "kind": "button"})
print(json.dumps({"answer": answer, "last": PHYSICAL["last"], "said": SAID}))`;
    for (const env of [{}, { YAM_TEST_PHYSICAL: "0" }, { YAM_TEST_PHYSICAL: "true" }] as Array<Record<string, string>>) {
      expect(scenario(ask, env)).toEqual({ answer: null, last: 0, said: [] });
    }
    const allowed = scenario(ask, { YAM_TEST_PHYSICAL: "1" });
    expect(allowed["answer"]).toEqual({ id: 7, ok: true });
    expect(allowed["last"]).toBeGreaterThan(0);
    expect(allowed["said"]).toEqual([expect.objectContaining({ event: "physical", kind: "button" })]);
    // Only that op, and only a kind.
    expect(scenario(String.raw`print(json.dumps({"other": test_hook({"op": "run"}), "bad": test_hook({"op": "physicalForTest", "kind": "a"})}))`, { YAM_TEST_PHYSICAL: "1" })).toEqual({
      other: null,
      bad: expect.objectContaining({ ok: false, error: "invalid" }),
    });
  });

  it("answers the stand-in unknown when it is queued: the helper's own operations do not name it", () => {
    const answer = X11_HELPER.slice(X11_HELPER.indexOf("def answer(request):"), X11_HELPER.indexOf("say(hello())"));
    expect(answer).toContain('op == "watchPhysical"');
    expect(answer).not.toContain("physicalForTest");
  });

  it("judges by the server's devices: Xvfb's own are fed by nothing, a desktop's are a person's", () => {
    const got = scenario(String.raw`
xvfb = [(2, "Virtual core pointer", 1), (3, "Virtual core keyboard", 2), (4, "Virtual core XTEST pointer", 3), (5, "Virtual core XTEST keyboard", 4), (6, "Xvfb mouse", 3), (7, "Xvfb keyboard", 4)]
desk = [(2, "Virtual core pointer", 1), (3, "Virtual core keyboard", 2), (4, "Virtual core XTEST pointer", 3), (5, "Virtual core XTEST keyboard", 4), (9, "Logitech USB Optical Mouse", 3), (10, "AT Translated Set 2 keyboard", 4)]
bare = [(2, "Virtual core pointer", 1), (3, "Virtual core keyboard", 2), (4, "Virtual core XTEST pointer", 3), (5, "Virtual core XTEST keyboard", 4)]
out = {}
for name, devices in (("xvfb", xvfb), ("desk", desk), ("bare", bare)):
    watching, reason, xtest, masters = devices_verdict(devices)
    out[name] = {"watching": watching, "reason": reason, "xtest": sorted(xtest), "masters": sorted(masters)}
print(json.dumps(out))`);
    expect(got["xvfb"]).toEqual({ watching: false, reason: "This X server (Xvfb) has no keyboard or pointer of its own, so a person's hand is not detectable here.", xtest: [4, 5], masters: [2, 3] });
    expect(got["desk"]).toEqual({ watching: true, reason: null, xtest: [4, 5], masters: [2, 3] });
    expect(got["bare"]).toEqual(expect.objectContaining({ watching: false, reason: "This X server has no keyboard or pointer of its own, so a person's hand on the keyboard or mouse is not detectable here." }));
  });

  it("is not watching, and says why, without libXi", () => {
    expect(scenario(`print(json.dumps(watch_physical()))`)).toEqual({ ok: true, watching: false, reason: "The XInput client library (libXi.so.6) is not installed, so a person's hand on the keyboard or mouse is not detectable here." });
  });

  it("stops a batch at a person's hand, refused CONTROL_BUSY, in the helper's own checkpoint and batch", () => {
    const checkpoint = X11_HELPER.slice(X11_HELPER.indexOf("def checkpoint():"), X11_HELPER.indexOf("def pause(ms):"));
    expect(checkpoint).toMatch(/if person_busy\(\):\n\s+raise Abandon\("CONTROL_BUSY", PERSON_REASON\)/);
    const batch = X11_HELPER.slice(X11_HELPER.indexOf("def run_batch(request):"), X11_HELPER.indexOf("def capture(request):"));
    expect(batch).toContain('PHYSICAL["seen"] = False');
    expect(batch).toContain('"refused" if gone.code in ("ACCESS_STOPPED", "CONTROL_BUSY")');
    const pump = X11_HELPER.slice(X11_HELPER.indexOf("def chord_pressed():"), X11_HELPER.indexOf("def on_chord():"));
    expect(pump).toContain("on_generic(event)");
  });
});

/** A fake helper: answers hello with what its environment says, watchPhysical as told, and says two physical events. */
const FAKE = String.raw`
const mode = process.argv[4];
const say = (line) => process.stdout.write(JSON.stringify(line) + "\n");
say({ hello: true, ok: true, pid: process.pid, testPhysical: process.env.YAM_TEST_PHYSICAL ?? null });
let buffer = "";
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  for (let at = buffer.indexOf("\n"); at >= 0; at = buffer.indexOf("\n")) {
    const line = buffer.slice(0, at);
    buffer = buffer.slice(at + 1);
    if (line.trim() === "") continue;
    const request = JSON.parse(line);
    if (request.op === "watchPhysical") {
      if (mode === "xvfb") say({ id: request.id, ok: true, watching: false, reason: "This X server (Xvfb) has no keyboard or pointer of its own, so a person's hand is not detectable here." });
      else {
        say({ id: request.id, ok: true, watching: true });
        say({ event: "physical", kind: "scroll", at: 1234 });
        say({ event: "physical", kind: "Escape", at: 1235 });
        say({ event: "physical", kind: "key", at: 1300 });
      }
    } else if (request.op === "run") {
      say({ id: request.id, ok: true, outcomes: [{ index: 0, type: "type", status: "refused", code: "CONTROL_BUSY", reason: "Someone is using this computer's keyboard or mouse." }, { index: 1, type: "click", status: "not-run" }], released: { keys: [], buttons: [] }, held: [] });
    } else say({ id: request.id, ok: true });
  }
});
process.stdin.on("end", () => process.exit(0));
`;

function fakePython(): string {
  const dir = mkdtempSync(join(tmpdir(), "yam-x11-physical-"));
  dirs.push(dir);
  const file = join(dir, "python3");
  writeFileSync(file, `#!${process.execPath}\n${FAKE}`);
  chmodSync(file, 0o755);
  return file;
}

describe.skipIf(process.platform === "win32")("the X11 driver passes on a person's hand", () => {
  it("answers watching, tells the listener each kind and when, and nothing that is not a kind", async () => {
    const driver = new X11Driver({ display: ":99", python: [fakePython()], script: "desk" });
    const heard: PhysicalInput[] = [];
    try {
      expect(await driver.watchPhysical((input) => void heard.push(input))).toEqual({ watching: true });
      await new Promise((done) => setTimeout(done, 100));
      expect(heard).toEqual([
        { kind: "scroll", at: 1234 },
        { kind: "key", at: 1300 },
      ]);
    } finally {
      await driver.close?.();
    }
  });

  it("answers not watching with the helper's reason", async () => {
    const driver = new X11Driver({ display: ":99", python: [fakePython()], script: "xvfb" });
    try {
      expect(await driver.watchPhysical(() => undefined)).toEqual({ watching: false, reason: "This X server (Xvfb) has no keyboard or pointer of its own, so a person's hand is not detectable here." });
    } finally {
      await driver.close?.();
    }
  });

  it("passes the helper's CONTROL_BUSY refusal on as it is", async () => {
    const driver = new X11Driver({ display: ":99", python: [fakePython()], script: "desk" });
    try {
      const outcomes = await driver.run({ events: [{ type: "type", text: "hello" }, { type: "click", at: { x: 1, y: 1 } }], guard: { view: { all: true }, pointer: { all: true }, keyboard: { all: true }, excluded: {} } } as never);
      expect(outcomes[0]).toEqual(expect.objectContaining({ status: "refused", code: "CONTROL_BUSY" }));
      expect(outcomes[1]).toEqual(expect.objectContaining({ status: "not-run" }));
    } finally {
      await driver.close?.();
    }
  });

  it("gives the helper YAM_TEST_PHYSICAL only when a test asks for the stand-in", async () => {
    for (const [testPhysical, said] of [
      [undefined, null],
      [false, null],
      [true, "1"],
    ] as const) {
      const driver = new X11Driver({ display: ":99", python: [fakePython()], script: "desk", ...(testPhysical === undefined ? {} : { testPhysical }) });
      try {
        expect(((await driver.start()) as unknown as Record<string, unknown>)["testPhysical"]).toBe(said);
      } finally {
        await driver.close?.();
      }
    }
  });
});

/*
 * Linux limits one argument to 128 KiB (MAX_ARG_STRLEN): the helper's
 * program, about 148 KB, failed to start with E2BIG. It goes as a bootstrap
 * that inflates it.
 */
describe("the X11 helper's program as one argument", () => {
  const unpacked = (program: string): string => inflateSync(Buffer.from(/b64decode\("([^"]+)"\)/.exec(program)![1]!, "base64")).toString("utf8");

  it("is well under Linux's 128 KiB for one argument, and inflates to exactly the program", () => {
    const program = helperProgram(X11_HELPER);
    expect(Buffer.byteLength(program)).toBeLessThan(100_000);
    expect(unpacked(program)).toBe(X11_HELPER);
    expect(helperProgram(X11_HELPER)).toBe(program);
  });

  it("leaves a short script, a fake helper's mode, as it is", () => {
    expect(helperProgram("answer")).toBe("answer");
    expect(unpacked(helperProgram("x".repeat(WRAP_OVER + 1)))).toBe("x".repeat(WRAP_OVER + 1));
  });

  it.skipIf(python === undefined)("runs in python3 -I with its configuration as sys.argv[1]", () => {
    const script = `import sys\nprint(sys.argv[1])\n#${"pad ".repeat(WRAP_OVER)}`;
    const program = helperProgram(script);
    expect(program).not.toBe(script);
    const run = spawnSync(python!, ["-I", "-c", program, "hello"], { encoding: "utf8", env: { PATH: "/usr/bin:/bin" } });
    expect(run.stdout.trim()).toBe("hello");
  });
});
