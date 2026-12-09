/**
 * The X11 helper's stop, without an X server (design §8).
 *
 * The helper's own sections for it run here in python3 under a stand-in for
 * libX11, as `x11-physical.test.ts` runs a person's hand: its chord stops
 * every broker state the stop registry names, not only its own (W3B-69); a
 * stop on disk refuses an agent's batch and never the person's (W3B-84 F5);
 * its chord's registration is noted in its record for a view to read
 * (W3B-84 F6); and what a helper that died with its owner noted pressed is
 * let go of by the next one (W3A-30; W3B-84 F9). Then the driver and the
 * surface, against a fake helper and a fake driver, pass the registry and the
 * person on. What a real X server does with them is the live suite's
 * (`test/x11/stop-chord.test.ts`, `test/x11/faults.test.ts`).
 */
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { createDisplaySurface } from "../src/index.js";
import { FakeDriver, FakeScreen } from "../src/drivers/fake.js";
import { findPython, X11Driver } from "../src/drivers/x11.js";
import { X11_HELPER } from "../src/drivers/x11-helper.js";
import { stopRegistryDir } from "../src/stop-registry.js";

const python = findPython();
const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});
const scratch = (name: string): string => {
  const dir = mkdtempSync(join(tmpdir(), `yam-x11-stop-${name}-`));
  dirs.push(dir);
  return dir;
};

/** The helper's text from one marker to the next, which must both be there. */
function between(from: string, to: string): string {
  const start = X11_HELPER.indexOf(from);
  const end = X11_HELPER.indexOf(to, start);
  if (start < 0 || end < start) throw new Error(`the helper has no section from ${JSON.stringify(from)} to ${JSON.stringify(to)}`);
  return X11_HELPER.slice(start, end);
}

/**
 * What the sections need from the rest of the helper: its configuration, as
 * the helper reads it, `say` noted, libX11 and libXtst stand-ins that note
 * what is sent, and a process table and `kill` of the test's own: a pid in
 * `DEAD` is gone, every other one runs with start "S", and a signal is noted,
 * never sent.
 */
const PRELUDE = String.raw`
import ctypes, json, os, signal, stat, sys, time
c_ulong, c_int, c_uint, c_char_p, c_void_p, POINTER, byref = ctypes.c_ulong, ctypes.c_int, ctypes.c_uint, ctypes.c_char_p, ctypes.c_void_p, ctypes.POINTER, ctypes.byref
Window = c_ulong
CONFIG = json.loads(os.environ["CONFIG"])
SAID = []
def say(obj):
    SAID.append(obj)
SENT = []
class StandIn(object):
    def __init__(self, name=""):
        object.__setattr__(self, "_name", name)
    def __getattr__(self, name):
        one = StandIn(name)
        object.__setattr__(self, name, one)
        return one
    def __call__(self, *args):
        if self._name.startswith("XTestFake"):
            SENT.append([self._name] + [a for a in args[1:]])
        return 0
def proto(f, res, *args):
    return f
x11 = StandIn()
xtst = StandIn()
dpy = None
root = 0
ERRORS = []
DEAD = set(CONFIG.get("dead") or [])
SIGNALLED = []
real_kill = os.kill
def fake_kill(pid, sig):
    if pid in DEAD:
        raise ProcessLookupError(pid)
    if sig != 0:
        SIGNALLED.append(pid)
os.kill = fake_kill
def process_start(pid):
    return None if pid in DEAD else "S"
RELEASED = []
def release_all(keep=()):
    RELEASED.append(True)
    return {"keys": [], "buttons": []}
def let_go_of_drag(escape=True):
    pass
RECORD = CONFIG.get("record")
`;

/** The helper's configuration, read as the helper reads it: `STATE`, `PRINCIPALS` and `REGISTRY`. */
const CONFIGURED = between("STATE = CONFIG.get", "LINGER = ");
/** The stop: the file, the signal and the chord, as far as a person's hand. */
const STOP = between("# ── stop: the file, the signal, the chord", "# ── a person's hand (CC-16; CA-D04)");
/** What the chord does when it is pressed. */
const ON_CHORD = between("def on_chord():", "# ── standard input, read between events");
/** What a helper that died with its owner noted pressed, let go of by the next (W3A-30). */
const RELEASE_NOTED = between("def still_running(pid, start):", 'if CONFIG.get("releaseOnly") is not None');

