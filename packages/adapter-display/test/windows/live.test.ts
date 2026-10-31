/**
 * The Windows driver against Windows itself (CA-D03; design §13.4), in the
 * Windows guest only: `YAM_WINDOWS_LIVE=1`, signed in at the console, the
 * display at 150 %. Never set on a computer a person is using: it moves the
 * pointer, though nothing here clicks or types. The conformance suite against
 * a native oracle, the elevated oracle and the measurements of
 * spikes/windows-helper.md are the guest harness's (p4), with each run's
 * output kept beside it.
 *
 *   $env:YAM_WINDOWS_LIVE = '1'
 *   pnpm --filter @svatah/yam-adapter-display exec vitest run test/windows/live.test.ts
 */
import { describe, expect, it } from "vitest";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WindowsDriver, windowsReadiness } from "../../src/drivers/windows.js";

const LIVE = process.platform === "win32" && process.env["YAM_WINDOWS_LIVE"] === "1";

describe.skipIf(!LIVE)("the Windows helper on Windows (YAM_WINDOWS_LIVE=1; CA-D03)", () => {
  it("is ready: Windows PowerShell 5.1 in full language mode, as you, at the console, unlocked, per-monitor DPI aware", async () => {
    const answer = await windowsReadiness();
    expect((answer.checks ?? []).map((one) => [one.name, one.ok, one.state])).toEqual([
      ["powershell", true, undefined],
      ["integrity", true, "as you"],
      ["session", true, "console"],
      ["desktop", true, undefined],
      ["dpi", true, undefined],
    ]);
  }, 60_000);

  it("names each monitor in physical pixels at a scale of 1, and captures the primary one at that size, its table bottom first", async () => {
    const state = mkdtempSync(join(tmpdir(), "yam-windows-live-"));
    const driver = new WindowsDriver({ stateDir: state });
    try {
      const hello = await driver.start();
      expect(hello.dpi).toBe("per-monitor-v2");
      const monitors = await driver.monitors();
      const primary = monitors.find((one) => one.id === "primary");
      expect(primary?.scaleFactor).toBe(1);
      const { image, windows } = await driver.capture("primary");
      expect([image.width, image.height]).toEqual([primary!.bounds.width, primary!.bounds.height]);
      // The table is Windows' Z order, bottom first; the foreground window is above the desktop's.
      const focused = await driver.focused();
      if (focused !== undefined) expect(windows.findIndex((one) => one.id === focused.id)).toBeGreaterThan(0);
      // Every showing window with an owner is named by the OS: an executable path and a start time.
      for (const one of windows.filter((row) => row.visible && row.owner !== undefined)) {
        expect(one.owner?.executable, one.id).toMatch(/^[A-Za-z]:\\|^\\\\/);
        expect(one.owner?.start, one.id).toMatch(/^\d+$/);
      }
    } finally {
      await driver.close();
      rmSync(state, { recursive: true, force: true });
    }
  }, 60_000);

  it("registers the stop chord, or says which program holds it", async () => {
    const state = mkdtempSync(join(tmpdir(), "yam-windows-live-"));
    const driver = new WindowsDriver({ stateDir: state });
    try {
      const chord = await driver.grabStop();
      expect(chord.registered || typeof chord.reason === "string").toBe(true);
    } finally {
      await driver.close();
      rmSync(state, { recursive: true, force: true });
    }
  }, 60_000);

  it("moves the pointer to the pixel asked for, at the centre and the corners of the virtual screen", async () => {
    const state = mkdtempSync(join(tmpdir(), "yam-windows-live-"));
    const driver = new WindowsDriver({ stateDir: state });
    try {
      const monitors = await driver.monitors();
      const all = monitors.map((one) => one.bounds);
      const left = Math.min(...all.map((one) => one.x));
      const top = Math.min(...all.map((one) => one.y));
      const right = Math.max(...all.map((one) => one.x + one.width)) - 1;
      const bottom = Math.max(...all.map((one) => one.y + one.height)) - 1;
      for (const at of [{ x: Math.round((left + right) / 2), y: Math.round((top + bottom) / 2) }, { x: left, y: top }, { x: right, y: bottom }]) {
        // Pointer moves are guarded like any event: every application is in scope for the pointer, nothing for the keys.
        const outcomes = await driver.run({ events: [{ type: "move", at }], guard: { view: { all: true }, pointer: { all: true }, keyboard: {}, excluded: {} }, person: true });
        if (outcomes[0]?.status !== "succeeded") continue; // a window of a higher integrity there: refused, and said so
        expect(await driver.pointer()).toEqual(at);
      }
    } finally {
      await driver.close();
      rmSync(state, { recursive: true, force: true });
    }
  }, 60_000);

  it("names Calculator's window by Calculator, not by the frame host that draws its frame (W5-43)", async () => {
    const state = mkdtempSync(join(tmpdir(), "yam-windows-live-"));
    const driver = new WindowsDriver({ stateDir: state });
    const isCalculator = (path: string | undefined): boolean => /\\CalculatorApp\.exe$/i.test(path ?? "");
    let calculator: number | undefined;
    try {
      spawn(join(process.env["SystemRoot"] ?? "C:\\Windows", "System32", "calc.exe"), { detached: true, stdio: "ignore" }).unref();
      for (let tries = 0; tries < 40 && calculator === undefined; tries += 1) {
        await new Promise((done) => setTimeout(done, 250));
        calculator = (await driver.windows()).find((one) => one.visible && isCalculator(one.owner?.executable))?.owner?.pid;
      }
      expect(calculator, "a showing window owned by CalculatorApp.exe").toBeDefined();
      // No showing frame is the host's with Calculator inside it.
      const hosts = (await driver.windows()).filter((one) => one.visible && /\\ApplicationFrameHost\.exe$/i.test(one.owner?.executable ?? ""));
      for (const one of hosts) expect(one.embedded?.some((inside) => isCalculator(inside.owner?.executable)) ?? false, one.id).toBe(false);
    } finally {
      if (calculator !== undefined) process.kill(calculator);
      await driver.close();
      rmSync(state, { recursive: true, force: true });
    }
  }, 60_000);

  it("names the element at the centre of Calculator by UI Automation, and nothing for another application (W5-44; CA-D06)", async () => {
    const state = mkdtempSync(join(tmpdir(), "yam-windows-live-"));
    const driver = new WindowsDriver({ stateDir: state });
    const isCalculator = (path: string | undefined): boolean => /\\CalculatorApp\.exe$/i.test(path ?? "");
    let calculator: number | undefined;
    try {
      spawn(join(process.env["SystemRoot"] ?? "C:\\Windows", "System32", "calc.exe"), { detached: true, stdio: "ignore" }).unref();
      let window: Awaited<ReturnType<WindowsDriver["windows"]>>[number] | undefined;
      for (let tries = 0; tries < 40 && window === undefined; tries += 1) {
        await new Promise((done) => setTimeout(done, 250));
        window = (await driver.windows()).find((one) => one.visible && isCalculator(one.owner?.executable));
      }
      expect(window, "a showing window owned by CalculatorApp.exe").toBeDefined();
      calculator = window!.owner!.pid;
      // Its centre, in physical pixels at 150 %: an element of Calculator's own, asked and answered in time.
      const centre = { x: Math.round(window!.bounds.x + window!.bounds.width / 2), y: Math.round(window!.bounds.y + window!.bounds.height / 2) };
      const asked = Date.now();
      const there = await driver.elementAt(centre, window!);
      expect(Date.now() - asked).toBeLessThan(2_500);
      expect(there.unavailable, "Calculator's own element at its centre").toBeUndefined();
      expect(there.element?.role).toMatch(/^[A-Za-z]+$/);
      // The same point asked about another application: nothing named.
      const other = { ...window!, owner: { ...window!.owner!, pid: process.pid } };
      expect((await driver.elementAt(centre, other)).unavailable).toMatch(/another application/);
    } finally {
      if (calculator !== undefined) process.kill(calculator);
      await driver.close();
      rmSync(state, { recursive: true, force: true });
    }
  }, 60_000);
});
