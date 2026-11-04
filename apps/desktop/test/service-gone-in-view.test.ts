/**
 * Yam's service gone is said in view, at 200 % too (W5-790).
 *
 * In c71's frames, at 1100×732 the foot said "Yam's service stopped: quit and
 * reopen Yam", and at 1280×800 zoomed to 200 % nothing did: below 600 px high
 * the page scrolls and only a sentence about now is pinned at the window's
 * foot (W5-602, W5-621), so the foot, with the service's chip in it, was the
 * page's last row, below the window. A person on the owner's Mac saw Session
 * as if all was well.
 *
 * Measured in the real renderer with the service closed under the window: at
 * scroll 0 the chip says the service stopped and what to do, wholly inside the
 * window and under nothing, what to do a button with an edge on the chip's
 * one row (W5-875); and at the page's end the rail's last entry is
 * above it, so the pinned chip covers nothing a person must reach.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser } from "@playwright/test";
import { bridgeScript, buildRenderer, settle, startHost } from "./see/host.js";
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
let browser: Browser;
beforeAll(async () => {
  renderer = buildRenderer();
  browser = await chromium.launch();
}, 300_000);
afterAll(async () => {
  await browser?.close();
  renderer?.remove();
});

describe("Yam's service gone is said in view (W5-790)", () => {
  for (const system of ["darwin", "linux"] as const) {
    it(`on ${system}: the stopped service and what to do, in the window at scroll 0, covering nothing at the page's end`, async () => {
      const faults: string[] = [];
      for (const size of SIZES) {
        const host = await startHost(renderer.dir);
        const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: size.scale ?? 1, reducedMotion: "reduce", userAgent: AGENT[system] });
        await context.addInitScript(bridgeScript());
        const page = await context.newPage();
        try {
          await page.clock.setFixedTime(new Date(SEE_NOW));
          await open(page, host, SEE_STATES.find((state) => state.name === "session-empty")!, "light");
          await settle(page);
          await host.close();
          await page.locator("#service-chip", { hasText: "stopped" }).waitFor({ state: "attached", timeout: 20_000 });
          await page.waitForTimeout(300);
          const out = await page.evaluate(() => {
            const chip = document.querySelector<HTMLElement>("#service-chip")!;
            const r = chip.getBoundingClientRect();
            const words = (chip.textContent ?? "").replace(/\s+/g, " ").trim();
            if (!/stopped/.test(words)) return [`the chip says "${words}"`];
            // What to do is the foot's one button beside it (W5-822), in the window and on top.
            const again = document.querySelector<HTMLElement>("#service-start-again");
            if (again === null || again.textContent !== "Start Yam's service again") return [`no Start Yam's service again beside "${words}"`];
            const a = again.getBoundingClientRect();
            if (a.top < -0.5 || a.bottom > innerHeight + 0.5 || a.right > innerWidth + 0.5 || a.height === 0) return [`Start Yam's service again is at y ${Math.round(a.top)}..${Math.round(a.bottom)}, x ..${Math.round(a.right)} of ${innerWidth}x${innerHeight}`];
            const on = document.elementFromPoint(a.left + a.width / 2, a.top + a.height / 2);
            if (on === null || !again.contains(on)) return [`Start Yam's service again is under ${on === null ? "nothing" : on.tagName.toLowerCase()}`];
            // A button that looks like one (W5-875), with the edge the status line's fix has, and the foot still one row (W5-621).
            const edge = getComputedStyle(again);
            if (edge.borderTopStyle === "none" || parseFloat(edge.borderTopWidth) < 1) return ["Start Yam's service again has no edge: it reads as the chip's second sentence"];
            const dot = chip.querySelector<HTMLElement>(".sv-dot")!.getBoundingClientRect();
            if (Math.abs(dot.top + dot.height / 2 - (a.top + a.height / 2)) > 3 || r.height > 36) return [`the foot is not one row: "${words}" ${Math.round(r.height)} px high, the button at y ${Math.round(a.top)}..${Math.round(a.bottom)}`];
            if (r.top < -0.5 || r.bottom > innerHeight + 0.5 || r.height === 0) return [`"${words}" is at y ${Math.round(r.top)}..${Math.round(r.bottom)} of a ${innerHeight} px window`];
            const hit = document.elementFromPoint(r.left + Math.min(r.width / 2, 40), r.top + r.height / 2);
            return hit !== null && chip.contains(hit) ? [] : [`"${words}" is under ${hit === null ? "nothing" : `${hit.tagName.toLowerCase()}.${String(hit.className)}`}`];
          });
          for (const one of out) faults.push(`${size.name}: ${one}`);
          await page.evaluate(() => window.scrollTo(0, document.scrollingElement!.scrollHeight));
          await page.waitForTimeout(200);
          const end = await page.evaluate(() => {
            const chip = document.querySelector<HTMLElement>("#service-chip")!;
            const pinned = getComputedStyle(chip).position === "fixed";
            const foot = pinned ? chip.getBoundingClientRect().top : innerHeight;
            // A rail taller than what the window leaves it scrolls in itself (W5-934): scrolled to its end, as a person would.
            const column = document.querySelector<HTMLElement>(".sv-rail");
            if (column !== null) column.scrollTop = column.scrollHeight;
            const rail = Array.from(document.querySelectorAll<HTMLElement>(".sv-rail a, .sv-rail button")).filter((one) => one.getClientRects().length > 0);
            const last = rail[rail.length - 1];
            if (last === undefined) return [];
            const r = last.getBoundingClientRect();
            return r.bottom > foot + 0.5 ? [`at the page's end the rail's "${(last.textContent ?? "").trim()}" is at y ${Math.round(r.top)}..${Math.round(r.bottom)}, under the chip from ${Math.round(foot)}`] : [];
          });
          for (const one of end) faults.push(`${size.name}: ${one}`);
        } finally {
          await context.close();
          await host.close().catch(() => undefined);
        }
      }
      expect(faults).toEqual([]);
    }, 240_000);
  }
});
