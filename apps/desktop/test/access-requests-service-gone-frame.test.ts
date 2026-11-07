/**
 * With Yam's service gone, Access's empty Requests column says less, and
 * leaves the reason to the red panel (W5-1185).
 *
 * g9 on GNOME: the column under "Requests" read "Yam could not check who may
 * use your computer, so there is nothing to show here yet." while the red
 * panel beside it said the same, with its fix (CA-X05: what happened is said
 * once, beside its fix). Here, in the real renderer, the reason is on the page
 * once, in the panel, and the column says only that there is nothing to show.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser } from "@playwright/test";
import { bridgeScript, buildRenderer, settle, startHost } from "./see/host.js";
import { open } from "./see/run.js";
import { SEE_NOW, SEE_STATES } from "./see/states.js";

let renderer: ReturnType<typeof buildRenderer>;
let browser: Browser;
beforeAll(async () => {
  renderer = buildRenderer();
  browser = await chromium.launch();
}, 300_000);
afterAll(async () => {
  await browser?.close();
  renderer?.remove();
});

describe("Access's Requests column with Yam's service gone (W5-1185)", () => {
  it("says there is nothing to show yet, and the reason is said once, in the red panel", async () => {
    const host = await startHost(renderer.dir);
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
    await context.addInitScript(bridgeScript());
    const page = await context.newPage();
    try {
      await page.clock.setFixedTime(new Date(SEE_NOW));
      await open(page, host, SEE_STATES.find((state) => state.name === "access-unreachable")!, "light");
      await page.locator("#inspector-request").waitFor({ state: "attached", timeout: 20_000 });
      await settle(page);
      const read = await page.evaluate(() => {
        const words = (one: Element | null): string => ((one as HTMLElement | null)?.innerText ?? "").replace(/\s+/g, " ").trim();
        return { column: words(document.querySelector("#inspector-request")), body: words(document.body) };
      });
      expect(read.column).toMatch(/Nothing to show here yet\./);
      expect(read.column).not.toContain("could not check");
      expect(read.body.match(/Yam could not check who may use your computer/g)?.length ?? 0, read.body).toBe(1);
    } finally {
      await context.close();
      await host.close().catch(() => undefined);
    }
  }, 240_000);
});
