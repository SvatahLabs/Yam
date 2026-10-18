/**
 * A flow's line wraps between words, never inside one (W3B-15).
 *
 * The Read view wraps a line at the pane's edge (W3A-68), and a line of a
 * flow is code: `scenario (onFailure=compensate:cancel booking): pay for the
 * slot` has no space between its `(` and its `booking`, and a browser breaks
 * at none of `(`, `=` or `:`. Where the pane was narrower than the line's
 * text up to `cancel` the only place left to break was inside a word: the
 * packaged pass saw "ca/ncel" at 1100×760 in dark, once the fonts' metrics
 * put the pane's edge there. A line offers a break after its punctuation, as
 * an address or a path does (W2U-14), so its longest word, not its longest
 * run of words and punctuation, is what it needs.
 *
 * Each flow of the fixture project is drawn in both themes at every window
 * width from 1000 to 1200 px; and, since where the pane's edge falls in a
 * window that wide depends on what is beside it (the packaged app's list and
 * inspector are not the fixtures'), with the Read view itself at every width
 * from 270 to 480 px: the fixtures' pane is 326 to 487 px across those
 * windows, the packaged app's was near 300 px at 1100, and the sweep crosses
 * each line's breaking points. Every word of every line is looked at. (Under
 * 270 px a line's note takes its 40 % and the code's column is narrower than
 * `"Indiranagar"` itself, and a word may break because nothing else can.)
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "@playwright/test";
import { bridgeScript, buildRenderer, settle, startHost, type SeeHost } from "./see/host.js";
import { open } from "./see/run.js";
import { SEE_NOW, goTo, project } from "./see/states.js";

const FLOWS = ["booking-compensation.flow", "guards-and-compensation.flow"];
const WINDOWS = Array.from({ length: 201 }, (_, at) => 1000 + at);
const PANES = Array.from({ length: 211 }, (_, at) => 270 + at);
const frame = async (page: Page): Promise<void> => {
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
};

/** Each word of a flow line drawn across two lines, as the geometry pass's broken-word names it. */
async function brokenWords(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const found: string[] = [];
    for (const span of Array.from(document.querySelectorAll("#flows-editor .sv-code-text"))) {
      const walker = document.createTreeWalker(span, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
        const text = node.textContent || "";
        for (const match of text.matchAll(/[\p{L}\p{N}]{2,}/gu)) {
          if (match[0].length > 16) continue;
          const range = document.createRange();
          range.setStart(node, match.index);
          range.setEnd(node, match.index + match[0].length);
          const rects = Array.from(range.getClientRects()).filter((rect) => rect.width > 0.5 && rect.height > 0.5);
          if (rects.length > 1 && rects.some((rect) => Math.abs(rect.top - rects[0]!.top) > rects[0]!.height / 2)) {
            found.push(`${span.closest("button")?.id ?? "?"} "${match[0]}" in "${(span.textContent || "").trim()}"`);
          }
        }
      }
    }
    return found;
  });
}

let renderer: ReturnType<typeof buildRenderer>;
let host: SeeHost;
let browser: Browser;
const broken = new Map<string, string[]>();

beforeAll(async () => {
  renderer = buildRenderer();
  host = await startHost(renderer.dir);
  browser = await chromium.launch();
  for (const theme of ["light", "dark"] as const) {
    const context = await browser.newContext({ viewport: { width: 1100, height: 760 }, colorScheme: theme, reducedMotion: "reduce" });
    await context.addInitScript(bridgeScript());
    const page = await context.newPage();
    await page.clock.setFixedTime(new Date(SEE_NOW));
    await open(page, host, { name: `flow-line-words-${theme}`, kind: "one", screen: "flows", responses: project({}), reach: async (one) => goTo(one, "flows") }, theme);
    for (const flow of FLOWS) {
      await page.locator("#flows-list").getByText(flow).click();
      await settle(page);
      const seen: string[] = [];
      for (const width of WINDOWS) {
        await page.setViewportSize({ width, height: 760 });
        await frame(page);
        for (const one of await brokenWords(page)) seen.push(`window ${String(width)}px ${one}`);
      }
      await page.setViewportSize({ width: 1100, height: 760 });
      for (const width of PANES) {
        await page.evaluate((px) => {
          const editor = document.querySelector<HTMLElement>("#flows-editor")!;
          editor.style.flex = "none";
          editor.style.width = `${String(px)}px`;
        }, width);
        await frame(page);
        for (const one of await brokenWords(page)) seen.push(`pane ${String(width)}px ${one}`);
      }
      await page.evaluate(() => document.querySelector<HTMLElement>("#flows-editor")!.removeAttribute("style"));
      broken.set(`${flow} ${theme}`, seen);
    }
    await context.close();
  }
}, 600_000);

afterAll(async () => {
  await browser?.close();
  await host?.close();
  renderer?.remove();
});

describe("a flow line breaks between words (W3B-15)", () => {
  for (const flow of FLOWS) {
    for (const theme of ["light", "dark"]) {
      it(`${flow}, ${theme}, windows 1000–1200 px, Read view 270–480 px: no word broken across two lines`, () => {
        const seen = broken.get(`${flow} ${theme}`) ?? ["not drawn"];
        expect(seen.slice(0, 12), `${String(seen.length)} broken`).toEqual([]);
      });
    }
  }
});
