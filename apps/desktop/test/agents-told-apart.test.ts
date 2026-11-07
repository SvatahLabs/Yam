/**
 * Two connected agents of one name, told apart in the app as the cockpit tells
 * them apart (W5-1181; the cockpit's rule is W5-906's, packages/tui
 * told-apart.ts): by the order they connected in, "claude-code #1" for the one
 * that connected first.
 *
 * g9 saw the app's Agents list at scale 2 on GNOME with two unpaired agents
 * that both called themselves "claude-code": two identical rows, each with its
 * own Stop, while the cockpit beside it said "#1" and "#2". A person could not
 * tell which Stop stopped which, nor which of the two the request was from.
 *
 * A renderer frame in headless Chromium: the Agents rows, their Stop buttons
 * and the request's inspector, as drawn.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser } from "@playwright/test";
import { bridgeScript, buildRenderer, settle, startHost, type SeeHost } from "./see/host.js";
import { open } from "./see/run.js";
import { SEE_NOW, SEE_STATES } from "./see/states.js";

type Raw = Record<string, unknown>;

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

/** Two that call themselves "claude-code", nobody paired either; the one that connected second is listed first, as the broker may list them. */
const TWINS: Raw[] = [
  { id: "p_second", label: "claude-code (MCP)", connected: true, transport: "http", verified: false, paired: false, holder: "claude-code (MCP)", since: "2026-09-09T18:25:00.000Z", configuration: "cfg_second" },
  { id: "p_first", label: "claude-code (MCP)", connected: true, transport: "http", verified: false, paired: false, holder: "claude-code (MCP)", since: "2026-09-09T18:20:00.000Z", configuration: "cfg_first" },
];

function twinsState(name: string) {
  const base = SEE_STATES.find((one) => one.name === "access-one-request")!;
  const access = base.responses.access as { status: Raw; agents: Raw; os: Raw };
  const asked = ((access.status["requests"] as Raw[] | undefined) ?? [])[0]!;
  return {
    ...base,
    name,
    responses: {
      ...base.responses,
      access: { ...access, status: { ...access.status, requests: [{ ...asked, principal: "p_second" }] }, agents: { agents: TWINS } },
    },
  };
}

describe("two connected agents of one name are told apart in the app (W5-1181)", () => {
  for (const size of [
    { name: "1100x732", width: 1100, height: 732, scale: 1 },
    // GNOME's 1214x550 at scale 2, as g9 saw it: 607x275 CSS px.
    { name: "gnome-1214x550-at-200", width: 607, height: 275, scale: 2 },
  ]) {
    it(`at ${size.name}: the Agents rows, their Stops and the request say #1 and #2 by the order they connected in`, async () => {
      const state = twinsState(`agents-told-apart-${size.name}`);
      host.set(state.name, state.responses);
      const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: size.scale, reducedMotion: "reduce" });
      await context.addInitScript(bridgeScript());
      const page = await context.newPage();
      try {
        await page.clock.setFixedTime(new Date(SEE_NOW));
        await open(page, host, state, "light");
        await page.locator("#access-agents tbody tr").first().waitFor({ timeout: 20_000 });
        await settle(page);
        const drawn = await page.evaluate(() => ({
          rows: [...document.querySelectorAll<HTMLElement>("#access-agents tbody tr")].map((row) => row.querySelector(".sv-who-name")?.textContent?.trim() ?? ""),
          stops: [...document.querySelectorAll<HTMLElement>('#access-agents [id^="access-stop-agent"]')].map((one) => `${one.id}: ${one.getAttribute("title") ?? one.textContent?.trim() ?? ""}`),
          inspector: document.querySelector("#inspector")?.textContent ?? "",
        }));
        // In the list's places, by number: the broker listed #2 first (W5-947).
        expect(drawn.rows).toEqual(["claude-code #1", "claude-code #2"]);
        expect(drawn.stops).toHaveLength(2);
        expect(drawn.stops[0]).toMatch(/p-first: Stop claude-code #1$/);
        expect(drawn.stops[1]).toMatch(/p-second: Stop claude-code #2$/);
        // The request is from the one that connected second.
        expect(drawn.inspector).toContain("claude-code #2");
        expect(drawn.inspector).not.toContain("claude-code #1");
      } finally {
        await context.close();
      }
    }, 240_000);
  }
});
