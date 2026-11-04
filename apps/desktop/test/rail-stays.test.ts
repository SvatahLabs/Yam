/*
 * The rail stays where a page is scrolled (W5-934). The coordinator's look at
 * c83's frames (final-c83-agents-gone-open-*): at 1280x800 at 200 % and at
 * GNOME's 1214x550 at scale 2, with Access's gone agents opened and scrolled
 * to, the rail's column was empty: what scrolled took the rail with it. The
 * rail's sections stay in sight wherever the page is scrolled to; the pane
 * scrolls. In the real renderer, in headless Chromium, darwin and linux.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "@playwright/test";
import { bridgeScript, buildRenderer, settle, startHost, type SeeHost } from "./see/host.js";
import { open } from "./see/run.js";
import { SEE_NOW, SEE_STATES, type SeeSize, type SeeState } from "./see/states.js";

const AGENT = {
  darwin: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Yam/0.2.0 Chrome/138 Electron/37 Safari/537.36",
  linux: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36",
} as const;
const SIZES: readonly SeeSize[] = [
  { name: "1100x732", width: 1100, height: 732 },
  { name: "1280x800-at-200", width: 640, height: 400, scale: 2 },
  { name: "gnome-1214x550-at-200", width: 1214, height: 550, scale: 2 },
];
type Raw = Record<string, unknown>;

/** Access with two agents connected and four gone (W5-824), as c83's frames had it. */
function agentsGone(): SeeState {
  const one = SEE_STATES.find((state) => state.name === "access-one-request")!;
  const base = JSON.parse(JSON.stringify(one.responses.access)) as Raw;
  base["status"] = { ...(base["status"] as Raw), requests: [] };
  const row = (id: string, label: string, connected: boolean, since: string): Raw => ({ id, label, connected, transport: "stdio", verified: true, paired: true, holder: label, since, configuration: `cfg_${id}` });
  const rows = [row("p_a", "Claude Code", false, "2026-09-09T17:00:00.000Z"), row("p_b", "Cursor", true, "2026-09-09T18:40:00.000Z"), row("p_c", "Codex", false, "2026-09-09T16:00:00.000Z"), row("p_d", "Claude Code", true, "2026-09-09T18:44:00.000Z"), row("p_e", "Zed", false, "2026-09-09T15:00:00.000Z"), row("p_f", "Goose", false, "2026-09-09T14:00:00.000Z")];
  return { ...one, name: "w5-934-agents-gone", shows: [], responses: { ...one.responses, access: { ...base, agents: { ...((base["agents"] ?? {}) as Raw), agents: rows } } } as SeeState["responses"] };
}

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

/**
 * The rail's column is not empty (drawn under the top bar and at the window's
 * middle), and the section open is whole in sight and drawn there; and what
 * scrolled, to say where it went. A rail taller than the window scrolls in
 * itself, as it does in a tall window.
 */
async function railInSight(page: Page): Promise<string | undefined> {
  return page.evaluate(() => {
    const scrolled = [document.scrollingElement, ...Array.from(document.querySelectorAll<HTMLElement>("*"))].filter((one): one is HTMLElement => one instanceof HTMLElement && one.scrollTop > 0).map((one) => `${one.tagName.toLowerCase()}${one.id === "" ? "" : `#${one.id}`} at ${Math.round(one.scrollTop)}`);
    const rail = document.getElementById("rail");
    if (rail === null) return "no #rail";
    const out: string[] = [];
    const r = rail.getBoundingClientRect();
    const bar = document.querySelector(".sv-topbar")?.getBoundingClientRect().bottom ?? 0;
    for (const y of [bar + 8, innerHeight / 2]) {
      const hit = document.elementFromPoint(Math.max(4, r.left + 12), y);
      if (hit === null || !rail.contains(hit)) out.push(`the rail's column at y ${Math.round(y)} is ${hit === null ? "nothing" : `${hit.tagName.toLowerCase()}${hit.id === "" ? "" : `#${hit.id}`}`} (the rail at y ${Math.round(r.top)}..${Math.round(r.bottom)})`);
    }
    const open = rail.querySelector<HTMLElement>(".sv-rail-active") ?? rail.querySelector<HTMLElement>(".sv-rail-section-active");
    if (open === null) out.push("no section is marked open");
    else {
      const o = open.getBoundingClientRect();
      const hit = document.elementFromPoint(o.left + o.width / 2, o.top + o.height / 2);
      if (o.top < Math.max(0, r.top) - 0.5 || o.bottom > Math.min(innerHeight, r.bottom) + 0.5 || hit === null || !(open.contains(hit) || hit.contains(open))) out.push(`${open.id}, the section open, at y ${Math.round(o.top)}..${Math.round(o.bottom)} of ${innerHeight}`);
    }
    return out.length === 0 ? undefined : `${out.join("; ")}; scrolled: ${scrolled.join(", ") || "nothing"}`;
  });
}

describe("the rail stays in sight where Access is scrolled to its gone agents (W5-934)", () => {
  for (const system of ["darwin", "linux"] as const) {
    it(`on ${system}`, async () => {
      const faults: string[] = [];
      for (const size of SIZES) {
        const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: size.scale ?? 1, reducedMotion: "reduce", userAgent: AGENT[system] });
        try {
          await context.addInitScript(bridgeScript());
          const page = await context.newPage();
          await page.clock.setFixedTime(new Date(SEE_NOW));
          await open(page, host, agentsGone(), "light");
          await settle(page);
          await page.locator("#access-agents-gone-summary").click({ timeout: 5_000 });
          await page.waitForTimeout(300);
          await page.locator("#access-agents-gone-fold").scrollIntoViewIfNeeded({ timeout: 2_000 });
          await page.waitForTimeout(200);
          const fault = await railInSight(page);
          if (fault !== undefined) faults.push(`${size.name}: ${fault}`);
          // And with the wheel, as a person scrolls on past it.
          await page.mouse.move(size.width * 0.6, size.height / 2);
          await page.mouse.wheel(0, 400);
          await page.waitForTimeout(300);
          const wheeled = await railInSight(page);
          if (wheeled !== undefined) faults.push(`${size.name}, wheeled on: ${wheeled}`);
        } finally {
          await context.close();
        }
      }
      expect(faults).toEqual([]);
    }, 240_000);
  }
});
