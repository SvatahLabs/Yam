/*
 * The rail's scroll bar takes no room from its words (triage 2, 2026-11-11).
 * The packaged suite's EX-03, run in a macOS guest with no trackpad: there the
 * scroll bars stay, and at 1280x800 at 200 % the rail scrolls in itself, so its
 * 16 px bar came out of the column and "Import prototype database" was drawn a
 * word to a line. On this Mac's trackpad the bar is drawn over the content and
 * the check passed. The rail's column now adds the bar's width to its own. In
 * the real renderer, in headless Chromium, with a bar that stays forced on it.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "@playwright/test";
import { bridgeScript, buildRenderer, settle, startHost, type SeeHost } from "./see/host.js";
import { open } from "./see/run.js";
import { SEE_NOW, SEE_STATES } from "./see/states.js";

const AGENT = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Yam/0.2.0 Chrome/138 Electron/37 Safari/537.36";

let renderer: ReturnType<typeof buildRenderer>;
let host: SeeHost;
let browser: Browser;
beforeAll(async () => {
  renderer = buildRenderer();
  host = await startHost(renderer.dir);
  // Headless Chromium hides every scroll bar unless told otherwise; this one is the case.
  browser = await chromium.launch({ ignoreDefaultArgs: ["--hide-scrollbars"] });
}, 300_000);
afterAll(async () => {
  await browser?.close();
  await host?.close();
  renderer?.remove();
});

/** The rail's bar, its words' box and how many lines "Import prototype database" takes. */
async function rail(page: Page): Promise<{ bar: number; label: number; lines: number }> {
  return page.evaluate(() => {
    const nav = document.getElementById("rail")!;
    const style = getComputedStyle(nav);
    const bar = nav.offsetWidth - nav.clientWidth - parseFloat(style.borderLeftWidth) - parseFloat(style.borderRightWidth);
    const words = [...document.querySelectorAll<HTMLElement>("#rail-import span")].find((one) => one.textContent === "Import prototype database")!;
    const tops = new Set([...words.getClientRects()].map((one) => Math.round(one.top)));
    return { bar: Math.round(bar), label: Math.round(words.getBoundingClientRect().width), lines: tops.size };
  });
}

describe("the rail's scroll bar takes no room from its words", () => {
  it("at 1280x800 at 200 %, where the rail scrolls in itself", async () => {
    const state = SEE_STATES.find((one) => one.name === "session-empty")!;
    const measured: Array<{ bar: number; label: number; lines: number }> = [];
    for (const stays of [false, true]) {
      const context = await browser.newContext({ viewport: { width: 640, height: 400 }, deviceScaleFactor: 2, reducedMotion: "reduce", userAgent: AGENT });
      try {
        await context.addInitScript(bridgeScript());
        const page = await context.newPage();
        await page.clock.setFixedTime(new Date(SEE_NOW));
        await open(page, host, state, "light");
        await settle(page);
        // A bar that stays, as macOS draws one without a trackpad: styled, Chromium lays it out beside the content.
        if (stays) await page.addStyleTag({ content: "#rail::-webkit-scrollbar { width: 16px; } #rail::-webkit-scrollbar-thumb { background: #888; }" });
        await page.waitForTimeout(300);
        measured.push(await rail(page));
      } finally {
        await context.close();
      }
    }
    const [over, beside] = measured as [{ bar: number; label: number; lines: number }, { bar: number; label: number; lines: number }];
    expect(beside.bar, "the forced bar is laid out beside the rail's content").toBe(16);
    expect(beside.label, "the words' box with a bar that stays").toBe(over.label);
    expect(beside.lines, "lines of Import prototype database").toBeLessThanOrEqual(2);
  }, 240_000);
});
