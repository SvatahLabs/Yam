/**
 * Two displays on one X server (CC-18; CA-D07).
 *
 * RandR 1.5 monitors set on one screen (`xrandr --setmonitor`), not Xinerama
 * over two screens: one screen is what a desktop with two monitors is today,
 * the window table and the pointer are the screen's, and Xvfb can be given
 * monitors at run time without a configuration file. `-noreset`, as Xvfb
 * otherwise starts again when its last client goes, and the monitors with
 * it. The left one takes the screen's output, as a monitor with none leaves
 * the output's own monitor listed beside it. An X server of this
 * file's own, so the suite's displays keep one monitor each; with openbox on
 * it when the suite runs with one.
 *
 * CC-18 is accepted when a two-display configuration passes CC-02's
 * property for both: here, frame points of each display land where the frame
 * says, by the oracle client that receives them, a frame names the display
 * it shows, and a point off a display is refused rather than carried onto
 * the other. An X root's origin is never negative: negative origins are the
 * macOS guest's to show, if it can have two displays.
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { takeFrame } from "../../src/capture.js";
import { runInput } from "../../src/resolve.js";
import type { GuardSet } from "../../src/scope.js";
import { x11Bench, x11Here } from "./bench.js";

const here = x11Here();
const REPORT = process.env["YAM_X11_REPORT"];
const note = (line: string): void => {
  if (REPORT !== undefined) writeFileSync(REPORT, `${line}\n`, { flag: "a" });
};

/** A display number nothing uses. */
function freeDisplay(): string | undefined {
  for (let n = 97; n > 80; n -= 1) if (!existsSync(`/tmp/.X11-unix/X${String(n)}`) && !existsSync(`/tmp/.X${String(n)}-lock`)) return `:${String(n)}`;
  return undefined;
}

const LEFT = { x: 0, y: 0, width: 1280, height: 800 };
const RIGHT = { x: 1280, y: 0, width: 1024, height: 768 };

