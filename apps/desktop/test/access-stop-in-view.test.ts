/**
 * Access shows a stop and its way out in sight (W5-280).
 *
 * In the macOS guest (p2b, scr2) the app's Access was showing a request,
 * scrolled to read it, when every agent was stopped: the stop's sentence and
 * "Let agents act again" were above the view, the button at y −19. And here,
 * at 1100×732 and at 1280×800 at 200 %, the bar put "Let agents act again"
 * behind ⌘K and kept "Allow an agent to do something", whose answer waits for
 * the stop to end. Both are measured in the real renderer, where the sections
 * and, below 820 px, the window scroll.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "@playwright/test";
import { bridgeScript, buildRenderer, settle, startHost, type SeeHost } from "./see/host.js";
import { open } from "./see/run.js";
import { SEE_NOW, SEE_STATES, type SeeSize } from "./see/states.js";

const AGENT = {
  darwin: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Yam/0.2.0 Chrome/138 Electron/37 Safari/537.36",
  linux: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36",
} as const;
type System = keyof typeof AGENT;
const SIZES: readonly SeeSize[] = [
  { name: "1100x732", width: 1100, height: 732 },
  { name: "1280x800-at-200", width: 640, height: 400, scale: 2 },
  // The guest's window in scr2, in points.
  { name: "740x680", width: 740, height: 680 },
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

const stateOf = (name: string) => SEE_STATES.find((one) => one.name === name)!;

async function windowOf(name: string, size: SeeSize, system: System): Promise<{ page: Page; close: () => Promise<void> }> {
  const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: size.scale ?? 1, reducedMotion: "reduce", userAgent: AGENT[system] });
  await context.addInitScript(bridgeScript());
  const page = await context.newPage();
  await page.clock.setFixedTime(new Date(SEE_NOW));
  await open(page, host, stateOf(name), "light");
  return { page, close: () => context.close() };
}

/** What of the stop and its way out is not all in sight: in its scroll view, in the window, under the pinned bar. */
const outOfSight = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const faults: string[] = [];
    const pinned = document.querySelector(".sv-topbar");
    const bar = pinned !== null && getComputedStyle(pinned).position === "sticky" ? pinned.getBoundingClientRect().bottom : 0;
    for (const [what, selector] of [
      ["the stop's sentence", "#access-stopped"],
      ["Let agents act again", "#action-access-resume"],
    ] as const) {
      const e = document.querySelector<HTMLElement>(selector);
      if (e === null) {
        faults.push(`${what}: not drawn`);
        continue;
      }
      const r = e.getBoundingClientRect();
      if (r.width === 0 || r.height === 0 || getComputedStyle(e).visibility === "hidden") {
        faults.push(`${what}: not shown (put away behind the palette)`);
        continue;
      }
      let view: Element | null = e.parentElement;
      while (view !== null && !(/(auto|scroll)/.test(getComputedStyle(view).overflowY) && view.scrollHeight > view.clientHeight)) view = view.parentElement;
      const v = view === null ? { top: 0, bottom: innerHeight } : view.getBoundingClientRect();
      const top = Math.max(v.top, bar, 0);
      const bottom = Math.min(v.bottom, innerHeight);
      if (r.top < top - 0.5 || r.bottom > bottom + 0.5) faults.push(`${what}: at y ${Math.round(r.top)}..${Math.round(r.bottom)}, the view shows ${Math.round(top)}..${Math.round(bottom)}`);
    }
    return faults;
  });

/** Scroll every scroll view on the screen, and the window, as a person reading down would. */
const readDown = (page: Page): Promise<void> =>
  page.evaluate(() => {
    for (const one of document.querySelectorAll<HTMLElement>(".sv-access-sections, #inspector")) one.scrollTop = 400;
    window.scrollTo(0, 400);
  });

describe("Access shows a stop and its way out in sight (W5-280)", () => {
  for (const system of ["darwin", "linux"] as const) {
    it(`on ${system}, opened on a stop`, async () => {
      const faults: string[] = [];
      for (const size of SIZES) {
        const { page, close } = await windowOf("access-stopped", size, system);
        try {
          for (const one of await outOfSight(page)) faults.push(`${size.name}: ${one}`);
        } finally {
          await close();
        }
      }
      expect(faults).toEqual([]);
    }, 240_000);

    it(`on ${system}, stopped while scrolled down to read a request`, async () => {
      const faults: string[] = [];
      for (const size of SIZES) {
        const reading = stateOf("access-one-request");
        const name = `stop-in-view-${system}-${size.name}`;
        host.set(name, reading.responses);
        const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: size.scale ?? 1, reducedMotion: "reduce", userAgent: AGENT[system] });
        await context.addInitScript(bridgeScript());
        const page = await context.newPage();
        try {
          await page.clock.setFixedTime(new Date(SEE_NOW));
          await open(page, host, { ...reading, name }, "light");
          await readDown(page);
          await settle(page);
          // The stop comes from elsewhere — the stop keys, the tray, `yam stop` — and the app hears it.
          host.set(name, stateOf("access-stopped").responses);
          host.emit(name, { kind: "access.stopped", global: true, by: "You (Yam)" });
          await page.locator("#access-stopped").waitFor({ timeout: 20_000 });
          await settle(page);
          for (const one of await outOfSight(page)) faults.push(`${size.name}: ${one}`);
        } finally {
          await context.close();
        }
      }
      expect(faults).toEqual([]);
    }, 240_000);
  }
});
