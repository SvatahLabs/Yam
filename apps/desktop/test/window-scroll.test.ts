/**
 * The window does not scroll where the app is a window (W2U-13; the wave 3a
 * verification of it).
 *
 * At a size where the app is a grid the window's height — every size the
 * pass draws but the two W2U-13 added for the first-use path, below which
 * the app is a page that scrolls on purpose — the top bar, with the chip and
 * its Stop, is always at the top. On Access it was not: each table there has
 * a caption only a screen reader reads, drawn nowhere and placed absolutely,
 * and with no positioned box around it its place was the page's, below the
 * window and outside the app's own box, which cuts nothing it does not hold.
 * So the page was taller than the window — 524 px at 1280×800 with a request
 * waiting — and the window scrolled it: End, pressed after choosing Access in
 * the rail, or a scroll past the end of Access, moved the whole app up, the
 * chip's Stop out of sight and half the window blank under the status line.
 * The pass measured each screen at the top, where nothing was wrong.
 *
 * So every state is opened as the pass opens it, End is pressed where it
 * leaves the keyboard, and the window must have nothing to scroll.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser } from "@playwright/test";
import { bridgeScript, buildRenderer, settle, startHost, type SeeHost } from "./see/host.js";
import { open } from "./see/run.js";
import { SEE_NOW, SEE_SIZES, SEE_STATES } from "./see/states.js";

let renderer: ReturnType<typeof buildRenderer>;
let host: SeeHost;
let browser: Browser;
const scrolled: string[] = [];

beforeAll(async () => {
  renderer = buildRenderer();
  host = await startHost(renderer.dir);
  browser = await chromium.launch();
  // The app's window, not the small one (W2U-73) nor the window a project did not open in, which is no grid.
  const states = SEE_STATES.filter((one) => one.small !== true && one.failedToOpen === undefined);
  await Promise.all(
    SEE_SIZES.map(async (size) => {
      const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, colorScheme: "light", reducedMotion: "reduce" });
      await context.addInitScript(bridgeScript());
      const page = await context.newPage();
      await page.clock.setFixedTime(new Date(SEE_NOW));
      for (const state of states) {
        await open(page, host, state, "light");
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.keyboard.press("End");
        await settle(page);
        const seen = await page.evaluate(() => {
          const root = document.scrollingElement!;
          return { over: root.scrollHeight - root.clientHeight, top: root.scrollTop };
        });
        if (seen.over > 1 || seen.top > 0) {
          scrolled.push(`${state.name} at ${size.name}: the page is ${String(seen.over)} px taller than the window, and End scrolled it ${String(seen.top)} px`);
        }
      }
      await context.close();
    }),
  );
}, 900_000);

afterAll(async () => {
  await browser?.close();
  await host?.close();
  renderer?.remove();
});

describe("the window (W2U-13)", () => {
  it("has nothing to scroll where the app is a window: the top bar and the chip's Stop stay at its top", () => {
    expect(scrolled).toEqual([]);
  });
});
