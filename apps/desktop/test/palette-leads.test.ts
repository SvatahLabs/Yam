/**
 * The palette leads with the screen in view's own actions, in words (W5-404):
 * on Access, ⌘K led with Session's surface rows in CLI syntax ("yam surface
 * connect [--url <url> | --app <name> | --attach <endpoint>]"), and at
 * 1280x800 at 200 % that was all it showed. And "Go to Runs" and "Go to Run"
 * sat side by side with nothing to say which run "Go to Run" opens (p2c+1).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser } from "@playwright/test";
import { bridgeScript, buildRenderer, settle, startHost, type SeeHost } from "./see/host.js";
import { open } from "./see/run.js";
import { SEE_NOW, SEE_STATES } from "./see/states.js";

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

describe("the palette leads with the screen's own actions, in words (W5-404)", () => {
  for (const size of [{ name: "1100x732", width: 1100, height: 732, scale: 1 }, { name: "1280x800 at 200 %", width: 640, height: 400, scale: 2 }]) {
    it(`on Access, at ${size.name}`, async () => {
      const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: size.scale, reducedMotion: "reduce" });
      await context.addInitScript(bridgeScript());
      const page = await context.newPage();
      try {
        await page.clock.setFixedTime(new Date(SEE_NOW));
        await open(page, host, SEE_STATES.find((one) => one.name === "access-one-request")!, "light");
        await page.locator("#rail-access").click();
        await settle(page);
        await page.keyboard.press("Control+k");
        await page.locator(".sv-palette-row").first().waitFor();
        const first = await page.locator(".sv-palette-row").first().getAttribute("id");
        expect(first).toMatch(/^palette-access-/);
        // The first row in sight says what it does in words; no command line is drawn where the room is short.
        const cli = await page.locator(".sv-palette-row").first().locator(".sv-palette-cli").evaluateAll((all) => all.filter((one) => (one as HTMLElement).offsetWidth > 0).length);
        if (size.scale === 2) expect(cli).toBe(0);
        // Which run Go to Run opens.
        await page.keyboard.type("go to run");
        await settle(page);
        expect((await page.locator("#palette-go-run").innerText()).replace(/\s+/g, " ")).toContain("Go to Run the newest run");
      } finally {
        await context.close();
      }
    }, 120_000);
  }
});
