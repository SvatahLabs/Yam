/**
 * Going to a screen whose read has not answered yet draws that screen, not
 * the one left (W5-1571; the third verify's close, on macOS and on GNOME).
 *
 * With Yam's service running and not answering, ⌘K (Ctrl+K on GNOME),
 * "Session", Return from Access showed Access's title, panel and Requests
 * under the crumb "Session / Access", with the rail on Session. The rail and
 * the crumb's section follow the screen gone to at once; the page and the
 * crumb's screen followed the state, which stayed the last screen's until the
 * new screen's read answered — about 10 s, when `yam serve` gives up on its
 * frozen broker. A rail click did the same. Here Session's read of the open
 * sessions never answers, as the frozen broker's does not, and the window is
 * read while it waits.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser } from "@playwright/test";
import { Answered, bridgeScript, buildRenderer, startHost, type SeeHost } from "./see/host.js";
import { open } from "./see/run.js";
import { QUIET, SEE_NOW, SURFACE_EMPTY, goTo, project, type SeeState } from "./see/states.js";

const NOT_ANSWERING = new Answered(503, {
  statusCode: 503,
  code: "BROKER_NOT_ANSWERING",
  error: "Service Unavailable",
  message: "Yam's background service (pid 4242) is running but did not answer within 10 seconds.",
});
const FROZEN: SeeState = {
  name: "access-then-session-frozen",
  kind: "empty",
  screen: "access",
  responses: project({ access: { ...QUIET, status: NOT_ANSWERING }, surface: { ...SURFACE_EMPTY, sessions: new Promise<never>(() => undefined) } }),
  unanswered: "/sessions",
  reach: async (page) => goTo(page, "access"),
};

/** The service running and answering, and Session's read out (W5-1621). */
const SLOW: SeeState = {
  ...FROZEN,
  name: "access-then-session-slow",
  responses: project({ access: QUIET, surface: { ...SURFACE_EMPTY, sessions: new Promise<never>(() => undefined) } }),
};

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

describe("a screen whose read has not answered is drawn as that screen, not the one left (W5-1571)", () => {
  for (const way of ["palette", "rail"] as const) {
    it(`Access, then Session by the ${way}, with the service not answering: the crumb, the rail and the page all say Session`, async () => {
      const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2, colorScheme: "dark", reducedMotion: "reduce" });
      await context.addInitScript(bridgeScript());
      const page = await context.newPage();
      try {
        await page.clock.setFixedTime(new Date(SEE_NOW));
        await open(page, host, FROZEN, "dark");
        await page.locator("#screen-error").waitFor({ state: "attached", timeout: 30_000 });
        expect(await page.locator("#toolbar-title").innerText()).toBe("Access");
        if (way === "palette") {
          await page.keyboard.press(process.platform === "darwin" ? "Meta+k" : "Control+k");
          await page.keyboard.type("Session");
          await page.keyboard.press("Enter");
        } else {
          await page.locator("#rail-session").click();
        }
        await page.waitForTimeout(1500);
        const seen = await page.evaluate(() => {
          const words = (selector: string): string => (document.querySelector<HTMLElement>(selector)?.innerText ?? "").replace(/\s+/g, " ").trim();
          return {
            crumb: words("#topbar-crumb"),
            rail: words("#topbar-crumb ~ * [aria-current='page'], nav [aria-current='page']"),
            title: words("#toolbar-title"),
            workspace: words("#workspace"),
            inspector: words("#inspector"),
          };
        });
        const faults: string[] = [];
        if (!/Session/.test(seen.rail)) faults.push(`rail: "${seen.rail}"`);
        if (/Access/.test(seen.crumb)) faults.push(`crumb: "${seen.crumb}"`);
        if (seen.title === "Access" || /could not check who may use|has not answered, so no agent/.test(seen.workspace)) faults.push(`page: "${seen.workspace.slice(0, 160)}"`);
        if (/^Requests/.test(seen.inspector)) faults.push(`inspector: "${seen.inspector.slice(0, 80)}"`);
        expect(faults, JSON.stringify(seen)).toEqual([]);
      } finally {
        await context.close();
      }
    }, 240_000);
  }

  /*
   * W5-1621: the page, the inspector and the crumb waited for Session, but the
   * foot still said Access's "Who may use your sessions, your agents and your
   * computer, and how to take it back." (from Flows, the flow's file; from
   * Runs, the run's name), and the palette and the letter keys were judged
   * over the screen left. Stop every agent stays live in the palette.
   */
  it("Access, then Session, with its read out: the foot says nothing of Access, Session's actions wait for it, and Stop stays live", async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: "dark", reducedMotion: "reduce" });
    await context.addInitScript(bridgeScript());
    const page = await context.newPage();
    try {
      await page.clock.setFixedTime(new Date(SEE_NOW));
      await open(page, host, SLOW, "dark");
      await page.locator("#access-chip").waitFor({ state: "attached", timeout: 30_000 });
      await page.waitForFunction(() => document.querySelector("#toolbar-title")?.textContent === "Access", undefined, { timeout: 30_000 });
      await page.locator("#rail-session").click();
      await page.waitForTimeout(1500);
      const foot = (await page.locator("#status-context").innerText()).replace(/\s+/g, " ").trim();
      expect(foot).not.toMatch(/Who may use your sessions|how to take it back/);
      await page.keyboard.press(process.platform === "darwin" ? "Meta+k" : "Control+k");
      await page.keyboard.type("Check again");
      const check = page.locator(".sv-palette button", { hasText: "Check again" }).first();
      await check.waitFor({ state: "attached", timeout: 10_000 });
      expect(await check.isDisabled()).toBe(true);
      await page.keyboard.press("Escape");
      await page.keyboard.press(process.platform === "darwin" ? "Meta+k" : "Control+k");
      await page.keyboard.type("Stop every agent");
      const stop = page.locator(".sv-palette button", { hasText: "Stop every agent" }).first();
      await stop.waitFor({ state: "attached", timeout: 10_000 });
      expect(await stop.isDisabled()).toBe(false);
    } finally {
      await context.close();
    }
  }, 240_000);

  /*
   * W5-1605, W5-1613: past 8 s the page said "Yam is waiting for macOS's
   * keychain … type your Mac's login password" (on GNOME, the keyring's
   * Unlock or Continue) of a prompt that was not there, while the chip and the
   * foot said the service has not answered. A keychain or keyring prompt holds
   * a window's first load (W4-133); a screen gone to after one was drawn waits
   * on the service.
   */
  it("Access, then Session, with the service not answering, past the long wait: no keychain or keyring, and Session still loading", async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: "dark", reducedMotion: "reduce" });
    await context.addInitScript(bridgeScript());
    const page = await context.newPage();
    try {
      await page.clock.setFixedTime(new Date(SEE_NOW));
      await open(page, host, FROZEN, "dark");
      await page.locator("#screen-error").waitFor({ state: "attached", timeout: 30_000 });
      await page.locator("#rail-session").click();
      await page.waitForTimeout(9_500);
      const seen = await page.evaluate(() => ({
        workspace: (document.querySelector<HTMLElement>("#workspace")?.innerText ?? "").replace(/\s+/g, " ").trim(),
        inspector: (document.querySelector<HTMLElement>("#inspector")?.innerText ?? "").replace(/\s+/g, " ").trim(),
      }));
      expect(`${seen.workspace} | ${seen.inspector}`).not.toMatch(/keychain|keyring|login password|Unlock|Always Allow/i);
      expect(seen.workspace).toMatch(/loading|longer than usual/i);
    } finally {
      await context.close();
    }
  }, 240_000);
});
