/**
 * After Connect fails for a missing browser, "A page" no longer reads "ready" (W5-1088).
 *
 * On the GNOME guest (g8, s6a l811-0, R/g8/out/s6a/g8-s6a-l811-0-connect-no-browser.png),
 * Connect to a page with the browser Yam drives not installed failed, and the
 * foot said "The browser Yam drives is not installed on this computer, so the
 * page could not open." In "What you can connect to here", beside it, "A page"
 * still read "ready": the list is the service's readiness, read before the
 * Connect, and the Connect had just shown it wrong.
 *
 * Measured in the real renderer, after Connect, as the page then stands: the
 * row says "not here" and why, in the words the row uses for that reason, and
 * no "ready" is drawn on it. The other kinds keep the service's answer.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser } from "@playwright/test";
import { bridgeScript, buildRenderer, settle, startHost, type SeeHost } from "./see/host.js";
import { open } from "./see/run.js";
import { SEE_NOW, SEE_STATES } from "./see/states.js";

const AGENT = {
  darwin: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Yam/0.2.0 Chrome/138 Electron/37 Safari/537.36",
  linux: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36",
} as const;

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

describe("'A page' follows a Connect that failed for a missing browser (W5-1088)", () => {
  for (const system of ["darwin", "linux"] as const) {
    it(`on ${system}: the row says not here, and why, beside the foot's "not installed"`, async () => {
      const context = await browser.newContext({ viewport: { width: 1100, height: 732 }, reducedMotion: "reduce", userAgent: AGENT[system] });
      await context.addInitScript(bridgeScript());
      const page = await context.newPage();
      try {
        await page.clock.setFixedTime(new Date(SEE_NOW));
        await open(page, host, SEE_STATES.find((state) => state.name === "session-connect-failed")!, "light");
        await page.locator("#status-context", { hasText: "not installed" }).waitFor({ state: "attached", timeout: 20_000 });
        await settle(page);
        const read = await page.evaluate(() => {
          const line = (id: string): { pill: string; text: string } | undefined => {
            const row = document.querySelector<HTMLElement>(`#surfaces-ready-${id}`);
            if (row === null) return undefined;
            return { pill: (row.querySelector(".sv-pill")?.textContent ?? "").trim(), text: (row.textContent ?? "").trim() };
          };
          return { page: line("page"), api: line("api"), failed: document.querySelector("#connect-failure, .sv-statusbar")?.textContent ?? "" };
        });
        expect(read.failed, "the Connect did not fail for the missing browser").toContain("not installed");
        expect(read.page, "the list lost A page's line").toBeDefined();
        expect(read.page!.pill, `A page still reads "${read.page!.pill}" after Connect said the browser is not installed`).toBe("not here");
        expect(read.page!.text).toContain("Needs the browser Yam drives, which is not installed.");
        // The other kinds are not the Connect's: they keep the service's answer.
        expect(read.api?.pill).toBe("ready");
      } finally {
        await context.close();
      }
    }, 240_000);
  }
});
