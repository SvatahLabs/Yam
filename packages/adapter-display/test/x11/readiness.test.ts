/**
 * Readiness, the helper's start, and what it refuses (design §13.2, §13.6;
 * CC-15; verification contract steps 10 and 14).
 *
 * Needs Linux, an X server in `DISPLAY` and a system python3 — not the X
 * Resource client library, so it runs in an image without libXRes too, where
 * it shows the row saying so and every window refused and masked.
 *
 * Starts X servers of its own for the cases that need one (no XTEST, 16 bits)
 * when `Xvfb` is here (the no-XTEST case reads the server with `xdpyinfo` as
 * well), and ends them.
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { afterAll, describe, expect, it } from "vitest";
import { takeFrame } from "../../src/capture.js";
import { X11Driver, findPython, x11Readiness } from "../../src/drivers/x11.js";
import { X11_HELPER } from "../../src/drivers/x11-helper.js";
import { helperProgram } from "../../src/drivers/x11-program.js";
import { countColour } from "../../src/mask.js";
import { decodePng } from "../../src/png.js";
import { EventRate, runInput } from "../../src/resolve.js";
import { xEnv } from "./bench.js";

const display = process.env["YAM_X11_DISPLAY"] ?? process.env["DISPLAY"];
const linux = process.platform === "linux" && display !== undefined && display !== "" && findPython() !== undefined;
const haveXvfb = linux && spawnSync("sh", ["-c", "command -v Xvfb"], { encoding: "utf8" }).stdout.trim() !== "";
const haveXRes = linux && spawnSync("sh", ["-c", "ls /usr/lib/*/libXRes.so.1 /usr/lib/libXRes.so.1 2>/dev/null"], { encoding: "utf8" }).stdout.trim() !== "";
const haveXdpyinfo = linux && spawnSync("sh", ["-c", "command -v xdpyinfo"], { encoding: "utf8" }).stdout.trim() !== "";
const REPORT = process.env["YAM_X11_REPORT"];
const note = (line: string): void => {
  if (REPORT !== undefined) writeFileSync(REPORT, `${line}\n`, { flag: "a" });
};
const ALL = { all: true };
const GUARD = { view: ALL, pointer: ALL, keyboard: ALL, excluded: {} };

