/**
 * An ask's command, wrapped only between its arguments (design §7.1; W2U-15).
 *
 * A person judging a command must see where each argument begins and ends.
 * The Access table drew "--from ./data/2026-↵09-01/…" and "--dry-↵run=false"
 * — read line by line, "--dry-" is a dry run and "run=false" is "won't run",
 * and the command writes to the production database — because the scope was
 * allowed to break anywhere (`overflow-wrap: anywhere`) and the table shrank
 * its column until it did (the verification's sheet review A, N2).
 *
 * The real renderer over the fixture service (`test/see/`), at the sizes the
 * passes use, on the three places an ask is read before it is answered: the
 * panel over Session, the Access table, and Access's inspector. Every scope's
 * characters are measured where they were drawn; a line that ends inside an
 * argument is a finding unless that argument alone is wider than its line,
 * and then the line that carries it on must not start where a new argument
 * would — it is indented, so it reads as the same one.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "@playwright/test";
import { bridgeScript, buildRenderer, startHost, type SeeHost } from "./see/host.js";
import { SEE_NOW, SEE_SIZES, goTo, project, QUIET } from "./see/states.js";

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

/** The command the review found split, a path wider than any line, and an address: one request, first, so the panel and the inspector draw it. */
const MIGRATE =
  "node scripts/migrate.mjs --from ./data/2026-09-01/export-of-every-customer-record-including-the-ones-marked-archived.csv --to postgres://localhost:5432/production --dry-run=false -v";
const ACCESS = {
  ...QUIET,
  status: {
    ...(QUIET.status as Record<string, unknown>),
    requests: [
      {
        id: "ar_8a02",
        principal: "p_long",
        asks: [
          { permission: "program.start", scope: [MIGRATE] },
          { permission: "web.open", scope: ["https://reports.example.com/upload/2026-09-01/every-customer-record-including-the-archived-ones"] },
        ],
        preview: [`start ${MIGRATE}`, "open https://reports.example.com/upload/2026-09-01/every-customer-record-including-the-archived-ones"],
        risk: "high",
        status: "pending",
        createdAt: "2026-09-09T18:41:30.000Z",
        expiresAt: "2026-09-09T18:51:30.000Z",
      },
    ],
  },
  agents: { agents: [{ id: "p_long", label: "Claude Code (MCP)", connected: true, transport: "http", verified: true, paired: false, holder: "Claude Code (MCP)", configuration: "cfg_long" }] },
};

interface Split {
  readonly where: string;
  readonly argument: string;
  readonly why: string;
}

/**
 * Every line that ends inside an argument, in every scope on the page, and
 * why it is wrong: the argument fits its line whole, or it does not and its
 * next line starts where a new argument would.
 */