/** Runs the sections, then the scenario, which prints one JSON line. */
function scenario(sections: readonly string[], body: string, config: Record<string, unknown>): Record<string, unknown> {
  const program = [PRELUDE, CONFIGURED, ...sections, body].join("\n");
  const run = spawnSync(python!, ["-I", "-c", program], { encoding: "utf8", env: { PATH: "/usr/bin:/bin", CONFIG: JSON.stringify(config) }, timeout: 10_000 });
  if (run.status !== 0) throw new Error(run.stderr || `python ended ${String(run.status)} ${String(run.signal)}`);
  return JSON.parse(run.stdout.trim().split("\n").at(-1)!) as Record<string, unknown>;
}

const readStop = (state: string): Record<string, unknown> | undefined => {
  const path = join(state, "access", "stop.json");
  return existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>) : undefined;
};
const helperRecord = (state: string, pid: number): void => {
  mkdirSync(join(state, "helpers"), { recursive: true });
  writeFileSync(join(state, "helpers", `${String(pid)}.json`), JSON.stringify({ pid, kind: "x11", startedAt: "2026-10-22T00:00:00Z", start: "S" }));
};
const brokerRecord = (registry: string, pid: number, stateDir: string): void => {
  mkdirSync(registry, { recursive: true });
  writeFileSync(join(registry, `${String(pid)}.json`), JSON.stringify({ pid, url: "http://127.0.0.1:1", token: "t", stateDir, startedAt: "2026-10-22T00:00:00Z" }));
};

describe.skipIf(python === undefined)("the X11 helper's stop chord stops every state the registry names (design §8; W3B-69)", () => {
  it("writes the stop into its own state and every live broker's the registry names, and signals each one's helpers, as yam stop does", () => {
    const root = scratch("chord");
    const [own, other, third, gone] = ["own", "other", "third", "gone"].map((name) => join(root, name)) as [string, string, string, string];
    const registry = join(root, "registry");
    helperRecord(own, 101);
    helperRecord(other, 202);
    helperRecord(third, 303);
    helperRecord(gone, 404);
    brokerRecord(registry, 11, own);
    brokerRecord(registry, 22, other);
    brokerRecord(registry, 33, third);
    // A broker that is gone: its state is stopped by nobody, as yam stop leaves it.
    brokerRecord(registry, 44, gone);
    // A record that is a named pipe is never opened: a stop it held would stop nothing (W2U-38).
    expect(spawnSync("mkfifo", [join(registry, "55.json")]).status).toBe(0);
    writeFileSync(join(registry, "66.json"), "not a record");
    const before = spawnSync("ls", [registry], { encoding: "utf8" }).stdout;
    const said = scenario([STOP, ON_CHORD], String.raw`
on_chord()
print(json.dumps({"said": SAID, "signalled": SIGNALLED, "released": len(RELEASED)}))
`, { state: own, registry, dead: [44, 404] });
    // Named as every view names them on Linux (W5-222; screens' stopKeysShown): the record said "Escape".
    for (const state of [own, other, third]) expect(readStop(state), state).toMatchObject({ schemaVersion: 1, global: true, by: "The stop keys (Ctrl+Alt+Shift+Esc)" });
    expect(readStop(gone)).toBeUndefined();
    expect((said["signalled"] as number[]).sort()).toEqual([101, 202, 303]);
    expect(said["released"]).toBe(1);
    expect(said["said"]).toEqual([expect.objectContaining({ event: "stop-chord", wrote: true, states: [other, third] })]);
    // The registry is read, never changed.
    expect(spawnSync("ls", [registry], { encoding: "utf8" }).stdout).toBe(before);
  });

  it("with no registry, stops its own state alone, as before", () => {
    const root = scratch("alone");
    const own = join(root, "own");
    helperRecord(own, 101);
    const said = scenario([STOP, ON_CHORD], String.raw`
on_chord()
print(json.dumps({"said": SAID, "signalled": SIGNALLED}))
`, { state: own });
    expect(readStop(own)).toMatchObject({ global: true });
    expect(said["signalled"]).toEqual([101]);
  });

  it("widens a stop of one agent in another state into a stop of everyone, keeping the agents named", () => {
    const root = scratch("widen");
    const [own, other] = [join(root, "own"), join(root, "other")];
    mkdirSync(join(other, "access"), { recursive: true });
    writeFileSync(join(other, "access", "stop.json"), JSON.stringify({ schemaVersion: 1, global: false, agents: ["agent-a"], configurations: { "agent-a": "cfg" }, by: "yam stop", at: "2026-10-22T00:00:00.000Z" }));
    brokerRecord(join(root, "registry"), 22, other);
    scenario([STOP, ON_CHORD], String.raw`
on_chord()
print(json.dumps({}))
`, { state: own, registry: join(root, "registry") });
    expect(readStop(other)).toMatchObject({ global: true, agents: ["agent-a"], configurations: { "agent-a": "cfg" } });
  });
});

