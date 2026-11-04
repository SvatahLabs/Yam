/**
 * A chosen session, as Yam's service stops: its state is said not known, in
 * the inspector too, and in sight (the rest of W5-916).
 *
 * c89 fixed the list and the bar: the session's row says "not known" and
 * offers no Disconnect. Its inspector still showed the last State pill,
 * "ready", and "In use by you"; and at 1280x800 at 200 % the row's "not
 * known" was below the fold, so nothing in sight said it. Measured in the
 * real renderer.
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

/** Session with one page open, as c89's rig had it. */
function openSession(): SeeState {
  const one = SEE_STATES.find((state) => state.name === "session-empty")!;
  const surface = { ...JSON.parse(JSON.stringify(one.responses.surface ?? SURFACE_EMPTY)), sessions: { schemaVersion: "1.0", requestId: "req_see", status: "succeeded", result: { sessions: [{ sessionId: "s_page", adapter: "playwright", kind: "web", status: "ready", label: "127.0.0.1:4199", controller: "Yam desktop" }] } } };
  return { ...one, name: "c92-session-chosen", responses: { ...one.responses, surface } as SeeState["responses"] };
}

describe("a chosen session as Yam's service stops (W5-916)", () => {
  for (const system of ["darwin", "linux"] as const) {
    it(`on ${system}: the inspector says its state is not known, and something in sight says it`, async () => {
      const faults: string[] = [];
      for (const size of SIZES) {
        const alone = await startHost(renderer.dir);
        const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: size.scale ?? 1, reducedMotion: "reduce", userAgent: AGENT[system] });
        await context.addInitScript(bridgeScript());
        const page = await context.newPage();
        try {
          await page.clock.setFixedTime(new Date(SEE_NOW));
          await open(page, alone, openSession(), "light");
          await settle(page);
          await page.locator("#surfaces-sessions").getByText("127.0.0.1:4199").first().click({ timeout: 5000 });
          await page.locator("#inspector-session").waitFor({ state: "attached", timeout: 5000 });
          await alone.close();
          await page.locator("#service-chip", { hasText: "stopped" }).waitFor({ state: "attached", timeout: 20_000 });
          await page.locator("#surfaces-sessions-not-known").waitFor({ state: "attached", timeout: 5000 });
          await page.waitForTimeout(300);
          const inspector = ((await page.locator("#inspector-session").textContent()) ?? "").replace(/\s+/g, " ");
          if (!/State\s*not known/.test(inspector) || /\bready\b/.test(inspector)) faults.push(`${size.name}: the inspector says "${inspector.slice(0, 120)}"`);
          const seen = await page.evaluate(() => {
            const top = Math.max(0, document.querySelector(".sv-topbar")?.getBoundingClientRect().bottom ?? 0);
            // The window's bottom too: where the window scrolls, the foot's top can be below it (W5-955).
            const bottom = Math.min(innerHeight, document.querySelector("#service-chip")?.closest("footer, .sv-statusbar, [role='contentinfo']")?.getBoundingClientRect().top ?? innerHeight);
            const inView = (e: Element): boolean => {
              const r = e.getBoundingClientRect();
              if (r.width === 0 || r.height === 0) return false;
              for (let up = e.parentElement; up !== null; up = up.parentElement) {
                if (!/(auto|scroll|hidden)/.test(getComputedStyle(up).overflowY)) continue;
                const v = up.getBoundingClientRect();
                if (r.top < v.top - 0.5 || r.bottom > v.bottom + 0.5) return false;
              }
              return r.top >= top - 0.5 && r.bottom <= bottom + 0.5;
            };
            return [...document.querySelectorAll(".sv-toolbar-sub-part, #inspector-session dd, #inspector-session td, #surfaces-sessions .sv-pill, #inspector-session .sv-pill, #surfaces-tree-not-known")]
              .filter((one) => /not known/.test(one.textContent ?? ""))
              .map((one) => `${(one.textContent ?? "").trim()} ${inView(one) ? "in sight" : "out of sight"}`);
          });
          if (!seen.some((one) => one.endsWith("in sight"))) faults.push(`${size.name}: nothing in sight says the session's state is not known (${seen.join(" | ") || "nothing says it"})`);
        } finally {
          await context.close();
          await alone.close().catch(() => undefined);
        }
      }
      expect(faults).toEqual([]);
    }, 240_000);
  }
});