async function splits(page: Page, where: string): Promise<{ scopes: number; found: Split[] }> {
  return await page.evaluate((where) => {
    const found: Array<{ where: string; argument: string; why: string }> = [];
    const scopes = [...document.querySelectorAll<HTMLElement>(".sv-ask-scope")].filter((one) => one.getClientRects().length > 0);
    const probe = document.createElement("span");
    probe.style.cssText = "position:absolute;visibility:hidden;white-space:pre;left:-10000px;top:0";
    document.body.append(probe);
    for (const scope of scopes) {
      const chars: Array<{ ch: string; top: number; left: number; height: number }> = [];
      const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode() as Text | null; node !== null; node = walker.nextNode() as Text | null) {
        for (let at = 0; at < node.data.length; at += 1) {
          const range = document.createRange();
          range.setStart(node, at);
          range.setEnd(node, at + 1);
          const boxes = range.getClientRects();
          const box = boxes[boxes.length - 1] ?? range.getBoundingClientRect();
          chars.push({ ch: node.data[at]!, top: box.top, left: box.left, height: box.height });
        }
      }
      /*
       * Where a line of the scope starts — its box's inner edge — and how wide
       * a line in it can be: its block's content, less the scope's own padding.
       * A new argument starts a line there; one carried on must not.
       */
      const style = getComputedStyle(scope);
      const px = (value: string): number => Number.parseFloat(value) || 0;
      const lineLeft = scope.getBoundingClientRect().left + px(style.borderLeftWidth) + px(style.paddingLeft);
      const block = scope.closest("li, td, p") ?? scope.parentElement!;
      const blockStyle = getComputedStyle(block);
      const room =
        block.clientWidth - px(blockStyle.paddingLeft) - px(blockStyle.paddingRight) - px(style.paddingLeft) - px(style.paddingRight) - px(style.borderLeftWidth) - px(style.borderRightWidth);
      probe.style.font = style.font;
      probe.style.letterSpacing = style.letterSpacing;
      for (let at = 0; at + 1 < chars.length; at += 1) {
        const here = chars[at]!;
        const next = chars[at + 1]!;
        if (/\s/.test(here.ch) || /\s/.test(next.ch)) continue;
        if (!(next.top > here.top + here.height / 2)) continue;
        // A line ends inside an argument: which one, and is it wider than its line on its own?
        let from = at;
        while (from > 0 && !/\s/.test(chars[from - 1]!.ch)) from -= 1;
        let to = at + 1;
        while (to < chars.length && !/\s/.test(chars[to]!.ch)) to += 1;
        const argument = chars
          .slice(from, to)
          .map((one) => one.ch)
          .join("");
        probe.textContent = argument;
        const whole = probe.getBoundingClientRect().width;
        if (whole + 1 < room) found.push({ where, argument, why: `split although it fits its line whole (${Math.round(whole)} of ${Math.round(room)} px)` });
        else if (next.left < lineLeft + 4) found.push({ where, argument, why: "carried on at the start of a line, where a new argument would start" });
      }
    }
    /*
     * And an argument on one line is drawn as wide as it is, no wider: a break
     * offered inside its first characters made one a character wider than its
     * text, a gap that reads as two spaces between arguments.
     */
    for (const argument of document.querySelectorAll<HTMLElement>(".sv-ask-arg")) {
      if (argument.getClientRects().length === 0) continue;
      const range = document.createRange();
      range.selectNodeContents(argument);
      const lines = [...range.getClientRects()].filter((rect) => rect.width > 0.5);
      if (lines.length === 0 || lines.some((rect) => Math.abs(rect.top - lines[0]!.top) > rect.height / 2)) continue;
      const drawn = argument.getBoundingClientRect().width;
      const text = range.getBoundingClientRect().width;
      if (drawn > text + 1) found.push({ where, argument: argument.textContent ?? "", why: `drawn ${Math.round(drawn - text)} px wider than it is` });
    }
    probe.remove();
    return { scopes: scopes.length, found };
  }, where);
}

async function open(size: { width: number; height: number }): Promise<Page> {
  host.set("ask-arguments", project({ access: ACCESS }));
  const context = await browser.newContext({ viewport: size, reducedMotion: "reduce" });
  await context.addInitScript(bridgeScript());
  const page = await context.newPage();
  await page.clock.setFixedTime(new Date(SEE_NOW));
  const hash = new URLSearchParams({ state: "ask-arguments", theme: "light" });
  await page.goto(`${host.origin}/?state=ask-arguments#${hash.toString()}`);
  await page.locator("#rail-flows").waitFor({ timeout: 30_000 });
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  return page;
}

describe("an ask's command wraps only between its arguments (W2U-15)", () => {
  for (const size of SEE_SIZES) {
    it(`in the panel, the Access table and its inspector, at ${size.width}×${size.height}`, async () => {
      const page = await open(size);
      await page.locator("#request-panel").waitFor({ timeout: 30_000 });
      await page.waitForTimeout(400);
      const panel = await splits(page, "the panel over Session");
      await goTo(page, "access");
      await page.locator("#access-requests").waitFor({ timeout: 30_000 });
      await page.locator("#inspector-request").waitFor({ timeout: 30_000 });
      await page.waitForTimeout(400);
      const access = await splits(page, "Access, its table and its inspector");
      expect(panel.scopes, "the panel drew no scope").toBeGreaterThan(0);
      expect(access.scopes, "Access drew too few scopes").toBeGreaterThanOrEqual(4);
      expect([...panel.found, ...access.found]).toEqual([]);
      await page.context().close();
    }, 120_000);
  }
});
