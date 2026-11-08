/**
 * W5-1205 (g10 c2, GNOME at 1214x550 and scale 2: R/g10/out/c2/g10-c2-sh-pending-session.png):
 * at 607x275 CSS px the request waiting on Session was a scroll box inside a
 * scroll box inside the page. The panel, capped at 70 % of the window, scrolled
 * as a whole because what it held did not fit; inside it what is asked
 * scrolled again, and its first ask was cut through by that inner box, under
 * "claude-code #1 not paired — … asks you to".
 *
 * At each size, in Chromium: the request scrolls in one box at most (the page
 * aside), and its first ask is drawn whole in that box, below who asks.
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

interface Seen {
  /** Each box between the first ask and the page that scrolls, by its id or class. */
  readonly boxes: string[];
  /** The first ask's top and bottom, and what of it is in sight: the box's view, under who asks when that is pinned in it. */
  readonly ask: { top: number; bottom: number; from: number; to: number };
}

describe("a waiting request scrolls in one box, its first ask whole (W5-1205)", () => {
  for (const size of [
    { name: "1100x732", width: 1100, height: 732, scale: 1 },
    { name: "gnome-1214x550-at-200", width: 607, height: 275, scale: 2 },
    { name: "1280x800-at-200", width: 640, height: 400, scale: 2 },
  ]) {
    for (const name of ["session-request", "session-screen-request", "session-batch-linux"]) {
      it(`${name} at ${size.name}`, async () => {
        const state = SEE_STATES.find((one) => one.name === name)!;
        const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: size.scale, colorScheme: "light", reducedMotion: "reduce" });
        await context.addInitScript(bridgeScript());
        const page = await context.newPage();
        await page.clock.setFixedTime(new Date(SEE_NOW));
        await open(page, host, state, "light");
        await page.evaluate(() => window.scrollTo(0, 0));
        await settle(page);
        const seen: Seen = await page.evaluate(() => {
          const first = document.querySelector<HTMLElement>("#request-panel [data-ask]")!;
          const boxes: string[] = [];
          let view = { from: Number.NEGATIVE_INFINITY, to: Number.POSITIVE_INFINITY };
          for (let at = first.parentElement; at !== null && at !== document.body && at !== document.documentElement; at = at.parentElement) {
            const style = getComputedStyle(at);
            if (!/(auto|scroll)/.test(style.overflowY) || at.scrollHeight <= at.clientHeight + 1) continue;
            boxes.push(at.id === "" ? `.${[...at.classList].join(".")}` : `#${at.id}`);
            const box = at.getBoundingClientRect();
            if (boxes.length === 1) {
              // Who asks, pinned at the box's top, covers what scrolls under it.
              const top = at.querySelector<HTMLElement>(":scope > .sv-request-top");
              const pinned = top !== null && getComputedStyle(top).position === "sticky" ? top.getBoundingClientRect().bottom : box.top;
              view = { from: Math.max(box.top, pinned), to: box.bottom };
            }
          }
          const ask = first.getBoundingClientRect();
          return { boxes, ask: { top: ask.top, bottom: ask.bottom, ...view } };
        });
        // And each of its answers can be brought into sight, under the top bar and above the window's foot.
        const hidden = await page.evaluate(() =>
          Array.from(document.querySelectorAll<HTMLElement>("#request-panel button"))
            .filter((one) => one.getClientRects().length > 0)
            .filter((one) => {
              one.scrollIntoView({ block: "nearest" });
              const box = one.getBoundingClientRect();
              const bar = document.querySelector(".sv-topbar")!.getBoundingClientRect().bottom;
              return box.top < bar - 0.5 || box.bottom > window.innerHeight + 0.5;
            })
            .map((one) => one.textContent?.trim() ?? one.id),
        );
        await context.close();
        expect(hidden, "answers no scroll brings into sight").toEqual([]);
        expect(seen.boxes.length, `scroll boxes around the request: ${seen.boxes.join(" in ")}`).toBeLessThanOrEqual(1);
        expect(seen.ask.top, `the first ask's top (${String(seen.ask.top)}) is under who asks or the box's top (${String(seen.ask.from)})`).toBeGreaterThanOrEqual(seen.ask.from - 0.5);
        expect(seen.ask.bottom, `the first ask's foot (${String(seen.ask.bottom)}) is past the box's foot (${String(seen.ask.to)})`).toBeLessThanOrEqual(seen.ask.to + 0.5);
        expect(seen.ask.bottom, "the first ask is in the window").toBeLessThanOrEqual(size.height);
      }, 120_000);
    }
  }
});
