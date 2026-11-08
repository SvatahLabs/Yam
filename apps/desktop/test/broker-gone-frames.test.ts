/**
 * W5-1023 and W5-1025, drawn: with Yam's service — the broker — killed while
 * `yam serve` and its stream stay up, the window said "2 agents connected",
 * "connected" on each agent, "Yam is running" in the foot, and with no agent
 * ever connected "No agents" (R/p2e/out/yam-w5m-p2e-run7-c2b/out/shots
 * p2e-scr-gone-app-*). Each frame here, in headless Chromium at 1100x732 and
 * at 607x275 CSS (GNOME's 1214x550 at scale 2), with two agents before the
 * kill and with none, says the service is not running, and nothing it draws
 * says an agent is connected, that Yam is running, or "No agents".
 * With YAM_SEE_SHOTS set, each frame is written there.
 */
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser } from "@playwright/test";
import { Answered, bridgeScript, buildRenderer, settle, startHost, type SeeHost } from "./see/host.js";
import { open } from "./see/run.js";
import { QUIET, SEE_NOW, goTo, project, type SeeSize } from "./see/states.js";

const SIZES: readonly SeeSize[] = [
  { name: "1100x732", width: 1100, height: 732 },
  { name: "607x275-at-scale-2", width: 607, height: 275, scale: 2 },
];

const TWO = {
  agents: [
    { id: "p_one", label: "claude-code", connected: true, transport: "stdio", verified: false, paired: false, holder: "claude-code", since: "2026-09-09T18:40:00.000Z" },
    { id: "p_two", label: "claude-code", connected: true, transport: "stdio", verified: false, paired: false, holder: "claude-code", since: "2026-09-09T18:41:00.000Z" },
  ],
};
const BEFORE = { "had-two": { ...QUIET, agents: TWO }, "never-had-one": QUIET } as const;
const down = (): Answered => new Answered(502, { error: "The surface broker did not start within 10 s." });

let renderer: ReturnType<typeof buildRenderer>;
let browser: Browser;
let host: SeeHost;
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

describe("with Yam's service gone and yam serve still up, each frame says so (W5-1023, W5-1025)", () => {
  for (const [what, access] of Object.entries(BEFORE)) {
    it(`${what}: the service is not running, and nothing says connected, Yam is running or No agents`, async () => {
      const faults: string[] = [];
      for (const size of SIZES) {
        const name = `broker-gone-${what}-${size.name}`;
        const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: size.scale ?? 1, reducedMotion: "reduce" });
        await context.addInitScript(bridgeScript());
        const page = await context.newPage();
        try {
          await page.clock.setFixedTime(new Date(SEE_NOW));
          await open(page, host, { name, kind: "one", screen: "access", responses: project({ access }), reach: async (one) => goTo(one, "access") }, "light");
          if (what === "had-two") await page.locator("#access-chip", { hasText: "2 agents connected" }).waitFor({ timeout: 20_000 });
          // The broker killed: each of Access's reads fails; `yam serve`'s stream stays open and says an agent left.
          host.set(name, project({ access: { status: down(), agents: down(), os: down() } }));
          host.emit(name, { kind: "agent.left", agent: "p_two" });
          await page.locator("#service-chip[data-service='gone']").waitFor({ state: "attached", timeout: 20_000 });
          await settle(page);
          const said = (await page.evaluate(() => document.body.innerText)).replace(/\s+/g, " ");
          if (!said.includes("Yam's service is not running")) faults.push(`${size.name}: no "Yam's service is not running" in "${said.slice(0, 160)}"`);
          for (const claim of [/connected/i, /Yam is running/, /No agents/]) {
            const at = claim.exec(said);
            if (at !== null) faults.push(`${size.name}: says "${said.slice(Math.max(0, at.index - 50), at.index + 40)}"`);
          }
          if (process.env["YAM_SEE_SHOTS"]) await page.screenshot({ path: join(process.env["YAM_SEE_SHOTS"], `${name}.png`) });
        } finally {
          await context.close();
        }
      }
      expect(faults).toEqual([]);
    }, 240_000);
  }
});
