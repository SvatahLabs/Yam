/**
 * This computer's permissions fit Access at the first-use sizes (EX-03; the
 * wave 2U verification, W2U-84).
 *
 * At 900×680, and at 1280×800 zoomed to 200 %, the table was wider than its
 * box: a table scrolls sideways when its columns do not fit (CA-X02), and
 * this one's did not, so "Ask for it" — the way to ask the system for a
 * permission, on the path a person takes first — was drawn cut at the box's
 * edge, with no scroll bar on a Mac to say there was more. The see pass
 * counts a control in a box that scrolls as one a person can reach, so it
 * passed; this holds the table to its box.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser } from "@playwright/test";
import { bridgeScript, buildRenderer, startHost, type SeeHost } from "./see/host.js";
import { open } from "./see/run.js";
import { SEE_NOW, SEE_STATES } from "./see/states.js";

const STATES = ["access-one-request", "access-held-elsewhere", "access-linux"];
const SIZES = [
  { name: "900×680", width: 900, height: 680, scale: 1 },
  { name: "1280×800 at 200 %", width: 640, height: 400, scale: 2 },
  { name: "1100×760", width: 1100, height: 760, scale: 1 },
];

let renderer: ReturnType<typeof buildRenderer>;
let host: SeeHost;
let browser: Browser;
const cut: string[] = [];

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
      const seen = await page.evaluate(() => {
        const table = document.querySelector("#access-os");
        const wrap = table?.closest(".sv-table-wrap") as HTMLElement | null | undefined;
        if (table === null || wrap === null || wrap === undefined) return { found: false, wider: 0, outside: [] as string[] };
        const edge = wrap.getBoundingClientRect();
        const outside = [...table.querySelectorAll("button")]
          .filter((one) => {
            const box = one.getBoundingClientRect();
            return box.left < edge.left - 1 || box.right > edge.right + 1;
          })
          .map((one) => (one.textContent ?? "").trim());
        return { found: true, wider: wrap.scrollWidth - wrap.clientWidth, outside };
      });
      if (!seen.found) cut.push(`${name} at ${size.name}: no permissions table`);
      if (seen.wider > 1) cut.push(`${name} at ${size.name}: the table is ${seen.wider} px wider than its box`);
      for (const one of seen.outside) cut.push(`${name} at ${size.name}: "${one}" is drawn past the box's edge`);
    }
    await context.close();
  }
}, 600_000);

afterAll(async () => {
  await browser?.close();
  await host?.close();
  renderer?.remove();
});

describe("this computer's permissions on Access (W2U-84)", () => {
  it("fit their box at the first-use sizes, with every way to ask in it", () => {
    expect(cut).toEqual([]);
  });
});
