/**
 * Fault injection against the real helper (design §8, "Never stuck";
 * requirements scenario 10; CA-K03's harness, CA-K04's Done: "fault injection
 * leaves nothing pressed").
 *
 * On X11 the server lets go of a client's XTEST presses when the client
 * disconnects, so killing a helper proves nothing: a helper with no release
 * logic at all passes. So the harness hangs it (SIGSTOP, its X connection
 * open) while it holds Shift and button 1, kills its owner, closes its
 * standard input, and stops it — and says, for each, which mechanism let go:
 *
 * - hung: the owner's watchdog kills it after two seconds of silence, and a
 *   replacement helper releases the owner's mirror of what it pressed — the X
 *   server does not let go of a dead client's XTEST presses on Xvfb 21.1.7
 *   (W3A-01: `xdotool keydown shift` and exit leaves Shift down), so a kill
 *   alone leaves them down, which the second case shows;
 * - owner killed: the helper reads end-of-file and lets go itself, while it
 *   is still connected — shown by the presses coming up while its process is
 *   alive (it stays connected a while longer, `lingerMs`, for this);
 * - standard input closed, a stop by signal, `yam stop`: the helper itself.
 *
 * And each release path is taken out of the helper in turn, and its case
 * fails. What is down is the server's word (`xinput query-state`), never the
 * helper's.
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { DRIVER_CASES, Mismatch, runCase } from "../../src/conformance.js";
import { X11Driver } from "../../src/drivers/x11.js";
import { X11_HELPER } from "../../src/drivers/x11-helper.js";
import { serverPressed, startOf, x11Bench, x11Here, xEnv } from "./bench.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const CLI = join(HERE, "..", "..", "..", "cli", "dist", "bin.js");
const here = x11Here();
const display = here.display ?? ":99";
const REPORT = process.env["YAM_X11_REPORT"];
const note = (line: string): void => {
  if (REPORT !== undefined) writeFileSync(REPORT, `${line}\n`, { flag: "a" });
};

/**
 * Whether a process is alive: there, and not a zombie. In a container whose
 * first process does not reap orphans (`sleep infinity`), a helper whose
 * owner was killed ends as a zombie, which `kill(pid, 0)` still answers.
 */
const alive = (pid: number | undefined): boolean => {
  if (pid === undefined) return false;
  try {
    const stat = readFileSync(`/proc/${String(pid)}/stat`, "utf8");
    return stat.slice(stat.lastIndexOf(")") + 2, stat.lastIndexOf(")") + 3) !== "Z";
  } catch {
    return false;
  }
};

async function waitFor(what: string, test: () => boolean, timeoutMs = 5_000): Promise<number> {
  const started = Date.now();
  while (!test()) {
    if (Date.now() - started > timeoutMs) throw new Error(`timed out waiting for ${what}`);
    await new Promise((done) => setTimeout(done, 10));
  }
  return Date.now() - started;
}

const down = (): boolean => {
  const now = serverPressed(display);
  return now.keys.length > 0 && now.buttons.length > 0;
};
const nothingDown = (): boolean => {
  const now = serverPressed(display);
  return now.keys.length === 0 && now.buttons.length === 0;
};

/** The helper with one of its lines replaced: the replacement must take, or the mutation proves nothing. */
function mutated(find: string, replace: string): string {
  if (!X11_HELPER.includes(find)) throw new Error(`the helper has no line ${JSON.stringify(find)} to take out`);
  return X11_HELPER.replace(find, replace);
}

const cleanups: Array<() => void> = [];
afterAll(() => {
  for (const one of cleanups) one();
});

