/**
 * A person's hand wins, on X11 (CC-16; CA-D04).
 *
 * Xvfb has no keyboard or mouse a person moves, and anything a test injects
 * goes through XTEST, which is exactly what is not a person: so on Xvfb the
 * watch answers "not detectable here", and the pause path is shown through
 * the helper's injection-free stand-in (`physicalForTest`, there only with
 * YAM_TEST_PHYSICAL=1 in the helper's environment), which acts as one
 * physical event would. That the raw events of a real device reach it is a
 * real X server's to show (an Xorg reading a uinput device), not this suite's.
 */
import { spawn, spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { PHYSICAL_GRACE_MS, type PhysicalInput } from "../../src/driver.js";
import { x11Bench, x11Here } from "./bench.js";

const here = x11Here();
const display = here.display ?? ":99";
const ALL = { all: true };
const GUARD = { view: ALL, pointer: ALL, keyboard: ALL, excluded: {} };
const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

/** Another program on the display: a client of its own that sends one XTEST motion, as xdotool would (W4-51). */
function anotherProgram(): Promise<number | null> {
  const program = [
    "import ctypes, sys",
    "x = ctypes.CDLL('libX11.so.6'); t = ctypes.CDLL('libXtst.so.6')",
    "x.XOpenDisplay.restype = ctypes.c_void_p; d = x.XOpenDisplay(None)",
    "t.XTestFakeMotionEvent(ctypes.c_void_p(d), -1, 5, 5, 0); x.XSync(ctypes.c_void_p(d), 0); x.XCloseDisplay(ctypes.c_void_p(d))",
  ].join("\n");
  const child = spawn("python3", ["-I", "-c", program], { env: { PATH: process.env["PATH"] ?? "/usr/bin:/bin", DISPLAY: display }, stdio: "ignore" });
  return new Promise((done) => child.on("exit", (code) => done(code)));
}

/**
 * The server's own keyboards and mice, by name: its slave devices other than XTEST's, which every injecting client
 * shares, and Xvfb's, which nothing feeds. A real desktop has some (W5-413: GNOME on Xorg lists its virtual machine's
 * keyboard and tablet), and there a person's hand is detectable.
 */
function ownDevices(): string[] {
  const listed = spawnSync("xinput", ["list", "--short"], { encoding: "utf8", env: { PATH: process.env["PATH"] ?? "/usr/bin:/bin", DISPLAY: display } }).stdout ?? "";
  return [...listed.matchAll(/↳\s+(.+?)\s+id=\d+\s+\[slave\s+(?:keyboard|pointer)/g)].map((m) => m[1]!.trim()).filter((name) => !name.includes("XTEST") && !name.startsWith("Xvfb "));
}
const devices = here.ready ? ownDevices() : [];
const devicesHere = devices.length > 0 ? ` — skipped: this X server has a keyboard or mouse of its own (${devices.join(", ")}), so a person's hand is detectable here, as the next case shows` : "";

describe.skipIf(!here.ready)(`a person's hand on X11${here.ready ? "" : ` — skipped: ${here.why ?? ""}`}`, () => {
  it.runIf(devices.length > 0)("watches for a person's hand where the X server has a keyboard or mouse of its own (W5-413)", async () => {
    const bench = await x11Bench({ display });
    try {
      const said = await bench.x11.watchPhysical(() => undefined);
      expect(said, `the server's own devices: ${devices.join(", ")}`).toMatchObject({ watching: true, programs: { watching: true } });
      expect(said).not.toHaveProperty("reason");
    } finally {
      await bench.dispose();
    }
  }, 60_000);

  it.skipIf(devices.length > 0)(`says a person's hand is not detectable on Xvfb, and why${devicesHere}`, async () => {
    const bench = await x11Bench({ display });
    try {
      // A person's hand cannot be told apart on Xvfb; another program's input can, by X RECORD (W4-51).
      expect(await bench.x11.watchPhysical(() => undefined)).toEqual({ watching: false, reason: "This screen is a virtual one, with no keyboard or mouse of its own.", programs: { watching: true } });
    } finally {
      await bench.dispose();
    }
  }, 60_000);

  it("has no stand-in unless the helper was started for it", async () => {
    const bench = await x11Bench({ display });
    try {
      await expect(bench.x11.physicalForTest("key")).rejects.toThrow(/no operation called "physicalForTest"/);
    } finally {
      await bench.dispose();
    }
  }, 60_000);

  it("stops a batch within 100 ms, lets go of everything, and refuses batches for the grace period", async () => {
    const bench = await x11Bench({ display, driver: { testPhysical: true } });
    try {
      const heard: PhysicalInput[] = [];
      await bench.x11.watchPhysical((input) => void heard.push(input));
      const window = await bench.open("in", { x: 100, y: 100, width: 400, height: 300 });
      await bench.focus(window);
      await bench.clear();
      // Typed, then Shift held down when the person's hand comes, so a stop must let go of it; the last event never runs.
      const running = bench.x11.run({ events: [{ type: "type", text: "abc" }, { type: "hold", keysyms: ["Shift_L"], durationMs: 2_000 }, { type: "type", text: "never" }], guard: GUARD, typingDelayMs: 60 });
      let answered = 0;
      void running.then(() => (answered = Date.now()));
      await sleep(700);
      const fired = Date.now();
      await bench.x11.physicalForTest("key");
      const outcomes = await running;
      expect(answered - fired, "the batch's answer after the person's hand, in ms").toBeLessThanOrEqual(100);
      expect(outcomes.map((one) => [one.status, (one as { code?: string }).code])).toEqual([
        ["succeeded", undefined],
        ["refused", "CONTROL_BUSY"],
        ["not-run", undefined],
      ]);
      expect(String((outcomes[1] as { reason?: string }).reason)).toMatch(/^Someone is using this computer's keyboard or mouse, so Yam stopped\./);
      expect(await bench.pressed()).toEqual({ keys: [], buttons: [] });
      await bench.settle();
      const typed = (await bench.received(window)).filter((one) => one.kind === "key-press").length;
      expect(typed, "key presses: abc, and Shift").toBeLessThanOrEqual(4);
      expect(heard).toEqual([expect.objectContaining({ kind: "key" })]);

      // Within the grace period: refused before anything is sent.
      await sleep(1_000 - (Date.now() - fired));
      await bench.clear();
      const soon = await bench.x11.run({ events: [{ type: "type", text: "too soon" }], guard: GUARD });
      expect(soon[0]).toMatchObject({ status: "refused", code: "CONTROL_BUSY" });
      await bench.settle();
      expect((await bench.received(window)).filter((one) => one.kind === "key-press")).toHaveLength(0);

      // After it: runs.
      await sleep(PHYSICAL_GRACE_MS + 200 - (Date.now() - fired));
      const later = await bench.x11.run({ events: [{ type: "type", text: "ok" }], guard: GUARD });
      expect(later[0]).toMatchObject({ status: "succeeded" });
    } finally {
      await bench.dispose();
    }
  }, 60_000);

  it("lets go of a button held across calls when a person's hand comes, at its origin (CA-K11)", async () => {
    const bench = await x11Bench({ display, driver: { testPhysical: true } });
    try {
      const window = await bench.open("in", { x: 100, y: 100, width: 400, height: 300 });
      const at = { x: 200, y: 200 };
      await bench.focus(window);
      const down = await bench.x11.run({ events: [{ type: "down", button: "left", at }], guard: GUARD, hold: { idleMs: 10_000 } });
      expect(down[0]).toMatchObject({ status: "succeeded" });
      expect(bench.x11.held()).toBeDefined();
      await bench.x11.physicalForTest("motion");
      const until = Date.now() + 1_000;
      while (bench.x11.held() !== undefined && Date.now() < until) await sleep(20);
      expect(bench.x11.held()).toBeUndefined();
      expect(bench.x11.events.some((one) => one["event"] === "let-go" && one["why"] === "person")).toBe(true);
      expect(await bench.pressed()).toEqual({ keys: [], buttons: [] });
    } finally {
      await bench.dispose();
    }
  }, 60_000);

  it("stops a batch at another program's XTEST input within 100 ms, names another program, and never counts its own (W4-51)", async () => {
    const bench = await x11Bench({ display });
    try {
      const heard: PhysicalInput[] = [];
      await bench.x11.watchPhysical((input) => void heard.push(input));
      const window = await bench.open("in", { x: 100, y: 100, width: 400, height: 300 });
      await bench.focus(window);
      // Its own fifty events: none of them counts.
      const own = await bench.x11.run({ events: Array.from({ length: 50 }, (_, at) => ({ type: "move" as const, at: { x: 150 + at, y: 150 } })), guard: GUARD });
      expect(own.every((one) => one.status === "succeeded")).toBe(true);
      expect(heard).toEqual([]);
      await sleep(PHYSICAL_GRACE_MS);
      await bench.clear();
      const running = bench.x11.run({ events: [{ type: "type", text: "abc" }, { type: "hold", keysyms: ["Shift_L"], durationMs: 2_000 }, { type: "type", text: "never" }], guard: GUARD, typingDelayMs: 60 });
      let answered = 0;
      void running.then(() => (answered = Date.now()));
      await sleep(700);
      const fired = Date.now();
      expect(await anotherProgram()).toBe(0);
      const outcomes = await running;
      expect(answered - fired, "the batch's answer after another program's input, in ms").toBeLessThanOrEqual(100);
      expect(outcomes[1]).toMatchObject({ status: "refused", code: "CONTROL_BUSY" });
      expect(String((outcomes[1] as { reason?: string }).reason)).toMatch(/^Another program is sending keys or clicks to this computer, so Yam stopped\./);
      expect(await bench.pressed()).toEqual({ keys: [], buttons: [] });
      expect(heard).toEqual([expect.objectContaining({ kind: "motion", by: "another-program" })]);
    } finally {
      await bench.dispose();
    }
  }, 60_000);

  it("lets go of a held drag when another program's XTEST input comes (W4-51; CA-K11)", async () => {
    const bench = await x11Bench({ display });
    try {
      await bench.x11.watchPhysical(() => undefined);
      const window = await bench.open("in", { x: 100, y: 100, width: 400, height: 300 });
      await bench.focus(window);
      const down = await bench.x11.run({ events: [{ type: "down", button: "left", at: { x: 200, y: 200 } }, { type: "move", at: { x: 260, y: 220 } }], guard: GUARD, hold: { idleMs: 10_000 } });
      expect(down.every((one) => one.status === "succeeded")).toBe(true);
      expect(await anotherProgram()).toBe(0);
      const until = Date.now() + 1_000;
      while (bench.x11.held() !== undefined && Date.now() < until) await sleep(20);
      expect(bench.x11.held()).toBeUndefined();
      expect(bench.x11.events.some((one) => one["event"] === "let-go" && one["why"] === "another-program")).toBe(true);
      expect(await bench.pressed()).toEqual({ keys: [], buttons: [] });
    } finally {
      await bench.dispose();
    }
  }, 60_000);
});
