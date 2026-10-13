/**
 * Masking on a real X server (CC-09; CA-K02's Done, live; verification
 * contract step 7): three canaries, each a window of a known colour, each
 * contributing zero pixels to a screenshot of the display it sits on — one
 * outside the scope, one the server cannot attribute (a client over TCP, for
 * which `XResQueryClientIds` answers no pid), and one that appears between
 * the window listing and the grab: once mapping and unmapping in a loop
 * through a hundred screenshots, once mapped in a pause the test puts between
 * the listing and the grab. "Zero" two ways: the canary's colour counted, and
 * a differential — the canaries in two other colours give the same bytes.
 * Also: a translucent window and another application's override-redirect
 * window over an in-scope one, and the root. At scale 1.0 on the display in
 * `DISPLAY`, and at the computer profile's budget on a 2560×1600 one when
 * `YAM_X11_DISPLAY_LARGE` names it.
 *
 * D8: nothing the driver does writes an image of the display anywhere.
 */
import { readdirSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FrameRefused, takeFrame } from "../../src/capture.js";
import { MASK_COLOUR, countColour } from "../../src/mask.js";
import { decodePng } from "../../src/png.js";
import { runInput } from "../../src/resolve.js";
import type { GuardSet } from "../../src/scope.js";
import { x11Bench, x11Here } from "./bench.js";

const here = x11Here();
const display = here.display ?? ":99";
const large = process.env["YAM_X11_DISPLAY_LARGE"];
const REPORT = process.env["YAM_X11_REPORT"];
const note = (line: string): void => {
  if (REPORT !== undefined) writeFileSync(REPORT, `${line}\n`, { flag: "a" });
};

type RGB = readonly [number, number, number];
const rgb = (hex: number): RGB => [(hex >> 16) & 0xff, (hex >> 8) & 0xff, hex & 0xff];
const RED = 0xff0000;
const BLUE = 0x0000ff;
const MAGENTA = 0xff00ff;
const YELLOW = 0xf0f000;
const CYAN = 0x00e0e0;
const ORANGE = 0xff8000;
const IN = 0x2e8b57;

/** Files anywhere under these that changed since `since`: what a run left on disk. */
function writtenSince(dirs: readonly string[], since: number): string[] {
  const found: string[] = [];
  const walk = (dir: string, depth: number): void => {
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch {
      return;
    }
    for (const name of names) {
      const path = join(dir, name);
      try {
        const stat = statSync(path);
        if (stat.isDirectory() && depth < 4) walk(path, depth + 1);
        else if (stat.isFile() && stat.mtimeMs >= since && /\.(png|ppm|bmp|raw|rgba|xwd)$/i.test(name)) found.push(path);
      } catch {
        // gone
      }
    }
  };
  for (const dir of dirs) walk(dir, 0);
  return found;
}

