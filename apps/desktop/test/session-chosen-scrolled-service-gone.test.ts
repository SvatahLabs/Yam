/**
 * A session chosen as a person chooses it, then Yam's service stops: what is
 * in sight says its state is not known (W5-955).
 *
 * c92's frame at 1280x800 at 200 %: choosing the session scrolled the page
 * down to "What you connected to", and as the service stopped nothing in
 * sight said "not known"; the subtitle, the row and its hint were above the
 * top bar. c92's measure (session-chosen-service-gone.test.ts) passes:
 * it takes the foot's top for the bottom of what is in sight, and where the
 * window scrolls the foot can be below the window. Here the person scrolls
 * the list with the wheel, clicks the row where it is drawn, and the page
 * comes to rest before the service stops; then what is in sight is read
 * where the person is. Measured in the real renderer.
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

/** Where the page comes to rest, the window and every scroll view: two reads 150 ms apart that agree. */
async function rest(page: import("@playwright/test").Page): Promise<number> {
  let last = -1;
  for (let tries = 0; tries < 20; tries += 1) {
    const now = await page.evaluate(() => Math.round(scrollY + [...document.querySelectorAll("*")].reduce((sum, one) => sum + one.scrollTop, 0)));
    if (now === last) return now;
    last = now;
    await page.waitForTimeout(150);
  }
  return last;
}

describe("a session chosen as a person chooses it, as Yam's service stops (W5-955)", () => {
  for (const system of ["darwin", "linux"] as const) {
    it(`on ${system}: where the page comes to rest, something in sight says the session's state is not known`, async () => {
      const faults: string[] = [];
      for (const [size, way] of SIZES.flatMap((one) => [[one, "wheel"], [one, "into view"]] as const)) {
        const alone = await startHost(renderer.dir);
        const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: size.scale ?? 1, reducedMotion: "reduce", userAgent: AGENT[system] });
        await context.addInitScript(bridgeScript());
        const page = await context.newPage();
        try {
          await page.clock.setFixedTime(new Date(SEE_NOW));
          await open(page, alone, openSession(), "light");
          await settle(page);
          const row = page.locator("#surfaces-sessions").getByText("127.0.0.1:4199").first();
          // The wheel, as a person scrolls to the row, and a click where it is drawn; or the row brought into view and clicked, as c92's rig did.
          if (way === "into view") await row.scrollIntoViewIfNeeded();
          for (let turns = 0; turns < 12 && way === "wheel"; turns += 1) {
            const box = await row.boundingBox();
            // The window's own bottom too: c92's measure took the foot's top, which can be below the window, and called what is below it in sight.
            const foot = await page.evaluate(() => Math.min(innerHeight, document.querySelector("#service-chip")?.closest("footer, .sv-statusbar, [role='contentinfo']")?.getBoundingClientRect().top ?? innerHeight));
            if (box !== null && box.y > 60 && box.y + box.height < foot - 4) break;
            await page.mouse.move(size.width / 2, size.height / 2);
            await page.mouse.wheel(0, 120);
            await page.waitForTimeout(120);
          }
          const box = (await row.boundingBox())!;
          const under = await page.evaluate(([x, y]) => { const e = document.elementFromPoint(x!, y!); return `${e?.tagName ?? ""}#${e?.id ?? ""}.${String(e?.className ?? "")} "${(e?.textContent ?? "").slice(0, 40)}"`; }, [box.x + box.width / 2, box.y + box.height / 2]);
          await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
          const chosen = await page.locator("#inspector-session").waitFor({ state: "attached", timeout: 5000 }).then(() => true, () => false);
          if (!chosen) {
            faults.push(`${size.name} (${way}): a click on the row at ${String(Math.round(box.y))} (on ${under}) chose nothing`);
            continue;
          }
          const at = await rest(page);
          await alone.close();
          await page.locator("#service-chip", { hasText: "stopped" }).waitFor({ state: "attached", timeout: 20_000 });
          await page.locator("#surfaces-sessions-not-known").waitFor({ state: "attached", timeout: 5000 });
          await page.waitForTimeout(300);
          const seen = await page.evaluate(() => {
            const top = Math.max(0, document.querySelector(".sv-topbar")?.getBoundingClientRect().bottom ?? 0);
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
            return [...document.querySelectorAll(".sv-toolbar-sub-part, #inspector-session dd, #inspector-session td, .sv-pill, .sv-hint")]
              .filter((one) => /not known/.test(one.textContent ?? ""))
              .map((one) => `${(one.textContent ?? "").trim().slice(0, 60)} ${inView(one) ? "in sight" : "out of sight"}`);
          });
          if (!seen.some((one) => one.endsWith("in sight"))) faults.push(`${size.name} (${way}, page at ${String(at)}): nothing in sight says the session's state is not known (${seen.join(" | ") || "nothing says it"})`);
        } finally {
          await context.close();
          await alone.close().catch(() => undefined);
        }
      }
      expect(faults).toEqual([]);
    }, 240_000);
  }
});
