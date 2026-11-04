/**
 * W5-853: module (a)'s `bind()` record mode asks a person to click, and the
 * picker's banner named the element id ("Click “login.submit” on this
 * page…"), as W5-851's recorder banner did: the picker was given the id only.
 * It is given the step's words now, and says the id only where there are none.
 */
import { expect, test } from "@playwright/test";
import { pickInteractively } from "../src/picker.js";

test.describe("the bind picker's banner (W5-853)", () => {
  for (const [phrase, said] of [
    ["the Sign in button", "Click “the Sign in button” on this page"],
    [undefined, "Click “login.submit” on this page"],
  ] as const) {
    test(`says ${phrase === undefined ? "the id with no step's words" : "the step's words"}`, async ({ page }) => {
      await page.setContent(`<button id="go">Sign in</button>`);
      const picking = pickInteractively(page, "login.submit", 5_000, phrase);
      const banner = page.locator('[data-yam-picker="banner"]');
      await expect(banner).toContainText(said);
      await page.click("#go");
      expect(await picking).toEqual({ selector: '[data-yam-picked="login.submit"]', source: "human" });
    });
  }
});
