/**
 * Access's inspector lets Allow be pressed once its request has been scrolled
 * into view with the page (W5-940).
 *
 * Found measuring W5-933 (c83): where the window is a page that scrolls
 * (1280x800 at 200 %, GNOME's 1214x550 at scale 2), a row's Read and allow
 * scrolled the page to the request's answers, the whole request was then in
 * view, and Allow still waited: "Read the whole request before allowing it:
 * 1 more ask below." What is read was measured when a box around the request
 * scrolled, or the window was resized, never when the page itself scrolled,
 * so turning the wheel did not count either.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser } from "@playwright/test";
import { bridgeScript, buildRenderer, startHost, type SeeHost } from "./see/host.js";
import { open } from "./see/run.js";
import { SEE_NOW, SEE_STATES, type SeeSize } from "./see/states.js";

const AGENT = {
  darwin: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Yam/0.2.0 Chrome/138 Electron/37 Safari/537.36",
  linux: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36",
} as const;
const SIZES: readonly SeeSize[] = [
  { name: "1100x732", width: 1100, height: 732 },
  { name: "1280x800-at-200", width: 640, height: 400, scale: 2 },
  { name: "gnome-1214x550-at-200", width: 1214, height: 550, scale: 2 },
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

describe("Access's inspector counts what the page scrolled into view as read (W5-940)", () => {
  for (const system of ["darwin", "linux"] as const) {
    it(`on ${system}: Read and allow, then a wheel turn: Allow is the person's`, async () => {
      const faults: string[] = [];
      for (const size of SIZES) {
        const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: size.scale ?? 1, reducedMotion: "reduce", userAgent: AGENT[system] });
        await context.addInitScript(bridgeScript());
        const page = await context.newPage();
        try {
          await page.clock.setFixedTime(new Date(SEE_NOW));
          await open(page, host, SEE_STATES.find((one) => one.name === "access-one-request")!, "light");
          await page.locator('[id^="access-requests-read"]').first().click({ timeout: 5_000 });
          await page.waitForTimeout(400);
          await page.mouse.move(size.width / 2, size.height / 2);
          await page.mouse.wheel(0, 40);
          await page.waitForTimeout(400);
          const said = await page.evaluate(() => {
            const body = document.querySelector<HTMLElement>("#inspector-request-body")?.getBoundingClientRect();
            const allow = document.querySelector<HTMLButtonElement>("#inspector-request-allow-disconnect");
            if (body === undefined || allow === null) return "the request or its Allow is not drawn";
            if (body.bottom > innerHeight) return undefined; // Not yet all in view: waiting is right.
            return allow.disabled ? `the request is in view (y ${Math.round(body.top)}..${Math.round(body.bottom)} of ${innerHeight}) and Allow waits: "${(document.querySelector("#inspector-request .sv-request-inert")?.textContent ?? "").trim()}"` : undefined;
          });
          if (said !== undefined) faults.push(`${size.name}: ${said}`);
        } finally {
          await context.close();
        }
      }
      expect(faults).toEqual([]);
    }, 240_000);
  }
});
