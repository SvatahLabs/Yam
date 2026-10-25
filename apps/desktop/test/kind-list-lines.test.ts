/**
 * What each kind Session can connect to says, read across the pane, in the
 * words of the switch a person turns on (W4-143).
 *
 * The list draws each kind as a name, a pill and a sentence in three columns.
 * Beside a name at least 12rem wide and its pill, the sentence's column was
 * what was left: the macOS guest drew the whole screen's line, "An agent you
 * connect with the computer profile can see and use it, …", about 90 px wide
 * on eight lines, its first cut at the scroll edge. "The computer profile" is
 * `--profile computer`, a command line's word; the switch on Connect an agent
 * says "It may ask to use this computer".
 *
 * Session's macOS state is drawn at every size the see pass draws, and with
 * the pane itself from 300 to 700 px: no kind's sentence takes more than three
 * lines, and nothing of a kind's runs past the list's edge (a first fix put
 * each sentence under its name, unwrapped, and cut it at the pane's edge).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "@playwright/test";
import { bridgeScript, buildRenderer, settle, startHost, type SeeHost } from "./see/host.js";
import { open } from "./see/run.js";
import { SEE_NOW, SEE_SIZES, SEE_STATES } from "./see/states.js";

const PANES = Array.from({ length: 21 }, (_, at) => 300 + at * 20);

/** Each kind's sentence that takes more than three lines, and anything of a kind's that runs past the list's edge. */
async function longLines(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const list = document.querySelector<HTMLElement>("#surfaces-ready")!;
    const edge = list.getBoundingClientRect().right - parseFloat(getComputedStyle(list).paddingRight);
    const long = Array.from(list.querySelectorAll<HTMLElement>("li > .sv-muted")).flatMap((one) => {
      const lines = Math.round(one.getBoundingClientRect().height / parseFloat(getComputedStyle(one).lineHeight));
      return lines > 3 ? [`${one.parentElement?.id ?? "?"} on ${String(lines)} lines, ${String(Math.round(one.getBoundingClientRect().width))} px wide`] : [];
    });
    const past = Array.from(list.querySelectorAll<HTMLElement>("li > *")).flatMap((one) => {
      const right = Math.max(one.getBoundingClientRect().right, ...Array.from(one.getClientRects()).map((rect) => rect.right));
      return right > edge + 1 ? [`${one.parentElement?.id ?? "?"}'s "${(one.textContent ?? "").slice(0, 24)}" runs ${String(Math.round(right - edge))} px past the list's edge`] : [];
    });
    return [...long, ...past];
  });
}

let renderer: ReturnType<typeof buildRenderer>;
let host: SeeHost;
let browser: Browser;
const seen: string[] = [];
let said = "";

beforeAll(async () => {
  renderer = buildRenderer();
  host = await startHost(renderer.dir);
  browser = await chromium.launch();
  const state = SEE_STATES.find((one) => one.name === "session-macos")!;
  const context = await browser.newContext({ viewport: { width: 1100, height: 760 }, colorScheme: "light", reducedMotion: "reduce" });
  await context.addInitScript(bridgeScript());
  const page = await context.newPage();
  await page.clock.setFixedTime(new Date(SEE_NOW));
  await open(page, host, state, "light");
  await state.reach?.(page);
  said = (await page.locator("#surfaces-ready-display .sv-muted").textContent()) ?? "";
  for (const size of SEE_SIZES) {
    await page.setViewportSize({ width: size.width, height: size.height });
    await settle(page);
    for (const one of await longLines(page)) seen.push(`window ${size.name}: ${one}`);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  for (const width of PANES) {
    await page.evaluate((px) => {
      const pane = document.querySelector<HTMLElement>("#surfaces-discovery")!;
      pane.style.flex = "none";
      pane.style.width = `${String(px)}px`;
    }, width);
    await settle(page);
    for (const one of await longLines(page)) seen.push(`pane ${String(width)}px: ${one}`);
  }
  await context.close();
}, 300_000);

afterAll(async () => {
  await browser?.close();
  await host?.close();
  renderer?.remove();
});

describe("what each kind on Session says (W4-143)", () => {
  it("takes no more than three lines and stays inside the list, at every size the see pass draws and with the pane 300 to 700 px", () => {
    expect(seen.slice(0, 12), `${String(seen.length)} too long`).toEqual([]);
  });

  it("names the switch a person turns on, not the command line's profile", () => {
    expect(said).toContain("It may ask to use this computer");
    expect(said).not.toMatch(/profile/i);
  });
});
