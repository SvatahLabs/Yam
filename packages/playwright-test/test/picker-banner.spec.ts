/**
 * W5-1007: bind()'s record-mode banner was laid over the top of the page, and
 * half-hid the test page's "Sign in" heading (R/g7/shots/g7-c1d-l792-0-banner.png).
 * The banner now moves the page down by its own height while it is shown, and
 * gives the page back as it was when the pick ends; where something of the page
 * is fixed at the top anyway, it steps to the bottom when the pointer comes to it.
 *
 * Headless Chromium: nothing is drawn on the display.
 */
import { expect, test, type Page } from "@playwright/test";
import { pickInteractively } from "../src/picker.js";

const box = (page: Page, selector: string) =>
  page.locator(selector).evaluate((element) => {
    const r = element.getBoundingClientRect();
    return { top: r.top, bottom: r.bottom };
  });

test.describe("the bind picker's banner covers nothing (W5-1007)", () => {
  for (const [name, style] of [
    ["the browser's own margins", ""],
    ["no margins at all", "<style>body, h1 { margin: 0 }</style>"],
  ] as const) {
    test(`the page's first heading is below the banner, with ${name}`, async ({ page }) => {
      await page.setContent(`${style}<h1>Sign in</h1><label>Name <input></label><p><button id="go">Sign in</button></p>`);
      const before = await box(page, "h1");

      const picking = pickInteractively(page, "login.submit", 5_000, "the Sign in button");
      const banner = page.locator('[data-yam-picker="banner"]');
      await expect(banner).toBeVisible();
      const shown = await box(page, '[data-yam-picker="banner"]');
      const heading = await box(page, "h1");
      // The measure: the banner's box against the page's first heading.
      expect(heading.top, `banner ${JSON.stringify(shown)}, heading ${JSON.stringify(heading)}`).toBeGreaterThanOrEqual(
        shown.bottom,
      );

      await page.keyboard.press("Escape");
      expect(await picking).toBeNull();
      // The page is given back where it was: a fingerprint's box is not moved.
      expect(await box(page, "h1")).toEqual(before);
      expect(await page.evaluate(() => document.documentElement.style.paddingTop)).toBe("");
    });
  }

  test("a page's own header fixed at the top: the banner steps to the bottom when the pointer comes", async ({
    page,
  }) => {
    await page.setContent(
      `<header style="position:fixed;top:0;left:0;right:0;height:40px;background:#eee">` +
        `<button id="menu">Menu</button></header><main style="padding-top:60px"><p>Body</p></main>`,
    );
    const picking = pickInteractively(page, "nav.menu", 5_000, "the Menu button");
    const banner = page.locator('[data-yam-picker="banner"]');
    await expect(banner).toBeVisible();
    const menu = await page.locator("#menu").boundingBox();
    await page.mouse.move(menu!.x + menu!.width / 2, menu!.y + menu!.height / 2);
    const viewport = page.viewportSize()!;
    await expect
      .poll(async () => (await box(page, '[data-yam-picker="banner"]')).bottom)
      .toBe(viewport.height);
    await page.mouse.click(menu!.x + menu!.width / 2, menu!.y + menu!.height / 2);
    expect(await picking).toEqual({ selector: '[data-yam-picked="nav.menu"]', source: "human" });
  });
});
