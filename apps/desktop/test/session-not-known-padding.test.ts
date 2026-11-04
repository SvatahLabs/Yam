/**
 * With Yam's service gone, Session's not-known lines keep their column's
 * padding (W5-983).
 *
 * c95's frames at GNOME's 1214x550 at 200 %: the inspector's "Whether this
 * session is still open, and who holds it, is not known…" ran flush to the
 * inspector's edges, left and right, where every line above it is inset; and
 * the list's "Whether these sessions are still open…" started at the list's
 * edge, under "Open sessions" inset 14 px. Measured in the real renderer: a
 * session chosen, then the service stops.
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

describe("Session's not-known lines keep their column's padding (W5-983)", () => {
  for (const system of ["darwin", "linux"] as const) {
    it(`on ${system}, with a session chosen as the service stops`, async () => {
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
          const row = page.locator("#surfaces-sessions").getByText("127.0.0.1:4199").first();
          await row.scrollIntoViewIfNeeded();
          await row.click();
          await page.locator("#inspector-session").waitFor({ state: "attached", timeout: 5000 });
          await alone.close();
          await page.locator("#inspector-session-not-known").waitFor({ state: "attached", timeout: 20_000 });
          await page.locator("#surfaces-sessions-not-known").waitFor({ state: "attached", timeout: 5000 });
          await page.waitForTimeout(300);
          const found = await page.evaluate(() => {
            const out: string[] = [];
            const textBox = (node: Element): DOMRect => {
              const range = document.createRange();
              range.selectNodeContents(node);
              return range.getBoundingClientRect();
            };
            for (const [id, column] of [["inspector-session-not-known", ".sv-inspector"], ["surfaces-sessions-not-known", "#surfaces-sessions-pane"]] as const) {
              const line = document.getElementById(id)!;
              const edge = line.closest(column)!.getBoundingClientRect();
              const text = textBox(line);
              if (text.left - edge.left < 12) out.push(`${id} starts ${String(Math.round(text.left - edge.left))} px from its column's left edge`);
              if (edge.right - text.right < 12) out.push(`${id} ends ${String(Math.round(edge.right - text.right))} px from its column's right edge`);
            }
            return out;
          });
          for (const one of found) faults.push(`${size.name}: ${one}`);
        } finally {
          await context.close();
          await alone.close().catch(() => undefined);
        }
      }
      expect(faults, faults.join("\n")).toEqual([]);
    }, 240_000);
  }
});
