/**
 * The pass measures a page once it has settled, however long that takes
 * (W2U-67).
 *
 * It slept: 400 ms once the window opened, 800 ms once a state was reached.
 * On a loaded machine one context measured Access before its copies-of-Yam
 * table had drawn, and saw a finding the other three contexts did not. Here
 * the service answers a state two seconds late — later than the pass's sleeps,
 * 1.5 s added up — and the pass must still measure what that state draws, not
 * the screen before it.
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

it("a state whose service answers late is measured once its answers are drawn (W2U-67)", async () => {
  const state = SEE_STATES.find((one) => one.name === "access-one-request")!;
  const late = { ...state, name: "late-access-one-request" };
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
  await context.addInitScript(bridgeScript());
  const page = await context.newPage();
  await page.clock.setFixedTime(new Date(SEE_NOW));
  // `open` puts the state's answers behind the host; these are the same answers, two seconds late.
  const set = host.set.bind(host);
  host.set = (name, responses) => set(name, responses, { slow: 2_000 });
  try {
    await open(page, host, late, "light");
    // What Access draws from those answers: the request waiting, and the inspector's answers to it.
    expect(await page.locator("#access-requests tbody tr").count()).toBe(1);
    expect(await page.locator("#inspector-request-allow-once").count()).toBe(1);
  } finally {
    host.set = set;
    await context.close();
  }
}, 120_000);
