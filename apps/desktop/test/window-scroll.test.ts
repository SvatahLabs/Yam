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
 *
 * And the window a project did not open in, which is a page, scrolls no
 * further than what it draws (the wave 3a verification, W3A-69): it was the
 * window's height and its padding as well, so at every size it scrolled
 * 96 px of nothing below what it says.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser } from "@playwright/test";
import { bridgeScript, buildRenderer, settle, startHost, type SeeHost } from "./see/host.js";
import { open } from "./see/run.js";
import { FIRST_USE_SIZES, SEE_NOW, SEE_SIZES, SEE_STATES, sizesOf } from "./see/states.js";

let renderer: ReturnType<typeof buildRenderer>;
let host: SeeHost;
let browser: Browser;
const scrolled: string[] = [];
const empty: string[] = [];
const lost: string[] = [];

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
  /*
   * Where the app is a page that scrolls (W2U-13's reflow sizes: 1280×800 at
   * 200 % is a 640×400 page), End took the chip's Stop out of sight, and on
   * Session a waiting request's answers with it (W3B-24). The owner
   * (2026-10-18): the top bar and the dock stay pinned there. So each state
   * drawn at that size is scrolled to its end, and Stop or Resume, and every
   * answer in the dock, must be in the window.
   */
  for (const size of FIRST_USE_SIZES.filter((one) => one.width < 820 || one.height < 600)) {
    const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, colorScheme: "light", deviceScaleFactor: size.scale ?? 1, reducedMotion: "reduce" });
    await context.addInitScript(bridgeScript());
    const page = await context.newPage();
    await page.clock.setFixedTime(new Date(SEE_NOW));
    for (const state of SEE_STATES.filter((one) => one.small !== true && one.failedToOpen === undefined && sizesOf(one).includes(size))) {
      await open(page, host, state, "light");
      await page.evaluate(() => window.scrollTo(0, document.scrollingElement!.scrollHeight));
      await settle(page);
      const out = await page.evaluate(() =>
        Array.from(document.querySelectorAll<HTMLElement>("#access-chip-stop, #access-chip-resume, .sv-request-dock button"))
          .filter((one) => one.getClientRects().length > 0)
          .filter((one) => {
            const box = one.getBoundingClientRect();
            return box.top < 0 || box.bottom > window.innerHeight;
          })
          .map((one) => `${one.id || one.textContent?.trim() || "a button"} at y ${String(Math.round(one.getBoundingClientRect().top))}`),
      );
      if (out.length > 0) lost.push(`${state.name} at ${size.name}, scrolled to its end: ${out.join(", ")} out of sight`);
    }
    await context.close();
  }
  // The window a project did not open in, at every size the pass draws it at.
  for (const state of SEE_STATES.filter((one) => one.failedToOpen !== undefined)) {
    for (const size of sizesOf(state)) {
      const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, colorScheme: "light", deviceScaleFactor: size.scale ?? 1, reducedMotion: "reduce" });
      await context.addInitScript(bridgeScript());
      const page = await context.newPage();
      await page.clock.setFixedTime(new Date(SEE_NOW));
      await open(page, host, state, "light");
      const seen = await page.evaluate(() => {
        const root = document.scrollingElement!;
        const welcome = document.querySelector(".sv-welcome");
        if (welcome === null) return undefined;
        // How far down the page what it draws goes, with the padding below it.
        const bottom = Math.max(...Array.from(welcome.children).map((one) => one.getBoundingClientRect().bottom)) + root.scrollTop + parseFloat(getComputedStyle(welcome).paddingBottom);
        return { over: root.scrollHeight - root.clientHeight, needed: Math.max(0, Math.ceil(bottom - root.clientHeight)) };
      });
      if (seen === undefined) empty.push(`${state.name} at ${size.name}: no welcome window`);
      else if (seen.over > seen.needed + 1) empty.push(`${state.name} at ${size.name}: the page scrolls ${String(seen.over)} px, and what it draws needs ${String(seen.needed)}`);
      await context.close();
    }
  }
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

  it("keeps the chip's Stop and a docked request's answers in sight where the app is a page that scrolls (W3B-24)", () => {
    expect(lost).toEqual([]);
  });

  it("scrolls no further than what it draws where a project did not open (W3A-69)", () => {
    expect(empty).toEqual([]);
  });
});
