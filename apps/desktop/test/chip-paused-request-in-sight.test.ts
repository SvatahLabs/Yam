/**
 * A pause and a waiting request, both in sight on the chip (W5-985).
 *
 * c97's frames: paused for the person's hands with Claude Code's request
 * waiting, the chip at 1280x800 at 200 % said "Claude Code's request waits"
 * and nothing of the pause. Its shorter forms dropped the pause first. The
 * chip is where the pause lives (W5-424: Waiting has no pause row, the chip
 * says it and moves nothing), so the chip keeps both, whole: that agents are
 * paused, and why, and that a request waits. Measured in headless Chromium at 1280x800
 * at 200 %, at 1214x550 and at 1100x732.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser } from "@playwright/test";
import { bridgeScript, buildRenderer, settle, startHost, type SeeHost } from "./see/host.js";
import { open } from "./see/run.js";
import { SEE_NOW, SEE_STATES, type SeeState } from "./see/states.js";

const AGENT = {
  darwin: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Yam/0.2.0 Chrome/138 Electron/37 Safari/537.36",
  linux: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36",
} as const;
const SIZES = [
  { name: "1280x800 at 200 %", width: 640, height: 400, scale: 2 },
  { name: "1214x550", width: 1214, height: 550, scale: 1 },
  { name: "1100x732", width: 1100, height: 732, scale: 1 },
] as const;

/** Wave 4's macOS pause with Claude Code's request waiting (W5-718; c97's frame 6). */
function pausedWithRequest(): SeeState {
  const base = SEE_STATES.find((state) => state.name === "access-macos-paused")!;
  const asking = SEE_STATES.find((state) => state.name === "session-request")!;
  const access = JSON.parse(JSON.stringify(base.responses.access)) as Record<string, Record<string, unknown>>;
  access["status"]!["requests"] = (JSON.parse(JSON.stringify(asking.responses.access)) as Record<string, Record<string, unknown>>)["status"]!["requests"];
  return { ...base, name: "c98-paused-request", shows: [], responses: { ...base.responses, access } as SeeState["responses"] };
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

describe("paused, with a request waiting: the chip says both, whole (W5-985)", () => {
  for (const system of ["darwin", "linux"] as const) {
    for (const size of SIZES) {
      it(`on ${system}, at ${size.name}`, async () => {
        const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: size.scale, reducedMotion: "reduce", userAgent: AGENT[system] });
        await context.addInitScript(bridgeScript());
        const page = await context.newPage();
        try {
          await page.clock.setFixedTime(new Date(SEE_NOW));
          await open(page, host, pausedWithRequest(), "light");
          await settle(page);
          await page.waitForTimeout(300);
          const measured = await page.locator("#access-chip").evaluate((chip) => {
            const words = chip.querySelector<HTMLElement>(".sv-access-chip-words")!;
            const box = chip.getBoundingClientRect();
            return {
              said: (words.textContent ?? "").replace(/\s+/g, " ").trim(),
              cut: words.scrollWidth > words.clientWidth + 1,
              inView: box.left >= 0 && box.right <= window.innerWidth + 0.5 && box.top >= 0,
            };
          });
          const found: string[] = [];
          if (!/paused/i.test(measured.said)) found.push(`the chip says "${measured.said}": not that agents are paused`);
          if (!/for you|computer in use|keyboard or mouse/.test(measured.said)) found.push(`the chip says "${measured.said}": not why agents are paused`);
          if (!/request/.test(measured.said)) found.push(`the chip says "${measured.said}": not that a request waits`);
          if (measured.cut) found.push(`the chip's words are cut: "${measured.said}"`);
          if (!measured.inView) found.push("the chip is out of the window");
          console.log(`W5-985 ${system} ${size.name}: "${measured.said}"`);
          expect(found, found.join("\n")).toEqual([]);
        } finally {
          await context.close();
        }
      }, 120_000);
    }
  }
});
