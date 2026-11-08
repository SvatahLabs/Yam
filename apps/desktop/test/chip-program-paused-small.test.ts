/**
 * The chip for another program's pause at 607×275 at scale 2 (W5-1264; vw
 * montage m4-program.png): Session's and Access's chip said only "Paused",
 * with no reason in view, while a person's pause said "Paused: computer in
 * use" there. The chip names another program at every size the person's
 * reason fits, and is never cut.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser } from "@playwright/test";
import { bridgeScript, buildRenderer, startHost, type SeeHost } from "./see/host.js";
import { open } from "./see/run.js";
import { SEE_NOW, SEE_STATES } from "./see/states.js";

const SIZES = [
  { name: "607x275 at scale 2", width: 607, height: 275, scale: 2 },
  { name: "640x400 at scale 2", width: 640, height: 400, scale: 2 },
] as const;
const STATES = ["session-program-paused", "access-program-paused", "session-macos-paused", "access-macos-paused"] as const;

let renderer: ReturnType<typeof buildRenderer>;
let host: SeeHost;
let browser: Browser;
const seen: Array<{ state: string; size: string; words: string; cut: boolean }> = [];

beforeAll(async () => {
  renderer = buildRenderer();
  host = await startHost(renderer.dir);
  browser = await chromium.launch();
  for (const size of SIZES) {
    const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, colorScheme: "light", deviceScaleFactor: size.scale, reducedMotion: "reduce" });
    await context.addInitScript(bridgeScript());
    const page = await context.newPage();
    await page.clock.setFixedTime(new Date(SEE_NOW));
    for (const name of STATES) {
      const state = SEE_STATES.find((one) => one.name === name);
      if (state === undefined) throw new Error(`no see state ${name}`);
      await open(page, host, state, "light");
      await page.locator('#access-chip[data-chip="paused"]').waitFor({ state: "attached", timeout: 20_000 });
      const one = await page.evaluate(() => {
        const words = document.querySelector<HTMLElement>(".sv-access-chip-words");
        return { words: words?.textContent ?? "", cut: words === null || words.scrollWidth > words.clientWidth + 1 || words.getBoundingClientRect().right > innerWidth + 1 };
      });
      seen.push({ state: name, size: size.name, ...one });
    }
    await context.close();
  }
}, 600_000);

afterAll(async () => {
  await browser?.close();
  await host?.close();
  renderer?.remove();
});

describe("the chip says another program paused agents where a person's reason fits (W5-1264)", () => {
  it("names another program wherever the person's pause gives its reason", () => {
    const wrong = SIZES.flatMap((size) => {
      const person = seen.filter((one) => one.size === size.name && /macos-paused/.test(one.state));
      const program = seen.filter((one) => one.size === size.name && /program-paused/.test(one.state));
      const reasoned = person.every((one) => one.words !== "Paused");
      return reasoned ? program.filter((one) => !/another program/.test(one.words)).map((one) => `${one.state} at ${one.size}: "${one.words}"`) : [];
    });
    expect(wrong, JSON.stringify(seen)).toEqual([]);
  });

  it("is never cut", () => {
    expect(seen.filter((one) => one.cut).map((one) => `${one.state} at ${one.size}`)).toEqual([]);
  });
});
