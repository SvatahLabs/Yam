/**
 * A short app's name is whole on the chip at 607×275 at scale 2 (W5-1268;
 * vw's montage m1-607.png, session-batch-gives-back): Session's chip read
 * "Claude Code is using TextE…" where Access's, beside a shorter crumb, read
 * the sentence whole. The least of the chip's words that kept it on the top
 * bar's row began what the agent uses with four characters, so the chip
 * stayed beside Session's crumb and cut the app's name to fit. An app's name
 * of sixteen characters or fewer is now whole in that least, beside the
 * agent's first word, and where the chip's words must give way the agent's
 * name goes first: "Claude… is using TextEdit". The agent's name whole as
 * well put the chip on a row of its own whenever a pause came and went, and
 * moved Waiting under the pointer (W5-718).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser } from "@playwright/test";
import { bridgeScript, buildRenderer, startHost, type SeeHost } from "./see/host.js";
import { open } from "./see/run.js";
import { SEE_NOW, SEE_STATES } from "./see/states.js";
import { fitChipWords, leastChipWords } from "../src/renderer/shell/Access.js";

const STATES = ["session-batch", "access-gives-back", "session-request"] as const;
const SCHEMES = ["light", "dark"] as const;

let renderer: ReturnType<typeof buildRenderer>;
let host: SeeHost;
let browser: Browser;
const seen: Array<{ state: string; scheme: string; words: string; whole: string; cut: boolean }> = [];

beforeAll(async () => {
  renderer = buildRenderer();
  host = await startHost(renderer.dir);
  browser = await chromium.launch();
  for (const scheme of SCHEMES) {
    const context = await browser.newContext({ viewport: { width: 607, height: 275 }, colorScheme: scheme, deviceScaleFactor: 2, reducedMotion: "reduce" });
    await context.addInitScript(bridgeScript());
    const page = await context.newPage();
    await page.clock.setFixedTime(new Date(SEE_NOW));
    for (const name of STATES) {
      const state = SEE_STATES.find((one) => one.name === name);
      if (state === undefined) throw new Error(`no see state ${name}`);
      await open(page, host, state, scheme);
      await page.locator(".sv-access-chip-words").first().waitFor({ state: "attached", timeout: 20_000 });
      const one = await page.evaluate(() => {
        const words = document.querySelector<HTMLElement>(".sv-access-chip-words");
        const chip = document.querySelector<HTMLElement>("#access-chip");
        return {
          words: words?.textContent ?? "",
          whole: chip?.getAttribute("aria-label") ?? chip?.title ?? "",
          cut: words === null || words.scrollWidth > words.clientWidth + 1 || words.getBoundingClientRect().right > innerWidth + 1,
        };
      });
      seen.push({ state: name, scheme, ...one });
    }
    await context.close();
  }
}, 600_000);

afterAll(async () => {
  await browser?.close();
  await host?.close();
  renderer?.remove();
});

describe("a short app's name is whole on the chip at 607×275 at scale 2 (W5-1268)", () => {
  it("draws the app's name whole, and the agent's first word, on Session and on Access", () => {
    const using = seen.filter((one) => / is using /.test(one.words) || / is using /.test(one.whole));
    expect(using.length, JSON.stringify(seen)).toBeGreaterThan(0);
    expect(using.filter((one) => !/^Claude(…| Code) is using TextEdit$/.test(one.words) || one.cut).map((one) => `${one.state} ${one.scheme}: "${one.words}"`)).toEqual([]);
  });
});

describe("the order a short app's name gives way in (W5-1268)", () => {
  const chip = { words: "Claude Code is using TextEdit", agent: "Claude Code", target: "TextEdit" };
  const within = (room: number) => (text: string): boolean => text.length <= room;

  it("keeps a short app's name whole, beside the agent's first word, in the least that holds the bar's row", () => {
    expect(leastChipWords(chip)).toBe("Claude… is using TextEdit");
    expect(leastChipWords({ words: "Claude Code is using docs.google.com/document", agent: "Claude Code", target: "docs.google.com/document" })).toBe("Claude Code is using docs…");
  });

  it("cuts the agent's name before a short app's name", () => {
    expect(fitChipWords(chip, within(26))).toBe("Claude… is using TextEdit");
    expect(fitChipWords(chip, within(40))).toBe("Claude Code is using TextEdit");
  });
});
