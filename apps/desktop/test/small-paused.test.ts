/**
 * The small window says whole that a person's hand has paused the agents, and
 * what waits until when (CC-16; CA-D04; W4-87).
 *
 * The chip is one line, and its words are fitted to it (W3A-47): in the small
 * window "Paused while you use the keyboard or mouse" was drawn "Paused: someone
 * is using this…", and nothing in the window said that agents' clicks and
 * keys wait, or until when — Access says it whole. Found looking at the
 * contact sheet in the wave 4 verification.
 *
 * Every small-window state whose chip says it is paused, with no request
 * waiting, at both of the window's sizes: the sentence Access shows is drawn
 * whole in the window, in sight.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser } from "@playwright/test";
import { PERSON_PAUSED, PERSON_PAUSED_SENTENCE } from "@svatah/yam-screens";
import { bridgeScript, buildRenderer, settle, startHost, type SeeHost } from "./see/host.js";
import { SEE_NOW, SEE_STATES, SMALL_WINDOW_SIZES } from "./see/states.js";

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

const SMALL = SEE_STATES.filter((one) => one.small === true && one.unanswered === undefined);

describe("the small window says whole that a person's hand has paused the agents (W4-87)", () => {
  for (const size of SMALL_WINDOW_SIZES) {
    it(`at ${size.name}`, async () => {
      const found: string[] = [];
      let drawn = 0;
      for (const state of SMALL) {
        host.set(state.name, state.responses);
        const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, reducedMotion: "reduce" });
        await context.addInitScript(bridgeScript());
        const page = await context.newPage();
        await page.clock.setFixedTime(new Date(SEE_NOW));
        await page.goto(`${host.origin}/?state=${state.name}&small=1#${new URLSearchParams({ state: state.name, theme: "light" }).toString()}`);
        await page.locator("#small-window").waitFor({ timeout: 30_000 });
        await settle(page);
        const paused = ((await page.locator("#access-chip").getAttribute("aria-label")) ?? "").includes(PERSON_PAUSED);
        const waiting = (await page.locator("#request-panel").count()) > 0;
        if (!paused || waiting) {
          await context.close();
          continue;
        }
        drawn += 1;
        if (process.env["YAM_SEE_SHOTS"]) await page.screenshot({ path: `${process.env["YAM_SEE_SHOTS"]}/small-paused-${state.name}-${size.name}.png` });
        const whole = await page.evaluate((sentence) => {
          const inSight = (element: Element): boolean => {
            const box = element.getBoundingClientRect();
            return box.height > 0 && box.top >= -1 && box.left >= -1 && box.bottom <= window.innerHeight + 1 && box.right <= window.innerWidth + 1;
          };
          for (const element of document.querySelectorAll<HTMLElement>("#small-window *")) {
            if (element.closest(".sv-visually-hidden") !== null || element.children.length > 0) continue;
            if ((element.textContent ?? "").replace(/\s+/g, " ").trim() === sentence && inSight(element)) return true;
          }
          return false;
        }, PERSON_PAUSED_SENTENCE);
        if (!whole) found.push(`${state.name} ${size.name}: "${PERSON_PAUSED_SENTENCE}" is not drawn whole; the chip says "${(await page.locator(".sv-access-chip-words").innerText()).trim()}"`);
        await context.close();
      }
      expect(drawn, "no small state paused by a person's hand").toBeGreaterThan(0);
      expect(found).toEqual([]);
    }, 300_000);
  }
});
