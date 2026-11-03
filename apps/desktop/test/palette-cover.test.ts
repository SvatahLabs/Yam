/**
 * The palette's scrim covers the whole window, top bar included, and a
 * question dialog and the keys sheet stay above it (W5-195), in Chromium.
 *
 * `.sv-palette-overlay` had no z-index. Where the top bar is pinned (below
 * 820 wide or 600 high, and so at 1280×800 zoomed to 200 %) it has one, and
 * it stayed bright above the dimmed window, with its buttons looking as if
 * they could be pressed (R/c23/evidence/frames/before-palette-1280x800-at-200.png).
 *
 * What is on top at a point is what `elementFromPoint` finds there. While the
 * palette is open Radix makes everything else ignore the pointer, which
 * `elementFromPoint` honours too, so the check gives the page its pointer back
 * for the moment it asks, and asks what is painted, not what can be clicked.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "@playwright/test";
import { bridgeScript, buildRenderer, settle, startHost, type SeeHost } from "./see/host.js";
import { open } from "./see/run.js";
import { SEE_NOW, SEE_SIZES, SEE_STATES, FIRST_USE_SIZES, type SeeSize } from "./see/states.js";

const AGENT = {
  darwin: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Yam/0.2.0 Chrome/138 Electron/37 Safari/537.36",
  linux: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36",
} as const;
type System = keyof typeof AGENT;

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

async function windowOf(size: SeeSize, system: System): Promise<{ page: Page; close: () => Promise<void> }> {
  const state = SEE_STATES.find((one) => one.name === "session-empty")!;
  const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: size.scale ?? 1, reducedMotion: "reduce", userAgent: AGENT[system] });
  await context.addInitScript(bridgeScript());
  const page = await context.newPage();
  await page.clock.setFixedTime(new Date(SEE_NOW));
  await open(page, host, state, "light");
  return { page, close: () => context.close() };
}

/** What is painted on top at the middle of each part of the window in sight, under the open palette. */
const coverFaults = async (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const faults: string[] = [];
    const before = document.body.style.pointerEvents;
    document.body.style.pointerEvents = "auto";
    try {
      const overlay = document.querySelector(".sv-palette-overlay");
      const palette = document.querySelector(".sv-palette");
      if (overlay === null || palette === null) return ["the palette did not open"];
      const parts: Array<[string, string]> = [
        ["the top bar", ".sv-topbar"],
        ["the top bar's palette button", "#open-command-palette"],
        ["the access chip", "#access-chip"],
        ["the rail", ".sv-rail"],
        ["the status bar", ".sv-statusbar"],
      ];
      for (const [what, selector] of parts) {
        const element = document.querySelector(selector);
        if (element === null) continue;
        const box = element.getBoundingClientRect();
        // The part's own points in sight, and not under the palette's box, which covers what it covers.
        const points = [
          [box.left + 6, box.top + Math.min(box.height / 2, 12)],
          [box.right - 6, box.top + Math.min(box.height / 2, 12)],
        ].filter(([x, y]) => x! >= 0 && y! >= 0 && x! < window.innerWidth && y! < window.innerHeight);
        for (const [x, y] of points) {
          const top = document.elementFromPoint(x!, y!);
          if (top === null || palette.contains(top)) continue;
          if (top !== overlay) faults.push(`${what} is drawn over the scrim at ${String(Math.round(x!))},${String(Math.round(y!))} (${top.id === "" ? top.className : `#${top.id}`})`);
        }
      }
      // And the palette's own field is not under anything.
      const field = document.querySelector(".sv-palette-input")!.getBoundingClientRect();
      const atField = document.elementFromPoint(field.left + 8, field.top + field.height / 2);
      if (atField === null || !palette.contains(atField)) faults.push("the palette's field is covered");
      // A question asked over it stays above it: the dialogs a person answers are `.sv-picker`.
      const question = document.createElement("div");
      question.className = "sv-picker";
      question.setAttribute("role", "dialog");
      question.textContent = "A question";
      (overlay.parentElement ?? document.body).appendChild(question);
      const asked = question.getBoundingClientRect();
      const atQuestion = document.elementFromPoint(asked.left + asked.width / 2, asked.top + asked.height / 2);
      if (atQuestion === null || !question.contains(atQuestion)) faults.push(`a question dialog goes under the palette (${atQuestion?.className ?? "nothing"} on top)`);
      question.remove();
    } finally {
      document.body.style.pointerEvents = before;
    }
    return faults;
  });

const SIZES = [...SEE_SIZES.filter((one) => one.width >= 1100), ...FIRST_USE_SIZES, { name: "800x600", width: 800, height: 600 }];

