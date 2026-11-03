/**
 * The status line is in view on every screen, and covers nothing (W5-602).
 *
 * At 1280 x 800 zoomed to 200 %, a 640 x 400 page, the app is a page that
 * scrolls (W2U-13), and its status line was the page's foot: below the frame
 * on every screen. What the line says was out of view where it mattered most:
 * Session's "Yam is recording what you do on …" and Bind targets' refusal over
 * a capture (c55's and c57's frames). A line pinned to the window's foot, the
 * first try, covered what scrolled under it: 17 cases could not click what
 * they pressed, because the pinned top (the bar and a docked request, up to
 * 70 % of the window) and the pinned foot left the page almost nothing.
 *
 * So each window the app draws, at both sizes, is measured: the line wholly in
 * the window, at the page's top and at its end; at the end, nothing drawn
 * under it; a docked request's answers and the chip's Stop above it; and each
 * control a person reaches with Tab, once focused, drawn above it.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "@playwright/test";
import { bridgeScript, buildRenderer, settle, startHost, type SeeHost } from "./see/host.js";
import { open } from "./see/run.js";
import { SEE_NOW, SEE_STATES, type SeeSize } from "./see/states.js";

const SIZES: readonly SeeSize[] = [
  { name: "1100x732", width: 1100, height: 732 },
  { name: "1280x800 at 200 %", width: 640, height: 400, scale: 2 },
];

let renderer: ReturnType<typeof buildRenderer>;
let host: SeeHost;
let browser: Browser;
const outOfView: string[] = [];
const under: string[] = [];
const covered: string[] = [];
let measured = 0;

/** Where the line is, from the window's top, and whether it is wholly in the window. */
const lineAt = (page: Page): Promise<{ top: number; bottom: number; height: number; inside: boolean }> =>
  page.evaluate(() => {
    const line = document.querySelector(".sv-statusbar")!.getBoundingClientRect();
    return { top: Math.round(line.top), bottom: Math.round(line.bottom), height: Math.round(line.height), inside: line.top >= -0.5 && line.bottom <= window.innerHeight + 0.5 };
  });