describe.skipIf(!here.ready)(`two displays on one X server (CC-18)${here.ready ? "" : ` — skipped: ${here.why ?? ""}`}`, () => {
  const display = freeDisplay();
  const started: ChildProcess[] = [];
  let why: string | undefined;

  beforeAll(async () => {
    if (display === undefined) return void (why = "no free display number from :97 down");
    started.push(spawn("Xvfb", [display, "-screen", "0", "2304x800x24", "-ac", "-noreset"], { stdio: "ignore" }));
    const env = { ...process.env, DISPLAY: display };
    for (let i = 0; i < 100 && spawnSync("xdpyinfo", [], { env }).status !== 0; i += 1) await new Promise((done) => setTimeout(done, 100));
    for (const [name, box, output] of [["yam-left", LEFT, "screen"], ["yam-right", RIGHT, "none"]] as const) {
      // Width/mm × height/mm + x + y, and the output behind it.
      const set = spawnSync("xrandr", ["--setmonitor", name, `${String(box.width)}/300x${String(box.height)}/200+${String(box.x)}+${String(box.y)}`, output], { env, encoding: "utf8" });
      if (set.status !== 0) return void (why = `xrandr --setmonitor failed: ${set.stderr.trim()}`);
    }
    const listed = spawnSync("xrandr", ["--listmonitors"], { env, encoding: "utf8" }).stdout;
    if (!/Monitors: 2/.test(listed)) return void (why = `two monitors were set, and xrandr lists: ${listed.trim()}`);
    note(`two monitors on ${display}\t${listed.replace(/\s+/g, " ").trim()}`);
    if (process.env["YAM_X11_WM"] === "openbox") {
      started.push(spawn("openbox", ["--sm-disable"], { env, stdio: "ignore" }));
      for (let i = 0; i < 100 && !/window id/.test(spawnSync("xprop", ["-root", "_NET_SUPPORTING_WM_CHECK"], { env, encoding: "utf8" }).stdout); i += 1) await new Promise((done) => setTimeout(done, 100));
    }
  }, 60_000);

  afterAll(() => {
    for (const child of started.reverse()) child.kill("SIGTERM");
  });

  it("lists both with bounds and scale, frames each by name, and lands frame points on the display each frame shows", async () => {
    if (why !== undefined) throw new Error(why);
    const bench = await x11Bench({ display: display! });
    try {
      const monitors = await bench.driver.monitors();
      expect(monitors.map((one) => [one.id, one.bounds, one.scaleFactor])).toEqual([
        ["primary", LEFT, 1],
        ["yam-right", RIGHT, 1],
      ]);
      const guard: GuardSet = { view: { pids: [bench.apps.in.pid] }, pointer: { pids: [bench.apps.in.pid] }, keyboard: {}, excluded: {} };
      const left = await bench.open("in", { x: 100, y: 100, width: 600, height: 500 });
      const right = await bench.open("in", { x: 1380, y: 100, width: 600, height: 500 });
      await bench.settle();
      const misses: string[] = [];
      for (const [name, window, monitor] of [["primary", left, LEFT], ["yam-right", right, RIGHT]] as const) {
        const taken = await takeFrame(bench.driver, { display: name }, guard);
        expect(taken.record.frame).toMatchObject({ display: name, origin: { x: monitor.x, y: monitor.y }, width: monitor.width, height: monitor.height });
        for (const [fx, fy] of [[150, 150], [333, 444], [500, 300]] as const) {
          await bench.clear();
          const result = await runInput(bench.driver, [{ type: "click", at: { x: fx, y: fy } }], { monitors, frame: taken.record, guard });
          await bench.settle();
          const press = (await bench.received(window)).find((one) => one.kind === "button-press");
          const want = { x: monitor.x + fx, y: monitor.y + fy };
          if (result.outcomes[0]?.status !== "succeeded" || press === undefined || Math.abs(press.x - want.x) > 1 || Math.abs(press.y - want.y) > 1) {
            misses.push(`${name} (${String(fx)},${String(fy)}) → ${JSON.stringify(press)} want ${JSON.stringify(want)} ${JSON.stringify(result.outcomes[0])}`);
          }
        }
      }
      note(`clicks on both monitors of ${display!}\t${misses.length === 0 ? "all six within 1 px" : misses.join(" | ")}`);
      expect(misses).toEqual([]);
    } finally {
      await bench.dispose();
    }
  }, 120_000);

  it("refuses a point off the display its frame shows, and sends nothing onto the other one", async () => {
    if (why !== undefined) throw new Error(why);
    const bench = await x11Bench({ display: display! });
    try {
      const monitors = await bench.driver.monitors();
      const guard: GuardSet = { view: { pids: [bench.apps.in.pid] }, pointer: { pids: [bench.apps.in.pid] }, keyboard: {}, excluded: {} };
      const under = await bench.open("in", { x: 1100, y: 600, width: 1100, height: 190 });
      await bench.settle();
      const taken = await takeFrame(bench.driver, { display: "yam-right" }, guard);
      await bench.clear();
      // Below the right display's bottom edge (768), where the left one, 800 tall, still has screen: and left of its origin.
      const below = await runInput(bench.driver, [{ type: "click", at: { x: 40, y: 780 } }], { monitors, frame: taken.record, guard });
      const named = await runInput(bench.driver, [{ type: "click", at: { x: 1200, y: 700, space: "display", display: "yam-right" } }], { monitors, guard });
      await bench.settle();
      expect(below.outcomes[0]?.status, JSON.stringify(below)).toBe("refused");
      expect(named.outcomes[0]?.status, JSON.stringify(named)).toBe("refused");
      expect((await bench.received(under)).filter((one) => one.kind === "button-press"), "nothing reached the window across both").toEqual([]);
    } finally {
      await bench.dispose();
    }
  }, 120_000);
});
