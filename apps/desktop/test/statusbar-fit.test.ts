/**
 * The status bar's right-hand group stays on one line, and the keys sheet fits
 * the window (W5-191), in Chromium, with each system's user agent.
 *
 * The bar wrapped its three parts as wholes. At 1100 wide on Linux, where
 * "Ctrl+K commands" is wider than "⌘K commands" (W3B-44), "Ctrl+K commands"
 * and "? keys" went under Session's first sentence on a line of their own
 * (R/c20/evidence/w3b-44-statusbar-1100-mac-vs-linux.png). Now the sentence
 * gives way: it wraps, whole, in the width the group leaves it (EX-03, EX-05).
 *
 * Each state below is drawn at the pass's sizes from 1100 wide up, as each
 * system's window reports itself. "Yam is running", "Ctrl+K commands" and
 * "? keys" must each be one line, side by side, inside the window; the
 * sentence must be whole: not cut, not drawn short. The keys sheet, opened
 * with `?`, must be inside the window with Close in sight, at those sizes and
 * at 1280×800 zoomed to 200 %.
 *
 * `YAM_KEYS_SHOTS=<dir>` writes a frame of the bar and of the open sheet.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "@playwright/test";
import { bridgeScript, buildRenderer, settle, startHost, type SeeHost } from "./see/host.js";
import { open } from "./see/run.js";
import { SEE_NOW, SEE_SIZES, SEE_STATES, FIRST_USE_SIZES, type SeeSize } from "./see/states.js";

/** Electron's user agent on each system (key-names-drawn.test.tsx); Linux's is the one c20's Linux pass used. */
const AGENT = {
  darwin: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Yam/0.2.0 Chrome/138 Electron/37 Safari/537.36",
  linux: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36",
  win32: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Yam/0.2.0 Chrome/138 Electron/37 Safari/537.36",
} as const;
type System = keyof typeof AGENT;

/** Session's first sentence, the longest the bar says before anything is done; a failure with its fix and Details; a session open. */
const STATES = ["session-empty", "session-connect-failed", "session-one"] as const;
const SHOTS = process.env["YAM_KEYS_SHOTS"];

let renderer: ReturnType<typeof buildRenderer>;
let host: SeeHost;
let browser: Browser;
beforeAll(async () => {
  renderer = buildRenderer();
  host = await startHost(renderer.dir);
  browser = await chromium.launch();
  if (SHOTS !== undefined) mkdirSync(SHOTS, { recursive: true });
}, 300_000);
afterAll(async () => {
  await browser?.close();
  await host?.close();
  renderer?.remove();
});

async function windowOf(name: string, size: SeeSize, system: System): Promise<{ page: Page; close: () => Promise<void> }> {
  const state = SEE_STATES.find((one) => one.name === name);
  if (state === undefined) throw new Error(`no see state ${name}`);
  const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: size.scale ?? 1, reducedMotion: "reduce", userAgent: AGENT[system] });
  await context.addInitScript(bridgeScript());
  const page = await context.newPage();
  await page.clock.setFixedTime(new Date(SEE_NOW));
  await open(page, host, state, "light");
  return { page, close: () => context.close() };
}

/** What is wrong with the bar as drawn: each part of the right-hand group on one line, side by side, in the window; the sentence whole. */
const barFaults = async (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const faults: string[] = [];
    const lines = (element: Element): number => {
      const range = document.createRange();
      range.selectNodeContents(element);
      const tops = new Set<number>();
      for (const rect of range.getClientRects()) if (rect.width > 0 && rect.height > 0) tops.add(Math.round(rect.top + rect.height / 2));
      // Rects of one line differ by a pixel or two (a key cap's box beside text); a second line is a line-height away.
      const sorted = [...tops].sort((a, b) => a - b);
      return sorted.filter((one, at) => at === 0 || one - sorted[at - 1]! > 8).length;
    };
    const parts: Array<[string, Element | null]> = [
      ["Yam is running", document.querySelector("#service-chip")],
      ["the palette's key", document.querySelector(".sv-statusbar-keys > span")],
      ["? keys", document.querySelector("#open-keys-sheet")],
    ];
    const middles: number[] = [];
    for (const [what, element] of parts) {
      if (element === null) {
        faults.push(`${what} is not drawn`);
        continue;
      }
      const count = lines(element);
      if (count !== 1) faults.push(`${what} is on ${String(count)} lines`);
      const box = element.getBoundingClientRect();
      if (box.right > window.innerWidth + 0.5 || box.left < -0.5) faults.push(`${what} runs out of the window (${String(Math.round(box.left))}–${String(Math.round(box.right))} of ${String(window.innerWidth)})`);
      middles.push(box.top + box.height / 2);
    }
    if (middles.length > 1 && Math.max(...middles) - Math.min(...middles) > 4) faults.push(`the right-hand group is not on one line (middles ${middles.map((one) => Math.round(one)).join(", ")})`);
    const message = document.querySelector<HTMLElement>("#status-context");
    if (message !== null) {
      const style = getComputedStyle(message);
      if (message.scrollWidth > message.clientWidth + 1) faults.push(`the sentence runs past its box: "${(message.textContent ?? "").slice(0, 60)}"`);
      if (style.textOverflow === "ellipsis" || (style.webkitLineClamp !== "none" && style.webkitLineClamp !== "")) faults.push("the sentence is drawn short");
      const bar = document.querySelector(".sv-statusbar")!.getBoundingClientRect();
      const box = message.getBoundingClientRect();
      if (box.bottom > bar.bottom + 0.5 || box.top < bar.top - 0.5) faults.push("the sentence is outside the bar");
    }
    return faults;
  });

