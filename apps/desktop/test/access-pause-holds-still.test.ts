/**
 * Access holds still under the hand (W5-718; g4+1 on GNOME,
 * R/g4/shots/crop/g4-views-paused-7.png).
 *
 * As the hand moved, Access put "Paused while you use the keyboard or mouse…"
 * above Waiting and took it away again, and Waiting's rows moved 62 px under
 * the pointer (y 327, 389, 327). W5-424 fixed the cockpit only. Measured here
 * in headless Chromium: the request's row in Waiting is at one place, paused
 * or not, at 1100×732 and at 1280×800 at 200 %.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser } from "@playwright/test";
import { bridgeScript, buildRenderer, settle, startHost, type SeeHost } from "./see/host.js";
import { open } from "./see/run.js";
import { SEE_NOW, SEE_STATES, type SeeSize, type SeeState } from "./see/states.js";

const SIZES: readonly SeeSize[] = [
  { name: "1100x732", width: 1100, height: 732 },
  { name: "1280x800 at 200 %", width: 640, height: 400, scale: 2 },
];
type Access = { status: { requests?: unknown[]; presence?: Array<Record<string, unknown>> } };
const clone = (one: unknown): Access => JSON.parse(JSON.stringify(one)) as Access;

/** Wave 4's macOS pause, with Claude Code's request waiting; and the same once the hand has rested. */
function pausedWithRequest(paused: boolean): SeeState {
  const base = SEE_STATES.find((state) => state.name === "access-macos-paused")!;
  const asking = SEE_STATES.find((state) => state.name === "session-request")!;
  const access = clone(base.responses.access);
  access.status.requests = clone(asking.responses.access).status.requests;
  if (!paused) access.status.presence = (access.status.presence ?? []).map((one) => ({ ...one, pausedUntil: 0 }));
  return { ...base, name: `w5-718-${paused ? "paused" : "rested"}`, shows: [], responses: { ...base.responses, access } as SeeState["responses"] };
}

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

async function rowTop(state: SeeState, size: SeeSize): Promise<{ top: number; paused: boolean }> {
  const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: size.scale ?? 1, colorScheme: "light", reducedMotion: "reduce" });
  await context.addInitScript(bridgeScript());
  const page = await context.newPage();
  try {
    await page.clock.setFixedTime(new Date(SEE_NOW));
    await open(page, host, state, "light");
    await settle(page);
    const row = page.locator('#access-requests-section [id^="access-requests-read"]').first();
    const box = await row.boundingBox();
    const paused = (await page.locator("#access-person-paused").count()) > 0;
    return { top: box?.y ?? Number.NaN, paused };
  } finally {
    await context.close();
  }
}

describe("Access's Waiting holds still as the pause comes and goes (W5-718)", () => {
  for (const size of SIZES) {
    it(`the waiting request's row does not move, at ${size.name}`, async () => {
      const paused = await rowTop(pausedWithRequest(true), size);
      const rested = await rowTop(pausedWithRequest(false), size);
      expect(paused.paused, "the pause is said while it lasts").toBe(true);
      expect(rested.paused).toBe(false);
      expect(Number.isFinite(paused.top), "the request's row is drawn").toBe(true);
      expect(Math.abs(paused.top - rested.top), `y ${String(paused.top)} paused, ${String(rested.top)} rested`).toBeLessThan(1);
    }, 120_000);
  }
});