describe.skipIf(python === undefined)("a stop on disk refuses agents' batches, never the person's (design §8; W3B-84 F5)", () => {
  it("a stop of everyone stops an agent's batch and not the person's; a stop of one agent stops that agent's alone", () => {
    const own = scratch("person");
    mkdirSync(join(own, "access"), { recursive: true });
    const stopped = (state: object, principals: string[]): Record<string, unknown> => {
      writeFileSync(join(own, "access", "stop.json"), JSON.stringify({ schemaVersion: 1, by: "yam stop", at: "2026-10-22T00:00:00.000Z", ...state }));
      return scenario([STOP], String.raw`
agent = stopped_by_file()
BATCH_PERSON[0] = True
person = stopped_by_file()
print(json.dumps({"agent": agent, "person": person}))
`, { state: own, principals });
    };
    expect(stopped({ global: true, agents: [] }, ["agent-a"])).toEqual({ agent: true, person: false });
    expect(stopped({ global: true, agents: [] }, [])).toEqual({ agent: true, person: false });
    expect(stopped({ global: false, agents: ["agent-a"] }, ["agent-a"])).toEqual({ agent: true, person: false });
    expect(stopped({ global: false, agents: ["agent-b"] }, ["agent-a"])).toEqual({ agent: false, person: false });
  });

  it("a batch says whose it is as it starts, so a person's batch after an agent's is not refused, nor an agent's after a person's let through", () => {
    const batch = between("def run_batch(request):", "    outcomes = []");
    expect(batch).toMatch(/BATCH_PERSON\[0\] = request\.get\("person"\) is True\n\s+if STOP\["why"\] is not None and not stopped_by_file\(\):/);
  });
});

