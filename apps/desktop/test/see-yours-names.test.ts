/**
 * A word inside a person's own name is not Yam's vocabulary (W5-1363).
 *
 * W5-1262's wayland-term rule flags "portal", and the see pass on Ubuntu
 * flagged it inside a recent project's name, "customer-portal-acceptance-tests",
 * in session-first-run at 1440×900 dark: the rule read the person's folder
 * name as if Yam had said it. The words rules are for Yam's own strings. A
 * project's name — the recent ones offered while none is open, and the one
 * that is — is the person's, drawn as they named it, so it is marked theirs
 * (`data-yours`, as a flow's text and a data value are), and the words check
 * leaves it out. What Yam says around it is still checked.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser } from "@playwright/test";
import { wordsFindings } from "@svatah/yam-screens";
import { bridgeScript, buildRenderer, settle, startHost, type SeeHost } from "./see/host.js";
import { measure } from "./see/measure.mjs";
import type { Seen } from "./see/measure.d.mts";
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

describe("a person's own names are theirs to the words check (W5-1363)", () => {
  for (const width of [1440]) {
    it(`session-first-run at ${width}x900 dark: each recent project's name is the person's, and no words rule finds a word in it`, async () => {
      const state = SEE_STATES.find((one) => one.name === "session-first-run");
      expect(state).toBeDefined();
      const context = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: "reduce", colorScheme: "dark" });
      await context.addInitScript(bridgeScript());
      const page = await context.newPage();
      await page.clock.setFixedTime(new Date(SEE_NOW));
      // The portal's project first: the toolbar offers as many recents as fit, and under load it had offered two.
      const recentsFirst = [...state!.firstRun!.recents].sort((a, b) => Number(b.includes("portal")) - Number(a.includes("portal")));
      await open(page, host, { ...state!, firstRun: { recents: recentsFirst } }, "dark");
      await settle(page);
      await page.locator("[id^='project-recent-']", { hasText: "customer-portal" }).first().waitFor({ timeout: 20_000 });
      const recents = await page.evaluate(() =>
        Array.from(document.querySelectorAll("[id^='project-recent-']")).map((one) => ({ id: one.id, words: (one.textContent ?? "").trim(), theirs: one.closest("[data-yours]") !== null })),
      );
      // The portal's project is offered, as the see pass on Ubuntu drew it.
      expect(recents.some((one) => one.words.includes("customer-portal"))).toBe(true);
      expect(recents.filter((one) => !one.theirs).map((one) => `${one.id} "${one.words}"`)).toEqual([]);
      const seen = (await page.evaluate(measure, { tolerance: 1 })) as Seen;
      const found = seen.strings.flatMap((one) => wordsFindings(one.text, { code: one.code, yours: one.yours }).map((hit) => `${one.where}: ${hit.rule} "${hit.match}"`));
      expect(found).toEqual([]);
      await context.close();
    }, 120_000);
  }

  it("the open project's name is the person's too", async () => {
    const state = SEE_STATES.find((one) => one.name === "flows");
    expect(state).toBeDefined();
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce", colorScheme: "dark" });
    await context.addInitScript(bridgeScript());
    const page = await context.newPage();
    await page.clock.setFixedTime(new Date(SEE_NOW));
    await open(page, host, state!, "dark");
    await settle(page);
    const button = page.locator("#open-project");
    expect((await button.textContent()) ?? "").toMatch(/^Project: /);
    expect(await button.evaluate((one) => one.closest("[data-yours]") !== null)).toBe(true);
    await context.close();
  }, 120_000);
});
