/**
 * A state that is reached by pressing something arrives where it says, however
 * much of the bar has been shed (W5-69).
 *
 * The record states are reached from Flows' Bind targets. Below about 1280 wide
 * the Flows bar sheds it into the palette (P10-F3), and on Linux, whose text
 * draws a few pixels wider, it is shed at 1280 too. The reach clicked the hidden
 * button, the click failed quietly, and the state stayed on Flows: SF-18 waited
 * 30 s for Back to Do, and W2U-16 read Flows' status line as Record's. Every
 * test that read those states read Flows instead.
 */
import { afterAll, beforeAll, expect, it } from "vitest";
import { chromium, type Browser } from "@playwright/test";
import { bridgeScript, buildRenderer, startHost, type SeeHost } from "./see/host.js";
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

const RECORD = SEE_STATES.filter((one) => one.name === "session-record" || one.name === "session-record-display");

it("reaches Record from Flows at every width the states are read at, Bind targets on the bar or in the palette (W5-69)", async () => {
  expect(RECORD.map((one) => one.name)).toEqual(["session-record", "session-record-display"]);
  const arrived: string[] = [];
  for (const viewport of [{ width: 1280, height: 800 }, { width: 1100, height: 732 }]) {
    const context = await browser.newContext({ viewport, reducedMotion: "reduce" });
    await context.addInitScript(bridgeScript());
    const page = await context.newPage();
    await page.clock.setFixedTime(new Date(SEE_NOW));
    try {
      for (const state of RECORD) {
        await open(page, host, state, "light");
        const where = await page.evaluate(() => ({
          title: document.getElementById("toolbar-title")?.textContent ?? "",
          back: document.getElementById("session-back-to-do") !== null,
        }));
        arrived.push(`${state.name} at ${String(viewport.width)}: ${where.title}${where.back ? ", Back to Do" : ""}`);
      }
    } finally {
      await context.close();
    }
  }
  expect(arrived).toEqual([
    "session-record at 1280: Session, Back to Do",
    "session-record-display at 1280: Session, Back to Do",
    "session-record at 1100: Session, Back to Do",
    "session-record-display at 1100: Session, Back to Do",
  ]);
}, 300_000);
