/**
 * What you just allowed is a sentence, not a column of words, at 380 px (W5-660's receipt).
 *
 * In c63's frame final-chip-named-darwin-380.png the row that sums up what
 * was just allowed, "You just allowed Claude Code 4 things.", was four lines of
 * two words, beside its Show them, in a window 380 px wide. Measured in the
 * real renderer at 380 and 520 px: the sentence takes at most two lines, and
 * Show them is whole, in the window and under nothing.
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

describe("what you just allowed is a sentence at 380 px (W5-660)", () => {
  for (const system of ["darwin", "linux"] as const) {
    it(`on ${system}: at most two lines, and Show them whole`, async () => {
      const faults: string[] = [];
      for (const width of [380, 520]) {
        const context = await browser.newContext({ viewport: { width, height: 700 }, reducedMotion: "reduce", userAgent: AGENT[system] });
        await context.addInitScript(bridgeScript());
        const page = await context.newPage();
        try {
          await page.clock.setFixedTime(new Date(SEE_NOW));
          await open(page, host, SEE_STATES.find((state) => state.name === "session-controlling")!, "light");
          await page.locator("#request-receipt-summary").waitFor({ timeout: 20_000 });
          await settle(page);
          const out = await page.evaluate(() => {
            const faults: string[] = [];
            const words = document.querySelector<HTMLElement>("#request-receipt-summary > span")!;
            const range = document.createRange();
            range.selectNodeContents(words);
            const lines = new Set(Array.from(range.getClientRects()).filter((r) => r.width > 0).map((r) => Math.round(r.top))).size;
            if (lines > 2) faults.push(`"${(words.textContent ?? "").trim()}" takes ${lines} lines`);
            const show = document.querySelector<HTMLElement>("#request-receipt-show")!;
            const r = show.getBoundingClientRect();
            if (r.left < 0 || r.right > innerWidth || r.top < 0 || r.bottom > innerHeight) faults.push(`Show them at x ${Math.round(r.left)}..${Math.round(r.right)}, y ${Math.round(r.top)}..${Math.round(r.bottom)}`);
            const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
            if (hit === null || !show.contains(hit)) faults.push(`Show them under ${hit === null ? "nothing" : hit.tagName.toLowerCase()}`);
            return faults;
          });
          for (const one of out) faults.push(`${width}: ${one}`);
        } finally {
          await context.close();
        }
      }
      expect(faults).toEqual([]);
    }, 240_000);
  }
});
