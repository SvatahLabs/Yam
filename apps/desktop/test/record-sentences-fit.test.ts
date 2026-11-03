/**
 * A capture's sentences read as sentences, in a list that scrolls in its own
 * space (W5-471), measured in Chromium.
 *
 * Record drew each sentence a capture writes as one `sv-mono` span in the
 * audit list's grid, whose first column is 62 px wide: "Click / the / Search /
 * box / Type / “boots” / into…", one word to a line, in the log's monospace
 * face, and cut off by Decisions below it (R/c45/evidence/frames/
 * after-record-capture-after-bind-*). Never framed before W5-336, because no
 * frame had shown a capture's sentences.
 *
 * Here Record is reached as a person reaches it — Bind targets from Flows,
 * its session finished — and then `yam record` at a terminal writes nine
 * sentences. At 1100×732, at 1280×800 and at 1280×800 zoomed to 200 %:
 * - each sentence is drawn in the text's face, not the monospace one;
 * - a short sentence is one line, its words side by side;
 * - the list is numbered, one item to a sentence;
 * - the list ends above Decisions, never under it, and the head that says what
 *   it is stays where it is while the list scrolls to its last sentence, which
 *   is then whole inside the list's box.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "@playwright/test";
import { bridgeScript, buildRenderer, settle, startHost, type SeeHost } from "./see/host.js";
import { open } from "./see/run.js";
import { SEE_NOW, SEE_STATES, type SeeSize, type SeeState } from "./see/states.js";

const SIZES: readonly SeeSize[] = [
  { name: "1100x732", width: 1100, height: 732 },
  { name: "1280x800", width: 1280, height: 800 },
  { name: "1280x800 at 200 %", width: 640, height: 400, scale: 2 },
];

const SENTENCES = [
  "Click the Search box",
  "Type “boots” into the Search box",
  "Click the Search button",
  "Click the first result, “Walking boots, size 9”",
  "Choose “9” in the Size list",
  "Click Add to basket",
  "Click the basket",
  "Check that the basket says “1 item”",
  "Click Checkout",
];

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

async function captureWritten(size: SeeSize, more: readonly string[] = []): Promise<{ page: Page; close: () => Promise<void> }> {
  const base = SEE_STATES.find((one) => one.name === "session-record");
  if (base === undefined) throw new Error("no see state session-record");
  const state: SeeState = { ...base, name: `w5-471-${size.name.replace(/\W+/g, "-")}` };
  const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: size.scale ?? 1, reducedMotion: "reduce" });
  await context.addInitScript(bridgeScript());
  const page = await context.newPage();
  await page.clock.setFixedTime(new Date(SEE_NOW));
  await open(page, host, state, "light");
  // Bind targets' session (rec-1) ends, then a capture begun at a terminal writes its sentences (W5-336).
  host.emit(state.name, { kind: "record.finished", sessionId: "rec-1", report: { flows: [] } });
  host.emit(state.name, { kind: "capture.started", sessionId: "cap-1" });
  for (const sentence of [...SENTENCES, ...more]) host.emit(state.name, { kind: "capture.step", sessionId: "cap-1", sentence });
  await page.locator("#record-sentences li").nth(SENTENCES.length + more.length - 1).waitFor({ state: "attached", timeout: 30_000 });
  await settle(page);
  return { page, close: () => context.close() };
}

/** How many lines an element's text is drawn on: the distinct tops of its text's boxes. */
function linesOf(page: Page, selector: string, at: number): Promise<number> {
  return page.locator(selector).nth(at).evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const tops = new Set([...range.getClientRects()].filter((box) => box.width > 0).map((box) => Math.round(box.top)));
    return tops.size;
  });
}

describe("a capture's sentences read as a list of sentences (W5-471)", () => {
  for (const size of SIZES) {
    it(`at ${size.name}: in the text's face, one line each, numbered, scrolling in the session's own room`, async () => {
      const { page, close } = await captureWritten(size);
      try {
        const items = page.locator("#record-sentences li");
        expect(await items.count()).toBe(SENTENCES.length);
        expect((await items.allTextContents()).map((one) => one.replace(/\s+/g, " ").trim())).toEqual(SENTENCES);

        // The text's face, as the sentences around it are drawn: not the log's monospace.
        const faces = await page.evaluate(() => {
          const item = document.querySelector("#record-sentences li");
          const text = item?.querySelector("span") ?? item;
          return { sentence: text === null || text === undefined ? "" : getComputedStyle(text).fontFamily, body: getComputedStyle(document.body).fontFamily };
        });
        expect(faces.sentence).toBe(faces.body);
        expect(faces.sentence.toLowerCase()).not.toContain("mono");

        // A short sentence is one line: its words side by side, not one to a line.
        expect(await linesOf(page, "#record-sentences li", 0)).toBe(1);
        expect(await linesOf(page, "#record-sentences li", 1)).toBe(1);

        // Numbered: a list of what was done, in order.
        const marker = await items.first().evaluate((one) => getComputedStyle(one).listStyleType);
        expect(marker).toBe("decimal");

        /*
         * In its own space: the list ends inside the session's panel, and
         * scrolls, its head staying put. It ended above Decisions, which a
         * capture no longer draws (W5-607): a capture has nothing to decide.
         */
        const list = page.locator("#record-sentences ol");
        const head = page.locator("#record-sentences .sv-panel-head");
        const listBox = (await list.boundingBox())!;
        const sessionBox = (await page.locator("#record-session").boundingBox())!;
        expect(listBox.y + listBox.height).toBeLessThanOrEqual(sessionBox.y + sessionBox.height + 1);
        expect(listBox.height).toBeGreaterThanOrEqual(40);
        const headBefore = (await head.boundingBox())!;
        await list.evaluate((one) => { one.scrollTop = one.scrollHeight; });
        await page.waitForTimeout(50);
        const headAfter = (await head.boundingBox())!;
        expect(headAfter.y).toBe(headBefore.y);
        const last = (await items.last().boundingBox())!;
        const listAfter = (await list.boundingBox())!;
        expect(last.y).toBeGreaterThanOrEqual(listAfter.y - 1);
        expect(last.y + last.height).toBeLessThanOrEqual(listAfter.y + listAfter.height + 1);
      } finally {
        await close();
      }
    }, 120_000);
  }
});

