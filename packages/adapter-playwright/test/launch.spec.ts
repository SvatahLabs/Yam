/**
 * The browser a bind opens for a person (W5-918; design §13.2's "You pick").
 *
 * With You pick, Bind targets opened a headed Chromium that a person on GNOME
 * at scale 2 could not use as told: behind Yam's window, 2492x1610 px on a
 * 2560x1600 screen (Playwright's 1280x720 viewport plus the browser's bars,
 * whatever the screen), with the address bar selected, and with WM_CLASS
 * "Yam-test" — the app's own, read from the CHROME_DESKTOP that Electron sets
 * and the service passed on — so GNOME grouped it under Yam's icon.
 *
 * The seam is what the launch is given: its options and arguments, the
 * context's viewport, and whether the page is brought to the front. The specs
 * here launch headless whatever the plan says, so nothing is drawn on the
 * machine running them; the window itself is a live case on GNOME.
 */
import type { Browser, BrowserContextOptions, BrowserType, LaunchOptions, Page } from "playwright";
import { launchPlan, PlaywrightSurface } from "../src/index.js";
import { expect, test } from "./fixtures.js";

const ELECTRON_CHILD = { CHROME_DESKTOP: "yam-test.desktop", PATH: "/usr/bin", DISPLAY: ":0" };

test.describe("the browser a bind opens for a person (W5-918)", () => {
  test("headed: maximized to the work area, the page filling the window, under the browser's own name", () => {
    const plan = launchPlan({ browser: "chromium", headless: false }, ELECTRON_CHILD);
    expect(plan.launch.headless).toBe(false);
    // The work area at any scale, by the window manager: no size of Yam's own.
    expect(plan.launch.args).toEqual(["--start-maximized"]);
    // Not the app's class: Chromium names its windows from CHROME_DESKTOP.
    expect(plan.launch.env).toEqual({ PATH: "/usr/bin", DISPLAY: ":0" });
    // No fixed viewport: the page is the window's, not 1280x720 in a window sized to fit it.
    expect(plan.context).toEqual({ viewport: null });
    expect(plan.front).toBe(true);
  });

  test("headed with the project's own viewport keeps it, and Firefox or WebKit take no Chromium switch", () => {
    const sized = launchPlan({ browser: "chromium", headless: false, viewport: [1024, 640] }, {});
    expect(sized.context).toEqual({ viewport: { width: 1024, height: 640 } });
    for (const browser of ["firefox", "webkit"] as const) {
      const plan = launchPlan({ browser, headless: false }, ELECTRON_CHILD);
      expect(plan.launch.args).toBeUndefined();
      expect(plan.launch.env).toEqual({ PATH: "/usr/bin", DISPLAY: ":0" });
      expect(plan.context).toEqual({ viewport: null });
    }
  });

  test("headless launches as it did: Playwright's own viewport, the environment as it is, nothing brought to the front", () => {
    expect(launchPlan({ headless: true }, ELECTRON_CHILD)).toEqual({ launch: { headless: true }, context: {}, front: false });
    expect(launchPlan({}, ELECTRON_CHILD)).toEqual({ launch: { headless: true }, context: {}, front: false });
    expect(launchPlan({ headless: true, viewport: [800, 600] }, {})).toEqual({
      launch: { headless: true },
      context: { viewport: { width: 800, height: 600 } },
      front: false,
    });
  });

  test("a headed session launches with that plan, and brings its page to the front as it opens and on its first page", async ({ origin }, testInfo) => {
    test.skip(testInfo.project.name !== "chromium", "the plan's switch is Chromium's");
    const launched: LaunchOptions[] = [];
    const contexts: BrowserContextOptions[] = [];
    const fronts: string[] = [];
    const saved = process.env["CHROME_DESKTOP"];
    process.env["CHROME_DESKTOP"] = "yam-test.desktop";
    const surface = new PlaywrightSurface({
      headless: false,
      launcher: async (type: BrowserType, options: LaunchOptions): Promise<Browser> => {
        launched.push(options);
        // Headless here whatever was asked: nothing is drawn on this machine.
        const browser = await type.launch({ ...options, headless: true });
        const newContext = browser.newContext.bind(browser);
        browser.newContext = async (asked?: BrowserContextOptions) => {
          contexts.push(asked ?? {});
          // The suite's project defaults (Desktop Chrome) add a scale factor, which a context with no viewport refuses; the service has none.
          const context = await newContext({ ...asked, deviceScaleFactor: undefined, isMobile: undefined });
          const newPage = context.newPage.bind(context);
          context.newPage = async (): Promise<Page> => {
            const page = await newPage();
            const bringToFront = page.bringToFront.bind(page);
            page.bringToFront = async () => {
              fronts.push(page.url());
              await bringToFront();
            };
            return page;
          };
          return context;
        };
        return browser;
      },
    });
    try {
      await surface.open({ baseUrl: origin });
      await surface.act("navigate", undefined, { url: "/widgets" });
      expect(launched).toHaveLength(1);
      expect(launched[0]?.headless).toBe(false);
      expect(launched[0]?.args).toEqual(["--start-maximized"]);
      expect(launched[0]?.env?.["CHROME_DESKTOP"]).toBeUndefined();
      expect(contexts[0]?.viewport).toBeNull();
      // In front once open, and again on its page, so the page has the keys and the address bar is not selected.
      await expect.poll(() => fronts).toEqual(["about:blank", `${origin}/widgets`]);
    } finally {
      if (saved === undefined) delete process.env["CHROME_DESKTOP"];
      else process.env["CHROME_DESKTOP"] = saved;
      await surface.close();
    }
  });
});