describe("the palette's scrim covers the whole window (W5-195)", () => {
  for (const system of ["darwin", "linux"] as const) {
    it(`on ${system}, at every size the window is drawn at`, async () => {
      const found: string[] = [];
      for (const size of SIZES) {
        const { page, close } = await windowOf(size, system);
        await page.keyboard.press(system === "darwin" ? "Meta+k" : "Control+k");
        await page.locator(".sv-palette").waitFor({ timeout: 10_000 }).catch(() => undefined);
        await settle(page);
        found.push(...(await coverFaults(page)).map((one) => `${size.name}: ${one}`));
        await close();
      }
      expect(found, "what the open palette leaves bright").toEqual([]);
    }, 600_000);
  }

  it("the keys sheet, which ⌘K swaps for the palette, is drawn above the scrim's place too", async () => {
    const { page, close } = await windowOf(FIRST_USE_SIZES.find((one) => one.scale !== undefined)!, "darwin");
    const order = await page.evaluate(() => {
      const z = (selector: string): number => {
        const element = document.createElement("div");
        element.className = selector;
        document.body.appendChild(element);
        const value = Number(getComputedStyle(element).zIndex);
        element.remove();
        return value;
      };
      return { overlay: z("sv-palette-overlay"), palette: z("sv-palette"), sheetOverlay: z("sv-keys-sheet-overlay"), sheet: z("sv-keys-sheet"), question: z("sv-picker") };
    });
    await close();
    expect(order.overlay, "the scrim above the pinned top bar (3) and the request dock (2)").toBeGreaterThan(3);
    expect(order.palette).toBeGreaterThan(order.overlay);
    expect(order.question, "a question dialog above the palette").toBeGreaterThan(order.palette);
    expect(order.sheetOverlay, "the keys sheet above the palette").toBeGreaterThan(order.palette);
  }, 120_000);
});

/** What is wrong with the open palette's box: out of the window, its list past the window's foot, a name broken a word to a line. */
const fitFaults = async (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const faults: string[] = [];
    const palette = document.querySelector<HTMLElement>(".sv-palette");
    if (palette === null) return ["the palette did not open"];
    const box = palette.getBoundingClientRect();
    if (box.left < 8 || box.right > window.innerWidth - 8) faults.push(`the box touches or leaves the window's sides (${String(Math.round(box.left))}–${String(Math.round(box.right))} of ${String(window.innerWidth)})`);
    if (box.top < 0 || box.bottom > window.innerHeight + 0.5) faults.push(`the box runs out of the window (${String(Math.round(box.top))}–${String(Math.round(box.bottom))} of ${String(window.innerHeight)})`);
    const rows = palette.querySelector<HTMLElement>(".sv-palette-rows")!.getBoundingClientRect();
    if (rows.bottom > window.innerHeight + 0.5) faults.push(`the list's foot is below the window (${String(Math.round(rows.bottom))} of ${String(window.innerHeight)}): its last rows cannot be seen`);
    // The lines the name itself takes, not the reason after it.
    const linesOf = (node: Node): number => {
      const range = document.createRange();
      range.selectNodeContents(node);
      const tops = [...new Set([...range.getClientRects()].filter((rect) => rect.width > 0).map((rect) => Math.round(rect.top)))].sort((a, b) => a - b);
      return tops.filter((one, at) => at === 0 || one - tops[at - 1]! > 4).length;
    };
    for (const label of palette.querySelectorAll<HTMLElement>(".sv-palette-label")) {
      if (label.firstChild === null) continue;
      const words = (label.firstChild.textContent ?? "").trim().split(/\s+/).length;
      const lines = linesOf(label.firstChild);
      // A name of two words or more drawn a word to a line: "Perform / the / …".
      if (words >= 2 && lines >= words) faults.push(`"${(label.firstChild?.textContent ?? "").trim()}" is drawn a word to a line`);
    }
    // A command breaks between its words, never inside one: "--kind text -" over "-ref <ref>".
    for (const cli of palette.querySelectorAll<HTMLElement>(".sv-palette-cli")) {
      const walker = document.createTreeWalker(cli, NodeFilter.SHOW_TEXT);
      const chars: Array<[Text, number]> = [];
      for (let node = walker.nextNode() as Text | null; node !== null; node = walker.nextNode() as Text | null) {
        for (let at = 0; at < node.data.length; at += 1) chars.push([node, at]);
      }
      const text = chars.map(([node, at]) => node.data[at]).join("");
      for (const match of text.matchAll(/\S+/g)) {
        const range = document.createRange();
        const [startNode, startAt] = chars[match.index]!;
        const [endNode, endAt] = chars[match.index + match[0].length - 1]!;
        range.setStart(startNode, startAt);
        range.setEnd(endNode, endAt + 1);
        const tops = new Set([...range.getClientRects()].filter((rect) => rect.width > 0).map((rect) => Math.round(rect.top)));
        if (tops.size > 1) faults.push(`"${match[0]}" in "${text}" is broken across lines`);
      }
    }
    return faults;
  });

describe("the palette fits the window (W5-212)", () => {
  for (const system of ["darwin", "linux"] as const) {
    it(`on ${system}, at every size the window is drawn at`, async () => {
      const found: string[] = [];
      for (const size of SIZES) {
        const { page, close } = await windowOf(size, system);
        await page.keyboard.press(system === "darwin" ? "Meta+k" : "Control+k");
        await page.locator(".sv-palette").waitFor({ timeout: 10_000 }).catch(() => undefined);
        await settle(page);
        found.push(...(await fitFaults(page)).map((one) => `${size.name}: ${one}`));
        await close();
      }
      expect([...new Set(found)], "the palette as drawn").toEqual([]);
    }, 600_000);
  }
});
