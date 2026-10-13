/**
 * On Linux, a permission that is not ready says what to do, with a way to
 * check again (EX-05; the wave 3a verification, W3A-70).
 *
 * A macOS row that is not allowed has *Ask for it* or *Open the setting*. A
 * Linux row — Accessibility, and the whole screen's four — that was "not
 * known" offered nothing: the broker sends each one's fix, the model loads
 * it, and Access drew it nowhere, so a person on a computer with no python3
 * read "Screen helper · not known" and nothing about installing anything.
 * This opens the state the see pass draws for such a computer, at a wide
 * window and a narrow one, and requires every row that is not ready to say
 * its fix inside its row, and the section to offer *Check again*, which reads
 * this computer's permissions again.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser } from "@playwright/test";
import { bridgeScript, buildRenderer, startHost, type SeeHost } from "./see/host.js";
import { open } from "./see/run.js";
import { LINUX_OS_NOT_READY, SEE_NOW, SEE_STATES } from "./see/states.js";

const SIZES = [
  { name: "1280×800", width: 1280, height: 800 },
  { name: "900×680", width: 900, height: 680 },
];
const ROWS = LINUX_OS_NOT_READY["rows"] as Array<{ permission: string; state: string; fix?: string }>;

let renderer: ReturnType<typeof buildRenderer>;
let host: SeeHost;
let browser: Browser;
const missing: string[] = [];
const rechecked: string[] = [];

beforeAll(async () => {
  renderer = buildRenderer();
  host = await startHost(renderer.dir);
  browser = await chromium.launch();
  const state = SEE_STATES.find((one) => one.name === "access-linux-not-ready");
  if (state === undefined) throw new Error("no see state access-linux-not-ready");
  for (const size of SIZES) {
    const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, colorScheme: "light", reducedMotion: "reduce" });
    await context.addInitScript(bridgeScript());
    const page = await context.newPage();
    await page.clock.setFixedTime(new Date(SEE_NOW));
    await open(page, host, state, "light");
    const drawn = await page.evaluate(() =>
      Array.from(document.querySelectorAll("#access-os tbody tr")).map((row) => ({
        permission: (row.querySelector("td")?.textContent ?? "").trim(),
        text: (row.textContent ?? "").replace(/\s+/g, " "),
      })),
    );
    for (const row of ROWS.filter((one) => one.state !== "granted" && one.state !== "not-applicable")) {
      const said = (row.fix ?? "").replace(/`/g, "");
      const there = drawn.find((one) => one.permission === row.permission);
      if (there === undefined) missing.push(`${size.name}: no row ${row.permission}`);
      else if (said === "" || !there.text.includes(said)) missing.push(`${size.name}: ${row.permission} does not say "${said}"`);
    }
    const again = page.locator("#access-os-section #access-os-recheck");
    if ((await again.count()) === 0 || !(await again.isVisible())) {
      rechecked.push(`${size.name}: no Check again in this computer's permissions`);
    } else {
      // What the page asked for this computer's permissions, before and after the press.
      const service = host.set(state.name, state.responses);
      await again.click();
      const asked = (): boolean => service.calls.some((one) => one.method === "getAccessOs");
      for (let waited = 0; !asked() && waited < 10_000; waited += 100) await page.waitForTimeout(100);
      if (!asked()) rechecked.push(`${size.name}: Check again did not read this computer's permissions again`);
    }
    await context.close();
  }
}, 600_000);

afterAll(async () => {
  await browser?.close();
  await host?.close();
  renderer?.remove();
});

describe("this computer's permissions on Linux (W3A-70)", () => {
  it("every row that is not ready says what to do", () => {
    expect(ROWS.some((one) => one.state !== "granted"), "the fixture has nothing that is not ready").toBe(true);
    expect(missing).toEqual([]);
  });

  it("offers Check again, which reads them again", () => {
    expect(rechecked).toEqual([]);
  });
});