describe.skipIf(python === undefined)("the helper notes its chord's registration in its record (W3B-84 F6)", () => {
  it("registered, and not, with the helper's reason, which says the Yam app's chord still stops agents", () => {
    const root = scratch("record");
    const record = join(root, "helpers", "101.json");
    helperRecord(root, 101);
    const took = scenario([STOP], String.raw`
print(json.dumps(grab_stop()))
`, { state: root, record });
    expect(took).toEqual({ registered: true, reason: null });
    expect(JSON.parse(readFileSync(record, "utf8"))).toMatchObject({ pid: 101, kind: "x11", start: "S", chord: { registered: true } });
    const taken = scenario([STOP], String.raw`
x11.XSync = lambda *args: ERRORS.append("BadAccess")
print(json.dumps(grab_stop()))
`, { state: root, record });
    expect(taken["registered"]).toBe(false);
    expect(taken["reason"]).toMatch(/^Another program already uses Ctrl\+Alt\+Shift\+Esc, so Yam's screen helper could not take it\. If that program is the Yam app, the keys still stop agents/);
    expect(JSON.parse(readFileSync(record, "utf8"))).toMatchObject({ pid: 101, start: "S", chord: { registered: false, reason: taken["reason"] } });
  });
});

describe.skipIf(python === undefined)("the next helper lets go of what a helper that died with its owner noted pressed (W3A-30; W3B-84 F9)", () => {
  it("lets go of a gone helper's buttons at their origins, then its keys, on its own display only, and removes the note", () => {
    const state = scratch("noted");
    const folder = join(state, "x11-pressed");
    mkdirSync(folder, { recursive: true });
    const note = (name: string, body: object): void => writeFileSync(join(folder, name), JSON.stringify(body));
    // Gone: no such process.
    note("900001.json", { pid: 900001, start: "1", display: ":99", keys: [50, 37], buttons: [1], drags: [{ button: 1, origin: [10, 20] }], names: ["Shift_L", "Control_L", "button 1"] });
    // Another display's: that display's next helper lets go of it.
    note("900002.json", { pid: 900002, start: "1", display: ":98", keys: [64], buttons: [], names: ["Alt_L"] });
    // A helper still running: its owner's to deal with.
    note("900003.json", { pid: 900003, start: "1", display: ":99", keys: [133], buttons: [], names: ["Super_L"] });
    // A named pipe is never opened (W2U-38).
    expect(spawnSync("mkfifo", [join(folder, "900004.json")]).status).toBe(0);
    const said = scenario([RELEASE_NOTED], String.raw`
display_name = ":99"
still_running = lambda pid, start: pid == 900003
print(json.dumps({"released": release_noted(), "sent": SENT}))
`, { state });
    expect(said["sent"]).toEqual([
      ["XTestFakeMotionEvent", -1, 10, 20, 0],
      ["XTestFakeButtonEvent", 1, 0, 0],
      ["XTestFakeKeyEvent", 37, 0, 0],
      ["XTestFakeKeyEvent", 50, 0, 0],
    ]);
    expect(said["released"]).toEqual([{ pid: 900001, keys: [50, 37], buttons: [1], names: ["Shift_L", "Control_L", "button 1"] }]);
    expect(existsSync(join(folder, "900001.json"))).toBe(false);
    for (const kept of ["900002.json", "900003.json", "900004.json"]) expect(existsSync(join(folder, kept)), kept).toBe(true);
  });

  it("takes a zombie, and a pid given to another process since, for gone", () => {
    const said = scenario([RELEASE_NOTED], String.raw`
import builtins
real_open = builtins.open
def fake_open(path, *args, **kwargs):
    if path == "/proc/7/stat":
        from io import BytesIO
        return BytesIO(b"7 (python3) Z 1 " + b" ".join([b"0"] * 17) + b" 12345 0")
    if path == "/proc/8/stat":
        from io import BytesIO
        return BytesIO(b"8 (python3) S 1 " + b" ".join([b"0"] * 17) + b" 12345 0")
    return real_open(path, *args, **kwargs)
builtins.open = fake_open
print(json.dumps({"zombie": still_running(7, "12345"), "running": still_running(8, "12345"), "reused": still_running(8, "999")}))
`, {});
    expect(said).toEqual({ zombie: false, running: true, reused: false });
  });

  it("is what the helper does as it starts, before anything else, and what a release-only helper answers", () => {
    expect(X11_HELPER).toMatch(/PRESSED_LEFT = release_noted\(\) if have_xtest else \[\]/);
    expect(X11_HELPER).toMatch(/say\(\{"hello": True, "ok": True, "releasedLeft": release_noted\(\)\}\)/);
  });
});

/*
 * W4-49 and W4-115. A button down until a helper stopped answering is let go
 * of where it went down, and the agent's next up of it is told so, never "not
 * down": whether the next helper let go of it from a note as it started, or a
 * replacement its owner started let go of it and removed the note, and the
 * owner says so as the next helper starts (`letGoBefore`). A button pressed
 * again here and let go of is this helper's own, "not down".
 */
const REFUSED = between("class Refused(Exception):", "WHY = {");
const PLAIN = between("def plain(value):", "def char_keysym(ch):");
const FAKE_BUTTON = between("def fake_button(button, down):", "def release_all(keep=()):");
const RUN_EVENT_UP = between("def run_event(index, event, guard, delay_ms):", '    if kind in ("click", "down", "up", "scroll"):') + "    return ok\n";
const START = between("PRESSED_LEFT = release_noted() if have_xtest else []", "def finish(code=0):");

/** The helper started on `state` with `config`, after `before`, answering an up of the left button. */
function upAfterStart(state: string, config: Record<string, unknown>, before = ""): Record<string, unknown> {
  return scenario([RELEASE_NOTED, REFUSED, PLAIN, FAKE_BUTTON, String.raw`
display_name = ":99"
still_running = lambda pid, start: False
have_xtest = True
BUTTONS = {"left": 1, "middle": 2, "right": 3}
PRESSED_BUTTONS = []
DRAGS = []
LAST_BUTTON = [0]
def note_pressed():
    pass
def settle_pointer():
    pass
`, RUN_EVENT_UP, START], String.raw`
${before}
try:
    run_event(0, {"type": "up", "button": "left"}, {}, 0)
    print(json.dumps({"sent": SENT}))
except Refused as e:
    print(json.dumps({"code": e.code, "reason": e.reason, "sent": SENT}))
`, { state, ...config });
}

describe.skipIf(python === undefined)("an up of a button let go of for the helper before says what became of it (W4-49; W4-115)", () => {
  const LET_GO = /^The "left" mouse button stayed down after Yam's screen helper stopped answering, and was let go of where it went down when a new helper started, so nothing was dropped\. Nothing was sent\.$/;

  it("let go of by this helper as it started, from the gone helper's note", () => {
    const state = scratch("w449");
    mkdirSync(join(state, "x11-pressed"), { recursive: true });
    writeFileSync(join(state, "x11-pressed", "900001.json"), JSON.stringify({ pid: 900001, start: "1", display: ":99", keys: [], buttons: [1], drags: [{ button: 1, origin: [10, 20] }], names: ["button 1"] }));
    const said = upAfterStart(state, {});
    expect(said["code"]).toBe("NOT_HELD");
    expect(said["reason"]).toMatch(LET_GO);
  });

  it("let go of by a replacement its owner started, which removed the note: the owner says so as this helper starts", () => {
    const said = upAfterStart(scratch("w4115"), { letGoBefore: [1] });
    expect(said["code"]).toBe("NOT_HELD");
    expect(said["reason"]).toMatch(LET_GO);
    expect(said["sent"], "an up refused sends nothing").toEqual([]);
  });

  it("pressed again here and let go of: this helper's own, not down", () => {
    const said = upAfterStart(scratch("w4115again"), { letGoBefore: [1] }, "fake_button(1, True)\nfake_button(1, False)\nSENT[:] = []");
    expect(said["code"]).toBe("NOT_HELD");
    expect(said["reason"]).toMatch(/^The "left" mouse button is not down, so there was nothing to let go of\./);
  });
});

/** A fake helper that answers hello with the configuration it was started with, and a batch with whether it was the person's. */
const FAKE = String.raw`
const config = JSON.parse(process.argv[5] ?? "{}");
const say = (line) => process.stdout.write(JSON.stringify(line) + "\n");
say({ hello: true, ok: true, pid: process.pid, config });
let buffer = "";
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  for (let at = buffer.indexOf("\n"); at >= 0; at = buffer.indexOf("\n")) {
    const line = buffer.slice(0, at);
    buffer = buffer.slice(at + 1);
    if (line.trim() === "") continue;
    const request = JSON.parse(line);
    if (request.op === "run") say({ id: request.id, ok: true, outcomes: [{ index: 0, type: "wait", status: "succeeded", person: request.person ?? null }], released: { keys: [], buttons: [] }, held: [] });
    else say({ id: request.id, ok: true });
  }
});
process.stdin.on("end", () => process.exit(0));
`;

function fakePython(): string {
  const file = join(scratch("fake"), "python3");
  writeFileSync(file, `#!${process.execPath}\n${FAKE}`);
  chmodSync(file, 0o755);
  return file;
}

const ALL = { all: true };
const GUARD = { view: ALL, pointer: ALL, keyboard: ALL, excluded: {} };

describe.skipIf(process.platform === "win32")("the X11 driver passes the registry and the person on", () => {
  it("starts the helper with the stop registry, as it does the state (W3B-69)", async () => {
    const driver = new X11Driver({ display: ":99", python: [fakePython()], stateDir: "/state/a", registry: "/registry/b" });
    try {
      const hello = (await driver.start()) as unknown as { config: Record<string, unknown> };
      expect(hello.config).toMatchObject({ state: "/state/a", registry: "/registry/b" });
    } finally {
      await driver.close();
    }
  });

  it("says a batch is the person's only when it is (W3B-84 F5)", async () => {
    const driver = new X11Driver({ display: ":99", python: [fakePython()] });
    try {
      const events = [{ type: "wait" as const, durationMs: 1 }];
      expect((await driver.run({ events, guard: GUARD }))[0]).toMatchObject({ person: null });
      expect((await driver.run({ events, guard: GUARD, person: true }))[0]).toMatchObject({ person: true });
      expect((await driver.run({ events, guard: GUARD, person: false }))[0]).toMatchObject({ person: null });
    } finally {
      await driver.close();
    }
  });
});

describe("the display surface gives its driver the stop registry and the person, and keeps the chord's answer", () => {
  async function opened(env: NodeJS.ProcessEnv, platform: NodeJS.Platform = "linux") {
    const driver = new FakeDriver(new FakeScreen());
    let given: Record<string, unknown> | undefined;
    const surface = createDisplaySurface({
      platform,
      env: { DISPLAY: ":99", ...env },
      driver: (options) => {
        given = options as unknown as Record<string, unknown>;
        return driver;
      },
    });
    await surface.openDisplay({ id: "primary", stateDir: scratch("surface") });
    return { surface, driver, given: given! };
  }

  it("on Linux, the registry yam stop reads: a suite's own, a test's own inside its state, or the account's (W3B-69)", async () => {
    // The paths are made absolute on this computer: on Windows `/suite/registry` is on the current drive.
    expect((await opened({ YAM_STOP_REGISTRY: "/suite/registry" })).given["registry"]).toBe(resolve("/suite/registry"));
    expect((await opened({ YAM_BROKER_STATE_DIR: "/suite/state", YAM_TEST_REGISTRY: "1" })).given["registry"]).toBe(join(resolve("/suite/state"), "registry"));
    expect((await opened({})).given["registry"]).toBe(join(userInfo().homedir, ".local", "state", "yam", "brokers"));
    // A test registry outside its state is not one: the account's.
    expect(stopRegistryDir({ YAM_BROKER_STATE_DIR: "/suite/state", YAM_TEST_REGISTRY: "/elsewhere" }, "linux")).toBe(join(userInfo().homedir, ".local", "state", "yam", "brokers"));
    expect(stopRegistryDir({}, "darwin")).toBe(join(userInfo().homedir, "Library", "Application Support", "yam", "brokers"));
  });

  it("keeps the chord's registration, where it was thrown away (W3B-84 F6)", async () => {
    const { surface } = await opened({});
    expect(surface.stopChord()).toEqual(expect.objectContaining({ registered: expect.any(Boolean) as unknown }));
  });

  it("passes a person's batch on as the person's, and no other (W3B-84 F5)", async () => {
    const { surface, driver } = await opened({});
    const frame = await surface.screenshotFrame(join(scratch("frame"), "one.png"), {}, { guard: GUARD });
    const run = vi.spyOn(driver, "run");
    await surface.input({ frame: frame.id, events: [{ type: "wait", durationMs: 1 }] }, { guard: GUARD, person: true });
    await surface.input({ frame: frame.id, events: [{ type: "wait", durationMs: 1 }] }, { guard: GUARD });
    expect(run.mock.calls.map(([batch]) => batch.person ?? null)).toEqual([true, null]);
  });
});