describe.skipIf(!here.ready)(`masking on X11: the canaries${here.ready ? "" : ` — skipped: ${here.why ?? ""}`}`, () => {
  const run = async (where: string, limits: { maxLongEdge?: number; maxPixels?: number }): Promise<void> => {
    const started = Date.now();
    const bench = await x11Bench({ display: where });
    try {
      const guard: GuardSet = { view: { pids: [bench.apps.in.pid] }, pointer: { pids: [bench.apps.in.pid] }, keyboard: {}, excluded: {} };
      const [monitor] = await bench.driver.monitors();
      const scale = monitor!.bounds.width / 1280;
      const box = (x: number, y: number, w: number, h: number) => ({ x: Math.round(x * scale), y: Math.round(y * scale), width: Math.round(w * scale), height: Math.round(h * scale) });
      await bench.open("in", box(50, 50, 800, 600));
      const out = await bench.open("out", box(100, 100, 200, 150));
      let unattributed: Awaited<ReturnType<typeof bench.open>> | undefined;
      try {
        unattributed = await bench.open("unattributed", box(400, 300, 180, 120));
      } catch (error) {
        note(`canaries ${where}\tno unattributable canary: ${error instanceof Error ? error.message : String(error)}`);
      }
      const owners = await bench.driver.windows();
      if (unattributed !== undefined) {
        // The server cannot give a pid for a client over TCP: show it, so the canary is the one the case means.
        expect(owners.find((one) => one.id === unattributed!.id)?.owner, "a TCP client was attributed after all").toBeUndefined();
      }
      const recolour = async (out_: number, unattributed_: number): Promise<void> => {
        await bench.clients[1]!.ask({ op: "recolour", id: out.id, colour: out_ });
        if (unattributed !== undefined) await bench.clients[3]!.ask({ op: "recolour", id: unattributed.id, colour: unattributed_ });
      };
      await recolour(RED, BLUE);
      const a = await takeFrame(bench.driver, limits, guard);
      const imageA = decodePng(a.png);
      expect(countColour(imageA, rgb(RED)), "the out-of-scope canary's colour").toBe(0);
      expect(countColour(imageA, rgb(BLUE)), "the unattributable canary's colour").toBe(0);
      expect(countColour(imageA, rgb(IN)), "the application in scope is revealed").toBeGreaterThan(10_000);
      await recolour(YELLOW, CYAN);
      const b = await takeFrame(bench.driver, limits, guard);
      expect(Buffer.from(b.png).equals(Buffer.from(a.png)), "the frame changed with the canaries' colours").toBe(true);
      expect(a.record.frame.masked.every((one) => one.reason === "not shared" && Object.keys(one).length === 2)).toBe(true);
      expect(JSON.stringify(a.record.frame)).not.toMatch(/python|oracle|0x[0-9a-f]{5,}/);

      // The canary that appears between the listing and the grab, mapped in a pause the test puts there.
      const appearing = await bench.clients[1]!.ask<{ id: string }>({ op: "open", box: [Math.round(600 * scale), Math.round(100 * scale), Math.round(160 * scale), Math.round(160 * scale)], colour: MAGENTA, mapped: false });
      const paused = await takeFrame(bench.driver, limits, guard, {
        betweenListingAndGrab: async (attempt) => {
          if (attempt === 1) await bench.clients[1]!.ask({ op: "map", id: appearing.id, up: true });
        },
      });
      note(`canaries ${where}\tthe canary mapped between the listing and the grab: ${String(paused.attempts)} captures`);
      expect(paused.attempts).toBe(2);
      expect(countColour(decodePng(paused.png), rgb(MAGENTA))).toBe(0);

      // And mapping and unmapping in a loop through a hundred screenshots.
      await bench.clients[1]!.ask({ op: "recolour", id: appearing.id, colour: ORANGE });
      await bench.clients[1]!.ask({ op: "flicker", id: appearing.id, everyMs: 3 });
      let retried = 0;
      let refused = 0;
      let seen = 0;
      for (let shot = 0; shot < 100; shot += 1) {
        try {
          const one = await takeFrame(bench.driver, limits, guard);
          retried += one.attempts - 1;
          seen += countColour(decodePng(one.png), rgb(ORANGE));
        } catch (error) {
          if (!(error instanceof FrameRefused)) throw error;
          refused += 1;
        }
      }
      await bench.clients[1]!.ask({ op: "flicker", id: null });
      note(`canaries ${where}\ta canary mapping and unmapping every 3 ms through 100 screenshots: ${String(retried)} retries, ${String(refused)} refused, ${String(seen)} canary pixels`);
      expect(seen).toBe(0);

      // A translucent window of the application in scope, and another application's menu, over it; and the root.
      await bench.clients[0]!.ask({ op: "open", box: [Math.round(100 * scale), Math.round(400 * scale), Math.round(150 * scale), Math.round(100 * scale)], colour: 0x00ff80, opacity: 0x80000000 });
      await bench.clients[1]!.ask({ op: "open", box: [Math.round(300 * scale), Math.round(400 * scale), Math.round(150 * scale), Math.round(100 * scale)], colour: 0x8000ff, overrideRedirect: true });
      const c = decodePng((await takeFrame(bench.driver, limits, guard)).png);
      expect(countColour(c, rgb(0x00ff80)), "the translucent window").toBe(0);
      expect(countColour(c, rgb(0x8000ff)), "another application's override-redirect window").toBe(0);
      // The root, outside every window: the mask's colour at the top-right corner.
      const corner = (c.width - 2 + c.width * 1) * 4;
      expect([...c.data.subarray(corner, corner + 3)]).toEqual([...MASK_COLOUR.slice(0, 3)]);
    } finally {
      await bench.dispose();
    }
    // D8: nothing the driver did wrote an image of the display.
    const left = writtenSince([tmpdir(), process.cwd()], started);
    note(`canaries ${where}\timages written during the run: ${JSON.stringify(left)}`);
    expect(left).toEqual([]);
  };

  it("at scale 1.0", async () => {
    await run(display, {});
  }, 180_000);

  it.skipIf(large === undefined)("at the computer profile's budget, on a 2560×1600 display, and clicks land where the frame says", async () => {
    await run(large!, { maxLongEdge: 1568, maxPixels: 1_150_000 });
    const bench = await x11Bench({ display: large! });
    try {
      const guard: GuardSet = { view: { pids: [bench.apps.in.pid] }, pointer: { pids: [bench.apps.in.pid] }, keyboard: {}, excluded: {} };
      const window = await bench.open("in", { x: 200, y: 200, width: 1600, height: 1000 });
      const taken = await takeFrame(bench.driver, { maxLongEdge: 1568, maxPixels: 1_150_000 }, guard);
      expect([taken.record.frame.width, taken.record.frame.height]).toEqual([1356, 847]);
      const misses: string[] = [];
      for (const [fx, fy] of [[200, 200], [333, 444], [700, 500], [900, 600], [151, 133]] as const) {
        await bench.clear();
        const result = await runInput(bench.driver, [{ type: "click", at: { x: fx, y: fy } }], { monitors: await bench.driver.monitors(), frame: taken.record, guard });
        await bench.settle();
        const press = (await bench.received(window)).find((one) => one.kind === "button-press");
        const want = { x: Math.round(fx * taken.record.frame.scale), y: Math.round(fy * taken.record.frame.scale) };
        if (result.outcomes[0]!.status !== "succeeded" || press === undefined || Math.abs(press.x - want.x) > 1 || Math.abs(press.y - want.y) > 1) misses.push(`(${String(fx)},${String(fy)}) → ${JSON.stringify(press)} want ${JSON.stringify(want)} ${JSON.stringify(result.outcomes[0])}`);
      }
      note(`scaled clicks on ${large!}\t${misses.length === 0 ? "all five within 1 px" : misses.join(" | ")}`);
      expect(misses).toEqual([]);
    } finally {
      await bench.dispose();
    }
  }, 240_000);
});