/*
 * W5-521 (c50, from c46's frames): Decisions kept a 220 px row while it was
 * empty, under one line that says so, and the sentences above it were cut
 * at their sixth line at 1100x732. Empty, it is as tall as what it says.
 */
/*
 * And over a capture there is no Decisions at all (W5-607): its empty "Nothing
 * has been decided yet." was Bind targets', and the sentences have its room.
 */
describe("Record's Decisions is as tall as what it says (W5-521), and a capture draws none (W5-607)", () => {
  for (const size of SIZES) {
    it(`at ${size.name}: no Decisions under a capture's sentences, which end inside the session`, async () => {
      const { page, close } = await captureWritten(size);
      try {
        expect(await page.locator("#record-decisions").count(), "Decisions under a capture").toBe(0);
        const steps = (await page.locator("#record-sentences").boundingBox())!;
        const session = (await page.locator("#record-session").boundingBox())!;
        expect(steps.y + steps.height, "the sentences end inside the session").toBeLessThanOrEqual(session.y + session.height + 1);
      } finally {
        await close();
      }
    }, 120_000);
  }
});

/*
 * W5-522 (c50, from c46's frames): a list of sentences longer than its room
 * was cut at its foot through a line, with nothing to say more were below.
 * While more are below, its foot is shaded; scrolled to the end, it is not.
 */
describe("Record's sentences say when more are below (W5-522)", () => {
  for (const size of SIZES) {
    it(`at ${size.name}: a shade at the list's foot while it scrolls, gone at its end`, async () => {
      // A capture longer than the list's room at every size.
      const { page, close } = await captureWritten(size, Array.from({ length: 16 }, (_, at) => `Click the row for order ${String(at + 1)}`));
      try {
        const list = page.locator("#record-sentences ol");
        // At 200 % the screen is a stack that scrolls as a whole, and the list is as tall as its sentences.
        const scrolls = await list.evaluate((one) => one.scrollHeight > one.clientHeight + 1);
        expect(scrolls).toBe(size.scale === undefined);
        if (!scrolls) return;
        const box = (await list.boundingBox())!;
        // The list's left edge, short of its numbers, where no sentence is drawn and no scroll bar is: only the shade can change it.
        const foot = { x: Math.round(box.x + 4), y: Math.round(box.y + box.height - 7), width: 10, height: 5 };
        const before = await page.screenshot({ clip: foot });
        await list.evaluate((one) => { one.scrollTop = one.scrollHeight; });
        await page.waitForTimeout(50);
        const after = await page.screenshot({ clip: foot });
        expect(before.equals(after), `nothing at the list's foot says more sentences are below (the list: ${JSON.stringify(box)})`).toBe(false);
      } finally {
        await close();
      }
    }, 120_000);
  }
});

/*
 * W5-641 (c59's frames, bind-409-*): Record over a capture with no step yet
 * drew a tall blank between "Yam is recording what you do on …" and what to
 * do, an empty state's padding and a paragraph's margin: it read as something
 * that had not drawn. What to do comes straight under the head.
 */
describe("Record with no step yet says what to do straight under its head (W5-641)", () => {
  for (const size of SIZES) {
    it(`at ${size.name}: the text starts within 16 px of the head`, async () => {
      const base = SEE_STATES.find((one) => one.name === "session-record")!;
      const state: SeeState = { ...base, name: `w5-641-${size.name.replace(/\W+/g, "-")}` };
      const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: size.scale ?? 1, reducedMotion: "reduce" });
      try {
        await context.addInitScript(bridgeScript());
        const page = await context.newPage();
        await page.clock.setFixedTime(new Date(SEE_NOW));
        await open(page, host, state, "light");
        host.emit(state.name, { kind: "record.finished", sessionId: "rec-1", report: { flows: [] } });
        host.emit(state.name, { kind: "capture.started", sessionId: "cap-1" });
        await page.locator("#record-sentences .sv-panel-head").waitFor({ timeout: 30_000 });
        await settle(page);
        const gap = await page.evaluate(() => {
          const head = document.querySelector("#record-sentences > .sv-panel-head")!.getBoundingClientRect();
          const text = Array.from(document.querySelectorAll("#record-sentences > p")).find((one) => (one.textContent ?? "").includes("becomes a step here"));
          if (text === undefined) return Number.NaN;
          const range = document.createRange();
          range.selectNodeContents(text);
          return Math.round(range.getClientRects()[0]!.top - head.bottom);
        });
        expect(gap, "from the head's foot to the text's first line").toBeGreaterThanOrEqual(0);
        expect(gap, "from the head's foot to the text's first line").toBeLessThanOrEqual(16);
      } finally {
        await context.close();
      }
    }, 120_000);
  }
});
