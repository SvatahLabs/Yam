/**
 * An approval link shows the request it names where a person looks for it
 * (W4-63; W4-84): Access with that request chosen, and its row in the table
 * of what is waiting in sight. The row was chosen, and the inspector showed
 * it, while the table stayed where it was: at the sizes the window opens at,
 * the fifth of five waiting was below the fold, chosen where nobody saw it.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser } from "@playwright/test";
import { bridgeScript, buildRenderer, startHost, type SeeHost } from "./see/host.js";
import { open, seeAll } from "./see/run.js";
import { FIRST_USE_SIZES, SEE_NOW, SEE_SIZES, SEE_STATES } from "./see/states.js";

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

const LINKED = SEE_STATES.find((one) => one.name === "access-linked-request")!;
const GONE = SEE_STATES.find((one) => one.name === "access-linked-gone");

describe("an approval link's request is chosen in sight (W4-84)", () => {
  it("at every size the window opens at", async () => {
    const found: string[] = [];
    for (const size of [...SEE_SIZES, ...FIRST_USE_SIZES]) {
      const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: size.scale ?? 1, reducedMotion: "reduce" });
      await context.addInitScript(bridgeScript());
      const page = await context.newPage();
      await page.clock.setFixedTime(new Date(SEE_NOW));
      await open(page, host, LINKED, "light");
      const row = await page.evaluate(() => {
        const element = document.querySelector<HTMLElement>('#access-requests tr[aria-selected="true"]');
        if (element === null) return "no row chosen";
        const box = element.getBoundingClientRect();
        let top = 0;
        let bottom = window.innerHeight;
        for (let at = element.parentElement; at !== null; at = at.parentElement) {
          const style = getComputedStyle(at);
          if (!/(auto|scroll|hidden|clip)/.test(`${style.overflowX} ${style.overflowY}`)) continue;
          const clip = at.getBoundingClientRect();
          top = Math.max(top, clip.top);
          bottom = Math.min(bottom, clip.bottom);
        }
        return box.top >= top - 1 && box.bottom <= bottom + 1 ? undefined : `the chosen row is drawn from ${String(Math.round(box.top))} to ${String(Math.round(box.bottom))} px, and what shows of the table is ${String(Math.round(top))} to ${String(Math.round(bottom))} px`;
      });
      if (row !== undefined) found.push(`${size.name}: ${row}`);
      await context.close();
    }
    expect(found, "the request a link names is chosen out of sight").toEqual([]);
  }, 300_000);
});

/*
 * A link to a request no longer waiting (the revert round, re-checking W4-63):
 * the request it named was not among those waiting, and Access chose the first
 * of them in its place, unsaid, though it may ask far more. Access says the
 * linked one is no longer waiting and chooses none; what the person chooses
 * after it is chosen.
 */
describe("an approval link to a request no longer waiting chooses nothing in its place (W4-110)", () => {
  it("says so, at every size and theme, with nothing chosen and no other finding", async () => {
    expect(GONE, "no see state opens a link to a request no longer waiting").toBeDefined();
    const report = await seeAll({ only: (name) => name === "access-linked-gone" });
    expect(report.planned).toBeGreaterThan(0);
    expect(report.measured).toBe(report.planned);
    expect(report.findings.map((one) => `${one.key}\n    ${one.detail} [${one.seen.join(", ")}]`)).toEqual([]);
  }, 600_000);

  it("chooses the request a person chooses after it, and stops saying the linked one is gone", async () => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
    await context.addInitScript(bridgeScript());
    const page = await context.newPage();
    await page.clock.setFixedTime(new Date(SEE_NOW));
    await open(page, host, GONE!, "light");
    expect(await page.locator('#access-requests tr[aria-selected="true"]').count(), "a row chosen for the person").toBe(0);
    await page.locator("#access-requests tbody tr").first().locator("td").first().click();
    await page.locator('#access-requests tr[aria-selected="true"]').waitFor();
    expect(await page.locator("#inspector-request-body").count()).toBe(1);
    expect(await page.locator("#access-link-gone").count()).toBe(0);
    await context.close();
  }, 120_000);
});
