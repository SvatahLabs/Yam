/**
 * The copy note is measured for geometry, not words (Yam 0.2.5;
 * docs/spec/computer-control/release-0.2.5.md §4).
 *
 * The 0.2.4 packaged suite's exploration test failed on 16 words:path and
 * broken-word findings, every one from the copy note: it names both copies'
 * paths, which is what a person needs to tell them apart (YB-07). The note
 * stays as it is; `#copy-warning` is read for overlap, clipping and target
 * size like any box, and not for words or broken words. The same paragraph
 * anywhere else is still held to both.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "@playwright/test";
import { wordsFindings } from "@svatah/yam-screens";
import { measure } from "./see/measure.mjs";
import type { Seen } from "./see/measure.d.mts";

let browser: Browser;
let page: Page;

beforeAll(async () => {
  browser = await chromium.launch();
  page = await (await browser.newContext({ viewport: { width: 800, height: 600 } })).newPage();
}, 60_000);
afterAll(async () => {
  await browser?.close();
});

const STYLE = `<style>body{margin:0;font:14px/1.4 sans-serif} button{font:inherit;padding:6px 10px}</style>`;
/** The note's words, with two paths in a box narrow enough to break them mid-word. */
const SAID =
  "This copy of Yam is not the one in Applications. This one runs from /Users/person/Downloads/Yam.app and the installed one is /Applications/Yam.app; quit this one and open that one.";
const NOTE = (id: string) => `<div id="${id}" role="note" style="width:120px;overflow-wrap:anywhere"><p>${SAID}</p><button id="${id}-ok">OK</button></div>`;

async function findingsOn(html: string): Promise<{ rules: string[]; words: string[]; strings: string[] }> {
  await page.setContent(`<!doctype html><html><head>${STYLE}</head><body><main aria-live="polite" style="padding:16px">${html}</main></body></html>`);
  const seen = (await page.evaluate(measure, { tolerance: 1 })) as Seen;
  const words = seen.strings.flatMap((one) => wordsFindings(one.text, { code: one.code, yours: one.yours }).map((found) => `words:${found.rule}`));
  return { rules: [...new Set(seen.violations.map((one) => one.rule))].sort(), words: [...new Set(words)].sort(), strings: seen.strings.map((one) => one.text) };
}

describe("the copy note is measured for geometry, not words (0.2.5 §4)", () => {
  it("gives no words:path and no broken-word inside #copy-warning, and the sentence around it reads it as …", async () => {
    const found = await findingsOn(NOTE("copy-warning"));
    expect(found.words).not.toContain("words:path");
    expect(found.rules).not.toContain("broken-word");
    expect(found.strings.join("\n")).not.toContain("/Users/person");
    // The live region around it is read, with the note said as " … ".
    expect(found.strings).toContain("…");
  });

  it("still gives both for the same paragraph anywhere else", async () => {
    const found = await findingsOn(NOTE("another-note"));
    expect(found.words).toContain("words:path");
    expect(found.rules).toContain("broken-word");
  });

  it("still measures the note's geometry: a control under it overlaps", async () => {
    const found = await findingsOn(`<button id="under" style="position:absolute;left:20px;top:20px">Allow</button>
      <div id="copy-warning" role="note" style="position:fixed;left:0;top:0;width:300px;height:200px;background:#fff"><p>A note</p></div>`);
    expect(found.rules).toContain("overlap");
  });
});