/** What is wrong with the open sheet: out of the window, Close out of sight, a row cut. */
const sheetFaults = async (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const faults: string[] = [];
    const sheet = document.querySelector<HTMLElement>("#keys-sheet");
    if (sheet === null) return ["the sheet did not open on ?"];
    const box = sheet.getBoundingClientRect();
    if (box.left < -0.5 || box.top < -0.5 || box.right > window.innerWidth + 0.5 || box.bottom > window.innerHeight + 0.5) faults.push(`the sheet runs out of the window (${[box.left, box.top, box.right, box.bottom].map(Math.round).join(", ")})`);
    // Close in sight: inside the sheet, and what is drawn at its middle is Close, not the top bar over it.
    const close = document.querySelector<HTMLElement>("#keys-sheet-close");
    const at = close?.getBoundingClientRect();
    if (at === undefined || at.top < box.top || at.bottom > box.bottom || at.right > box.right) faults.push("Close is out of sight");
    else if (!close!.contains(document.elementFromPoint(at.left + at.width / 2, at.top + at.height / 2))) faults.push("Close is covered");
    const heading = sheet.querySelector<HTMLElement>("h2")!.getBoundingClientRect();
    if (!sheet.querySelector("h2")!.contains(document.elementFromPoint(heading.left + 4, heading.top + heading.height / 2))) faults.push("the heading is covered");
    for (const one of sheet.querySelectorAll<HTMLElement>("dd, dt")) {
      if (one.scrollWidth > one.clientWidth + 1) faults.push(`cut: "${(one.textContent ?? "").slice(0, 40)}"`);
    }
    return faults;
  });

const atLeast1100 = SEE_SIZES.filter((one) => one.width >= 1100);

describe("the status bar's right-hand group stays on one line (W5-191)", () => {
  for (const system of ["darwin", "linux", "win32"] as const) {
    it(`on ${system}, at 1100 wide and wider`, async () => {
      const found: string[] = [];
      for (const name of STATES) {
        for (const size of atLeast1100) {
          const { page, close } = await windowOf(name, size, system);
          found.push(...(await barFaults(page)).map((one) => `${name} ${size.name}: ${one}`));
          if (SHOTS !== undefined && size.name === "1100x732" && name === "session-empty") {
            const bar = await page.locator(".sv-statusbar").boundingBox();
            await page.screenshot({ path: join(SHOTS, `statusbar-${name}-${size.name}-${system}.png`), clip: { x: 0, y: bar!.y - 40, width: size.width, height: bar!.height + 40 } });
            await page.screenshot({ path: join(SHOTS, `window-${name}-${size.name}-${system}.png`) });
          }
          await close();
        }
      }
      expect(found, "the bar as drawn").toEqual([]);
    }, 600_000);
  }
});

/** How many lines Session's sentence takes, as drawn. */
const sentenceLines = async (page: Page): Promise<number> =>
  page.evaluate(() => {
    const range = document.createRange();
    range.selectNodeContents(document.querySelector("#status-context")!);
    const tops = new Set<number>();
    for (const rect of range.getClientRects()) if (rect.width > 0 && rect.height > 0) tops.add(Math.round(rect.top + rect.height / 2));
    const sorted = [...tops].sort((a, b) => a - b);
    return sorted.filter((one, at) => at === 0 || one - sorted[at - 1]! > 8).length;
  });

/*
 * And the sentence itself is one line from 1100 wide (W5-210). Session's first
 * sentence wrapped at 1100 on Linux and Windows, leaving "Connect." alone on a
 * second line (R/c21/evidence/frames/statusbar-session-empty-1100x732-linux.png).
 * EX-03 and EX-05 forbid cutting a sentence, so it is shorter instead.
 */
describe("Session's sentence is one line from 1100 wide (W5-210)", () => {
  for (const system of ["darwin", "linux", "win32"] as const) {
    it(`on ${system}`, async () => {
      const found: string[] = [];
      for (const name of STATES) {
        for (const size of atLeast1100) {
          const { page, close } = await windowOf(name, size, system);
          const lines = await sentenceLines(page);
          if (lines !== 1) found.push(`${name} ${size.name}: on ${String(lines)} lines: ${(await page.locator("#status-context").textContent()) ?? ""}`);
          await close();
        }
      }
      expect(found, "the sentence as drawn").toEqual([]);
    }, 600_000);
  }
});

describe("the keys sheet fits the window (W5-191)", () => {
  for (const system of ["darwin", "linux"] as const) {
    it(`on ${system}, opened with ?`, async () => {
      const found: string[] = [];
      for (const size of [...atLeast1100, ...FIRST_USE_SIZES]) {
        const { page, close } = await windowOf("session-empty", size, system);
        await page.keyboard.press("Shift+Slash");
        await page.locator("#keys-sheet").waitFor({ timeout: 10_000 }).catch(() => undefined);
        await settle(page);
        found.push(...(await sheetFaults(page)).map((one) => `${size.name}: ${one}`));
        if (SHOTS !== undefined && (size.name === "1100x732" || size.scale !== undefined)) {
          await page.screenshot({ path: join(SHOTS, `keys-sheet-session-${size.name.replace("%", "")}-${system}.png`) });
        }
        await close();
      }
      expect(found, "the sheet as drawn").toEqual([]);
    }, 600_000);
  }
});
