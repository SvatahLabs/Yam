/**
 * The words pass bites on wave 3a's own strings (EX-04; the wave 3a
 * verification, W3A-08).
 *
 * Wave 3a's contract (step 13): put an adapter id, and then a raw extension
 * name, into one of the strings 3a draws, and see a pass fail each time. On
 * the real screens — Access's permission rows from a Linux broker, Session's
 * line for the display under "Not ready on this computer" — "XTEST", "the X
 * Resource extension" and "adapter-display" each passed: no words rule knew
 * X11's names or a package's. These break Access's rows on purpose and hold
 * the pass to naming what was put there; Session's line is fixed words.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { chromium, type Browser, type Page } from "@playwright/test";
import { bridgeScript, buildRenderer, startHost, type SeeHost } from "./see/host.js";
import { open } from "./see/run.js";
import { findingsOf } from "./see/findings.js";
import { QUIET, SEE_NOW, SEE_STATES, SURFACE_EMPTY, project } from "./see/states.js";

type Raw = Record<string, unknown>;
const ROOT = resolve(import.meta.dirname, "..", "..", "..");
const read = (path: string): Raw => JSON.parse(readFileSync(join(ROOT, path), "utf8")) as Raw;
const LINUX_OS = read("packages/screens/test/fixtures/access-os-linux.json");
const TARGETS = read("apps/desktop/test/see/targets-darwin.json");

/** Linux's permission rows with one row's sentence changed. */
function linuxRowSaying(from: string, to: string): Raw {
  return { ...LINUX_OS, rows: (LINUX_OS["rows"] as Raw[]).map((row) => ({ ...row, enables: (row["enables"] as string[]).map((one) => (one === from ? to : one)) })) };
}
let renderer: ReturnType<typeof buildRenderer>;
let host: SeeHost;
let browser: Browser;
let page: Page;

beforeAll(async () => {
  renderer = buildRenderer();
  host = await startHost(renderer.dir);
  browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: "light", deviceScaleFactor: 1, reducedMotion: "reduce" });
  await context.addInitScript(bridgeScript());
  page = await context.newPage();
  await page.clock.setFixedTime(new Date(SEE_NOW));
}, 300_000);

afterAll(async () => {
  await browser?.close();
  await host?.close();
  renderer?.remove();
});

async function rulesFound(name: string, responses: unknown): Promise<string[]> {
  const state = SEE_STATES.find((one) => one.name === name);
  if (state === undefined) throw new Error(`no see state ${name}`);
  await open(page, host, { ...state, responses } as never, "light");
  return [...new Set((await findingsOf(page, name, "1280x800 light")).map((one) => one.rule))].sort();
}

describe("the words pass on wave 3a's strings (W3A-08)", () => {
  it("names nothing on the screens as they are", async () => {
    expect((await rulesFound("access-linux", project({ access: { ...QUIET, os: LINUX_OS } }))).filter((one) => one.startsWith("words:"))).toEqual([]);
    expect((await rulesFound("session-not-ready", project({ surface: { ...SURFACE_EMPTY, targets: TARGETS } }))).filter((one) => one.startsWith("words:"))).toEqual([]);
  }, 120_000);

  it("names XTEST put into a permission row's sentence", async () => {
    const os = linuxRowSaying("moving the pointer and typing on this display", "moving the pointer through XTEST");
    expect(await rulesFound("access-linux", project({ access: { ...QUIET, os } }))).toContain("words:x11-term");
  }, 120_000);

  it("names the X Resource extension put into a permission row's sentence", async () => {
    const os = linuxRowSaying("telling which app owns a window", "telling which app owns a window through the X Resource extension");
    expect(await rulesFound("access-linux", project({ access: { ...QUIET, os } }))).toContain("words:x11-term");
  }, 120_000);

  it("names an adapter's own name put into a permission row's sentence", async () => {
    // The display's line on Session is drawn from fixed words (notReadyWords), so a broker's reason cannot reach it; the rows are drawn as the broker words them.
    const os = linuxRowSaying("running the small program that points, types and takes screenshots", "running adapter-display's helper");
    expect(await rulesFound("access-linux", project({ access: { ...QUIET, os } }))).toContain("words:package-name");
  }, 120_000);
});
