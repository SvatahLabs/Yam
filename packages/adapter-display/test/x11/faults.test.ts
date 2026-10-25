/**
 * Fault injection against the real helper (design §8, "Never stuck";
 * requirements scenario 10; CA-K03's harness, CA-K04's Done: "fault injection
 * leaves nothing pressed").
 *
 * An X server lets go of a dead client's XTEST presses only when it resets, as
 * its last client disconnects; while any other client is connected — a window
 * manager, an application, this bench's own clients — it keeps them down
 * (W3A-01, W3A-29). On a server that has just reset, killing a helper proves
 * nothing: a helper with no release logic at all passes. So the harness hangs
 * it (SIGSTOP, its X connection open) while it holds Shift and button 1, kills
 * its owner, closes its standard input, and stops it — and says, for each,
 * which mechanism let go:
 *
 * - hung: the owner's watchdog kills it after two seconds of silence, and a
 *   replacement helper releases the owner's mirror of what it pressed — a kill
 *   alone leaves them down while another client is connected, which the
 *   W3A-01 cases show;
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
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { DRIVER_CASES, Mismatch, runCase } from "../../src/conformance.js";
import { X11Driver, endHelpersStillHolding, findPython, releaseLeftPressed } from "../../src/drivers/x11.js";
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
const nothingDownOn = (on: string): boolean => {
  const now = serverPressed(on);
  return now.keys.length === 0 && now.buttons.length === 0;
};
const nothingDown = (): boolean => nothingDownOn(display);
const loadNow = (): string => {
  try {
    return readFileSync("/proc/loadavg", "utf8").split(" ").slice(0, 3).join(" ");
  } catch {
    return "?";
  }
};

/** Whether a window manager says it runs on `on` (`_NET_SUPPORTING_WM_CHECK` on the root). */
const windowManagerOn = (on: string): boolean => /window id/.test(spawnSync("xprop", ["-root", "_NET_SUPPORTING_WM_CHECK"], { encoding: "utf8", env: xEnv(on) }).stdout ?? "");

/** Let go of what the press-and-exit client pressed, as a person would. */
const letGoOf = (on: string): void => void spawnSync("xdotool", ["keyup", "Control_L", "mouseup", "3"], { env: { ...process.env, DISPLAY: on } });

