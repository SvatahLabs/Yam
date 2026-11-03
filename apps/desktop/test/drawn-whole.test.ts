/**
 * What the window says is drawn whole, in Chromium, with each system's user
 * agent (c57's frames).
 *
 * - A bar's subtitle breaks between its parts, never inside one (W5-603):
 *   Access at 1100x732 read "0 agents connected · 0 requests waiting · 0" over
 *   "permissions given".
 * - Heal review's proposals fit the window at 200 % (W5-605): with four
 *   proposals the table ran 50 px past a 640 px window and its State column
 *   was cut ("appl").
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
const S200: SeeSize = { name: "1280x800-at-200", width: 640, height: 400, scale: 2 };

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

const PROPOSALS = [
  { id: "checkout.card-number-field", phrase: "Card number", method: "relocalize", confidence: 0.94, verified: true, applied: true, before: [], after: [], scores: {} },
  { id: "checkout.name-on-the-card", phrase: "Name on the card", method: "relocalize", confidence: 0.81, verified: false, before: [], after: [], scores: {} },
  { id: "checkout.pay-now-button", phrase: "Pay now", method: "reground", confidence: 0.62, before: [], after: [], scores: {} },
  { id: "checkout.back-to-the-shop-link", phrase: "Back to the shop", method: "relocalize", before: [], after: [], scores: {} },
];

/** Each cell of a table drawn past the window's edge, or cut inside its box. */
const cutCells = async (page: Page, table: string): Promise<string[]> =>
  page.locator(`${table} th, ${table} td`).evaluateAll((cells) =>
    cells
      .filter((one) => one.getBoundingClientRect().right > window.innerWidth + 1 || one.scrollWidth > one.clientWidth + 1)
      .map((one) => `${(one.textContent ?? "").trim().slice(0, 24)}: right ${Math.round(one.getBoundingClientRect().right)} of ${window.innerWidth}, ${one.scrollWidth} in ${one.clientWidth}`),
  );

describe("Heal review's proposals fit the window (W5-605)", () => {
  for (const system of ["darwin", "linux"] as const) {
    for (const size of [S1100, S200]) {
      it(`four proposals of different states at ${size.name} on ${system}: no column past the edge or cut`, async () => {
        const { page, close } = await windowOf("heal", size, system);
        try {
          for (const proposal of PROPOSALS) host.emit("heal", { kind: "heal.proposal", healId: "h_1", proposal });
          await page.locator("#heal-proposals").getByText("checkout.back-to-the-shop-link").waitFor({ timeout: 30_000 });
          expect(await page.locator("#heal-proposals").getByText("applied").count()).toBe(1);
          expect(await cutCells(page, "#heal-proposals")).toEqual([]);
        } finally {
          await close();
        }
      }, 120_000);
    }
  }
});
