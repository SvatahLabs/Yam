/**
 * The small window says whole what may be held down and how to let go of it
 * (W3B-105; W4-61).
 *
 * The chip is one line, and its words are fitted to it (W3A-47): in the small
 * window "A key and the left mouse button may be held down: press and let go
 * of each" was drawn "A key and the left mouse button may…", and the one thing
 * a person had to do — press and let go — was the part cut. The look checker
 * found it in the wave 4 verification.
 *
 * Every small-window state whose chip says something may be held, with no
 * request waiting, at both of the window's sizes: what may be held and what
 * to do are drawn together in the window, whole in sight.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser } from "@playwright/test";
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

describe("the small window says whole what may be held and how to let go (W4-61)", () => {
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
        const held = ((await page.locator("#access-chip").getAttribute("aria-label")) ?? "").includes(" may be held down: ");
        const waiting = (await page.locator("#request-panel").count()) > 0;
        if (!held || waiting) {
          await context.close();
          continue;
        }
        drawn += 1;
        if (process.env["YAM_SEE_SHOTS"]) await page.screenshot({ path: `${process.env["YAM_SEE_SHOTS"]}/small-held-${state.name}-${size.name}.png` });
        // The chip's whole words, as it says them to a screen reader: what may be held, and what to do.
        const words = ((await page.locator("#access-chip").getAttribute("aria-label")) ?? "").replace(/^Access: (Agents stopped · )?/, "");
        const [what = "", then = ""] = words.split(" may be held down: ");
        const whole = await page.evaluate(([what, then]) => {
          const inSight = (element: Element): boolean => {
            const box = element.getBoundingClientRect();
            return box.height > 0 && box.top >= -1 && box.left >= -1 && box.bottom <= window.innerHeight + 1 && box.right <= window.innerWidth + 1;
          };
          for (const element of document.querySelectorAll<HTMLElement>("#small-window *")) {
            if (element.closest(".sv-visually-hidden") !== null || element.children.length > 0) continue;
            const text = (element.textContent ?? "").replace(/\s+/g, " ").toLowerCase();
            if (text.includes(what!.toLowerCase()) && text.includes(then!.toLowerCase()) && inSight(element)) return true;
          }
          return false;
        }, [what, then] as const);
        if (!whole) found.push(`${state.name} ${size.name}: "${words}" is not drawn whole; the chip says "${(await page.locator(".sv-access-chip-words").innerText()).trim()}"`);
        await context.close();
      }
      expect(drawn, "no small state with something held").toBeGreaterThan(0);
      expect(found).toEqual([]);
    }, 300_000);
  }
});
