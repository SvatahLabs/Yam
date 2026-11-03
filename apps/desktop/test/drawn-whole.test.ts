/**
 * What the window says is drawn whole, in Chromium, with each system's user
 * agent (c57's frames).
 *
 * - A bar's subtitle breaks between its parts, never inside one (W5-603):
 *   Access at 1100x732 read "0 agents connected · 0 requests waiting · 0" over
 *   "permissions given".
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "@playwright/test";
import { bridgeScript, buildRenderer, startHost, type SeeHost } from "./see/host.js";
import { open } from "./see/run.js";
import { SEE_NOW, SEE_STATES, type SeeSize } from "./see/states.js";

/** Electron's user agent on each system (statusbar-fit.test.ts). */
const AGENT = {
  darwin: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Yam/0.2.0 Chrome/138 Electron/37 Safari/537.36",
  linux: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36",
} as const;
type System = keyof typeof AGENT;
const S1100: SeeSize = { name: "1100x732", width: 1100, height: 732 };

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

async function windowOf(name: string, size: SeeSize, system: System): Promise<{ page: Page; close: () => Promise<void> }> {
  const state = SEE_STATES.find((one) => one.name === name);
  if (state === undefined) throw new Error(`no see state ${name}`);
  const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: size.scale ?? 1, reducedMotion: "reduce", userAgent: AGENT[system] });
  await context.addInitScript(bridgeScript());
  const page = await context.newPage();
  await page.clock.setFixedTime(new Date(SEE_NOW));
  await open(page, host, state, "light");
  return { page, close: () => context.close() };
}

/** Each " · " part of the bar's subtitle that is drawn on more than one line. */
const brokenParts = async (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const sub = document.querySelector(".sv-toolbar-sub");
    if (sub === null) return ["no subtitle"];
    const lineOf: number[] = [];
    let text = "";
    const walker = document.createTreeWalker(sub, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      for (let at = 0; at < (node.textContent ?? "").length; at += 1) {
        const range = document.createRange();
        range.setStart(node, at);
        range.setEnd(node, at + 1);
        const rect = range.getBoundingClientRect();
        lineOf.push(Math.round(rect.top + rect.height / 2));
        text += node.textContent![at];
      }
    }
    const broken: string[] = [];
    let from = 0;
    for (const part of text.split(" · ")) {
      const lines = new Set(lineOf.slice(from, from + part.length).filter((_, at) => part[at] !== " "));
      // A line apart is a line-height away; a pixel or two is one line.
      const sorted = [...lines].sort((a, b) => a - b);
      if (sorted.length > 1 && sorted[sorted.length - 1]! - sorted[0]! > 4) broken.push(part);
      from += part.length + 3;
    }
    return broken;
  });

describe("a bar's subtitle breaks between its parts (W5-603)", () => {
  for (const system of ["darwin", "linux"] as const) {
    it(`Access at 1100x732 on ${system}: no "N things" split over two lines`, async () => {
      const { page, close } = await windowOf("access-quiet", S1100, system);
      try {
        expect(await page.locator(".sv-toolbar-sub").textContent()).toBe("0 agents connected · 0 requests waiting · 0 permissions given");
        expect(await brokenParts(page)).toEqual([]);
      } finally {
        await close();
      }
    }, 120_000);
  }
});
