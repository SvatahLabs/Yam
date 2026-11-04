/**
 * With Yam's service gone, Access's bar greys what needs it, with why, and
 * keeps Stop in sight (W5-950) — live, since the main process writes a stop
 * with the service gone as `yam stop` does (PA-08; W5-1000).
 *
 * c89's frames (R/c89/evidence/frames, final-c89-access-service-gone-*): at
 * 1100x732 and at 1280x800 at 200 %, the greyed "Stop every agent" was put
 * behind "3 more in Ctrl+K", while "Allow an agent to do something", which
 * needs the service too, stayed live in the bar. Measured in the real
 * renderer, where the bar sheds what has no room.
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
  { name: "gnome-1214x550-at-200", width: 1214, height: 550, scale: 2 },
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

describe("with Yam's service gone, Access's bar (W5-950)", () => {
  for (const system of ["darwin", "linux"] as const) {
    it(`on ${system}: greys what needs the service, with why, and keeps Stop live and in sight`, async () => {
      const faults: string[] = [];
      for (const size of SIZES) {
        // Its own host, closed under the window: the service gone.
        const alone = await startHost(renderer.dir);
        const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: size.scale ?? 1, reducedMotion: "reduce", userAgent: AGENT[system] });
        await context.addInitScript(bridgeScript());
        const page = await context.newPage();
        try {
          await page.clock.setFixedTime(new Date(SEE_NOW));
          await open(page, alone, SEE_STATES.find((one) => one.name === "access-one-request")!, "light");
          await settle(page);
          await alone.close();
          await page.locator("#service-chip", { hasText: "stopped" }).waitFor({ state: "attached", timeout: 20_000 });
          await page.locator("#action-access-stop").waitFor({ state: "attached", timeout: 5000 });
          await page.waitForTimeout(300);
          const bar = await page.evaluate(() =>
            [...document.querySelectorAll<HTMLButtonElement>(".sv-toolbar [data-toolbar-action]")].map((one) => ({
              id: one.dataset["toolbarAction"] ?? "",
              disabled: one.disabled,
              title: one.title,
              shown: !one.hidden && one.getBoundingClientRect().width > 0,
            })),
          );
          for (const one of bar) {
            if (one.id === "access.stop") {
              if (one.disabled) faults.push(`${size.name}: Stop every agent is greyed ("${one.title}")`);
            } else if (!one.disabled || !one.title.includes("Yam's service stopped")) faults.push(`${size.name}: ${one.id} is offered live, or greyed without why ("${one.title}")`);
          }
          const stop = bar.find((one) => one.id === "access.stop");
          if (stop === undefined || !stop.shown) faults.push(`${size.name}: Stop every agent is out of sight (behind the palette)`);
        } finally {
          await context.close();
          await alone.close().catch(() => undefined);
        }
      }
      expect(faults).toEqual([]);
    }, 240_000);
  }
});