beforeAll(async () => {
  renderer = buildRenderer();
  host = await startHost(renderer.dir);
  browser = await chromium.launch();
  const states = SEE_STATES.filter((one) => one.small !== true && one.failedToOpen === undefined);
  await Promise.all(
    SIZES.map(async (size) => {
      const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: size.scale ?? 1, colorScheme: "light", reducedMotion: "reduce" });
      await context.addInitScript(bridgeScript());
      const page = await context.newPage();
      await page.clock.setFixedTime(new Date(SEE_NOW));
      for (const state of states) {
        await open(page, host, state, "light");
        const at = `${state.name} at ${size.name}`;
        await page.evaluate(() => window.scrollTo(0, 0));
        await settle(page);
        const top = await lineAt(page);
        if (!top.inside) outOfView.push(`${at}, at the page's top: the line is at y ${String(top.top)}..${String(top.bottom)} of ${String(size.height)}`);
        await page.evaluate(() => window.scrollTo(0, document.scrollingElement!.scrollHeight));
        await settle(page);
        const end = await lineAt(page);
        if (!end.inside) outOfView.push(`${at}, at the page's end: the line is at y ${String(end.top)}..${String(end.bottom)} of ${String(size.height)}`);
        // At the page's end, what the regions draw ends above the line.
        const below = await page.evaluate(() => {
          const line = document.querySelector(".sv-statusbar")!.getBoundingClientRect().top;
          return Array.from(document.querySelectorAll<HTMLElement>(".sv-rail, .sv-workspace, .sv-inspector"))
            .filter((one) => one.getClientRects().length > 0 && one.getBoundingClientRect().bottom > line + 1)
            .map((one) => `${one.className.split(" ")[0] ?? "a region"} ends at y ${String(Math.round(one.getBoundingClientRect().bottom))}, under the line at ${String(Math.round(line))}`);
        });
        if (below.length > 0) under.push(`${at}: ${below.join("; ")}`);
        // What is pinned at the top, a docked request's answers and the chip's Stop, stays above the line.
        const pinnedUnder = await page.evaluate(() => {
          const line = document.querySelector(".sv-statusbar")!.getBoundingClientRect().top;
          return Array.from(document.querySelectorAll<HTMLElement>("#access-chip-stop, #access-chip-resume, .sv-request-dock button"))
            .filter((one) => one.getClientRects().length > 0 && one.getBoundingClientRect().bottom > line + 1)
            .map((one) => `${one.id || (one.textContent ?? "").trim().slice(0, 30)} ends at y ${String(Math.round(one.getBoundingClientRect().bottom))}, under the line at ${String(Math.round(line))}`);
        });
        if (pinnedUnder.length > 0) under.push(`${at}: ${pinnedUnder.join("; ")}`);
        /*
         * Each control Tab reaches, focused, is drawn above the line: the
         * browser scrolls a focused control into view, and the line is not
         * part of what is in view. What is under the pinned top is the top's
         * own question (W3B-24), not the line's.
         */
        const hidden = await page.evaluate(() => {
          const pinned = ".sv-topbar, .sv-request-dock, .sv-statusbar, dialog, [role=dialog], [inert]";
          const top = (): number => Math.max(0, ...Array.from(document.querySelectorAll<HTMLElement>(".sv-topbar, .sv-request-dock")).filter((one) => one.getClientRects().length > 0 && getComputedStyle(one).position === "sticky").map((one) => one.getBoundingClientRect().bottom));
          const foot = (): number => document.querySelector(".sv-statusbar")!.getBoundingClientRect().top;
          const controls = Array.from(document.querySelectorAll<HTMLElement>('button, a[href], input, select, textarea, summary, [tabindex]:not([tabindex="-1"])')).filter(
            (one) => one.closest(pinned) === null && one.getClientRects().length > 0 && !(one as HTMLButtonElement).disabled && one.tabIndex >= 0 && getComputedStyle(one).visibility !== "hidden",
          );
          const out: string[] = [];
          for (const one of controls) {
            one.focus();
            if (document.activeElement !== one) continue;
            const box = one.getBoundingClientRect();
            const name = one.id !== "" ? `#${one.id}` : `${one.tagName.toLowerCase()} "${(one.textContent ?? "").trim().slice(0, 30)}"`;
            // What fits above the line ends above it; what is taller starts above it.
            const seen = box.height <= foot() - top() ? box.bottom <= foot() + 1 : box.top < foot() - 1;
            if (!seen) out.push(`${name} at y ${String(Math.round(box.top))}..${String(Math.round(box.bottom))}, the line at ${String(Math.round(foot()))}`);
          }
          (document.activeElement as HTMLElement | null)?.blur();
          return { out, count: controls.length };
        });
        measured += hidden.count;
        if (hidden.out.length > 0) covered.push(`${at}: ${hidden.out.slice(0, 4).join("; ")}${hidden.out.length > 4 ? ` and ${String(hidden.out.length - 4)} more` : ""}`);
      }
      await context.close();
    }),
  );
}, 900_000);

afterAll(async () => {
  await browser?.close();
  await host?.close();
  renderer?.remove();
});

describe("the status line is in view on every screen, and covers nothing (W5-602)", () => {
  it("is wholly in the window at 1100x732 and at 1280x800 at 200 %, at the page's top and at its end", () => {
    expect(outOfView).toEqual([]);
  });
  it("has nothing drawn under it at the page's end, and covers nothing pinned at the top", () => {
    expect(under).toEqual([]);
  });
  it("leaves each control Tab reaches drawn above it once focused", () => {
    expect(measured).toBeGreaterThan(500);
    expect(covered).toEqual([]);
  });
});
