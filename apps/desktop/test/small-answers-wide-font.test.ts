/**
 * The small window's answers never cross, whatever font draws them (W5-1361).
 *
 * The Linux leg's see pass, with Debian bookworm's fonts, found Deny and More
 * answers crossing in small-unpaired at 380×254 dark; macOS and Ubuntu drew
 * them apart. A font a little wider or narrower puts a button on the next
 * line or keeps it on this one, so the frame here draws the request with a
 * wide fallback font and then with its letters spaced a little wider, step
 * by step, to cross each place a line can break. At every step the answers
 * wrap or shrink; no two boxes cross.
 *
 * What crossed was More answers drawn 13 px out (W5-287) beside Deny: it was
 * marked as starting a line when it did, and the mark was read again only when
 * the bar changed size. A font that comes in late, or a button's words that
 * change, moves Deny down beside it with the bar as tall as before, so the
 * mark stayed and More answers was drawn over Deny. The last case does that
 * on purpose: Allow once grows, the bar keeps its three lines.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser } from "@playwright/test";
import { bridgeScript, buildRenderer, settle, startHost, type SeeHost } from "./see/host.js";
import { SEE_NOW, SEE_STATES, SMALL_WINDOW_SIZES } from "./see/states.js";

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

/** Wide fonts first: DejaVu Sans is what Debian draws for a missing face; Verdana is as wide on macOS. */
const WIDE = `"DejaVu Sans", Verdana, "Bitstream Vera Sans", sans-serif`;
const SPACINGS = Array.from({ length: 25 }, (_, i) => i / 10);

async function draw(size: { width: number; height: number }, style: string) {
  const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, reducedMotion: "reduce", colorScheme: "dark" });
  await context.addInitScript(bridgeScript());
  const page = await context.newPage();
  await page.clock.setFixedTime(new Date(SEE_NOW));
  await page.goto(`${host.origin}/?state=small-unpaired&small=1#${new URLSearchParams({ state: "small-unpaired", theme: "dark" }).toString()}`);
  await page.locator("#small-window").waitFor({ timeout: 30_000 });
  await page.addStyleTag({ content: `:root, [data-theme] { --sans: ${WIDE} !important; } ${style}` });
  await settle(page);
  await page.locator("#request-panel-answers").waitFor({ timeout: 10_000 });
  await frames(page);
  return { context, page };
}

/** Two frames: a mark the bar reads once it is laid out has been read. */
async function frames(page: import("@playwright/test").Page): Promise<void> {
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
}

/** The answers whose boxes cross, as drawn. */
async function crossing(page: import("@playwright/test").Page): Promise<string[]> {
  return page.evaluate(() => {
    const buttons = Array.from(document.querySelectorAll("#request-panel-answers > .sv-btn"));
    const boxes = buttons.map((one) => ({ id: one.id, box: one.getBoundingClientRect() }));
    const out: string[] = [];
    for (let i = 0; i < boxes.length; i += 1) {
      for (let j = i + 1; j < boxes.length; j += 1) {
        const a = boxes[i]!.box;
        const b = boxes[j]!.box;
        const x = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const y = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (x > 0.5 && y > 0.5) out.push(`${boxes[i]!.id} × ${boxes[j]!.id} (${x.toFixed(1)}×${y.toFixed(1)} px)`);
      }
    }
    return out;
  });
}

describe("the small window's answers wrap or shrink, never cross (W5-1361)", () => {
  for (const size of SMALL_WINDOW_SIZES) {
    it(`small-unpaired at ${size.name} dark, with a wide font`, async () => {
      const state = SEE_STATES.find((one) => one.name === "small-unpaired");
      expect(state).toBeDefined();
      host.set("small-unpaired", state!.responses);
      const crossed: string[] = [];
      for (const spacing of SPACINGS) {
        const { context, page } = await draw(size, `#request-panel-answers .sv-btn { letter-spacing: ${spacing}px; }`);
        for (const one of await crossing(page)) crossed.push(`letter-spacing ${spacing}px: ${one}`);
        await context.close();
      }
      expect(crossed).toEqual([]);
    }, 300_000);

    it(`small-unpaired at ${size.name} dark: a button that grows once drawn moves More answers' mark with it`, async () => {
      const state = SEE_STATES.find((one) => one.name === "small-unpaired");
      host.set("small-unpaired", state!.responses);
      // Spaced so More answers starts the third line, under Allow once and Deny.
      const { context, page } = await draw(size, `#request-panel-answers .sv-btn { letter-spacing: 2px; }`);
      const lines = async () => page.evaluate(() => new Set(Array.from(document.querySelectorAll("#request-panel-answers > .sv-btn")).map((one) => Math.round(one.getBoundingClientRect().top))).size);
      const before = await page.locator("#request-panel-answers").boundingBox();
      expect(await page.locator("#request-panel-more").getAttribute("data-starts-line")).toBe("");
      // Allow once grows, as a late font draws it: Deny goes down beside More answers, the bar keeps its lines.
      await page.addStyleTag({ content: `#request-panel-allow-once { min-width: 280px; }` });
      await frames(page);
      expect(await lines()).toBe(3);
      expect((await page.locator("#request-panel-answers").boundingBox())?.height).toBe(before?.height);
      expect(await crossing(page)).toEqual([]);
      expect(await page.locator("#request-panel-more").getAttribute("data-starts-line")).toBeNull();
      await context.close();
    }, 120_000);
  }
});
