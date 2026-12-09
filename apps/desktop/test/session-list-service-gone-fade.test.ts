/**
 * Session's list, with Yam's service stopped: its explanation is read whole,
 * above the foot's fade (W5-938).
 *
 * g5 at GNOME's 1214x550 at 200 %: the list's explanation faded under the
 * pinned foot. With the service gone the foot draws a 24 px fade above it
 * (W5-981's kind), and a line there is read through the fade. Here the person
 * scrolls the list's column with the wheel as far as it goes, and the
 * explanation's last line must end above the fade. Measured in the real
 * renderer, with one session listed and with three, none chosen.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser } from "@playwright/test";
import { bridgeScript, buildRenderer, settle, startHost } from "./see/host.js";
import { open } from "./see/run.js";
import { SEE_NOW, SEE_STATES, SURFACE_EMPTY, type SeeSize, type SeeState } from "./see/states.js";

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

/** Session with pages open, none chosen. */
function listed(count: number): SeeState {
  const one = SEE_STATES.find((state) => state.name === "session-empty")!;
  const sessions = Array.from({ length: count }, (_, at) => ({ sessionId: `s_page${String(at)}`, adapter: "playwright", kind: "web", status: "ready", label: `127.0.0.1:${String(4199 + at)}`, controller: "Yam desktop" }));
  const surface = { ...JSON.parse(JSON.stringify(one.responses.surface ?? SURFACE_EMPTY)), sessions: { schemaVersion: "1.0", requestId: "req_see", status: "succeeded", result: { sessions } } };
  return { ...one, name: `c95-listed-${String(count)}`, responses: { ...one.responses, surface } as SeeState["responses"] };
}

describe("Session's list with Yam's service stopped (W5-938)", () => {
  for (const system of ["darwin", "linux"] as const) {
    it(`on ${system}: scrolled as far as it goes, the list's explanation ends above the foot's fade`, async () => {
      const faults: string[] = [];
      for (const [size, count] of SIZES.flatMap((one) => [[one, 1], [one, 3]] as const)) {
        const alone = await startHost(renderer.dir);
        const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: size.scale ?? 1, reducedMotion: "reduce", userAgent: AGENT[system] });
        await context.addInitScript(bridgeScript());
        const page = await context.newPage();
        try {
          await page.clock.setFixedTime(new Date(SEE_NOW));
          await open(page, alone, listed(count), "light");
          await settle(page);
          await alone.close();
          await page.locator("#service-chip", { hasText: "stopped" }).waitFor({ state: "attached", timeout: 20_000 });
          const hint = page.locator("#surfaces-sessions-not-known");
          await hint.waitFor({ state: "attached", timeout: 5000 });
          await page.waitForTimeout(300);
          // The wheel over the list's column, until the explanation is read whole or nothing moves.
          let last = "";
          // Stopped only after three turns in a row that moved nothing: on a loaded machine (two gates, 2026-12-09) a
          // wheel had not been applied 120 ms later, and one still reading ended the scroll with the explanation unread.
          let still = 0;
          for (let turns = 0; turns < 60; turns += 1) {
            const now0 = await page.evaluate(() => {
              const r = document.querySelector("#surfaces-sessions-not-known")!.getBoundingClientRect();
              const foot = Math.min(innerHeight, document.querySelector(".sv-statusbar")?.getBoundingClientRect().top ?? innerHeight);
              const fade = Number.parseFloat(getComputedStyle(document.querySelector(".sv-statusbar-service") ?? document.body, "::before").height) || 0;
              return r.top >= Math.max(0, document.querySelector(".sv-topbar")?.getBoundingClientRect().bottom ?? 0) - 0.5 && r.bottom <= foot - fade + 0.5;
            });
            if (now0) break;
            // Over the list's pane where it is in sight, between the bar and the foot.
            const box = await page.locator("#surfaces-sessions-pane").boundingBox();
            if (box !== null) await page.mouse.move(box.x + Math.min(40, box.width / 2), Math.max(Math.max(box.y, 70) + 10, Math.min(size.height - 60, box.y + box.height - 10)));
            await page.mouse.wheel(0, 40);
            await page.waitForTimeout(120);
            const now = await page.evaluate(() => `${String(scrollY)}:${[...document.querySelectorAll("*")].map((one) => one.scrollTop).join(",")}`);
            still = now === last ? still + 1 : 0;
            if (still >= 3) break;
            last = now;
          }
          const read = await page.evaluate(() => {
            const r = document.querySelector("#surfaces-sessions-not-known")!.getBoundingClientRect();
            const foot = Math.min(innerHeight, document.querySelector(".sv-statusbar")?.getBoundingClientRect().top ?? innerHeight);
            const fade = getComputedStyle(document.querySelector(".sv-statusbar-service") ?? document.body, "::before").height;
            const top = Math.max(0, document.querySelector(".sv-topbar")?.getBoundingClientRect().bottom ?? 0);
            let up = document.querySelector("#surfaces-sessions-not-known")!.parentElement;
            while (up !== null && !/(auto|scroll)/.test(getComputedStyle(up).overflowY)) up = up.parentElement;
            const view = up === null ? "the window" : `${up.tagName.toLowerCase()}#${up.id}.${String(up.className).split(" ").join(".")}`;
            return { top: r.top, bottom: r.bottom, foot, fade: Number.parseFloat(fade) || 0, bar: top, view };
          });
          const clear = read.foot - read.fade;
          if (read.bottom > clear + 0.5 || read.top < read.bar - 0.5) faults.push(`${size.name}, ${String(count)} listed: the explanation runs ${String(Math.round(read.top))}..${String(Math.round(read.bottom))}, the fade starts at ${String(Math.round(clear))} (foot ${String(Math.round(read.foot))}; it scrolls in ${read.view})`);
        } finally {
          await context.close();
          await alone.close().catch(() => undefined);
        }
      }
      expect(faults).toEqual([]);
    }, 240_000);
  }
});
