/**
 * With Yam's service running and not answering, Access says so once, with one
 * thing to do, and offers one Stop (W5-1570; the third verify's close, on
 * macOS at 2.0 and on GNOME, a broker frozen with SIGSTOP under `yam serve`).
 *
 * It said it three times: the subtitle "did not load" beside a page that had
 * loaded and said why; a grey sentence and the red panel under it that made
 * the same point, each ending "Run yam access status in a terminal of your
 * own"; and on macOS "Stop every agent" twice, the chip's and the page's.
 * Here, in the real renderer, at the window's sizes (1280×800 and 607×275 at
 * 2.0) and in the small window (380×254), the frozen state is said once, in
 * the panel a person reads first, with one remedy, and one Stop is drawn.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "@playwright/test";
import { Answered, bridgeScript, buildRenderer, settle, startHost, type SeeHost } from "./see/host.js";
import { open } from "./see/run.js";
import { QUIET, SEE_NOW, goTo, project, type SeeState } from "./see/states.js";

/** What `yam serve` answers for a read its frozen broker does not answer in time (access-routes.ts frozenOr). */
const NOT_ANSWERING = new Answered(503, {
  statusCode: 503,
  code: "BROKER_NOT_ANSWERING",
  error: "Service Unavailable",
  message: "Yam's background service (pid 4242) is running but did not answer within 10 seconds.",
});
const FROZEN = project({ access: { ...QUIET, status: NOT_ANSWERING } });
const ACCESS: SeeState = { name: "access-not-answering-once", kind: "empty", screen: "access", responses: FROZEN, reach: async (page) => goTo(page, "access") };
const SMALL: SeeState = { name: "small-not-answering-once", kind: "empty", screen: "small", responses: FROZEN, small: true };

let renderer: ReturnType<typeof buildRenderer>;
let host: SeeHost;
let browser: Browser;

beforeAll(async () => {
  renderer = buildRenderer();
  host = await startHost(renderer.dir);
  browser = await chromium.launch();
}, 240_000);

afterAll(async () => {
  await browser?.close();
  await host?.close();
  renderer?.remove();
});

/** What the window says and offers, as a person sees it. */
const read = (page: Page) =>
  page.evaluate(() => {
    const words = (one: Element | null): string => ((one as HTMLElement | null)?.innerText ?? "").replace(/\s+/g, " ").trim();
    const seen = (one: HTMLElement): boolean => one.offsetParent !== null && one.getBoundingClientRect().width > 0;
    const main = document.querySelector("#workspace") ?? document.body;
    return {
      sub: words(document.querySelector("#workspace .sv-toolbar-sub")),
      page: words(main),
      stops: [...document.querySelectorAll<HTMLElement>("button")].filter((one) => seen(one) && /^Stop every agent$/.test(words(one))).map((one) => one.id),
    };
  });

const count = (text: string, pattern: RegExp): number => text.match(new RegExp(pattern.source, "g"))?.length ?? 0;

describe("Access with Yam's service running and not answering says it once, with one Stop (W5-1570)", () => {
  for (const platform of ["mac", "linux"] as const) {
    for (const size of [
      { width: 1280, height: 800 },
      { width: 607, height: 275 },
    ]) {
      it(`${platform}, ${size.width}×${size.height} at 2.0: no "did not load", the state and its remedy once, one Stop`, async () => {
        const context = await browser.newContext({
          viewport: size,
          deviceScaleFactor: 2,
          colorScheme: "dark",
          reducedMotion: "reduce",
          ...(platform === "linux"
            ? { userAgent: "Mozilla/5.0 (X11; Linux aarch64) AppleWebKit/537.36 (KHTML, like Gecko) Yam/0.2.0 Chrome/138.0.0.0 Electron/37.0.0 Safari/537.36" }
            : { userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Yam/0.2.0 Chrome/138.0.0.0 Electron/37.0.0 Safari/537.36" }),
        });
        await context.addInitScript(bridgeScript());
        const page = await context.newPage();
        try {
          await page.clock.setFixedTime(new Date(SEE_NOW));
          await open(page, host, ACCESS, "dark");
          await page.locator("#service-chip[data-service='gone']").waitFor({ state: "attached", timeout: 30_000 });
          await page.locator("#screen-error").waitFor({ state: "attached", timeout: 30_000 });
          await settle(page);
          const seen = await read(page);
          const faults: string[] = [];
          if (/did not load/.test(seen.sub)) faults.push(`subtitle: "${seen.sub}"`);
          if (count(seen.page, /has not answered/) !== 1) faults.push(`"has not answered" ${count(seen.page, /has not answered/)} times on the page`);
          if (count(seen.page, /yam access status/) !== 1) faults.push(`"yam access status" ${count(seen.page, /yam access status/)} times on the page`);
          if (count(seen.page, /could not check who may use your computer/) !== 0) faults.push("the panel says the check failed as well as that the service has not answered");
          if (seen.stops.length !== 1) faults.push(`Stop every agent drawn ${seen.stops.length} times: ${seen.stops.join(", ")}`);
          expect(faults, seen.page).toEqual([]);
        } finally {
          await context.close();
        }
      }, 240_000);
    }
  }

  it("the small window, 380×254: the state once, one Stop", async () => {
    const context = await browser.newContext({ viewport: { width: 380, height: 254 }, colorScheme: "dark", reducedMotion: "reduce" });
    await context.addInitScript(bridgeScript());
    const page = await context.newPage();
    try {
      await page.clock.setFixedTime(new Date(SEE_NOW));
      await open(page, host, SMALL, "dark");
      const chip = page.locator("#access-chip");
      await expect.poll(async () => (await chip.innerText().catch(() => "")).replace(/\s+/g, " "), { timeout: 30_000 }).toMatch(/answer/i);
      await settle(page);
      const all = (await page.evaluate(() => document.body.innerText)).replace(/\s+/g, " ");
      const stops = await page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>("button")].filter((one) => one.offsetParent !== null && /^Stop every agent$|^Stop$/.test(one.innerText.trim())).length,
      );
      expect(count(all, /not answered|not answering/i), all).toBeLessThanOrEqual(1);
      expect(count(all, /yam access status/), all).toBeLessThanOrEqual(1);
      expect(stops, all).toBe(1);
    } finally {
      await context.close();
    }
  }, 240_000);
});
