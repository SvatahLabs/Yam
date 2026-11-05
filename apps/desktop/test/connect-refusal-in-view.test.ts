/**
 * Connect with no browser offers its fix once, in view, at 200 % (W5-707).
 *
 * On the macOS guest (p2d, p2d-c63-connect-browser-missing-200-page.png), at
 * 1280×800 zoomed to 200 %, Connect to a page with the browser not installed
 * said so twice: in the line pinned at the window's foot (W5-621), with
 * Install the browser and Details, and in the page's red panel under Connect,
 * with a second Install the browser below the window. Of that panel only its
 * top edge showed, a red sliver above the pinned line.
 *
 * And at 1100×732 (W5-870, the coordinator's look at c76's sheet), where the
 * line is the window's last row, both said it: the red panel beside Connect
 * and the foot's line, each with its Install the browser and Details.
 *
 * Measured in the real renderer, after Connect, as the page then stands: at
 * both sizes the failure is said once and one Install the browser is drawn,
 * in the window and under nothing (beside Connect, CA-X05; at 200 % too since
 * W5-1182, where the pinned line said it over the Connect just pressed, and
 * the line is then not drawn); no part of the page's panel is cut by a pinned
 * line; and at the page's end the rail's last entry is above any such line,
 * so nothing is only under it.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser } from "@playwright/test";
import { bridgeScript, buildRenderer, settle, startHost, type SeeHost } from "./see/host.js";
import { open } from "./see/run.js";
import { SEE_NOW, SEE_STATES, type SeeSize } from "./see/states.js";

const AGENT = {
  darwin: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Yam/0.2.0 Chrome/138 Electron/37 Safari/537.36",
  linux: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36",
} as const;
const SIZES: readonly SeeSize[] = [
  { name: "1100x732", width: 1100, height: 732 },
  { name: "1280x800-at-200", width: 640, height: 400, scale: 2 },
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

describe("Connect with no browser offers its fix once, in view (W5-707)", () => {
  for (const system of ["darwin", "linux"] as const) {
    it(`on ${system}: one Install the browser, in view, at both sizes, and no sliver above the pinned line`, async () => {
      const faults: string[] = [];
      for (const size of SIZES) {
        const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: size.scale ?? 1, reducedMotion: "reduce", userAgent: AGENT[system] });
        await context.addInitScript(bridgeScript());
        const page = await context.newPage();
        try {
          await page.clock.setFixedTime(new Date(SEE_NOW));
          await open(page, host, SEE_STATES.find((state) => state.name === "session-connect-failed")!, "light");
          await page.locator("#status-context", { hasText: "not installed" }).waitFor({ state: "attached", timeout: 20_000 });
          await settle(page);
          await page.waitForTimeout(300);
          const out = await page.evaluate(() => {
            const faults: string[] = [];
            const drawn = (one: HTMLElement): boolean => one.getClientRects().length > 0 && getComputedStyle(one).visibility !== "hidden";
            const line = document.querySelector<HTMLElement>(".sv-statusbar > .sv-status-line");
            const foot = line !== null && line.getClientRects().length > 0 && getComputedStyle(line).position === "fixed" ? line.getBoundingClientRect().top : innerHeight;
            const fixes = Array.from(document.querySelectorAll<HTMLButtonElement>("button")).filter((one) => drawn(one) && /Install the browser/.test(one.textContent ?? ""));
            // Said once at both sizes (W5-870), beside Connect (W5-1182).
            const said = [line, document.querySelector<HTMLElement>("#connect-failure")].filter((one): one is HTMLElement => one !== null && drawn(one) && /not installed/.test(one.textContent ?? ""));
            if (said.length !== 1) faults.push(`the failure is said ${said.length} times: ${said.map((one) => (one.id === "" ? one.className : `#${one.id}`)).join(", ")}`);
            if (fixes.length !== 1) faults.push(`Install the browser is offered ${fixes.length} times: ${fixes.map((one) => `#${one.id} at y ${Math.round(one.getBoundingClientRect().top)}`).join(", ")}`);
            for (const fix of fixes) {
              const r = fix.getBoundingClientRect();
              if (r.top < 0 || r.bottom > innerHeight) faults.push(`#${fix.id} at y ${Math.round(r.top)}..${Math.round(r.bottom)} of ${innerHeight}`);
              const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
              if (hit === null || !fix.contains(hit)) faults.push(`#${fix.id} under ${hit === null ? "nothing" : `${hit.tagName.toLowerCase()}.${String(hit.className)}`}`);
            }
            const panel = document.querySelector<HTMLElement>("#connect-failure");
            if (panel !== null && drawn(panel)) {
              const r = panel.getBoundingClientRect();
              if (r.top < foot - 0.5 && r.bottom > foot + 0.5) faults.push(`the page's panel is cut by the pinned line: y ${Math.round(r.top)}..${Math.round(r.bottom)}, the line from ${Math.round(foot)}`);
            }
            return faults;
          });
          for (const one of out) faults.push(`${size.name}: ${one}`);
          await page.evaluate(() => window.scrollTo(0, document.scrollingElement!.scrollHeight));
          await page.waitForTimeout(200);
          const end = await page.evaluate(() => {
            const line = document.querySelector<HTMLElement>(".sv-statusbar > .sv-status-line");
            const foot = line !== null && line.getClientRects().length > 0 && getComputedStyle(line).position === "fixed" ? line.getBoundingClientRect().top : innerHeight;
            // A rail taller than what the window leaves it scrolls in itself (W5-934): scrolled to its end, as a person would.
            const column = document.querySelector<HTMLElement>(".sv-rail");
            if (column !== null) column.scrollTop = column.scrollHeight;
            const rail = Array.from(document.querySelectorAll<HTMLElement>(".sv-rail a, .sv-rail button")).filter((one) => one.getClientRects().length > 0);
            const last = rail[rail.length - 1];
            if (last === undefined) return [];
            const r = last.getBoundingClientRect();
            return r.bottom > foot + 0.5 ? [`at the page's end the rail's "${(last.textContent ?? "").trim()}" is at y ${Math.round(r.top)}..${Math.round(r.bottom)}, under the line from ${Math.round(foot)}`] : [];
          });
          for (const one of end) faults.push(`${size.name}: ${one}`);
        } finally {
          await context.close();
        }
      }
      expect(faults).toEqual([]);
    }, 240_000);
  }
});