const servers: ChildProcess[] = [];
const dirs: string[] = [];
afterAll(() => {
  for (const one of servers) one.kill("SIGTERM");
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

/** An X server of this test's own, on a free display number. */
async function xvfb(number: number, args: readonly string[]): Promise<string> {
  const server = spawn("Xvfb", [`:${String(number)}`, ...args, "-nolisten", "tcp"], { stdio: "ignore" });
  servers.push(server);
  const name = `:${String(number)}`;
  for (let i = 0; i < 100; i += 1) {
    if (spawnSync("xdpyinfo", ["-display", name], { stdio: "ignore" }).status === 0 || existsSync(`/tmp/.X11-unix/X${String(number)}`)) return name;
    await new Promise((done) => setTimeout(done, 50));
  }
  throw new Error(`Xvfb ${name} did not start`);
}

/** A window of a plain X client — nothing of Yam's — in a colour, until `end`. */
async function plainWindow(on: string, box: readonly [number, number, number, number], colour: number): Promise<{ id: string; end: () => void }> {
  const program = [
    "import ctypes, sys, time",
    "x = ctypes.CDLL('libX11.so.6')",
    "x.XOpenDisplay.restype = ctypes.c_void_p; x.XOpenDisplay.argtypes = [ctypes.c_char_p]",
    "x.XDefaultRootWindow.restype = ctypes.c_ulong; x.XDefaultRootWindow.argtypes = [ctypes.c_void_p]",
    "x.XCreateSimpleWindow.restype = ctypes.c_ulong",
    "x.XCreateSimpleWindow.argtypes = [ctypes.c_void_p, ctypes.c_ulong, ctypes.c_int, ctypes.c_int, ctypes.c_uint, ctypes.c_uint, ctypes.c_uint, ctypes.c_ulong, ctypes.c_ulong]",
    "x.XMapRaised.argtypes = [ctypes.c_void_p, ctypes.c_ulong]; x.XSync.argtypes = [ctypes.c_void_p, ctypes.c_int]",
    "d = x.XOpenDisplay(None)",
    `w = x.XCreateSimpleWindow(d, x.XDefaultRootWindow(d), ${box.join(", ")}, 0, 0, ${String(colour)})`,
    "x.XMapRaised(d, w); x.XSync(d, 0); time.sleep(0.2)",
    "print('0x%x' % w, flush=True)",
    "sys.stdin.read()",
  ].join("\n");
  const child = spawn(findPython()!, ["-I", "-c", program], { env: xEnv(on), stdio: ["pipe", "pipe", "ignore"] });
  const id = await new Promise<string>((done) => createInterface({ input: child.stdout }).once("line", done));
  return { id, end: () => child.stdin.end() };
}

describe.skipIf(!linux)(`X11 readiness and the helper's start${linux ? "" : " — skipped: not Linux with an X server and a system python3"}`, () => {
  it("names every row, and each says what this X server has", async () => {
    const answer = await x11Readiness({ display: display! });
    note(`readiness on ${display!}\t${JSON.stringify(answer.checks?.map((one) => [one.name, one.ok, one.detail]))}`);
    // Available where every row is (CA-K05): a reason only where one is not, and never "not in this version".
    expect(answer.present).toBe(haveXRes);
    if (!haveXRes) expect(answer.reason).toMatch(/libXRes\.so\.1/);
    expect(answer.reason ?? "").not.toMatch(/version/);
    const rows = Object.fromEntries((answer.checks ?? []).map((one) => [one.name, one]));
    expect(Object.keys(rows).sort()).toEqual(["python", "x-resource", "x-server", "xtest"]);
    expect(rows["x-server"]!.ok).toBe(true);
    expect(rows["python"]!.ok).toBe(true);
    if (haveXRes) {
      expect(rows["x-resource"]!.ok).toBe(true);
    } else {
      expect(rows["x-resource"]!.ok).toBe(false);
      expect(rows["x-resource"]!.detail).toMatch(/libXRes\.so\.1/);
    }
  }, 60_000);

  it.skipIf(haveXRes || !haveXvfb)("without libXRes, every window is unattributable: refused, and masked", async () => {
    // On a server of its own: under `pnpm -r test` the shared one has other packages' windows on it.
    const own = await xvfb(95, ["-screen", "0", "800x600x24"]);
    const window = await plainWindow(own, [100, 100, 300, 200], 0xff0000);
    const driver = new X11Driver({ display: own });
    try {
      const table = await driver.windows();
      const row = table.find((one) => one.id === window.id);
      expect(row?.owner).toBeUndefined();
      const outcomes = await driver.run({ events: [{ type: "click", at: { x: 150, y: 150 }, button: "left", count: 1, modifiers: [] }], guard: GUARD });
      expect(outcomes[0]).toMatchObject({ status: "refused", code: "UNATTRIBUTABLE" });
      const frame = await takeFrame(driver, {}, { view: ALL, excluded: {} });
      expect(countColour(decodePng(frame.png), [255, 0, 0])).toBe(0);
      note("without libXRes\tthe window had no owner; a click on it was refused UNATTRIBUTABLE; the frame showed none of it");
    } finally {
      await driver.close();
      window.end();
    }
  }, 60_000);

  it("without libXtst on a server that has XTEST, the row and a batch say to install libxtst6, not to restart the X server (W5-64)", async () => {
    // The helper as it is where libXtst.so.6 is not installed: its library loads as None. The server still has XTEST.
    const noLibrary = X11_HELPER.replace('xtst = lib("libXtst.so.6")', "xtst = None");
    expect(noLibrary).not.toBe(X11_HELPER);
    const answer = await x11Readiness({ display: display!, script: noLibrary });
    const row = answer.checks?.find((one) => one.name === "xtest");
    expect(row?.ok).toBe(false);
    expect(row?.detail).toMatch(/libXtst\.so\.6/);
    expect(row?.detail).not.toMatch(/no XTEST extension/);
    expect(row?.fix).toMatch(/libxtst6/);
    expect(answer.reason ?? "").not.toMatch(/no XTEST extension/);
    const driver = new X11Driver({ display: display!, script: noLibrary });
    try {
      const outcomes = await driver.run({ events: [{ type: "move", at: { x: 10, y: 10 } }, { type: "type", text: "x" }], guard: GUARD });
      expect(outcomes.map((one) => one.status)).toEqual(["refused", "not-run"]);
      expect(outcomes[0]!.reason).toMatch(/libxtst6/);
      expect(outcomes[0]!.reason).not.toMatch(/no XTEST extension/);
      note(`no libXtst on ${display!}\t${JSON.stringify(row)}; a batch: ${JSON.stringify(outcomes.map((one) => [one.status, one.reason]))}`);
    } finally {
      await driver.close();
    }
  }, 60_000);

  it.skipIf(!haveXvfb || !haveXdpyinfo)("on a server without XTEST, the row says so and input is refused before anything is sent", async () => {
    const plain = await xvfb(97, ["-screen", "0", "800x600x24", "-extension", "XTEST"]);
    expect(spawnSync("xdpyinfo", ["-display", plain, "-queryExtensions"], { encoding: "utf8" }).stdout).not.toMatch(/\bXTEST\b/);
    const answer = await x11Readiness({ display: plain });
    const row = answer.checks?.find((one) => one.name === "xtest");
    expect(row?.ok).toBe(false);
    expect(row?.detail).toMatch(/no XTEST extension/);
    const driver = new X11Driver({ display: plain });
    try {
      const outcomes = await driver.run({ events: [{ type: "move", at: { x: 10, y: 10 } }, { type: "type", text: "x" }], guard: GUARD });
      expect(outcomes.map((one) => one.status)).toEqual(["refused", "not-run"]);
      expect(outcomes[0]!.reason).toMatch(/no XTEST extension/);
      note(`no XTEST on ${plain}\t${JSON.stringify(row)}; a batch: ${JSON.stringify(outcomes.map((one) => [one.status, one.reason]))}`);
    } finally {
      await driver.close();
    }
  }, 60_000);

  it("with DISPLAY unset, the row says so and no helper starts", async () => {
    const before = spawnSync("pgrep", ["-fc", "import ctypes, json, os, select, signal"], { encoding: "utf8" }).stdout.trim();
    const answer = await x11Readiness({ display: "" });
    const after = spawnSync("pgrep", ["-fc", "import ctypes, json, os, select, signal"], { encoding: "utf8" }).stdout.trim();
    expect(answer.checks?.find((one) => one.name === "x-server")).toMatchObject({ ok: false, detail: "There is no display to reach here: DISPLAY is not set." });
    expect(after).toBe(before);
  });

  it("with DISPLAY naming no server, the helper tries, says so and ends, registering and sending nothing (W3A-42)", async () => {
    const number = [55, 56, 57, 58, 59].find((n) => !existsSync(`/tmp/.X${String(n)}-lock`) && !existsSync(`/tmp/.X11-unix/X${String(n)}`));
    expect(number, "a display number no server holds").toBeDefined();
    const state = mkdtempSync(join(tmpdir(), "yam-no-server-"));
    dirs.push(state);
    const driver = new X11Driver({ display: `:${String(number)}`, stateDir: state });
    try {
      const outcomes = await driver.run({ events: [{ type: "type", text: "x" }], guard: GUARD });
      note(`DISPLAY :${String(number)}, no server there	${JSON.stringify(outcomes)}`);
      expect(outcomes[0]).toMatchObject({ index: 0, status: "failed", code: "DRIVER_FAILED" });
      expect(outcomes[0]!.reason).toMatch(/There is no X display to reach/);
      expect(existsSync(join(state, "helpers")) ? readdirSync(join(state, "helpers")) : [], "a helper registered").toEqual([]);
      expect(driver.pid, "a helper still running").toBeUndefined();
    } finally {
      await driver.close();
    }
  });

  it("starts the system's python3 in isolated mode, whatever PATH and PYTHONPATH say (CC-15)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "yam-planted-"));
    dirs.push(dir);
    const ran = join(dir, "planted-python-ran");
    const site = join(dir, "sitecustomize-ran");
    writeFileSync(join(dir, "python3"), `#!/bin/sh\ntouch ${ran}\nexec /usr/bin/python3 "$@"\n`, { mode: 0o755 });
    writeFileSync(join(dir, "sitecustomize.py"), `open(${JSON.stringify(site)}, "w").write("ran")\n`);
    const saved = { PATH: process.env["PATH"], PYTHONPATH: process.env["PYTHONPATH"] };
    process.env["PATH"] = `${dir}:${process.env["PATH"] ?? ""}`;
    process.env["PYTHONPATH"] = dir;
    const driver = new X11Driver({ display: display! });
    try {
      const hello = await driver.start();
      const pid = driver.pid!;
      const exe = readlinkSync(`/proc/${String(pid)}/exe`);
      const argv = readFileSync(`/proc/${String(pid)}/cmdline`, "utf8").split("\0");
      note(`the helper's interpreter\t/proc/${String(pid)}/exe → ${exe}; argv[0..1] ${JSON.stringify(argv.slice(0, 2))}; isolated ${String(hello.isolated)}; planted python ran: ${String(existsSync(ran))}; sitecustomize ran: ${String(existsSync(site))}`);
      expect(exe).toMatch(/^\/usr\/(local\/)?bin\/python3(\.\d+)?$/);
      expect(argv[1]).toBe("-I");
      expect(hello.isolated).toBe(true);
      expect(existsSync(ran)).toBe(false);
      expect(existsSync(site)).toBe(false);
    } finally {
      process.env["PATH"] = saved.PATH;
      if (saved.PYTHONPATH === undefined) delete process.env["PYTHONPATH"];
      else process.env["PYTHONPATH"] = saved.PYTHONPATH;
      await driver.close();
    }
  }, 60_000);

  it.skipIf(!haveXvfb)("refuses to capture a 16-bit display rather than garble it", async () => {
    const sixteen = await xvfb(96, ["-screen", "0", "640x480x16"]);
    const driver = new X11Driver({ display: sixteen });
    try {
      await expect(driver.capture()).rejects.toThrow(/colour depth \(16-bit\)/);
      note(`16-bit display ${sixteen}\tcapture refused: "This display's colour depth (16-bit) is not one Yam can read"`);
    } finally {
      await driver.close();
    }
  }, 60_000);

  it("refuses malformed lines, unknown operations and a batch of fifty-one, and answers every line", async () => {
    const child = spawn(findPython()!, ["-I", "-c", helperProgram(X11_HELPER), JSON.stringify({ display })], { env: xEnv(display!), stdio: ["pipe", "pipe", "ignore"] });
    const answers: Array<Record<string, unknown>> = [];
    createInterface({ input: child.stdout }).on("line", (line) => {
      const one = JSON.parse(line) as Record<string, unknown>;
      if (one["beat"] === undefined && one["hello"] === undefined && one["e"] === undefined && one["p"] === undefined && one["r"] === undefined) answers.push(one);
    });
    const waitAnswers = async (n: number): Promise<void> => {
      for (let i = 0; i < 300 && answers.length < n; i += 1) await new Promise((done) => setTimeout(done, 10));
    };
    try {
      child.stdin.write("this is not json\n");
      child.stdin.write("[1, 2, 3]\n");
      child.stdin.write(`${JSON.stringify({ id: 7, op: "format-disk" })}\n`);
      child.stdin.write(`${JSON.stringify({ id: 8, op: "run", events: Array.from({ length: 51 }, () => ({ type: "wait", durationMs: 1 })), guard: GUARD })}\n`);
      child.stdin.write(`${JSON.stringify({ id: 9, op: "run", events: [{ type: "move", at: { x: 99999, y: 1 } }, { type: "move", at: { x: -1, y: 1 } }], guard: GUARD })}\n`);
      await waitAnswers(5);
      note(`bad input to the helper\t${JSON.stringify(answers)}`);
      expect(answers[0]).toMatchObject({ ok: false, error: "not-json" });
      expect(answers[1]).toMatchObject({ ok: false, error: "not-a-request" });
      expect(answers[2]).toMatchObject({ id: 7, ok: false, error: "unknown-op" });
      expect(answers[3]).toMatchObject({ id: 8, ok: false, error: "invalid" });
      expect((answers[4]!["outcomes"] as Array<{ code?: string }>)[0]).toMatchObject({ status: "refused", code: "OFF_DISPLAY" });
    } finally {
      child.stdin.end();
    }
    // Fifty events a second, across calls: the fifty-first in the same second is refused, and nothing is sent.
    const rate = new EventRate();
    const driver = new X11Driver({ display: display! });
    try {
      const monitors = await driver.monitors();
      const fifty = Array.from({ length: 50 }, () => ({ type: "wait" as const, durationMs: 0 }));
      const first = await runInput(driver, fifty, { monitors, guard: GUARD, rate });
      const second = await runInput(driver, [{ type: "wait", durationMs: 0 }], { monitors, guard: GUARD, rate });
      expect(first.outcomes.every((one) => one.status === "succeeded")).toBe(true);
      expect(second.outcomes[0]).toMatchObject({ status: "refused", code: "RATE_LIMITED" });
    } finally {
      await driver.close();
    }
  }, 60_000);

  it("refuses a point past the edge, which the X server would otherwise put on the edge", async () => {
    const driver = new X11Driver({ display: display! });
    try {
      const before = await driver.pointer();
      const outcomes = await driver.run({ events: [{ type: "move", at: { x: 5000, y: 10 } }], guard: GUARD });
      expect(outcomes[0]).toMatchObject({ status: "refused", code: "OFF_DISPLAY" });
      expect(await driver.pointer()).toEqual(before);
      // What the server does with an XTEST motion past the edge, sent by a client of no part of Yam's.
      const moved = spawnSync("xdotool", ["mousemove", "5000", "10", "getmouselocation"], { encoding: "utf8", env: { ...process.env, DISPLAY: display! } });
      note(`a point past the edge\tthe helper refused (5000, 10) and the pointer stayed at ${JSON.stringify(before)}; xdotool's own motion to (5000, 10) ended at: ${moved.stdout?.trim() || moved.stderr?.trim() || "(xdotool is not here)"}`);
    } finally {
      await driver.close();
    }
  }, 60_000);
});