describe.skipIf(!here.ready)(`fault injection on the real helper${here.ready ? "" : ` — skipped: ${here.why ?? ""}`}`, () => {
  it("a helper hung while holding Shift and button 1 is ended by the watchdog within two seconds, and the X server lets go", async () => {
    const bench = await x11Bench({ display });
    try {
      const window = await bench.open("in", { x: 100, y: 100, width: 400, height: 300 });
      await bench.focus(window);
      const running = bench.x11.run({ events: [{ type: "keyDown", keysym: "Shift_L" }, { type: "down", button: "left", at: { x: window.box.x + 20, y: window.box.y + 20 } }, { type: "wait", durationMs: 8_000 }], guard: { view: { all: true }, pointer: { all: true }, keyboard: { all: true }, excluded: {} } });
      await waitFor("Shift and button 1 down", down);
      const helper = bench.x11.pid!;
      process.kill(helper, "SIGSTOP");
      const stoppedAt = Date.now();
      await new Promise((done) => setTimeout(done, 500));
      expect(down(), "the presses stay down while the helper is stopped: that is the fault").toBe(true);
      await waitFor("nothing down", nothingDown, 4_000);
      const took = Date.now() - stoppedAt;
      note(`fault hung\twatchdog SIGKILL, then a replacement helper released the mirror ${JSON.stringify(bench.x11.releasedForTheDead)}\t${String(took)} ms from SIGSTOP to nothing down`);
      expect(took).toBeLessThan(2_800);
      expect(alive(helper)).toBe(false);
      // The event it hung in failed, and what came after did not run; which one it was depends on where SIGSTOP landed.
      const outcomes = await running;
      const failed = outcomes.find((one) => one.status === "failed");
      expect(failed, JSON.stringify(outcomes)).toMatchObject({ code: "DRIVER_FAILED" });
      expect(failed!.reason).toMatch(/said nothing for 2000 ms/);
      expect(outcomes.slice(failed!.index + 1).every((one) => one.status === "not-run")).toBe(true);
    } finally {
      await bench.dispose();
    }
  }, 30_000);

  it("with a window manager running, the X server keeps a dead client's XTEST presses (W3A-01); with none, it lets go", async () => {
    // An XTEST client of no part of Yam's: it presses Control and button 3, and exits.
    const pressAndExit = [
      "import ctypes, os",
      "x = ctypes.CDLL('libX11.so.6'); t = ctypes.CDLL('libXtst.so.6')",
      "x.XOpenDisplay.restype = ctypes.c_void_p; x.XOpenDisplay.argtypes = [ctypes.c_char_p]",
      "x.XKeysymToKeycode.argtypes = [ctypes.c_void_p, ctypes.c_ulong]; x.XKeysymToKeycode.restype = ctypes.c_ubyte",
      "x.XStringToKeysym.argtypes = [ctypes.c_char_p]; x.XStringToKeysym.restype = ctypes.c_ulong",
      "t.XTestFakeKeyEvent.argtypes = [ctypes.c_void_p, ctypes.c_uint, ctypes.c_int, ctypes.c_ulong]",
      "t.XTestFakeButtonEvent.argtypes = [ctypes.c_void_p, ctypes.c_uint, ctypes.c_int, ctypes.c_ulong]",
      "x.XSync.argtypes = [ctypes.c_void_p, ctypes.c_int]",
      "d = x.XOpenDisplay(None)",
      "assert d, 'no display'",
      "t.XTestFakeKeyEvent(d, x.XKeysymToKeycode(d, x.XStringToKeysym(b'Control_L')), 1, 0); t.XTestFakeButtonEvent(d, 3, 1, 0); x.XSync(d, 0)",
      "os._exit(0)",
    ].join("\n");
    expect(nothingDown()).toBe(true);
    spawnSync("/usr/bin/python3", ["-I", "-c", pressAndExit], { env: xEnv(display) });
    await new Promise((done) => setTimeout(done, 1_000));
    const still = serverPressed(display);
    const manager = /window id/.test(spawnSync("xprop", ["-root", "_NET_SUPPORTING_WM_CHECK"], { encoding: "utf8", env: { ...process.env, DISPLAY: display } }).stdout);
    note(`W3A-01\t${manager ? "with a window manager" : "with no window manager"}: a client that pressed Control and button 3 and exited; 1000 ms later: ${JSON.stringify(still)}`);
    try {
      // Measured on Xvfb 21.1.7: kept with openbox running, let go with none (the review's measurement had no window manager).
      if (manager) expect(still.keys.length + still.buttons.length, "the server let go of the dead client's presses").toBeGreaterThan(0);
      else expect(still).toEqual({ keys: [], buttons: [] });
    } finally {
      spawnSync("xdotool", ["keyup", "Control_L", "mouseup", "3"], { env: { ...process.env, DISPLAY: display } });
      await waitFor("nothing down after letting go by hand", nothingDown, 4_000);
    }
  }, 30_000);

  it("shown failing: without the watchdog, a hung helper keeps them down", async () => {
    const bench = await x11Bench({ display, driver: { watchdogMs: 60_000 } });
    try {
      const window = await bench.open("in", { x: 100, y: 100, width: 400, height: 300 });
      await bench.focus(window);
      void bench.x11.run({ events: [{ type: "keyDown", keysym: "Shift_L" }, { type: "down", button: "left", at: { x: window.box.x + 20, y: window.box.y + 20 } }, { type: "wait", durationMs: 8_000 }], guard: { view: { all: true }, pointer: { all: true }, keyboard: { all: true }, excluded: {} } });
      await waitFor("Shift and button 1 down", down);
      const helper = bench.x11.pid!;
      process.kill(helper, "SIGSTOP");
      await new Promise((done) => setTimeout(done, 3_500));
      expect(down(), "with no watchdog the hung helper's presses were still down after 3.5 s").toBe(true);
      note("fault hung, no watchdog\tstill down after 3500 ms (shown failing)");
      process.kill(helper, "SIGKILL");
      spawnSync("xdotool", ["keyup", "Shift_L", "mouseup", "1"], { env: { ...process.env, DISPLAY: display } });
      await waitFor("nothing down after letting go by hand", nothingDown, 4_000);
    } finally {
      await bench.dispose();
    }
  }, 30_000);

  async function ownerKilled(script?: string): Promise<{ released: boolean; helperAliveWhenReleased: boolean; ms: number }> {
    const state = mkdtempSync(join(tmpdir(), "yam-x11-owner-"));
    cleanups.push(() => rmSync(state, { recursive: true, force: true }));
    const env: NodeJS.ProcessEnv = { ...process.env, DISPLAY: display };
    if (script !== undefined) {
      const file = join(state, "helper.py");
      writeFileSync(file, script);
      env["YAM_TEST_HELPER_SCRIPT"] = file;
    }
    // A window for the owner's batch to press its button on: an application of the bench's.
    const bench = await x11Bench({ display });
    cleanups.push(() => void bench.dispose());
    const window = await bench.open("in", { x: 100, y: 100, width: 400, height: 300 });
    // The owner's batch presses Shift: the keyboard is this window's, as a window manager would have made it.
    await bench.focus(window);
    const box = JSON.stringify([window.box.x, window.box.y, window.box.width, window.box.height]);
    const owner = spawn(process.execPath, [join(HERE, "owner.mjs"), "--display", display, "--state", state, "--linger", "1500", "--box", box], { env, stdio: ["ignore", "pipe", "pipe"] });
    const lines = createInterface({ input: owner.stdout });
    const ready = await new Promise<{ helper: number }>((done) => lines.once("line", (line) => done(JSON.parse(line) as { helper: number })));
    await waitFor("Shift and button 1 down", down);
    owner.kill("SIGKILL");
    const killedAt = Date.now();
    let helperAliveWhenReleased = false;
    let released = false;
    try {
      await waitFor("nothing down", () => {
        const none = nothingDown();
        if (none) helperAliveWhenReleased = alive(ready.helper);
        return none;
      }, 1_000);
      released = true;
    } catch {
      released = false;
    }
    const ms = Date.now() - killedAt;
    if (!released) {
      // The mutated helper: end it, and let go by hand (the server keeps a dead client's presses, W3A-01).
      try {
        process.kill(ready.helper, "SIGKILL");
      } catch {
        // gone
      }
      spawnSync("xdotool", ["keyup", "Shift_L", "mouseup", "1"], { env: { ...process.env, DISPLAY: display } });
      await waitFor("nothing down after letting go by hand", nothingDown, 4_000);
    }
    await waitFor("the helper gone", () => !alive(ready.helper), 4_000);
    await bench.dispose();
    return { released, helperAliveWhenReleased, ms };
  }

  it("the owner killed while a button is held: the helper lets go itself, still connected", async () => {
    const result = await ownerKilled();
    note(`fault owner killed\tthe helper's own release on end-of-file, still connected\t${String(result.ms)} ms; helper alive at release: ${String(result.helperAliveWhenReleased)}`);
    expect(result.released).toBe(true);
    expect(result.helperAliveWhenReleased, "the release came from the helper, before it disconnected").toBe(true);
    expect(result.ms).toBeLessThan(500);
  }, 30_000);

  it("shown failing: a helper that ignores its standard input closing keeps them down while it lives", async () => {
    const result = await ownerKilled(mutated(`        raise Abandon("DRIVER_FAILED", "Its owner went away. Everything it held was released.")`, `        pass`));
    note(`fault owner killed, end-of-file ignored\treleased within 1 s: ${String(result.released)} (shown failing)`);
    expect(result.released).toBe(false);
  }, 30_000);

  it("standard input closed during a hold: released, and the helper ends", async () => {
    const bench = await x11Bench({ display });
    try {
      const window = await bench.open("in", { x: 100, y: 100, width: 400, height: 300 });
      await bench.focus(window);
      void bench.x11.run({ events: [{ type: "keyDown", keysym: "Shift_L" }, { type: "down", button: "left", at: { x: window.box.x + 20, y: window.box.y + 20 } }, { type: "wait", durationMs: 8_000 }], guard: { view: { all: true }, pointer: { all: true }, keyboard: { all: true }, excluded: {} } });
      await waitFor("Shift and button 1 down", down);
      const helper = bench.x11.pid;
      const started = Date.now();
      await bench.x11.close();
      await waitFor("nothing down", nothingDown, 2_000);
      note(`fault standard input closed\tthe helper's own release\t${String(Date.now() - started)} ms`);
      expect(alive(helper)).toBe(false);
    } finally {
      await bench.dispose();
    }
  }, 30_000);

  it("yam stop, as a person sends it: the stop on disk and SIGUSR2 to the registered helper, which lets go", async () => {
    const bench = await x11Bench({ display });
    try {
      const window = await bench.open("in", { x: 100, y: 100, width: 400, height: 300 });
      await bench.focus(window);
      const running = bench.x11.run({ events: [{ type: "keyDown", keysym: "Shift_L" }, { type: "down", button: "left", at: { x: window.box.x + 20, y: window.box.y + 20 } }, { type: "wait", durationMs: 8_000 }, { type: "type", text: "after" }], guard: { view: { all: true }, pointer: { all: true }, keyboard: { all: true }, excluded: {} } });
      await waitFor("Shift and button 1 down", down);
      // The helper registered itself, with its start, so a stop reaches it without a broker (W2U-64).
      const record = JSON.parse(readFileSync(join(bench.state, "helpers", `${String(bench.x11.pid)}.json`), "utf8")) as { pid: number; start: string; kind: string };
      expect(record).toMatchObject({ pid: bench.x11.pid, kind: "x11", start: startOf(bench.x11.pid!) });
      const registry = mkdtempSync(join(tmpdir(), "yam-x11-registry-"));
      cleanups.push(() => rmSync(registry, { recursive: true, force: true }));
      const started = Date.now();
      const stop = spawnSync(process.execPath, [CLI, "stop", "--json"], { encoding: "utf8", env: { ...process.env, YAM_BROKER_STATE_DIR: bench.state, YAM_STOP_REGISTRY: registry }, timeout: 30_000 });
      await waitFor("nothing down", nothingDown, 2_000);
      const took = Date.now() - started;
      note(`fault yam stop\tSIGUSR2 to the registered helper\t${String(took)} ms from running yam stop to nothing down; yam stop exit ${String(stop.status)}`);
      expect(existsSync(join(bench.state, "access", "stop.json")), `${stop.stdout}${stop.stderr}`).toBe(true);
      const outcomes = await running;
      expect(outcomes[2]).toMatchObject({ status: "refused", code: "ACCESS_STOPPED" });
      expect(outcomes[3]!.status).toBe("not-run");
    } finally {
      await bench.dispose();
    }
  }, 60_000);

  it("a helper killed outright leaves its record; the next stop removes it and signals nothing", async () => {
    const bench = await x11Bench({ display });
    try {
      const helper = bench.x11.pid!;
      const record = join(bench.state, "helpers", `${String(helper)}.json`);
      bench.x11.kill("SIGKILL");
      await waitFor("the helper gone", () => !alive(helper));
      expect(existsSync(record), "a killed helper cannot remove its own record").toBe(true);
      const registry = mkdtempSync(join(tmpdir(), "yam-x11-registry-"));
      cleanups.push(() => rmSync(registry, { recursive: true, force: true }));
      spawnSync(process.execPath, [CLI, "stop", "--json"], { encoding: "utf8", env: { ...process.env, YAM_BROKER_STATE_DIR: bench.state, YAM_STOP_REGISTRY: registry }, timeout: 30_000 });
      expect(existsSync(record), "the stop removed the record of a process that is gone").toBe(false);
      note("fault stale record\tremoved by yam stop, nothing signalled (the pid named no live process with its start)");
    } finally {
      await bench.dispose();
    }
  }, 60_000);

  it("a helper killed between a remap and its restore leaves the key remapped, and the next helper puts it back", async () => {
    const bench = await x11Bench({ display });
    try {
      const window = await bench.open("in", { x: 100, y: 100, width: 400, height: 300 });
      await bench.focus(window);
      const keymap = (): string => spawnSync("xmodmap", ["-pke"], { encoding: "utf8", env: { ...process.env, DISPLAY: display } }).stdout ?? "";
      void bench.x11.run({ events: [{ type: "type", text: "☃☃☃☃☃☃☃☃☃☃☃☃☃☃☃☃☃☃☃☃" }], guard: { view: { all: true }, pointer: { all: true }, keyboard: { all: true }, excluded: {} }, typingDelayMs: 8 });
      await waitFor("the snowman remapped", () => /U2603/.test(keymap()), 5_000);
      bench.x11.kill("SIGKILL");
      await new Promise((done) => setTimeout(done, 200));
      const after = keymap().split("\n").filter((line) => /U2603/.test(line));
      note(`fault keymap\tafter a kill mid-remap: ${after.join(" | ") || "(nothing left)"}`);
      const next = new X11Driver({ display, stateDir: bench.state });
      try {
        const hello = await next.start();
        note(`fault keymap\tthe next helper: ${JSON.stringify((hello as { keymapLeftBehind?: unknown }).keymapLeftBehind ?? null)}`);
        if (after.length > 0) {
          expect((hello as { keymapLeftBehind?: { restored?: boolean } }).keymapLeftBehind?.restored).toBe(true);
        }
        expect(keymap()).not.toMatch(/U2603/);
      } finally {
        await next.close();
      }
    } finally {
      await bench.dispose();
    }
  }, 60_000);

  /* Each release path taken out of the helper in turn: its case fails (a mismatch, not a crash). */
  const paths: Array<[string, string, string]> = [
    ["release-at-end", `    released = release_all()\n    return {"ok": True, "outcomes": outcomes, "released": released}`, `    released = {"keys": [], "buttons": []}\n    return {"ok": True, "outcomes": outcomes, "released": released}`],
    ["release-on-refusal", `    released = release_all()\n    return {"ok": True, "outcomes": outcomes, "released": released}`, `    released = release_all() if failed is None else {"keys": [], "buttons": []}\n    return {"ok": True, "outcomes": outcomes, "released": released}`],
    ["release-explicit", `say({"id": request.get("id"), "ok": True, "released": release_all()})`, `say({"id": request.get("id"), "ok": True, "released": {"keys": [], "buttons": []}})`],
    ["release-on-stop", `    if STOP["why"] is not None or stopped_by_file():`, `    if False:`],
  ];
  it.each(paths)("shown failing: the helper without its release path for %s", async (id, find, replace) => {
    const one = DRIVER_CASES.find((each) => each.id === id)!;
    const failed = await runCase(async () => await x11Bench({ display, driver: { script: mutated(find, replace) } }), one).then(
      () => undefined,
      (error: unknown) => error,
    );
    note(`mutation ${id}\t${failed instanceof Error ? failed.message : "PASSED (the mutation was not caught)"}`);
    expect(failed).toBeInstanceOf(Mismatch);
    // Whatever the mutated helper left down: let go by hand, since the server keeps a dead client's presses (W3A-01).
    spawnSync("xdotool", ["keyup", "Shift_L", "keyup", "Control_L", "keyup", "Alt_L", "mouseup", "1"], { env: { ...process.env, DISPLAY: display } });
    await waitFor("nothing down after the mutated helper ended", nothingDown, 4_000);
  }, 60_000);
});

