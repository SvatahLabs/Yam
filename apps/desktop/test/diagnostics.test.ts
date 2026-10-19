/**
 * What the project's check said is drawn as a person reads it (EX-04; the wave
 * 2U verification, W2U-81).
 *
 * The check words a problem in a file as a document would: "api/orders.yaml at
 * `headers`: Expected object, received array", with the key marked, and a
 * problem with the whole file at line 0. Flows drew the marks and a "0" in its
 * line column; Settings drew "api/orders.yaml · line 0 · api/orders.yaml at
 * `headers`: …", the file twice and a line no file has. The packaged pass found
 * the marks once Save had written such a file (W2U-80); nothing had looked at
 * "line 0". These read both screens as drawn, in the built renderer.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "@playwright/test";
import { bridgeScript, buildRenderer, startHost, type SeeHost } from "./see/host.js";
import { open } from "./see/run.js";
import { SEE_NOW, SEE_STATES } from "./see/states.js";

interface Drawn {
  /** Each diagnostic as drawn: its text, its line cell, and what it draws as code. */
  readonly rows: ReadonlyArray<{ readonly text: string; readonly line: string; readonly code: readonly string[] }>;
  /** The counts above the list. */
  readonly counts: readonly string[];
}

let renderer: ReturnType<typeof buildRenderer>;
let host: SeeHost;
let browser: Browser;
const drawn = new Map<string, Drawn>();

async function read(page: Page, rows: string): Promise<Drawn> {
  return await page.evaluate((selector) => {
    const words = (text: string | null | undefined): string => (text ?? "").replace(/\s+/g, " ").trim();
    return {
      counts: [...document.querySelectorAll<HTMLElement>("#flows-lint")].flatMap((list) =>
        [...(list.previousElementSibling?.querySelectorAll<HTMLElement>(".sv-pill") ?? [])].map((one) => words(one.textContent)),
      ),
      rows: [...document.querySelectorAll<HTMLElement>(selector)].map((row) => ({
        text: words(row.innerText),
        line: words(row.querySelector(".sv-lint-line")?.textContent),
        code: [...row.querySelectorAll("code")].map((one) => words(one.textContent)),
      })),
    };
  }, rows);
}

beforeAll(async () => {
  renderer = buildRenderer();
  host = await startHost(renderer.dir);
  browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: "light", deviceScaleFactor: 1, reducedMotion: "reduce" });
  await context.addInitScript(bridgeScript());
  const page = await context.newPage();
  await page.clock.setFixedTime(new Date(SEE_NOW));
  for (const [name, rows] of [["flows-broken-request", "#flows-lint li"], ["settings-broken-request", "#inspector-diagnostics .sv-card"]] as const) {
    const state = SEE_STATES.find((one) => one.name === name);
    if (state === undefined) throw new Error(`no see state ${name}`);
    await open(page, host, state, "light");
    drawn.set(name, await read(page, rows));
  }
  await context.close();
}, 300_000);

afterAll(async () => {
  await browser?.close();
  await host?.close();
  renderer?.remove();
});

describe("a problem the project's check found, as drawn (W2U-81)", () => {
  it("Flows draws the key as code, without its marks, and no line for a problem with the whole file", () => {
    const rows = drawn.get("flows-broken-request")!.rows;
    const broken = rows.find((row) => row.text.includes("api/orders.yaml"));
    expect(broken, "Flows lists the request file's problem").toBeDefined();
    expect(broken!.text).not.toContain("`");
    expect(broken!.code).toContain("headers");
    expect(rows.map((row) => row.line)).not.toContain("0");
  });

  it("Settings says the file once, with no line 0, and the key as code", () => {
    const rows = drawn.get("settings-broken-request")!.rows;
    const broken = rows.find((row) => row.text.includes("api/orders.yaml"));
    expect(broken, "Settings lists the request file's problem").toBeDefined();
    expect(broken!.text).not.toContain("`");
    expect(broken!.text.split("api/orders.yaml").length - 1).toBe(1);
    expect(broken!.code).toContain("headers");
    for (const row of rows) expect(row.text).not.toMatch(/\bline 0\b/);
  });
});

describe("the counts above Flows' lint (W2U-86)", () => {
  it("say one error as one error", () => {
    // flows-broken-request has one error and the fixture's three warnings.
    expect(drawn.get("flows-broken-request")!.counts).toEqual(["1 error", "3 warnings"]);
  });
});
