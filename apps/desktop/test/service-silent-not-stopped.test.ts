/**
 * A service that is running and has not answered is not said to have stopped
 * (W5-1415; rg's second run, a broker frozen with SIGSTOP and `yam serve` up).
 * The app said "Yam's service stopped" and offered "Start Yam's service
 * again", while `yam access status` said the service is running and has not
 * answered (649e6573, W5-1300). The trigger: Access's read of the person's
 * status, which `yam serve` holds while it waits on the frozen broker, ran
 * out of its wait with no answer, and an unread status was the service gone
 * (statusUnread, Shell.tsx), whatever the stream and the other reads said.
 * Here the service's answer to `/access` is frozen: the event stream and
 * every other read answer.
 *
 * And as `yam serve` says it (W5-1536, W5-1520): since 371a689b and
 * 0b192553 serve does not leave the read hanging, it answers 503 with the
 * code BROKER_NOT_ANSWERING. The app read only a read with no HTTP status as
 * unanswered, so with a real frozen broker, on macOS and on GNOME, it still
 * said "Yam's service stopped" and offered to start it, for as long as the
 * broker was frozen.
 *
 * And nowhere else in the window (W5-1546): the foot was right, but Access's
 * red panel still offered "Start Yam's service again", and Session said
 * nothing can be connected "until Yam's service starts again".
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser } from "@playwright/test";
import { Answered, bridgeScript, buildRenderer, startHost, type SeeHost } from "./see/host.js";
import { open } from "./see/run.js";
import { QUIET, SEE_NOW, SEE_STATES, goTo, project, type SeeState } from "./see/states.js";

/** What `yam serve` answers for a read its frozen broker does not answer in time (access-routes.ts frozenOr, as Fastify sends it). */
const NOT_ANSWERING = new Answered(503, {
  statusCode: 503,
  code: "BROKER_NOT_ANSWERING",
  error: "Service Unavailable",
  message: "Yam's background service (pid 4242) is running but did not answer within 10 seconds.",
});
const SERVED: SeeState[] = [
  { name: "session-not-answering-503", kind: "empty", screen: "session", responses: project({ access: { ...QUIET, status: NOT_ANSWERING } }) },
  { name: "access-not-answering-503", kind: "empty", screen: "access", responses: project({ access: { ...QUIET, status: NOT_ANSWERING } }), reach: async (page) => goTo(page, "access") },
];
SERVED.push({ name: "small-not-answering-503", kind: "empty", screen: "small", responses: project({ access: { ...QUIET, status: NOT_ANSWERING } }), small: true });
const stateOf = (name: string): SeeState => SEE_STATES.find((one) => one.name === name) ?? SERVED.find((one) => one.name === name)!;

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

