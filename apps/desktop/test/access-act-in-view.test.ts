/**
 * An allowed act that waits is in view when Access opens (W5-740).
 *
 * In c67's frames, with an act the person allowed once waiting for their
 * hands, Access opened on "Waiting for you · nothing" and "Nothing is waiting
 * for you."; the act's row and its Take back were under What agents may do,
 * below the fold at 1100×732 and at 1280×800 at 200 %. Measured in the real
 * renderer, as opened, with nothing scrolled: the act's words, why it waits
 * and its Take back are in the window, in their scroll view, under the
 * pinned bar, and nothing is drawn over Take back.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser } from "@playwright/test";
import { bridgeScript, buildRenderer, settle, startHost, type SeeHost } from "./see/host.js";
import { open } from "./see/run.js";
import { SEE_NOW, SEE_STATES, type SeeSize, type SeeState } from "./see/states.js";

const AGENT = {
  darwin: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Yam/0.2.0 Chrome/138 Electron/37 Safari/537.36",
  linux: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36",
} as const;
type System = keyof typeof AGENT;
const SIZES: readonly SeeSize[] = [
  { name: "1100x732", width: 1100, height: 732 },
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

type Raw = Record<string, unknown>;
/** The macOS guest's wait for the person's hands (W5-520's fixture), with what the act spent of its Allow once listed (W5-671). */
function actWaiting(): SeeState {
  const one = SEE_STATES.find((state) => state.name === "access-macos-allowed-waits")!;
  const access = JSON.parse(JSON.stringify(one.responses.access)) as Raw;
  const status = access["status"] as Raw;
  status["grants"] = [
    { id: "g_waiting", principal: "p_claude", permission: "input.pointer", scope: ["TextEdit"], effect: "allow", lifetime: { kind: "once", batch: "sha256:click" }, attendance: "attended", origin: "approval", createdBy: "You (app)", createdAt: "2026-09-09T18:44:58.000Z" },
    ...((status["grants"] as Raw[] | undefined) ?? []),
  ];
  return { ...one, name: "access-act-waiting", responses: { ...one.responses, access } as SeeState["responses"] };
}

describe("Access opens with an allowed act that waits in view (W5-740)", () => {
  for (const system of ["darwin", "linux"] as const) {
    it(`on ${system}: the act, why it waits and its Take back, as opened`, async () => {
      const faults: string[] = [];
      for (const size of SIZES) {
        const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: size.scale ?? 1, reducedMotion: "reduce", userAgent: AGENT[system as System] });
        await context.addInitScript(bridgeScript());
        const page = await context.newPage();
        try {
          await page.clock.setFixedTime(new Date(SEE_NOW));
          await open(page, host, actWaiting(), "light");
          await page.locator("#access-act-g-waiting").waitFor({ timeout: 20_000 });
          await settle(page);
          const out = await page.evaluate(() => {
            const faults: string[] = [];
            const pinned = document.querySelector(".sv-topbar");
            const bar = pinned !== null && ["sticky", "fixed"].includes(getComputedStyle(pinned).position) ? pinned.getBoundingClientRect().bottom : 0;
            for (const [what, selector] of [
              ["what the act will do", "#access-act-g-waiting .sv-access-act-what"],
              ["why it waits", "#access-act-g-waiting .sv-access-act-why"],
              ["Take back", "#access-act-take-back-g-waiting"],
            ] as const) {
              const e = document.querySelector<HTMLElement>(selector);
              if (e === null) {
                faults.push(`${what}: not drawn`);
                continue;
              }
              const r = e.getBoundingClientRect();
              let view: Element | null = e.parentElement;
              while (view !== null && !(/(auto|scroll)/.test(getComputedStyle(view).overflowY) && view.scrollHeight > view.clientHeight)) view = view.parentElement;
              const v = view === null ? { top: 0, bottom: innerHeight } : view.getBoundingClientRect();
              const top = Math.max(v.top, bar, 0);
              const bottom = Math.min(v.bottom, innerHeight);
              if (r.top < top - 0.5 || r.bottom > bottom + 0.5) faults.push(`${what}: at y ${Math.round(r.top)}..${Math.round(r.bottom)}, the view shows ${Math.round(top)}..${Math.round(bottom)}`);
              if (what === "Take back") {
                const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
                if (hit === null || !e.contains(hit)) faults.push(`Take back: under ${hit === null ? "nothing" : `${hit.tagName.toLowerCase()}.${String(hit.className)}`}`);
              }
            }
            return faults;
          });
          for (const one of out) faults.push(`${size.name}: ${one}`);
        } finally {
          await context.close();
        }
      }
      expect(faults).toEqual([]);
    }, 240_000);
  }
});
