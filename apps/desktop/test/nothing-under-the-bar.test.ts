/**
 * Nothing is drawn under the top bar (W5-981).
 *
 * c89 measured it (R/c89/evidence/frames/c89-record.txt): with Access
 * scrolled to its gone agents, under a top bar ending at y 52.0, "Stop
 * Claude Code" sat at 35.3..67.3 at 1214x550 at 200 % and "Stop Cursor" at
 * 37.3..69.3 at 1100x732; at 1280x800 at 200 % the rail's "Bindings" at
 * 29.0..62.0. A button is drawn under the bar where what of it its scroll
 * views leave shown reaches above the bar's foot.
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

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- a fixture's JSON, reshaped as c89's rig did
type Raw = Record<string, any>;
/** Access with two agents connected and four gone (c89's rig, W5-824). */
function agentsGone(): SeeState {
  const one = SEE_STATES.find((state) => state.name === "access-one-request")!;
  const base = JSON.parse(JSON.stringify(one.responses.access)) as Raw;
  base["status"] = { ...base["status"], requests: [] };
  const row = (id: string, label: string, connected: boolean, since: string): Raw => ({ id, label, connected, transport: "stdio", verified: true, paired: true, holder: label, since, configuration: `cfg_${id}` });
  const rows = [row("p_a", "Claude Code", false, "2026-09-09T17:00:00.000Z"), row("p_b", "Cursor", true, "2026-09-09T18:40:00.000Z"), row("p_c", "Codex", false, "2026-09-09T16:00:00.000Z"), row("p_d", "Claude Code", true, "2026-09-09T18:44:00.000Z"), row("p_e", "Zed", false, "2026-09-09T15:00:00.000Z"), row("p_f", "Goose", false, "2026-09-09T14:00:00.000Z")];
  const access = { ...base, agents: { ...(base["agents"] ?? {}), agents: rows } };
  return { ...one, name: "c92-agents-gone", shows: [], responses: { ...one.responses, access } as SeeState["responses"] };
}

/**
 * Every button whose shown part (in the window and its scroll views) reaches
 * above the top bar's foot, cut by the bar, where the bar's fade does not
 * cover the cut: the fade's first third is the bar's own colour, so no edge or
 * part of a word is drawn against the bar (as the foot's, W5-761).
 */
const underTheBar = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const header = document.querySelector("header");
    const bar = header?.getBoundingClientRect().bottom ?? 0;
    const fade = header === null ? undefined : getComputedStyle(header, "::after");
    const faded = fade !== undefined && fade.content !== "none" && Number(fade.opacity) > 0.99 && parseFloat(fade.height) >= 16;
    return [...document.querySelectorAll("button")]
      .filter((one) => !one.closest("header") && !one.hidden)
      .flatMap((one) => {
        const r = one.getBoundingClientRect();
        if (r.height === 0 || r.width === 0) return [];
        let top = Math.max(r.top, 0);
        let bottom = Math.min(r.bottom, innerHeight);
        for (let up = one.parentElement; up !== null; up = up.parentElement) {
          if (getComputedStyle(up).overflowY === "visible") continue;
          const v = up.getBoundingClientRect();
          top = Math.max(top, v.top);
          bottom = Math.min(bottom, v.bottom);
        }
        const cut = bottom - top > 0.5 && top < bar - 0.5 && bottom > bar + 0.5;
        return cut && !faded ? [`"${(one.textContent ?? "").trim()}" shown ${top.toFixed(1)}..${bottom.toFixed(1)}, cut by a bar ending at ${bar.toFixed(1)}, with no fade over the cut`] : [];
      });
  });

/** The bar's fade, drawn only while the page is scrolled: over a page at its top it would fade the screen's title. */
const fadeAtTop = (page: Page): Promise<string> =>
  page.evaluate(() => {
    const header = document.querySelector("header");
    const fade = header === null ? undefined : getComputedStyle(header, "::after");
    return fade === undefined || fade.content === "none" ? "none" : fade.opacity;
  });

async function windowOf(state: SeeState, size: SeeSize, system: keyof typeof AGENT): Promise<{ page: Page; close: () => Promise<void> }> {
  const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: size.scale ?? 1, reducedMotion: "reduce", userAgent: AGENT[system] });
  await context.addInitScript(bridgeScript());
  const page = await context.newPage();
  await page.clock.setFixedTime(new Date(SEE_NOW));
  await open(page, host, system === "linux" ? { ...state, responses: JSON.parse(JSON.stringify(state.responses).replaceAll("TextEdit", "gedit")) as SeeState["responses"] } : state, "light");
  await settle(page);
  return { page, close: () => context.close() };
}

describe("nothing is drawn under the top bar (W5-981)", () => {
  for (const system of ["darwin", "linux"] as const) {
    it(`on ${system}: Access scrolled to its gone agents, and the rail scrolled`, async () => {
      const faults: string[] = [];
      for (const size of SIZES) {
        const { page, close } = await windowOf(agentsGone(), size, system);
        try {
          const atTop = await fadeAtTop(page);
          if (atTop !== "none" && atTop !== "" && Number(atTop) > 0.01) faults.push(`${size.name}: the bar's fade is drawn over a page at its top (opacity ${atTop})`);
          await page.locator("#access-agents-gone-summary").click({ timeout: 5000 });
          await page.waitForTimeout(300);
          await page.locator("#access-agents-gone-fold").scrollIntoViewIfNeeded({ timeout: 2000 });
          await page.waitForTimeout(200);
          for (const one of await underTheBar(page)) faults.push(`${size.name}, Access: ${one}`);
          await page.evaluate(() => {
            const rail = document.querySelector(".sv-rail");
            if (rail !== null) rail.scrollTop = 120;
          });
          await page.waitForTimeout(200);
          for (const one of await underTheBar(page)) faults.push(`${size.name}, the rail scrolled: ${one}`);
        } finally {
          await close();
        }
      }
      expect([...new Set(faults)]).toEqual([]);
    }, 240_000);
  }
});