describe("a service whose answer is frozen is said as running and not answering, as the CLI says it (W5-1415)", () => {
  for (const name of ["session-checking", "access-checking", "session-not-answering-503", "access-not-answering-503"] as const) {
    it(`${name}: the foot, the chip and Access say it has not answered, with what to do, and offer no start`, async () => {
      const context = await browser.newContext({ viewport: { width: 1100, height: 732 }, colorScheme: "light", reducedMotion: "reduce" });
      await context.addInitScript(bridgeScript());
      const page = await context.newPage();
      try {
        await page.clock.setFixedTime(new Date(SEE_NOW));
        await open(page, host, stateOf(name), "light");
        // The read's own wait (12 s) runs out with no answer.
        await page.locator("#service-chip[data-service='gone']").waitFor({ state: "attached", timeout: 30_000 });
        const seen = await page.evaluate(() => ({
          foot: document.querySelector<HTMLElement>("#service-chip")?.innerText ?? "",
          footWhy: document.querySelector<HTMLElement>("#service-chip")?.title ?? "",
          start: document.querySelector<HTMLElement>("#service-start-again")?.innerText ?? "",
          chip: document.querySelector<HTMLElement>("#access-chip")?.innerText ?? "",
          page: document.querySelector<HTMLElement>("main, #main, .sv-main")?.innerText ?? document.body.innerText,
          all: document.body.innerText,
        }));
        const faults: string[] = [];
        if (/stopped|not running/i.test(seen.foot) || !/running and has not answered/.test(seen.foot)) faults.push(`foot: "${seen.foot}"`);
        if (!/yam access status/.test(seen.footWhy)) faults.push(`foot's what to do: "${seen.footWhy}"`);
        if (/Start/i.test(seen.start)) faults.push(`offers to start it: "${seen.start}"`);
        if (/stopped/i.test(seen.chip)) faults.push(`chip: "${seen.chip}"`);
        if (/service stopped|service is not running/i.test(seen.page)) faults.push(`the page says it stopped: "${(/[^\n]*(service stopped|service is not running)[^\n]*/i.exec(seen.page) ?? [""])[0]}"`);
        // Nowhere in the window, not only the foot (W5-1546): Access's red panel offered to start it, and Session said nothing can be connected "until Yam's service starts again".
        for (const stopped of [/Start Yam's service again/, /until Yam's service starts again/]) {
          const at = stopped.exec(seen.all);
          if (at !== null) faults.push(`the window says "${seen.all.slice(Math.max(0, at.index - 60), at.index + 40).replace(/\s+/g, " ")}"`);
        }
        expect(faults).toEqual([]);
      } finally {
        await context.close();
      }
    }, 240_000);
  }

  /*
   * And the small window (W5-1547): its chip said "Access not checked" while
   * the main window's said "Not answering" and its foot "Yam's service is
   * running and has not answered".
   */
  for (const name of ["small-checking", "small-not-answering-503"] as const) {
    it(`${name}: the small window's chip says the service has not answered, as the main window's does`, async () => {
      const context = await browser.newContext({ viewport: { width: 380, height: 254 }, colorScheme: "light", reducedMotion: "reduce" });
      await context.addInitScript(bridgeScript());
      const page = await context.newPage();
      try {
        await page.clock.setFixedTime(new Date(SEE_NOW));
        await open(page, host, stateOf(name), "light");
        // The read's own wait (12 s) runs out with no answer, or serve answers BROKER_NOT_ANSWERING at once.
        const chip = page.locator("#access-chip");
        await expect.poll(async () => (await chip.innerText().catch(() => "")).replace(/\s+/g, " "), { timeout: 30_000 }).toMatch(/answer/i);
        expect((await chip.innerText()).replace(/\s+/g, " ")).not.toMatch(/not checked|stopped/i);
      } finally {
        await context.close();
      }
    }, 240_000);
  }

  /*
   * And on Linux, where a desktop may have no tray at all (W5-1521): on GNOME
   * without AppIndicator, Access said "Stop, the stop keys and the tray's
   * Stop still stop every agent" of a control that was not there. The window
   * cannot see the tray, so on Linux it does not name it.
   */
  for (const name of ["access-checking", "access-not-answering-503"] as const) {
    it(`${name}, on Linux: Access names no tray`, async () => {
      const context = await browser.newContext({
        viewport: { width: 1100, height: 732 },
        colorScheme: "light",
        reducedMotion: "reduce",
        userAgent: "Mozilla/5.0 (X11; Linux aarch64) AppleWebKit/537.36 (KHTML, like Gecko) Yam/0.2.0 Chrome/138.0.0.0 Electron/37.0.0 Safari/537.36",
      });
      await context.addInitScript(bridgeScript());
      const page = await context.newPage();
      try {
        await page.clock.setFixedTime(new Date(SEE_NOW));
        await open(page, host, stateOf(name), "light");
        await page.locator("#service-chip[data-service='gone']").waitFor({ state: "attached", timeout: 30_000 });
        const said = (await page.evaluate(() => document.body.innerText)).replace(/\s+/g, " ");
        expect(said).toContain("still stop every agent");
        expect(said).not.toMatch(/tray/i);
      } finally {
        await context.close();
      }
    }, 240_000);
  }
});
