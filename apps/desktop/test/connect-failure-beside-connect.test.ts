/**
 * A Connect that failed says why where the person pressed Connect, at scale 2
 * too (W5-1182; CA-X07).
 *
 * g9 at GNOME's 1214x550 at scale 2 (607x275 CSS px), Session, Connect to a
 * page with the browser not installed (R/g9/sheets/u4-nobrowser-scale2.png):
 * the red "… so the page could not open." was said only in the line pinned at
 * the window's foot, at the bottom edge, and that line, 60 px of the
 * window's 275 with its Install the browser and Details, was drawn over the
 * address and the Connect the person had just pressed. Where the page is a
 * window that scrolls, the panel under Connect was not drawn (W5-707), so
 * nothing beside Connect said what happened.
 *
 * Measured in the real renderer after Connect, as the page then stands: the
 * reason is said once, in the panel under Connect; it and its Install the
 * browser are whole in the window and under nothing; and the Connect pressed
 * is whole in the window and under nothing, above the reason.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser } from "@playwright/test";
import { bridgeScript, buildRenderer, settle, startHost, type SeeHost } from "./see/host.js";
import { open } from "./see/run.js";
import { SEE_NOW, SEE_STATES, type SeeSize } from "./see/states.js";

const LINUX = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36";
const SIZES: readonly SeeSize[] = [
  { name: "gnome-1214x550-at-200", width: 607, height: 275, scale: 2 },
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

describe("a failed Connect says why beside Connect, in view, at scale 2 (W5-1182)", () => {
  for (const size of SIZES) {
    it(`at ${size.name}`, async () => {
      const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: size.scale ?? 1, reducedMotion: "reduce", userAgent: LINUX });
      await context.addInitScript(bridgeScript());
      const page = await context.newPage();
      try {
        await page.clock.setFixedTime(new Date(SEE_NOW));
        await open(page, host, SEE_STATES.find((state) => state.name === "session-connect-failed")!, "light");
        await page.locator("#status-context", { hasText: "not installed" }).waitFor({ state: "attached", timeout: 20_000 });
        await settle(page);
        await page.waitForTimeout(300);
        const faults = await page.evaluate(() => {
          const faults: string[] = [];
          const drawn = (one: HTMLElement | null): one is HTMLElement => one !== null && one.getClientRects().length > 0 && getComputedStyle(one).visibility !== "hidden";
          const at = (one: HTMLElement): string => `y ${Math.round(one.getBoundingClientRect().top)}..${Math.round(one.getBoundingClientRect().bottom)} of ${innerHeight}`;
          const whole = (what: string, one: HTMLElement | null): void => {
            if (!drawn(one)) {
              faults.push(`${what}: not drawn`);
              return;
            }
            const r = one.getBoundingClientRect();
            if (r.top < -0.5 || r.bottom > innerHeight + 0.5) faults.push(`${what}: at ${at(one)}`);
            for (const y of [r.top + 2, r.top + r.height / 2, r.bottom - 2]) {
              const hit = document.elementFromPoint(r.left + Math.min(12, r.width / 2), y);
              if (hit !== null && !one.contains(hit)) {
                faults.push(`${what}: at ${at(one)}, under ${hit.tagName.toLowerCase()}.${String(hit.className).split(" ")[0]}`);
                break;
              }
            }
          };
          const line = document.querySelector<HTMLElement>(".sv-statusbar > .sv-status-line");
          const panel = document.querySelector<HTMLElement>("#connect-failure");
          const said = [line, panel].filter((one): one is HTMLElement => drawn(one) && /not installed/.test(one.textContent ?? ""));
          if (said.length !== 1 || said[0] !== panel) faults.push(`the reason is said in ${said.map((one) => (one.id === "" ? one.className : `#${one.id}`)).join(", ") || "nothing"}, not once beside Connect`);
          const connect = document.querySelector<HTMLElement>("#action-surface-connect");
          whole("Connect", connect);
          whole("the reason", panel);
          whole("Install the browser", document.querySelector<HTMLElement>("#connect-failure-fix"));
          if (drawn(connect) && drawn(panel) && panel.getBoundingClientRect().top < connect.getBoundingClientRect().bottom - 0.5) faults.push(`the reason (${at(panel)}) is not below Connect (${at(connect)})`);
          return faults;
        });
        expect(faults).toEqual([]);
      } finally {
        await context.close();
      }
    }, 240_000);
  }
});
