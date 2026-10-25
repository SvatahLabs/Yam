/**
 * A request is allowed only once each of its asks has been on screen, in the
 * app as in the cockpit (design §7.1; W2-14, W2U-47; W3A-20).
 *
 * The cockpit holds every allow until each row of a request has been on
 * screen. The app did not: its panel keeps the answers in view and lets what
 * is asked scroll above them (W2U-13), and a request of forty asks — wave 3a's
 * `input.keyboard`, the application that mattered last — showed nine at
 * 1280×800, and *Allow until it disconnects* allowed all forty, the last never
 * on screen. Now the Allow answers wait, and say why, until every ask has
 * been in view; Deny never waits. Run in the real renderer, where the panel
 * scrolls.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "@playwright/test";
import type { FakeService } from "@svatah/yam-screens";
import { bridgeScript, buildRenderer, startHost, type SeeHost } from "./see/host.js";
import { SEE_NOW, project, QUIET } from "./see/states.js";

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

const asking = (id: string, apps: readonly string[]): Record<string, unknown> => ({
  ...QUIET,
  status: {
    ...(QUIET.status as Record<string, unknown>),
    requests: [
      {
        id,
        principal: "p_long",
        asks: apps.map((app) => ({ permission: "input.keyboard", scope: [app] })),
        preview: apps.map((app) => `type in ${app}`),
        risk: "high",
        status: "pending",
        createdAt: "2026-09-09T18:41:30.000Z",
        expiresAt: "2026-09-09T18:51:30.000Z",
      },
    ],
  },
  agents: { agents: [{ id: "p_long", label: "cursor (MCP)", connected: true, transport: "http", verified: false, paired: false, holder: "cursor (MCP)", configuration: "cfg_long" }] },
});
const FORTY = Array.from({ length: 40 }, (_, at) => (at === 39 ? "Terminal" : `App ${String(at + 1)}`));

async function open(name: string, access: Record<string, unknown>): Promise<{ page: Page; fake: FakeService }> {
  const fake = host.set(name, project({ access }));
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
  await context.addInitScript(bridgeScript());
  const page = await context.newPage();
  await page.clock.setFixedTime(new Date(SEE_NOW));
  await page.goto(`${host.origin}/?state=${name}#${new URLSearchParams({ state: name, theme: "light" }).toString()}`);
  await page.locator("#request-panel").waitFor({ timeout: 30_000 });
  // Past the 750 ms guard, which is another rule.
  await page.clock.setFixedTime(new Date(Date.parse(SEE_NOW) + 5_000));
  await page.waitForTimeout(300);
  return { page, fake };
}
const approvals = (fake: FakeService): number => fake.calls.filter((one) => one.method === "postAccessRequestsByIdApprove").length;

describe("a request is allowed only once each ask has been on screen (W3A-20)", () => {
  it("holds Allow, and says why, while asks are below; Deny does not wait; Allow once all were in view", async () => {
    const { page, fake } = await open("read-whole-forty", asking("ar_forty", FORTY));
    const allow = page.locator("#request-panel-allow-disconnect");
    await expect.poll(async () => await allow.isDisabled(), { message: "Allow is live with asks never on screen" }).toBe(true);
    // What is below, each by what it is (W4-64): the asks, then the lines of what it would do.
    expect(await page.locator("#request-panel-unread").innerText()).toMatch(/\d+ more asks? (and \d+ more lines? of what it would do )?below/);
    expect(await page.locator("#request-panel-deny").isEnabled()).toBe(true);
    await allow.click({ force: true });
    await page.waitForTimeout(200);
    expect(approvals(fake), "a click on the held Allow allowed").toBe(0);
    // Read it: scroll what is asked to its end, a step at a time.
    for (let step = 0; step < 60; step += 1) {
      const end = await page.evaluate(() => {
        const body = document.querySelector<HTMLElement>("#request-panel-body")!;
        body.scrollTop += 60;
        return body.scrollTop + body.clientHeight >= body.scrollHeight - 1;
      });
      await page.waitForTimeout(30);
      if (end) break;
    }
    await expect.poll(async () => await allow.isEnabled(), { message: "Allow still held with every ask read" }).toBe(true);
    expect(await page.locator("#request-panel-unread").count()).toBe(0);
    await allow.click();
    await expect.poll(() => approvals(fake)).toBe(1);
    await page.context().close();
  }, 120_000);

  it("holds nothing for a request whose asks are all on screen", async () => {
    const { page } = await open("read-whole-two", asking("ar_two", ["TextEdit", "Terminal"]));
    expect(await page.locator("#request-panel-allow-disconnect").isEnabled()).toBe(true);
    expect(await page.locator("#request-panel-unread").count()).toBe(0);
    await page.context().close();
  }, 120_000);

  it("holds Allow while what is asked has been scrolled only part of the way", async () => {
    const { page } = await open("read-whole-half", asking("ar_half", FORTY));
    await page.evaluate(() => {
      const body = document.querySelector<HTMLElement>("#request-panel-body")!;
      body.scrollTop = Math.floor((body.scrollHeight - body.clientHeight) / 2);
    });
    await page.waitForTimeout(300);
    expect(await page.locator("#request-panel-allow-disconnect").isDisabled(), "half the request counted as all of it").toBe(true);
    await page.context().close();
  }, 120_000);

  it("reads a request that takes another's place from its start", async () => {
    const name = "read-whole-replace";
    const { page } = await open(name, { ...asking("ar_first", FORTY) });
    await page.evaluate(() => {
      const body = document.querySelector<HTMLElement>("#request-panel-body")!;
      body.scrollTop = body.scrollHeight;
    });
    await expect.poll(async () => await page.locator("#request-panel-allow-disconnect").isEnabled()).toBe(true);
    // The first is answered elsewhere, and another as long takes its place in the same panel.
    host.set(name, project({ access: asking("ar_second", FORTY.map((app) => `${app} too`)) }));
    host.emit(name, { kind: "access.decided", request: { id: "ar_first", principal: "p_long", status: "approved" }, by: "You (terminal)" });
    host.emit(name, { kind: "access.requested", request: (asking("ar_second", FORTY.map((app) => `${app} too`)).status as { requests: unknown[] }).requests[0] });
    await expect.poll(async () => await page.locator("#request-panel").innerText()).toContain("App 1 too");
    expect(await page.evaluate(() => document.querySelector<HTMLElement>("#request-panel-body")!.scrollTop), "the next request was drawn scrolled to where the last was left").toBe(0);
    expect(await page.locator("#request-panel-allow-disconnect").isDisabled(), "the next request counted as read").toBe(true);
    await page.context().close();
  }, 120_000);

  /*
   * What a batch would type, wider than the panel (found re-checking W3A-20
   * in wave 3b): the line was one run of text in a box that scrolls sideways,
   * so a word wider than the panel — a token, a path — ran past its edge, its
   * end never on screen, and Allow was live: only how far down a line came
   * was counted. It is drawn as an ask's arguments are, broken inside a word
   * only when the word alone is wider than the line, and carried on indented.
   */
  it("draws a typed word wider than the panel whole inside it, or holds Allow", async () => {
    const wide = { ...asking("ar_wide", ["Terminal"]) };
    const status = wide.status as { requests: Array<Record<string, unknown>> };
    status.requests[0] = { ...status.requests[0], batch: "b_1", preview: ["click in Terminal", `type into Terminal: “${"x".repeat(240)}END”`] };
    const { page } = await open("read-whole-wide", wide);
    const at = await page.evaluate(() => {
      const panel = document.querySelector<HTMLElement>("#request-panel-body") ?? document.querySelector<HTMLElement>("#request-panel")!;
      const walker = document.createTreeWalker(panel, NodeFilter.SHOW_TEXT);
      let node: Text | null = null;
      while (walker.nextNode()) if ((walker.currentNode as Text).data.includes("END")) node = walker.currentNode as Text;
      const range = document.createRange();
      const end = node!.data.indexOf("END");
      range.setStart(node!, end);
      range.setEnd(node!, end + 3);
      return { end: range.getBoundingClientRect().right, edge: Math.min(panel.getBoundingClientRect().right, window.innerWidth) };
    });
    const allow = await page.locator("#request-panel-allow-disconnect").isEnabled();
    expect(at.end <= at.edge + 1 || !allow, `the line's end at ${String(Math.round(at.end))} px, past the panel's edge at ${String(Math.round(at.edge))}, and Allow live`).toBe(true);
    expect(at.end, "the line's end is drawn inside the panel").toBeLessThanOrEqual(at.edge + 1);
    await page.context().close();
  }, 120_000);
});
