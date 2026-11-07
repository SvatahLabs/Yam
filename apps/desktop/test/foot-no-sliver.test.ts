/**
 * Nothing of the page shows as a sliver above the pinned foot (W5-761).
 *
 * In c71's frames final-c71-connect-refused-{darwin,linux}-1280x800-at-200.png,
 * after Connect fails at 1280×800 zoomed to 200 %, the foot pinned at the
 * window's foot (W5-621) had the grey top edge of the Advanced box 4 px above
 * it, and the rail's "Import prototype database" cut through its second line:
 * the page looked broken where it went under the foot.
 *
 * Measured in the real renderer, as drawn: in the 6 px band directly above the
 * pinned foot, each column of pixels is one colour, so no edge of a box and no
 * part of a word is drawn there. The foot's pinning, and what it costs the
 * page (`--statusbar-now`), are not this measure's (c63's is).
 *
 * Since W5-1182 a failed Connect is said beside Connect and pins nothing, so
 * the pinned foot here is a Connect's answer that it worked, on the same
 * Session page with the Advanced box and the rail under the foot.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser } from "@playwright/test";
import { bridgeScript, buildRenderer, settle, startHost, type SeeHost } from "./see/host.js";
import { open } from "./see/run.js";
import { SEE_NOW, SEE_STATES } from "./see/states.js";

const AGENT = {
  darwin: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Yam/0.2.0 Chrome/138 Electron/37 Safari/537.36",
  linux: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36",
} as const;
const BAND = 6;

let renderer: ReturnType<typeof buildRenderer>;
let host: SeeHost;
let browser: Browser;
beforeAll(async () => {
  renderer = buildRenderer();
  host = await startHost(renderer.dir);
  browser = await chromium.launch();
}, 300_000);
afterAll(async () => {
  await browser?.close();
  await host?.close();
  renderer?.remove();
});

describe("nothing of the page shows as a sliver above the pinned foot (W5-761)", () => {
  for (const system of ["darwin", "linux"] as const) {
    it(`on ${system}, at 1280x800 at 200 % after Connect: the band above the foot is drawn with no edge and no word`, async () => {
      const context = await browser.newContext({ viewport: { width: 640, height: 400 }, deviceScaleFactor: 2, reducedMotion: "reduce", userAgent: AGENT[system] });
      await context.addInitScript(bridgeScript());
      const page = await context.newPage();
      try {
        await page.clock.setFixedTime(new Date(SEE_NOW));
        await open(page, host, SEE_STATES.find((state) => state.name === "session-one")!, "light");
        await page.locator(".sv-statusbar[data-now] > .sv-status-line").waitFor({ timeout: 20_000 });
        await settle(page);
        await page.waitForTimeout(300);
        const foot = await page.evaluate(() => {
          const line = document.querySelector<HTMLElement>(".sv-statusbar > .sv-status-line")!;
          return getComputedStyle(line).position === "fixed" ? line.getBoundingClientRect().top : undefined;
        });
        expect(foot, "the foot is pinned (W5-621)").toBeDefined();
        const shot = await page.screenshot({ clip: { x: 0, y: foot! - BAND, width: 640, height: BAND } });
        const faults = await page.evaluate(async (png) => {
          const image = new Image();
          image.src = `data:image/png;base64,${png}`;
          await image.decode();
          const canvas = document.createElement("canvas");
          canvas.width = image.width;
          canvas.height = image.height;
          const draw = canvas.getContext("2d")!;
          draw.drawImage(image, 0, 0);
          const { data } = draw.getImageData(0, 0, image.width, image.height);
          const scale = image.width / 640;
          const bad: number[] = [];
          for (let x = 0; x < image.width; x += 1) {
            let spread = 0;
            for (let c = 0; c < 3; c += 1) {
              let lo = 255;
              let hi = 0;
              for (let y = 0; y < image.height; y += 1) {
                const v = data[(y * image.width + x) * 4 + c]!;
                lo = Math.min(lo, v);
                hi = Math.max(hi, v);
              }
              spread = Math.max(spread, hi - lo);
            }
            if (spread > 8) bad.push(Math.floor(x / scale));
          }
          // Runs of columns, in CSS px, with what is drawn there.
          const runs: string[] = [];
          for (let i = 0; i < bad.length; i += 1) {
            const from = bad[i]!;
            while (i + 1 < bad.length && bad[i + 1]! - bad[i]! <= 1) i += 1;
            runs.push(`x ${from}..${bad[i]!}`);
          }
          return [...new Set(runs)];
        }, shot.toString("base64"));
        const near = await page.evaluate((top) => {
          const cut = Array.from(document.querySelectorAll<HTMLElement>(".sv-rail a, .sv-rail button, details, .sv-panel, .sv-btn, label, p")).filter((one) => {
            const r = one.getBoundingClientRect();
            return r.height > 0 && r.top < top && r.bottom > top - 6;
          });
          return cut.map((one) => `${one.tagName.toLowerCase()}#${one.id} "${(one.textContent ?? "").trim().slice(0, 30)}" at y ${Math.round(one.getBoundingClientRect().top)}`);
        }, foot!);
        expect(faults.length === 0 ? [] : [`drawn in the ${BAND} px above the foot at y ${Math.round(foot!)}: ${faults.join(", ")}; cut there: ${near.join("; ")}`]).toEqual([]);
      } finally {
        await context.close();
      }
    }, 240_000);
  }
});
