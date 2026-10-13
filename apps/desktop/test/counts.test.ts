/**
 * One of a thing is counted as one (W2U-86; the wave 3a verification of it).
 *
 * W2U-86 made Flows' lint say "1 error" where it said "1 errors". Three more
 * counts were drawn the same way, a number and a plural whatever the number,
 * and no fixture state draws one of anything, so no pass read them: Session's
 * tree of a page with one control said "1 controls", Run's audit of one line
 * "1 lines", and Flows' inspector for a binding with one candidate "1
 * candidates" — in the file W2U-86 fixed. Each is drawn here with one, and
 * beside it with several, as the fixtures have them.
 */
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "@playwright/test";
import type { FakeResponses } from "@svatah/yam-screens";
import { bridgeScript, buildRenderer, settle, startHost, type SeeHost } from "./see/host.js";
import { open } from "./see/run.js";
import { SEE_NOW, SURFACE_EMPTY, connect, goTo, ok, project, type SeeState } from "./see/states.js";

type Raw = Record<string, unknown>;
const ROOT = resolve(import.meta.dirname, "..", "..", "..");
const PROJECT = JSON.parse(readFileSync(join(ROOT, "packages/screens/test/fixtures/fixtures-project.json"), "utf8")) as Raw;

const node = (ref: string, role: string, name: string, depth: number): Raw => ({ ref, role, name, depth, states: [] });
/** A page open, its tree as the broker gives it. */
const pageWith = (nodes: Raw[]): FakeResponses =>
  project({
    surface: {
      ...SURFACE_EMPTY,
      sessions: ok({ sessions: [{ sessionId: "s_1a2b3c4d5e6f", adapter: "playwright", kind: "web", status: "ready", mode: "launch", createdAt: "2026-09-09T18:40:00.000Z", lastActivity: "2026-09-09T18:44:00.000Z", label: "http://127.0.0.1:4173/checkout" }] }),
      connect: ok({ sessionId: "s_1a2b3c4d5e6f", adapter: "playwright", kind: "web" }),
      capabilities: ok({ adapter: "playwright", kind: "web", capabilities: {} }),
      snapshot: ok({ snapshotId: "snap_1", generation: 0, truncated: false, nodes }),
    } as FakeResponses["surface"],
  });

/** The run `comp`, its audit cut to `lines` lines. */
const runWith = (lines: number): FakeResponses => {
  const runById = JSON.parse(JSON.stringify(PROJECT["runById"])) as Raw;
  const comp = runById["comp"] as Raw;
  comp["audit"] = (comp["audit"] as unknown[]).slice(0, lines);
  return project({ runById } as Partial<FakeResponses>);
};

/** The binding of guards-and-compensation.flow's line 19, its candidates cut to the first `kept`. */
const bindingWith = (kept: number): FakeResponses => {
  const byId = { ...(PROJECT["bindingById"] as Record<string, string>) };
  const yaml = byId["nav.book-a-slot-link"]!;
  const [head, rest] = [yaml.slice(0, yaml.indexOf("      - ", yaml.indexOf("candidates:"))), yaml.slice(yaml.indexOf("    context:"))];
  const candidates = yaml.slice(head.length, yaml.indexOf("    context:")).split(/(?= {6}- )/).slice(0, kept).join("");
  byId["nav.book-a-slot-link"] = `${head}${candidates}${rest}`;
  return project({ bindingById: byId } as Partial<FakeResponses>);
};

const toRun = async (page: Page): Promise<void> => {
  await goTo(page, "runs");
  await page.locator("#runs-table tbody tr").first().click();
  await settle(page);
  await goTo(page, "run");
};
const toStep = async (page: Page): Promise<void> => {
  await goTo(page, "flows");
  await page.locator("#flows-list").getByText("guards-and-compensation.flow").click();
  await settle(page);
  await page.locator("#flow-line-19").click();
  await settle(page);
};

const STATES: Array<{ state: SeeState; read: string; one: string; several: string }> = [];
const drawn = new Map<string, string>();
for (const [count, suffix] of [[1, "one"], [3, "several"]] as const) {
  STATES.push(
    { state: { name: `count-controls-${suffix}`, kind: "one", screen: "session", responses: pageWith([node("r0", "WebArea", "Checkout", 0), node("r1", "button", "Pay now", 1), node("r2", "link", "Back", 1)].slice(0, count)), reach: connect }, read: "#surfaces-pane-head .sv-chip, .sv-panel-head .sv-chip", one: "1 control", several: "3 controls" },
    { state: { name: `count-lines-${suffix}`, kind: "one", screen: "run", responses: runWith(count), reach: toRun }, read: ".sv-audit-panel .sv-chip", one: "1 line", several: "3 lines" },
    { state: { name: `count-candidates-${suffix}`, kind: "one", screen: "flows", responses: bindingWith(count), reach: toStep }, read: "#inspector-step", one: "1 candidate", several: "3 candidates" },
  );
}

let renderer: ReturnType<typeof buildRenderer>;
let host: SeeHost;
let browser: Browser;

beforeAll(async () => {
  renderer = buildRenderer();
  host = await startHost(renderer.dir);
  browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: "light", reducedMotion: "reduce" });
  await context.addInitScript(bridgeScript());
  const page = await context.newPage();
  await page.clock.setFixedTime(new Date(SEE_NOW));
  for (const one of STATES) {
    await open(page, host, one.state, "light");
    drawn.set(one.state.name, (await page.locator(one.read).allTextContents()).join(" | ").replace(/\s+/g, " "));
  }
  await context.close();
}, 600_000);

afterAll(async () => {
  await browser?.close();
  await host?.close();
  renderer?.remove();
});

describe("a count of one (W2U-86)", () => {
  for (const one of STATES) {
    const several = one.state.name.endsWith("-several");
    it(`${one.state.name}: "${several ? one.several : one.one}"`, () => {
      const text = drawn.get(one.state.name) ?? "";
      expect(text).toContain(several ? one.several : one.one);
      if (!several) expect(text, "a count of one drawn with a plural").not.toContain(one.several.replace(/^3/, "1"));
    });
  }
});
