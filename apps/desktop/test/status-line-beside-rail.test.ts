/**
 * The status line drawn whole at the page's end, beside the rail (W5-987).
 *
 * c98's frames: on Access at 1280x800 at 200 %, with Recent scrolled into
 * view, the foot read "sions, your agents…" and "rl+K". Measured (c99), no
 * part of the window had scrolled sideways: every scrollLeft was 0. Where the
 * window is a page that scrolls, the rail is pinned beside it (W5-934) down to
 * the window's foot, and the status bar, the page's last row, ran under it
 * from the window's left edge, so at the page's end the rail was drawn over
 * the bar's first 150 px. A person's wheel, a focus and the rig's
 * scrollIntoView all brought it there (Recent is the page's last section). Each word of the foot must be the
 * foot's where it is drawn, and nothing may scroll sideways.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser } from "@playwright/test";
import { bridgeScript, buildRenderer, settle, startHost, type SeeHost } from "./see/host.js";
import { open } from "./see/run.js";
import { SEE_NOW, SEE_STATES, type SeeState } from "./see/states.js";

const SIZES = [
  { name: "1280x800 at 200 %", width: 640, height: 400, scale: 2 },
  { name: "1214x550 at 200 %", width: 607, height: 275, scale: 2 },
  { name: "1214x550", width: 1214, height: 550, scale: 1 },
] as const;

/** Access with a long Recent (screens' person fixture), as c98's frame 8. */
function withRecent(): SeeState {
  const one = SEE_STATES.find((state) => state.name === "access-one-request")!;
  const person = JSON.parse(readFileSync(join(import.meta.dirname, "..", "..", "..", "packages", "screens", "test", "fixtures", "access-person.json"), "utf8")) as unknown;
  return { ...one, name: "c99-recent", shows: [], responses: { ...one.responses, access: person } as SeeState["responses"] };
}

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

describe("at the page's end, the status line is drawn whole beside the rail (W5-987)", () => {
  for (const size of SIZES) {
    for (const how of ["the wheel", "the page's end", "Recent scrolled into view"] as const) {
      it(`at ${size.name}, by ${how}`, async () => {
        const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: size.scale, reducedMotion: "reduce" });
        await context.addInitScript(bridgeScript());
        const page = await context.newPage();
        try {
          await page.clock.setFixedTime(new Date(SEE_NOW));
          await open(page, host, withRecent(), "light");
          await settle(page);
          await page.waitForTimeout(300);
          if (how === "the wheel") {
            await page.mouse.move(size.width * 0.7, size.height / 2);
            for (let i = 0; i < 30; i++) await page.mouse.wheel(0, 300);
          } else if (how === "the page's end") {
            await page.evaluate(() => window.scrollTo(0, document.scrollingElement!.scrollHeight));
          } else {
            await page.locator("#access-recent").scrollIntoViewIfNeeded({ timeout: 3000 });
          }
          await page.waitForTimeout(300);
          const found = await page.evaluate((end) => {
            const found: string[] = [];
            const sideways = [document.scrollingElement!, ...document.querySelectorAll("*")].filter((el) => el.scrollLeft !== 0);
            for (const el of sideways) found.push(`${el.tagName.toLowerCase()}${el.id ? "#" + el.id : ""} is scrolled ${el.scrollLeft} px sideways`);
            const foot = document.querySelector(".sv-statusbar")!;
            if (end && foot.getBoundingClientRect().bottom > window.innerHeight + 1) found.push(`at the page's end the foot ends ${foot.getBoundingClientRect().bottom.toFixed(0)}, below the window's ${window.innerHeight}`);
            const walker = document.createTreeWalker(foot, NodeFilter.SHOW_TEXT);
            for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
              const text = (node.textContent ?? "").trim();
              if (text === "") continue;
              const range = document.createRange();
              range.selectNodeContents(node);
              for (const rect of range.getClientRects()) {
                if (rect.width < 1 || rect.bottom <= 0 || rect.top >= window.innerHeight) continue;
                const y = rect.top + rect.height / 2;
                if (y < 0 || y >= window.innerHeight) continue;
                for (const x of [rect.left + 2, rect.right - 2]) {
                  const at = document.elementFromPoint(x, y);
                  if (at === null || !foot.contains(at)) found.push(`"${text.slice(0, 40)}" at x ${x.toFixed(0)} is drawn under ${at === null ? "nothing" : at.tagName.toLowerCase() + (at.id ? "#" + at.id : "") + "." + String(at.className).split(" ")[0]}`);
                }
              }
            }
            return found;
          }, how === "the page's end");
          expect(found, found.join("\n")).toEqual([]);
        } finally {
          await context.close();
        }
      }, 120_000);
    }
  }
});
