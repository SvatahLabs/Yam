/**
 * What scrolls under the inspector's pinned "Request from …" heading goes
 * under it whole, with no strip of it drawn at the heading's edge (W5-1183).
 *
 * g9 at GNOME's 1214x550 at scale 2 (607x275 CSS px), Access, Read and allow
 * (R/g9/sheets/u1-app-scale2.png, frame g9-u1-c3-s2-a-1-read): under the
 * sticky "Request from claude-code" (W5-933) a dashed strip of fragments,
 * the lower edge of the line that had scrolled under the heading, was drawn
 * against its edge. The heading's background ended at its box, so whatever
 * line the page stopped across that edge showed its lower part there.
 *
 * Measured in the real renderer, as drawn: with the heading pinned, at every
 * 3 px of a scroll through the request, each column of the 4 px band directly
 * under the heading is one colour, so no part of a word and no edge of a box
 * is drawn there. And with the request at rest, not under the heading, what
 * follows the heading is not faded.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "@playwright/test";
import { bridgeScript, buildRenderer, settle, startHost, type SeeHost } from "./see/host.js";
import { open } from "./see/run.js";
import { SEE_NOW, SEE_STATES, type SeeSize } from "./see/states.js";

const LINUX = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36";
const BAND = 4;
const SIZES: readonly SeeSize[] = [
  { name: "gnome-1214x550-at-200", width: 607, height: 275, scale: 2 },
  { name: "1280x800-at-200", width: 640, height: 400, scale: 2 },
];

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

/** The columns, in CSS px, of the band under the heading where more than one colour is drawn. */
async function drawnUnder(page: Page): Promise<{ at: string; runs: string[] }> {
  const box = await page.evaluate(() => {
    const r = document.querySelector<HTMLElement>("#inspector-request-heading")!.getBoundingClientRect();
    return { x: r.left, y: r.bottom, width: r.width };
  });
  const shot = await page.screenshot({ clip: { x: box.x, y: box.y, width: box.width, height: BAND } });
  const runs = await page.evaluate(async (png) => {
    const image = new Image();
    image.src = `data:image/png;base64,${png}`;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const draw = canvas.getContext("2d")!;
    draw.drawImage(image, 0, 0);
    const { data } = draw.getImageData(0, 0, image.width, image.height);
    const scale = devicePixelRatio;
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
    const runs: string[] = [];
    for (let i = 0; i < bad.length; i += 1) {
      const from = bad[i]!;
      while (i + 1 < bad.length && bad[i + 1]! - bad[i]! <= 1) i += 1;
      runs.push(`x ${from}..${bad[i]!}`);
    }
    return [...new Set(runs)];
  }, shot.toString("base64"));
  return { at: `y ${Math.round(box.y)}`, runs };
}

describe("the inspector's pinned request heading covers what scrolls under it (W5-1183)", () => {
  for (const size of SIZES) {
    it(`at ${size.name}: nothing drawn in the band under the pinned heading, and nothing faded at rest`, async () => {
      const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: size.scale ?? 1, reducedMotion: "reduce", userAgent: LINUX });
      await context.addInitScript(bridgeScript());
      const page = await context.newPage();
      try {
        await page.clock.setFixedTime(new Date(SEE_NOW));
        await open(page, host, SEE_STATES.find((one) => one.name === "access-one-request")!, "light");
        await settle(page);
        // At rest, the heading in its place above the request: nothing under it is faded.
        const atRest = await page.evaluate(() => {
          const after = getComputedStyle(document.querySelector("#inspector-request-heading")!, "::after");
          return after.content === "none" || after.content === "" ? "0" : after.opacity;
        });
        expect(atRest, "the opacity of a fade under the heading at rest").toBe("0");
        await page.locator('[id^="access-requests-read"]').first().click({ timeout: 5_000 });
        await page.waitForTimeout(400);
        await page.mouse.move(size.width - 60, size.height / 2);
        const faults: string[] = [];
        for (let step = 0; step < 14; step += 1) {
          if (step > 0) await page.mouse.wheel(0, step % 2 === 0 ? 4 : -1);
          await page.waitForTimeout(120);
          const stuck = await page.evaluate(() => {
            const heading = document.querySelector<HTMLElement>("#inspector-request-heading")!.getBoundingClientRect();
            const section = document.querySelector<HTMLElement>("#inspector-request")!.getBoundingClientRect();
            return section.top < heading.top - 0.5 && section.bottom > heading.bottom + 24;
          });
          if (!stuck) continue;
          const { at, runs } = await drawnUnder(page);
          if (runs.length > 0) faults.push(`scrolled to ${await page.evaluate(() => document.scrollingElement!.scrollTop)}: drawn under the heading at ${at}: ${runs.join(", ")}`);
        }
        expect(faults).toEqual([]);
      } finally {
        await context.close();
      }
    }, 240_000);
  }
});
