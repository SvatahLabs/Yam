/**
 * What each connect choice does is read in the window, not only in a tooltip
 * (W5-1325; vg's first run, GNOME at scale 2, a 1214×550 window: L3-k-2-crop).
 * "An app on this computer" said what it does only in its native `title`, and
 * the system drew that tooltip from the pointer to past the window's right
 * edge: "An app that is already open. Yam uses it thr…". A page cannot place
 * a native tooltip. Pointing at a choice, or moving to it with Tab, now puts
 * its words in the line under the choices, which wraps inside the window; a
 * ready choice carries no `title` to run off it.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "@playwright/test";
import { CONNECT_KINDS } from "@svatah/yam-screens";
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

const hint = async (page: Page): Promise<{ words: string; inWindow: boolean }> =>
  page.evaluate(() => {
    const line = document.querySelector<HTMLElement>("#connect-kind-explain");
    const box = line?.getBoundingClientRect();
    return { words: line?.textContent ?? "", inWindow: box !== undefined && box.left >= 0 && box.right <= innerWidth + 1 && line!.scrollWidth <= line!.clientWidth + 1 };
  });

describe("a connect choice's words are read in the window at 607×275 at scale 2 (W5-1325)", () => {
  it("draws the words of the choice pointed at, or moved to, under the choices, whole and inside the window", async () => {
    const context = await browser.newContext({ viewport: { width: 607, height: 275 }, colorScheme: "light", deviceScaleFactor: 2, reducedMotion: "reduce" });
    await context.addInitScript(bridgeScript());
    const page = await context.newPage();
    try {
      await page.clock.setFixedTime(new Date(SEE_NOW));
      await open(page, host, SEE_STATES.find((one) => one.name === "session-empty")!, "light");
      const page0 = CONNECT_KINDS.find((one) => one.id === "page")!.explain;
      const faults: string[] = [];
      for (const kind of CONNECT_KINDS) {
        const choice = page.locator(`#connect-kind-${kind.id}`);
        if (await choice.isDisabled()) continue;
        if ((await choice.getAttribute("title")) !== null) faults.push(`${kind.id} has a native tooltip`);
        await choice.hover();
        const pointed = await hint(page);
        if (pointed.words !== kind.explain || !pointed.inWindow) faults.push(`pointing at ${kind.id}: ${JSON.stringify(pointed)}`);
      }
      await page.mouse.move(1, 270);
      if ((await hint(page)).words !== page0) faults.push(`after pointing away: "${(await hint(page)).words}"`);
      await page.locator("#connect-kind-app").focus();
      const focused = await hint(page);
      if (focused.words !== CONNECT_KINDS.find((one) => one.id === "app")!.explain) faults.push(`moved to app: "${focused.words}"`);
      expect(faults).toEqual([]);
    } finally {
      await context.close();
    }
  }, 240_000);
});
