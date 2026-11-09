/**
 * What the chip's Stop does is read in the window, not only in a tooltip
 * (W5-1482; rg's second run, GNOME at scale 2, a 607×275 window:
 * app-s2b/c-s2-tooltip-a). 97d11866 (W5-1325) took the connect choices' words
 * out of native titles; Stop's stayed in one, "Stop every agent. … stops them
 * from anywhere.", and the system drew it from the pointer to past the
 * window's right edge: "Stop every a…". A page cannot place a native tooltip.
 * Pointing at Stop, or moving to it with Tab, now shows its words under the
 * chip, right-aligned to it and wrapped inside the window; Stop carries no
 * `title` to run off it, and a screen reader hears the words as its
 * description.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "@playwright/test";
import { bridgeScript, buildRenderer, startHost, type SeeHost } from "./see/host.js";
import { open } from "./see/run.js";
import { SEE_NOW, SEE_STATES } from "./see/states.js";

let renderer: ReturnType<typeof buildRenderer>;
let host: SeeHost;
let browser: Browser;

beforeAll(async () => {
  renderer = buildRenderer();
  host = await startHost(renderer.dir);
  browser = await chromium.launch();
}, 240_000);

afterAll(async () => {
  await browser?.close();
  await host?.close();
  renderer?.remove();
});

const said = async (page: Page): Promise<{ words: string; shown: boolean; inWindow: boolean; describes: boolean; opaque: boolean; clickThrough: boolean }> =>
  page.evaluate(() => {
    const stop = document.querySelector<HTMLElement>("#access-chip-stop");
    const line = document.querySelector<HTMLElement>("#access-chip-stop-says");
    const box = line?.getBoundingClientRect();
    const shown = line !== null && line !== undefined && !line.hidden && box !== undefined && box.width > 0 && box.height > 0;
    return {
      words: line?.textContent ?? "",
      shown,
      inWindow: shown && box!.left >= 0 && box!.right <= innerWidth + 1 && box!.bottom <= innerHeight + 1 && line!.scrollWidth <= line!.clientWidth + 1,
      describes: stop?.getAttribute("aria-describedby") === "access-chip-stop-says",
      // On a ground of its own: drawn over the window's content, a clear one read as the words over the rows under them.
      opaque: line !== null && !/^(transparent|rgba\(0, 0, 0, 0\))$/.test(getComputedStyle(line).backgroundColor),
      // Words only, out of the flow over what is under them: a click aimed there lands there (CA-X02).
      clickThrough: line !== null && getComputedStyle(line).pointerEvents === "none",
    };
  });

describe("the chip's Stop says what it does inside the window at 607×275 at scale 2 (W5-1482)", () => {
  it("has no native tooltip, and draws its words whole under the chip when pointed at or moved to", async () => {
    const context = await browser.newContext({ viewport: { width: 607, height: 275 }, colorScheme: "light", deviceScaleFactor: 2, reducedMotion: "reduce" });
    await context.addInitScript(bridgeScript());
    const page = await context.newPage();
    try {
      await page.clock.setFixedTime(new Date(SEE_NOW));
      await open(page, host, SEE_STATES.find((one) => one.name === "session-request")!, "light");
      const stop = page.locator("#access-chip-stop");
      await expect.poll(async () => await stop.isVisible(), { timeout: 10_000 }).toBe(true);
      const faults: string[] = [];
      if ((await stop.getAttribute("title")) !== null) faults.push(`Stop has a native tooltip: "${await stop.getAttribute("title")}"`);
      const before = await said(page);
      if (before.shown) faults.push("its words show before anyone points at Stop");
      if (!before.describes) faults.push("a screen reader does not hear Stop's words");
      await stop.hover();
      const pointed = await said(page);
      if (!pointed.words.startsWith("Stop every agent.") || !pointed.inWindow || !pointed.opaque || !pointed.clickThrough) faults.push(`pointing at Stop: ${JSON.stringify(pointed)}`);
      await page.mouse.move(1, 270);
      if ((await said(page)).shown) faults.push("its words stay after pointing away");
      await stop.focus();
      const focused = await said(page);
      if (!focused.words.startsWith("Stop every agent.") || !focused.inWindow || !focused.opaque) faults.push(`moved to Stop: ${JSON.stringify(focused)}`);
      expect(faults).toEqual([]);
    } finally {
      await context.close();
    }
  }, 240_000);
});
