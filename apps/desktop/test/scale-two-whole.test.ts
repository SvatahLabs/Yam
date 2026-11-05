/**
 * At GNOME's 1214x550 at scale 2 (607x275 CSS px), what a person reads is whole
 * where it comes to rest (W5-1067, W5-1090).
 *
 * The main window sets no minimum size (apps/desktop/src/main/index.ts), so
 * 607x275 is a size the app takes. g8 (s2a st-chord, s2a ly-7, s4a td-4): the
 * red "did not load" panel was cut mid-sentence, the side menu cut "Settings",
 * and the request card's "It would" sat alone on its line above what it would
 * do. Measured in the real renderer, in headless Chromium: each box that
 * scrolls, scrolled to its end, leaves its last words whole above the foot;
 * and "It would" shares its line with its first clause.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "@playwright/test";
import { bridgeScript, buildRenderer, settle, startHost, type SeeHost } from "./see/host.js";
import { open } from "./see/run.js";
import { SEE_NOW, SEE_STATES, type SeeSize, type SeeState } from "./see/states.js";

const SIZE: SeeSize = { name: "gnome-1214x550-at-200", width: 607, height: 275, scale: 2 };
const LINUX = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36";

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

async function windowFor(state: SeeState): Promise<{ page: Page; close: () => Promise<void> }> {
  const context = await browser.newContext({ viewport: { width: SIZE.width, height: SIZE.height }, deviceScaleFactor: SIZE.scale ?? 1, reducedMotion: "reduce", userAgent: LINUX });
  await context.addInitScript(bridgeScript());
  const page = await context.newPage();
  await page.clock.setFixedTime(new Date(SEE_NOW));
  await open(page, host, state, "light");
  await settle(page);
  return { page, close: () => context.close() };
}
const state = (name: string): SeeState => SEE_STATES.find((one) => one.name === name)!;

/**
 * Whether `selector` is whole in sight above the foot, a fault or undefined:
 * with every box that scrolls at its end ("end"), or scrolled to it as a
 * person's wheel would bring it up from below ("to").
 */
async function wholeAt(page: Page, selector: string, how: "end" | "to"): Promise<string | undefined> {
  return page.evaluate(({ selector, how }) => {
    const el = document.querySelector<HTMLElement>(selector);
    if (el === null) return `${selector} is not drawn`;
    if (how === "to") el.scrollIntoView({ block: "end" });
    else {
      for (const box of [document.scrollingElement, ...Array.from(document.querySelectorAll<HTMLElement>("*"))]) {
        if (box !== null && box.scrollHeight > box.clientHeight + 1) box.scrollTop = box.scrollHeight;
      }
    }
    const r = el.getBoundingClientRect();
    let top = 0;
    let bottom = innerHeight;
    for (let at = el.parentElement; at !== null; at = at.parentElement) {
      if (!/(auto|scroll|hidden|clip)/.test(`${getComputedStyle(at).overflowX} ${getComputedStyle(at).overflowY}`)) continue;
      const box = at.getBoundingClientRect();
      top = Math.max(top, box.top);
      bottom = Math.min(bottom, box.bottom);
    }
    const foot = document.querySelector<HTMLElement>(".sv-statusbar");
    if (foot !== null && getComputedStyle(foot).position !== "static") bottom = Math.min(bottom, foot.getBoundingClientRect().top);
    if (r.top < top - 0.5 || r.bottom > bottom + 0.5) return `"${(el.textContent ?? "").trim().slice(0, 60)}" is at y ${Math.round(r.top)}..${Math.round(r.bottom)}, what shows is ${Math.round(top)}..${Math.round(bottom)}, ${how === "end" ? "scrolled to its end" : "scrolled to it"}`;
    return undefined;
  }, { selector, how });
}

describe("at 1214x550 at scale 2, what a person reads is whole where it rests (W5-1067, W5-1090)", () => {
  it("the red did-not-load panel is whole when scrolled to, and the side menu's Settings with the menu at its end", async () => {
    const faults: string[] = [];
    const { page, close } = await windowFor(state("access-unreachable"));
    try {
      const panel = await page.evaluate(() => {
        // The deepest box that holds the panel's sentence, whole.
        const all = Array.from(document.querySelectorAll<HTMLElement>("main *")).filter((el) => (el.textContent ?? "").includes("Yam could not check who may use your computer, so this view"));
        const one = all[all.length - 1];
        if (one === undefined) return undefined;
        one.setAttribute("data-probe", "panel");
        return (one.textContent ?? "").trim().slice(0, 40);
      });
      expect(panel, "the red panel is drawn").toBeDefined();
      const p = await wholeAt(page, '[data-probe="panel"]', "to");
      if (p !== undefined) faults.push(`the red panel: ${p}`);
      const s = await wholeAt(page, "#rail-settings, .sv-rail [id*=settings]", "end");
      if (s !== undefined) faults.push(`Settings: ${s}`);
    } finally {
      await close();
    }
    expect(faults).toEqual([]);
  }, 120_000);

  it("\"It would\" shares its line with its first clause, on Session's card and Access's", async () => {
    const faults: string[] = [];
    for (const name of ["session-batch-linux", "access-batch-linux"]) {
      const { page, close } = await windowFor(state(name));
      try {
        const lines = await page.evaluate(() =>
          Array.from(document.querySelectorAll<HTMLElement>('[id$="-would"].sv-request-wants')).map((wants) => {
            const label = wants.querySelector<HTMLElement>(":scope > .sv-request-src")!.getBoundingClientRect();
            // The first clause's first line as drawn: its words' first box, not the list item's.
            const range = document.createRange();
            range.selectNodeContents(wants.querySelector<HTMLElement>(":scope > .sv-asks > li")!);
            const first = Array.from(range.getClientRects()).find((one) => one.width > 0)!;
            return { id: wants.id, label: [label.top, label.bottom, label.right], first: [first.top, first.bottom, first.left] };
          }),
        );
        expect(lines.length, `${name}: an It would is drawn`).toBeGreaterThan(0);
        for (const one of lines) {
          const beside = one.label[0]! < one.first[1]! && one.first[0]! < one.label[1]! && one.label[2]! <= one.first[2]! + 0.5;
          if (!beside) faults.push(`${name} #${one.id}: "It would" at y ${Math.round(one.label[0]!)}..${Math.round(one.label[1]!)}, its first clause at y ${Math.round(one.first[0]!)}..${Math.round(one.first[1]!)}`);
        }
      } finally {
        await close();
      }
    }
    expect(faults).toEqual([]);
  }, 120_000);
});
