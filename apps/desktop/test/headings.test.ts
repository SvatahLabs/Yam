/**
 * Headings drawn as their siblings are (W2U-21).
 *
 * The geometry pass's `heading` rule holds every heading under the screen's
 * title; these are the two it cannot see: a mark drawn on the title by focus,
 * and an inspector heading on a screen that draws no title to compare it with.
 *
 * The screen's title takes focus only when the control that had it went away
 * (SF-18).
 * SF-18 moved focus to the title when a control under the keyboard was removed
 * — Disconnect closes the session and is gone — so the next Tab did not start
 * again from the top of the window. But the shell moved it after any render
 * that left nothing focused, and on arrival nothing is: the title took focus
 * as the window opened, and the browser drew its focus mark, an accent
 * underline, where no one had put focus. On the fixture sheet "Session" was
 * underlined in session-empty, -request, -requests-many and -stopped and not
 * in the states reached by a click, and looked like a link.
 */
import { afterAll, beforeAll, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "@playwright/test";
import { bridgeScript, buildRenderer, settle, startHost, type SeeHost } from "./see/host.js";
import { open } from "./see/run.js";
import { SEE_NOW, SEE_STATES } from "./see/states.js";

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

async function page(): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
  await context.addInitScript(bridgeScript());
  const one = await context.newPage();
  await one.clock.setFixedTime(new Date(SEE_NOW));
  return one;
}

const state = (name: string): (typeof SEE_STATES)[number] => SEE_STATES.find((one) => one.name === name)!;

it("on arrival nothing has focus, and the title is not underlined (W2U-21)", async () => {
  const one = await page();
  try {
    await open(one, host, state("session-empty"), "light");
    expect(await one.evaluate(() => document.activeElement?.id || document.activeElement?.tagName)).toBe("BODY");
    expect(await one.evaluate(() => getComputedStyle(document.getElementById("toolbar-title")!).textDecorationLine)).toBe("none");
  } finally {
    await one.context().close();
  }
}, 120_000);

it("when the control under the keyboard goes away, the title takes focus (SF-18)", async () => {
  const one = await page();
  try {
    await open(one, host, state("session-record"), "light");
    // Record with nothing connected offers one way out, which takes a person to Do, where it is not offered.
    await one.locator("#session-record-connect").focus();
    await one.keyboard.press("Enter");
    await one.locator("#session-record-connect").waitFor({ state: "detached" });
    await settle(one);
    expect(await one.evaluate(() => document.activeElement?.id)).toBe("toolbar-title");
  } finally {
    await one.context().close();
  }
}, 120_000);

/** An inspector heading's size and how far it sits in from the inspector's left edge. */
async function inspectorHeading(one: Page): Promise<{ size: string; weight: string; inset: number }> {
  return await one.evaluate(() => {
    const heading = document.querySelector("#inspector h2") as HTMLElement;
    const inspector = document.getElementById("inspector")!;
    const style = getComputedStyle(heading);
    const range = document.createRange();
    range.selectNodeContents(heading);
    return { size: style.fontSize, weight: style.fontWeight, inset: Math.round(range.getBoundingClientRect().left - inspector.getBoundingClientRect().left) };
  });
}

/*
 * Say's inspector said "Will be written" at the browser's size for an `h2`,
 * 21 px, flush against the inspector's edge, where Do's and Record's say
 * "Nothing selected" and "Inspector" as every inspector section does. Say draws
 * no title, so the rule that compares a heading with the screen's title has
 * nothing to compare it with: it is compared with its siblings in the other
 * modes instead.
 */
it("Say's inspector heading is drawn as Do's and Record's are (W2U-21)", async () => {
  const one = await page();
  try {
    await open(one, host, state("session-empty"), "light");
    const doing = await inspectorHeading(one);
    await open(one, host, state("session-record"), "light");
    const recording = await inspectorHeading(one);
    await open(one, host, state("session-say"), "light");
    const saying = await inspectorHeading(one);
    expect(recording).toEqual(doing);
    expect(saying).toEqual(doing);
  } finally {
    await one.context().close();
  }
}, 120_000);
