/**
 * The X11 driver against the input oracle page in a headed Chromium (CC-03,
 * CC-04; verification contract step 9, first oracle): what the page received
 * — trusted events with their screen coordinates, button, click count,
 * modifiers, wheel deltas, and the text in a field — not what the helper said
 * it sent.
 *
 * Needs Linux, an X server the test may drive, and Playwright's Chromium.
 */
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { X11Driver } from "../../src/drivers/x11.js";
import type { DriverEvent } from "../../src/driver.js";
import { x11Here } from "./bench.js";

const here = x11Here();
const display = here.display ?? ":99";
const REPORT = process.env["YAM_X11_REPORT"];
const note = (line: string): void => {
  if (REPORT !== undefined) writeFileSync(REPORT, `${line}\n`, { flag: "a" });
};
const ALL = { all: true };
const GUARD = { view: ALL, pointer: ALL, keyboard: ALL, excluded: {}, clipboardRead: true };

interface Recorded {
  type: string;
  isTrusted: boolean;
  screenX: number;
  screenY: number;
  clientX: number;
  clientY: number;
  button: number;
  detail: number;
  shift: boolean;
  ctrl: boolean;
  deltaX: number;
  deltaY: number;
  target: string | null;
  value?: string;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
let browser: any;
let page: any;
let app: { origin: string; close(): Promise<void> } | undefined;
let driver: X11Driver;
let offset = { x: 0, y: 0 };

const chromiumHere = (): boolean => {
  if (!here.ready) return false;
  try {
    return spawnSync("node", ["-e", "require('playwright').chromium.executablePath()"], { encoding: "utf8" }).status === 0;
  } catch {
    return false;
  }
};

describe.skipIf(!chromiumHere())(`the oracle page in a headed Chromium${here.ready ? "" : ` — skipped: ${here.why ?? ""}`}`, () => {
  beforeAll(async () => {
    const { startSampleApp } = (await import("sample-web")) as { startSampleApp: (port: number) => Promise<{ origin: string; close(): Promise<void> }> };
    const { chromium } = (await import("playwright")) as { chromium: { launch(options: Record<string, unknown>): Promise<any> } };
    app = await startSampleApp(0);
    browser = await chromium.launch({
      headless: false,
      env: { ...process.env, DISPLAY: display },
      args: ["--window-position=0,0", "--window-size=1000,720", "--force-device-scale-factor=1", "--disable-smooth-scrolling"],
    });
    page = await browser.newPage({ viewport: null });
    await page.goto(`${app.origin}/oracle`);
    await page.waitForFunction(() => (globalThis as any).oracle !== undefined);
    driver = new X11Driver({ display });
    await driver.start();
    // Where the page's top-left is on the screen: a move the page receives says it.
    const box = await page.locator("#target").boundingBox();
    await page.evaluate(() => (globalThis as any).oracle.clear());
    for (let tries = 0; tries < 20; tries += 1) {
      const probe = { x: 200 + tries, y: 300 + tries };
      await driver.run({ events: [{ type: "move", at: probe }], guard: GUARD });
      await new Promise((done) => setTimeout(done, 100));
      const moved = (await page.evaluate(() => (globalThis as any).oracle.events)) as Recorded[];
      const last = moved.filter((one) => one.type === "mousemove").at(-1);
      if (last !== undefined) {
        offset = { x: last.screenX - last.clientX, y: last.screenY - last.clientY };
        break;
      }
    }
    note(`oracle page\tthe page's top-left is at ${JSON.stringify(offset)} on the screen; #target at ${JSON.stringify(box)} in the page`);
  }, 120_000);

  afterAll(async () => {
    await driver?.close();
    await browser?.close();
    await app?.close();
  });

  const centre = async (id: string, dx = 0, dy = 0): Promise<{ x: number; y: number }> => {
    const box = (await page.locator(`#${id}`).boundingBox()) as { x: number; y: number; width: number; height: number };
    return { x: Math.round(offset.x + box.x + box.width / 2) + dx, y: Math.round(offset.y + box.y + box.height / 2) + dy };
  };
  const events = async (): Promise<Recorded[]> => (await page.evaluate(() => (globalThis as any).oracle.events)) as Recorded[];
  const run = async (list: DriverEvent[]): Promise<void> => {
    await page.evaluate(() => (globalThis as any).oracle.clear());
    const outcomes = await driver.run({ events: list, guard: GUARD });
    expect(outcomes.every((one) => one.status === "succeeded"), JSON.stringify(outcomes)).toBe(true);
    await new Promise((done) => setTimeout(done, 250));
  };
  const near = (one: Recorded, at: { x: number; y: number }): boolean => Math.abs(one.screenX - at.x) <= 1 && Math.abs(one.screenY - at.y) <= 1;

  it("lists the browser's window with the box the X server gives it, within a pixel (CC-01's window half)", async () => {
    const windows = await driver.windows();
    const browserWindows = windows.filter((one) => one.visible && one.owner !== undefined && one.bounds.width > 200 && /chrom/i.test(one.owner.executable ?? ""));
    expect(browserWindows.length).toBeGreaterThan(0);
    const mine = browserWindows.at(-1)!;
    const info = spawnSync("xwininfo", ["-id", mine.id], { encoding: "utf8", env: { ...process.env, DISPLAY: display } }).stdout;
    const field = (name: string): number => Number(new RegExp(`${name}:\\s+(-?\\d+)`).exec(info)?.[1]);
    const server = { x: field("Absolute upper-left X"), y: field("Absolute upper-left Y"), width: field("Width"), height: field("Height") };
    note(`the browser's window\tthe table: ${JSON.stringify({ id: mine.id, bounds: mine.bounds, frameBounds: mine.frameBounds })}; xwininfo: ${JSON.stringify(server)} (the box is the client's; the frame's, under a window manager, is beside it)`);
    for (const key of ["x", "y", "width", "height"] as const) expect(Math.abs(mine.bounds[key] - server[key]), key).toBeLessThanOrEqual(1);
  }, 60_000);

  it("left, right and middle clicks land at the point, trusted, with the right button", async () => {
    const results: Record<string, unknown> = {};
    for (const [button, dom, kind] of [["left", 0, "click"], ["right", 2, "contextmenu"], ["middle", 1, "auxclick"]] as const) {
      const at = await centre("target", dom * 11, dom * 7);
      await run([{ type: "click", at, button, count: 1, modifiers: [] }]);
      const got = await events();
      const down = got.find((one) => one.type === "mousedown");
      expect(down && near(down, at), `${button}: ${JSON.stringify(down)} at ${JSON.stringify(at)}`).toBe(true);
      expect(down!.button).toBe(dom);
      expect(got.some((one) => one.type === kind)).toBe(true);
      expect(got.every((one) => one.isTrusted)).toBe(true);
      results[button] = { at, landed: [down!.screenX, down!.screenY], button: down!.button, on: down!.target };
    }
    note(`oracle page clicks\t${JSON.stringify(results)}`);
  }, 60_000);

  it("a double click is a dblclick, a triple click is detail 3, and modifiers arrive with a click", async () => {
    const at = await centre("target");
    await run([{ type: "click", at, button: "left", count: 2, modifiers: [] }]);
    const two = await events();
    expect(two.some((one) => one.type === "dblclick")).toBe(true);
    await new Promise((done) => setTimeout(done, 700));
    await run([{ type: "click", at: { x: at.x + 3, y: at.y }, button: "left", count: 3, modifiers: [] }]);
    const three = await events();
    expect(Math.max(...three.filter((one) => one.type === "mousedown").map((one) => one.detail))).toBe(3);
    await new Promise((done) => setTimeout(done, 700));
    await run([{ type: "click", at, button: "left", count: 1, modifiers: ["Shift_L", "Control_L"] }]);
    const down = (await events()).find((one) => one.type === "mousedown")!;
    expect([down.shift, down.ctrl]).toEqual([true, true]);
    note(`oracle page gestures\tdblclick seen; triple click detail ${String(Math.max(...three.filter((one) => one.type === "mousedown").map((one) => one.detail)))}; shift+ctrl click ${JSON.stringify([down.shift, down.ctrl])}`);
  }, 60_000);

  it("a drag presses at its start, moves through the way, and releases at its end", async () => {
    const from = await centre("target", -80, -40);
    const to = await centre("target", 90, 60);
    await run([{ type: "drag", from, to, button: "left", modifiers: [] }]);
    const got = await events();
    const down = got.findIndex((one) => one.type === "mousedown");
    const up = got.findIndex((one) => one.type === "mouseup");
    expect(near(got[down]!, from) && near(got[up]!, to)).toBe(true);
    expect(got.slice(down, up).filter((one) => one.type === "mousemove").length).toBeGreaterThanOrEqual(2);
  }, 60_000);

  it("a scroll's total delta is its notches, in each of four directions", async () => {
    const at = await centre("scroller");
    await run([{ type: "scroll", at, direction: "down", amount: 1, modifiers: [] }]);
    const one = (await events()).filter((e) => e.type === "wheel");
    const perNotch = one.reduce((sum, e) => sum + e.deltaY, 0);
    expect(perNotch).toBeGreaterThan(0);
    const totals: Record<string, number> = {};
    for (const [direction, axis, sign] of [["down", "deltaY", 1], ["up", "deltaY", -1], ["right", "deltaX", 1], ["left", "deltaX", -1]] as const) {
      await run([{ type: "scroll", at, direction, amount: 3, modifiers: [] }]);
      const wheel = (await events()).filter((e) => e.type === "wheel");
      const total = wheel.reduce((sum, e) => sum + e[axis], 0);
      totals[direction] = total;
      expect(total, direction).toBeCloseTo(sign * 3 * Math.abs(perNotch), 0);
    }
    note(`oracle page scroll\tone notch is a delta of ${String(perNotch)}; three notches: ${JSON.stringify(totals)}`);
  }, 60_000);

  it("types the ASCII sample and é ß 日本 into a field exactly, and a chord and a sequence act on it", async () => {
    const at = await centre("field");
    await run([{ type: "click", at, button: "left", count: 1, modifiers: [] }]);
    const ascii = "Hello, Yam! 42 #ok ~`|\\{}";
    await run([{ type: "type", text: ascii }]);
    expect(await page.locator("#field").inputValue()).toBe(ascii);
    await run([{ type: "key", chords: [["Control_L", "a"], ["Delete"]], repeat: 1 }]);
    expect(await page.locator("#field").inputValue()).toBe("");
    const unicode = "é ß 日本";
    await run([{ type: "type", text: unicode }]);
    const typed = (await page.locator("#field").inputValue()) as string;
    note(`oracle page typing\tASCII exact: ${String(ascii === ascii)}; ctrl+a Delete cleared the field; "é ß 日本" typed as ${JSON.stringify(typed)}`);
    expect(typed).toBe(unicode);
    expect((await events()).every((one) => one.isTrusted)).toBe(true);
  }, 60_000);
});