/** An XTEST client of no part of Yam's: it presses Control and button 3, and exits with nothing let go of. */
const PRESS_AND_EXIT = [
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

/** What is down on `on` a second after the press-and-exit client ran there. */
async function pressedAfterAClientExits(on: string): Promise<{ keys: string[]; buttons: number[] }> {
  expect(nothingDownOn(on), "something was down before the client pressed").toBe(true);
  const ran = spawnSync(findPython()!, ["-I", "-c", PRESS_AND_EXIT], { encoding: "utf8", env: xEnv(on) });
  expect(ran.status, ran.stderr).toBe(0);
  await new Promise((done) => setTimeout(done, 1_000));
  return serverPressed(on);
}

/** A plain X client — nothing of Yam's, pressing nothing, mapping nothing — connected to `on` until `end`. */
async function plainClient(on: string): Promise<{ end: () => Promise<void> }> {
  const program = [
    "import ctypes, sys",
    "x = ctypes.CDLL('libX11.so.6')",
    "x.XOpenDisplay.restype = ctypes.c_void_p; x.XOpenDisplay.argtypes = [ctypes.c_char_p]",
    "x.XSync.argtypes = [ctypes.c_void_p, ctypes.c_int]",
    "d = x.XOpenDisplay(None)",
    "assert d, 'no display'",
    "x.XSync(d, 0)",
    "print('connected', flush=True)",
    "sys.stdin.read()",
  ].join("\n");
  const child = spawn(findPython()!, ["-I", "-c", program], { env: xEnv(on), stdio: ["pipe", "pipe", "inherit"] });
  const ended = new Promise<void>((done) => child.once("exit", () => done()));
  await Promise.race([
    new Promise<void>((done) => createInterface({ input: child.stdout }).once("line", () => done())),
    ended.then(() => Promise.reject(new Error(`the plain client could not connect to ${on}`))),
  ]);
  return {
    end: async () => {
      child.stdin.end();
      await ended;
    },
  };
}

const haveXvfb = here.ready && spawnSync("sh", ["-c", "command -v Xvfb"], { encoding: "utf8" }).stdout.trim() !== "";

/** An X server of this test's own, on a display number no server holds, that resets when its last client leaves (no -noreset). */
async function ownXvfb(): Promise<{ display: string; end: () => Promise<void> }> {
  const number = [90, 91, 92, 93, 94].find((n) => !existsSync(`/tmp/.X${String(n)}-lock`) && !existsSync(`/tmp/.X11-unix/X${String(n)}`));
  if (number === undefined) throw new Error("no free display number from :90 to :94 for a server of this test's own");
  const name = `:${String(number)}`;
  const server = spawn("Xvfb", [name, "-screen", "0", "640x480x24", "-nolisten", "tcp"], { stdio: "ignore" });
  const ended = new Promise<void>((done) => server.once("exit", () => done()));
  const end = async (): Promise<void> => {
    server.kill("SIGTERM");
    await ended;
  };
  try {
    await waitFor(`Xvfb ${name} answering`, () => spawnSync("xdpyinfo", ["-display", name], { stdio: "ignore" }).status === 0, 10_000);
  } catch (error) {
    await end();
    throw error;
  }
  return { display: name, end };
}

/** The root property that marks a server generation, as `xprop` prints it; a reset takes it, and its atom, away. */
const generationMark = (on: string): string => (spawnSync("xprop", ["-root", "YAM_W3A29"], { encoding: "utf8", env: xEnv(on) }).stdout ?? "").trim();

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

  /*
   * W4-49 (wave 4's X11 verification, cx11a): a button held across calls
   * whose helper hung, and whose release-only replacement was stopped too,
   * stayed down over the drop target, and the person was told (design §8).
   * The agent's next call started a helper that let go of it where it went
   * down, from the hung helper's note, as design §8 has the next helper do;
   * and the `up` in that call was answered "The left mouse button is not
   * down, so there was nothing to let go of" of a button that had been down
   * until that very call. The up now says what became of it.
   */
  it("a held button whose helper and replacement both failed is let go of where it went down by the next helper, and its up says so, not \"not down\" (W4-49)", async () => {
    const stillHeld: Array<{ buttons: readonly string[] }> = [];
    const bench = await x11Bench({ display, driver: { onStillHeld: (held) => void stillHeld.push(held) } });
    const guard = { view: { all: true }, pointer: { all: true }, keyboard: { all: true }, excluded: {} };
    const pointer = (): string => (spawnSync("xdotool", ["getmouselocation"], { encoding: "utf8", env: xEnv(display) }).stdout ?? "").replace(/ screen.*$/s, "").trim();
    try {
      const window = await bench.open("in", { x: 100, y: 100, width: 400, height: 300 });
      const origin = { x: window.box.x + 20, y: window.box.y + 20 };
      expect(await bench.x11.run({ events: [{ type: "down", button: "left", at: origin }], guard, hold: { idleMs: 30_000 } })).toMatchObject([{ status: "succeeded" }]);
      expect(await bench.x11.run({ events: [{ type: "move", at: { x: origin.x + 200, y: origin.y + 150 } }], guard, hold: { idleMs: 30_000 } })).toMatchObject([{ status: "succeeded" }]);
      // The helper dies holding the button, and its replacement is ended before it can let go, as a stopped one is after 5 s.
      bench.x11.releaseOnlyMs = 0;
      process.kill(bench.x11.pid!, "SIGKILL");
      await waitFor("the person told the button may still be down", () => stillHeld.length > 0);
      expect(stillHeld[0]!.buttons).toEqual(["button 1"]);
      expect(serverPressed(display).buttons, "the fault: the button stays down").toEqual([1]);
      expect(pointer()).toBe(`x:${String(origin.x + 200)} y:${String(origin.y + 150)}`);
      const up = await bench.x11.run({ events: [{ type: "up", button: "left" }], guard });
      note(`fault W4-49\tthe next helper's start, then the up: ${JSON.stringify(up)}\tpointer ${pointer()}`);
      expect(serverPressed(display).buttons, "let go of by the next helper as it started").toEqual([]);
      expect(pointer(), "where it went down, so nothing was dropped").toBe(`x:${String(origin.x)} y:${String(origin.y)}`);
      expect(up[0]).toMatchObject({ status: "refused", code: "NOT_HELD" });
      expect(up[0]!.reason).not.toMatch(/is not down|nothing to let go of/);
      expect(up[0]!.reason).toMatch(/^The "left" mouse button stayed down .*let go of where it went down.*nothing was dropped/);
    } finally {
      await bench.dispose();
    }
  }, 30_000);

  /*
   * W3A-01's cause (W3A-29). An X server keeps a dead client's XTEST presses
   * down while any other client is connected — a window manager is only one
   * such client — and lets go of them only when it resets, as its last client
   * disconnects (Xvfb does, unless started with -noreset). A case that found
   * "with no window manager, it lets go" had nothing else connected: the
   * server had reset. On a desktop another client is always connected, so a
   * dead helper's presses always stay down, and the owner's mirror and its
   * release-only replacement are always what lets them go.
   */
  it("the X server keeps a dead client's XTEST presses while any other client is connected: the window manager, or with none a plain client (W3A-01, W3A-29)", async () => {
    const manager = windowManagerOn(display);
    // With no window manager the other client is one of this test's own, which presses nothing.
    const other = manager ? undefined : await plainClient(display);
    try {
      const still = await pressedAfterAClientExits(display);
      note(`W3A-01\t${manager ? "a window manager connected" : "no window manager, a plain client connected"}: a client that pressed Control and button 3 and exited; 1000 ms later: ${JSON.stringify(still)}`);
      expect(still.keys, "the server let go of the dead client's Control").toHaveLength(1);
      expect(still.buttons, "the server let go of the dead client's button 3").toEqual([3]);
    } finally {
      // Let go by hand while the other client is still connected, so this shared server does not reset.
      letGoOf(display);
      await waitFor("nothing down after letting go by hand", nothingDown, 4_000);
      await other?.end();
    }
  }, 30_000);

  it.skipIf(!haveXvfb)(`and lets go of them only when it resets, as its last client leaves: on an X server of this test's own (W3A-29)${haveXvfb ? "" : " — skipped: no Xvfb here"}`, async () => {
    const own = await ownXvfb();
    try {
      const other = await plainClient(own.display);
      // A root property marks this server generation: a reset clears it.
      spawnSync("xprop", ["-root", "-f", "YAM_W3A29", "8s", "-set", "YAM_W3A29", "kept"], { env: xEnv(own.display) });
      const still = await pressedAfterAClientExits(own.display);
      const generation = generationMark(own.display);
      note(`W3A-29\tan X server of the test's own, a plain client connected: 1000 ms after the presser exited ${JSON.stringify(still)}, mark ${generation}`);
      expect(still.keys, "kept while the plain client is connected").toHaveLength(1);
      expect(still.buttons).toEqual([3]);
      expect(generation, "the server has not reset yet").toMatch(/kept/);
      await other.end();
      const took = await waitFor("nothing down once the last client left", () => nothingDownOn(own.display), 4_000);
      const after = generationMark(own.display);
      note(`W3A-29\tthe plain client gone, the server's last: nothing down ${String(took)} ms later; mark ${after}`);
      expect(after, "the server reset: that is what let go").not.toMatch(/kept/);
    } finally {
      await own.end();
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

  /*
   * W3A-31. The watchdog forgave all the time its owner was away; an owner
   * that stalled 600 ms every second — a broker making synchronous calls —
   * was away often enough that a hung helper's silence never counted to two
   * seconds, and its Shift and button 1 stayed down for good. The owner here
   * is a process of its own, stalling so for as long as it runs.
   */
  it("a helper hung while its owner stalls 600 ms every second is still ended, and its presses let go (W3A-31)", async () => {
    const state = mkdtempSync(join(tmpdir(), "yam-x11-stalling-"));
    cleanups.push(() => rmSync(state, { recursive: true, force: true }));
    const bench = await x11Bench({ display });
    let owner: ReturnType<typeof spawn> | undefined;
    let helper: number | undefined;
    try {
      const window = await bench.open("in", { x: 100, y: 100, width: 400, height: 300 });
      await bench.focus(window);
      const box = JSON.stringify([window.box.x, window.box.y, window.box.width, window.box.height]);
      owner = spawn(process.execPath, [join(HERE, "owner.mjs"), "--display", display, "--state", state, "--box", box, "--stall", "600", "--every", "1000"], { env: { ...process.env, DISPLAY: display }, stdio: ["ignore", "pipe", "pipe"] });
      const lines: string[] = [];
      createInterface({ input: owner.stdout! }).on("line", (line) => lines.push(line));
      await waitFor("the owner ready", () => lines.some((line) => line.includes('"ready"')), 15_000);
      helper = (JSON.parse(lines.find((line) => line.includes('"ready"'))!) as { helper: number }).helper;
      await waitFor("Shift and button 1 down", down);
      // A second of its stalling first, so the stop lands wherever in the owner's cycle it does.
      await new Promise((done) => setTimeout(done, 1_000));
      process.kill(helper, "SIGSTOP");
      const took = await waitFor("nothing down", nothingDown, 8_000).catch(() => undefined);
      note(`fault hung, owner stalling 600 ms every second\t${took === undefined ? "still down 8000 ms after SIGSTOP" : `${String(took)} ms from SIGSTOP to nothing down`}\tload ${loadNow()}`);
      expect(took, "still down 8 s after the helper was stopped").toBeDefined();
      // Two seconds of silence, a stall, a tick and a replacement's start, with room for a loaded machine.
      expect(took!).toBeLessThan(5_000);
      await waitFor("the owner's outcomes", () => lines.some((line) => line.includes('"outcomes"')), 10_000);
      const { outcomes } = JSON.parse(lines.find((line) => line.includes('"outcomes"'))!) as { outcomes: Array<{ status: string; code?: string; reason?: string }> };
      const failed = outcomes.find((one) => one.status === "failed");
      expect(failed, JSON.stringify(outcomes)).toMatchObject({ code: "DRIVER_FAILED" });
      expect(failed!.reason).toMatch(/said nothing for 2000 ms/);
      expect(alive(helper)).toBe(false);
    } finally {
      owner?.kill("SIGKILL");
      if (helper !== undefined && alive(helper)) process.kill(helper, "SIGKILL");
      spawnSync("xdotool", ["keyup", "Shift_L", "mouseup", "1"], { env: { ...process.env, DISPLAY: display } });
      await waitFor("nothing down after letting go by hand", nothingDown, 4_000);
      await bench.dispose();
    }
  }, 60_000);

  /*
   * W3A-30's note, when the helper that wrote it is a zombie (wave 3b's
   * verification): a helper killed with its broker in a container whose first
   * process reaps nothing — a CI job's `sleep infinity` or `tail -f`, say — is
   * a zombie with its pid and start still in /proc, and was taken for a helper
   * still running, "its owner's to deal with": the next broker, its helper and
   * `yam stop` each left its Shift down, and its note, for good. Here the owner
   * is stopped, so it can neither reap the helper nor start a replacement.
   */
  it("lets go of what a dead helper noted pressed though it is a zombie nobody has reaped (W3A-30)", async () => {
    const state = mkdtempSync(join(tmpdir(), "yam-x11-zombie-"));
    cleanups.push(() => rmSync(state, { recursive: true, force: true }));
    const bench = await x11Bench({ display });
    let owner: ReturnType<typeof spawn> | undefined;
    const stateOf = (pid: number): string => {
      try {
        const stat = readFileSync(`/proc/${String(pid)}/stat`, "utf8");
        return stat.slice(stat.lastIndexOf(")") + 2, stat.lastIndexOf(")") + 3);
      } catch {
        return "gone";
      }
    };
    try {
      const window = await bench.open("in", { x: 100, y: 100, width: 400, height: 300 });
      await bench.focus(window);
      const box = JSON.stringify([window.box.x, window.box.y, window.box.width, window.box.height]);
      owner = spawn(process.execPath, [join(HERE, "owner.mjs"), "--display", display, "--state", state, "--box", box], { env: { ...process.env, DISPLAY: display }, stdio: ["ignore", "pipe", "pipe"] });
      const lines = createInterface({ input: owner.stdout! });
      const ready = await new Promise<{ helper: number }>((done) => lines.once("line", (line) => done(JSON.parse(line) as { helper: number })));
      await waitFor("Shift and button 1 down", down);
      owner.kill("SIGSTOP");
      process.kill(ready.helper, "SIGKILL");
      await waitFor("the helper a zombie", () => stateOf(ready.helper) === "Z", 4_000);
      const next = new X11Driver({ display, stateDir: state });
      try {
        await next.start();
        const took = await waitFor("nothing down", nothingDown, 3_000).catch(() => undefined);
        note(`fault zombie\t${took === undefined ? "still down 3000 ms after the next helper started" : `${String(took)} ms after the next helper started, nothing down`}\tload ${loadNow()}`);
        expect(took, "still down: the zombie's note was taken for a running helper's").toBeDefined();
      } finally {
        await next.close();
      }
    } finally {
      owner?.kill("SIGKILL");
      spawnSync("xdotool", ["keyup", "Shift_L", "mouseup", "1"], { env: { ...process.env, DISPLAY: display } });
      await waitFor("nothing down after letting go by hand", nothingDown, 4_000);
      await bench.dispose();
    }
  }, 60_000);

  /*
   * W3A-30, as it was found: the helper and its owner die together — an
   * out-of-memory kill, a crash of the process group — so the helper is not
   * there to let go when its standard input closes, nor the owner to start a
   * replacement. What the helper noted pressed is let go of by the broker as
   * it starts (`releaseLeftPressed`), with nothing else of Yam's running. The
   * wave 3b verification's F9: no test reached this.
   */
  it("the helper and its owner killed together: the next broker's start lets go of what the helper noted, by name (W3A-30)", async () => {
    const state = mkdtempSync(join(tmpdir(), "yam-x11-died-together-"));
    cleanups.push(() => rmSync(state, { recursive: true, force: true }));
    const bench = await x11Bench({ display });
    let owner: ReturnType<typeof spawn> | undefined;
    let helper: number | undefined;
    try {
      const window = await bench.open("in", { x: 100, y: 100, width: 400, height: 300 });
      await bench.focus(window);
      const box = JSON.stringify([window.box.x, window.box.y, window.box.width, window.box.height]);
      owner = spawn(process.execPath, [join(HERE, "owner.mjs"), "--display", display, "--state", state, "--box", box], { env: { ...process.env, DISPLAY: display }, stdio: ["ignore", "pipe", "pipe"] });
      const lines = createInterface({ input: owner.stdout! });
      helper = (await new Promise<{ helper: number }>((done) => lines.once("line", (line) => done(JSON.parse(line) as { helper: number })))).helper;
      await waitFor("Shift and button 1 down", down);
      expect(readdirSync(join(state, "x11-pressed")), "the helper noted nothing before it pressed").toContain(`${String(helper)}.json`);
      // Together, as a crash of the process group: neither lets go, nor starts anything.
      process.kill(helper, "SIGKILL");
      owner.kill("SIGKILL");
      await waitFor("the helper and its owner gone", () => !alive(helper) && !alive(owner?.pid), 4_000);
      // Another client is connected (the bench's), so the server keeps the dead helper's presses (W3A-29).
      await new Promise((done) => setTimeout(done, 500));
      expect(down(), "the server let go by itself: this shows nothing").toBe(true);
      const started = Date.now();
      const released = await releaseLeftPressed({ stateDir: state, display });
      const took = await waitFor("nothing down", nothingDown, 2_000).catch(() => undefined);
      note(`fault helper and owner killed together, the broker's start release\t${JSON.stringify(released)}\t${took === undefined ? "still down 2000 ms after it" : `${String(Date.now() - started)} ms to nothing down`}\tload ${loadNow()}`);
      expect(took, "still down after the broker's start release").toBeDefined();
      expect(released).toEqual([{ pid: helper, names: expect.arrayContaining(["Shift_L", "button 1"]) as unknown as string[] }]);
      expect(existsSync(join(state, "x11-pressed", `${String(helper)}.json`)), "the note was left after it was let go of").toBe(false);
    } finally {
      owner?.kill("SIGKILL");
      if (helper !== undefined && alive(helper)) process.kill(helper, "SIGKILL");
      spawnSync("xdotool", ["keyup", "Shift_L", "mouseup", "1"], { env: { ...process.env, DISPLAY: display } });
      await waitFor("nothing down after letting go by hand", nothingDown, 4_000);
      await bench.dispose();
    }
  }, 60_000);

  /* W3A-32: a batch cancelled before it is sent is refused whole, and nothing reaches the server. */
  it("a batch whose signal was aborted before run(), or in the same tick, types nothing (W3A-32)", async () => {
    const bench = await x11Bench({ display });
    try {
      const window = await bench.open("in", { x: 100, y: 100, width: 400, height: 300 });
      await bench.focus(window);
      await bench.clear();
      const batch = { events: [{ type: "type" as const, text: "sent anyway" }], guard: { view: { all: true }, pointer: { all: true }, keyboard: { all: true }, excluded: {} } };
      const cancelled = [{ index: 0, type: "type", status: "failed", code: "CANCELLED", reason: "Cancelled. Nothing more was sent." }];
      const before = new AbortController();
      before.abort();
      expect(await bench.x11.run(batch, before.signal)).toEqual(cancelled);
      const sameTick = new AbortController();
      const running = bench.x11.run(batch, sameTick.signal);
      sameTick.abort();
      expect(await running).toEqual(cancelled);
      await bench.settle();
      const keys = (await bench.received(window)).filter((one) => one.kind.startsWith("key"));
      note(`fault cancelled before it was sent\tkey events the window received: ${String(keys.length)}`);
      expect(keys, "keys reached the window").toEqual([]);
      expect(nothingDown()).toBe(true);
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

  /*
   * What `yam stop` does for a helper its owner cannot end (design §8,
   * W3A-31): a helper stopped with SIGSTOP is ended at once, by its pid and
   * start, and what it noted pressed is let go of — "this needs no broker: a
   * broker whose own loop is blocked cannot end its helper". Killed while its
   * owner's loop is blocked, the helper is a zombie until that owner reaps it,
   * and a zombie keeps its pid and start: the release-only helper took it for
   * a helper still running and let go of nothing, so Shift and button 1 stayed
   * down until the owner's loop ran again — 3 s, for a broker blocked 3 s (the
   * wave 3b verification's checker "stop").
   */
  it("yam stop's code ends a helper stopped with SIGSTOP and lets go of what it noted, while its owner's loop is blocked (W3A-31)", async () => {
    const state = mkdtempSync(join(tmpdir(), "yam-x11-blocked-owner-"));
    cleanups.push(() => rmSync(state, { recursive: true, force: true }));
    const bench = await x11Bench({ display });
    let owner: ReturnType<typeof spawn> | undefined;
    let helper: number | undefined;
    try {
      const window = await bench.open("in", { x: 100, y: 100, width: 400, height: 300 });
      await bench.focus(window);
      const box = JSON.stringify([window.box.x, window.box.y, window.box.width, window.box.height]);
      // The owner presses Shift and button 1, then blocks its own loop for 8 s, as a broker busy in a synchronous call does.
      owner = spawn(process.execPath, [join(HERE, "owner.mjs"), "--display", display, "--state", state, "--box", box, "--block", "8000"], { env: { ...process.env, DISPLAY: display }, stdio: ["ignore", "pipe", "pipe"] });
      const lines: string[] = [];
      createInterface({ input: owner.stdout! }).on("line", (line) => lines.push(line));
      await waitFor("the owner ready", () => lines.some((line) => line.includes('"ready"')), 15_000);
      helper = (JSON.parse(lines.find((line) => line.includes('"ready"'))!) as { helper: number }).helper;
      await waitFor("Shift and button 1 down", down);
      process.kill(helper, "SIGSTOP");
      const stoppedAt = Date.now();
      const ended = await endHelpersStillHolding(state);
      const took = await waitFor("nothing down", nothingDown, 2_000).catch(() => undefined);
      const unblockedFirst = lines.some((line) => line.includes('"unblocked"'));
      note(`fault hung, owner blocked 8 s, yam stop's code\tended ${JSON.stringify(ended)}\t${took === undefined ? "still down 2000 ms after it" : `${String(Date.now() - stoppedAt)} ms from SIGSTOP to nothing down`}\tthe owner unblocked first: ${String(unblockedFirst)}\tload ${loadNow()}`);
      expect(ended.ended, "the stopped helper was not ended").toEqual([helper]);
      expect(took, "Shift and button 1 still down 2 s after yam stop's code ran, its owner still blocked").toBeDefined();
      expect(unblockedFirst, "the owner's loop ran again first: it, not yam stop, let go").toBe(false);
      expect(ended.released.flatMap((one) => one.names)).toEqual(expect.arrayContaining(["Shift_L", "button 1"]));
    } finally {
      owner?.kill("SIGKILL");
      if (helper !== undefined && alive(helper)) process.kill(helper, "SIGKILL");
      spawnSync("xdotool", ["keyup", "Shift_L", "mouseup", "1"], { env: { ...process.env, DISPLAY: display } });
      await waitFor("nothing down after letting go by hand", nothingDown, 4_000);
      await bench.dispose();
    }
  }, 60_000);

  /*
   * W3B-88's own line, in `yam stop`'s code: a helper that died and that
   * nobody has reaped — its owner stopped, or a container's first process
   * that reaps nothing — is a zombie with its pid and start still in /proc.
   * It is gone: there is nothing to end, only its note to let go of. Taken for
   * a helper still holding, it was "ended" (a SIGKILL to a zombie, which
   * fails nothing) and counted, and `yam stop` said it had ended a screen
   * helper that had stopped answering. What it noted is let go of either way
   * (W3B-81's still_running in the release-only helper), so only this case
   * tells the line's absence.
   */
  it("yam stop's code ends no zombie: it is gone, and only what it noted is let go of (W3A-30, W3B-88)", async () => {
    const state = mkdtempSync(join(tmpdir(), "yam-x11-zombie-stop-"));
    cleanups.push(() => rmSync(state, { recursive: true, force: true }));
    const bench = await x11Bench({ display });
    let owner: ReturnType<typeof spawn> | undefined;
    let helper: number | undefined;
    const stateOf = (pid: number): string => {
      try {
        const stat = readFileSync(`/proc/${String(pid)}/stat`, "utf8");
        return stat.slice(stat.lastIndexOf(")") + 2, stat.lastIndexOf(")") + 3);
      } catch {
        return "gone";
      }
    };
    try {
      const window = await bench.open("in", { x: 100, y: 100, width: 400, height: 300 });
      await bench.focus(window);
      const box = JSON.stringify([window.box.x, window.box.y, window.box.width, window.box.height]);
      owner = spawn(process.execPath, [join(HERE, "owner.mjs"), "--display", display, "--state", state, "--box", box], { env: { ...process.env, DISPLAY: display }, stdio: ["ignore", "pipe", "pipe"] });
      const lines = createInterface({ input: owner.stdout! });
      const ready = await new Promise<{ helper: number }>((done) => lines.once("line", (line) => done(JSON.parse(line) as { helper: number })));
      helper = ready.helper;
      await waitFor("Shift and button 1 down", down);
      // The owner stopped, so it neither reaps its helper nor starts a replacement; the helper killed: a zombie.
      owner.kill("SIGSTOP");
      process.kill(helper, "SIGKILL");
      await waitFor("the helper a zombie", () => stateOf(helper!) === "Z", 4_000);
      const ended = await endHelpersStillHolding(state);
      const took = await waitFor("nothing down", nothingDown, 2_000).catch(() => undefined);
      note(`fault zombie, yam stop's code\tended ${JSON.stringify(ended)}\t${took === undefined ? "still down 2000 ms after it" : "nothing down"}\tload ${loadNow()}`);
      expect(ended.ended, "a zombie, gone already, was ended as a helper still holding").toEqual([]);
      expect(took, "Shift and button 1 still down 2 s after yam stop's code ran").toBeDefined();
      expect(ended.released.flatMap((one) => one.names)).toEqual(expect.arrayContaining(["Shift_L", "button 1"]));
    } finally {
      owner?.kill("SIGKILL");
      if (helper !== undefined && alive(helper)) process.kill(helper, "SIGKILL");
      spawnSync("xdotool", ["keyup", "Shift_L", "mouseup", "1"], { env: { ...process.env, DISPLAY: display } });
      await waitFor("nothing down after letting go by hand", nothingDown, 4_000);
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
    ["release-at-end", `    released = release_all(keep)\n`, `    released = {"keys": [], "buttons": []}\n`],
    ["release-on-refusal", `    released = release_all(keep)\n`, `    released = release_all(keep) if failed is None else {"keys": [], "buttons": []}\n`],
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

