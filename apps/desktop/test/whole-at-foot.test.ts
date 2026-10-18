/**
 * What scrolls in a request's panel ends on a whole line (W3B-108).
 *
 * W3B-98 made what the small window's request asks end between two lines,
 * the box shorter by the part of a line its foot would cut. The main
 * window's panel was left as it was: W3B-50's states drew "move and click
 * your pointer in gedit" cut through the middle at 1280×800 at 200 %, and
 * the foot of "type into TextEdit: …" at 1100×732. And in the small window,
 * what was just allowed — a row each, with Take it back — was cut at the
 * window's foot, its last button half in sight.
 *
 * Every state the pass draws in the main window with a request waiting, at
 * each of its sizes; and every small-window state with what was just
 * allowed, at both of its sizes: no line of text, and no row of the list,
 * more than 2 px under the foot of the box it scrolls in.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "@playwright/test";
import { bridgeScript, buildRenderer, startHost, type SeeHost } from "./see/host.js";
import { open } from "./see/run.js";
import { SEE_NOW, SEE_STATES, sizesOf, type SeeState } from "./see/states.js";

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

/** What is cut by the foot of the box `selector` names: each line of text, and each element `rows` names, more than 2 px on both sides of it. */
const cutAtFoot = async (page: Page, selector: string, rows?: string): Promise<string[]> =>
  page.evaluate(
    ([one, units]) => {
      const box = document.querySelector<HTMLElement>(one);
      if (box === null) return [];
      const foot = box.getBoundingClientRect().top + box.clientTop + box.clientHeight;
      const cut: string[] = [];
      const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
        if ((node.textContent ?? "").trim() === "" || node.parentElement?.closest(".sv-visually-hidden") !== null) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        for (const rect of range.getClientRects()) if (rect.height > 0 && rect.top < foot - 2 && rect.bottom > foot + 2) cut.push(`"${(node.textContent ?? "").trim().slice(0, 40)}" ${String(Math.round(foot - rect.top))} of ${String(Math.round(rect.height))} px in sight`);
      }
      if (units !== undefined) {
        for (const row of box.querySelectorAll<HTMLElement>(units)) {
          const rect = row.getBoundingClientRect();
          if (rect.height > 0 && rect.top < foot - 2 && rect.bottom > foot + 2) cut.push(`a row, "${(row.textContent ?? "").trim().slice(0, 40)}", ${String(Math.round(foot - rect.top))} of ${String(Math.round(rect.height))} px in sight`);
        }
      }
      return cut;
    },
    [selector, rows] as const,
  );

async function each(states: readonly SeeState[], check: (page: Page, state: SeeState, at: string) => Promise<string[]>): Promise<{ found: string[]; drawn: number }> {
  const found: string[] = [];
  let drawn = 0;
  for (const state of states) {
    for (const size of sizesOf(state)) {
      const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: size.scale ?? 1, reducedMotion: "reduce" });
      await context.addInitScript(bridgeScript());
      const page = await context.newPage();
      await page.clock.setFixedTime(new Date(SEE_NOW));
      await open(page, host, state, "light");
      const at = `${state.name} ${size.name}`;
      const more = await check(page, state, at);
      if (more.length >= 0) drawn += 1;
      found.push(...more);
      await context.close();
    }
  }
  return { found, drawn };
}

const pending = (state: SeeState): boolean => {
  const status = state.responses.access?.status as { requests?: Array<{ status?: string }> } | undefined;
  return state.unanswered === undefined && (status?.requests ?? []).some((one) => one.status === undefined || one.status === "pending");
};

describe("what scrolls in a request's panel ends on a whole line (W3B-108)", () => {
  it("in the main window, at every size the pass draws it", async () => {
    const states = SEE_STATES.filter((one) => one.small !== true && one.screen === "session" && pending(one));
    const { found, drawn } = await each(states, async (page, _state, at) => {
      if ((await page.locator("#request-panel-body").count()) === 0) return [];
      return (await cutAtFoot(page, "#request-panel-body")).map((one) => `${at}: what is asked: ${one}`);
    });
    expect(drawn, "no main-window state drew a request").toBeGreaterThan(5);
    expect(found, "a person would read these as cut").toEqual([]);
  }, 600_000);

  it("in the small window, what was just allowed", async () => {
    const states = SEE_STATES.filter((one) => one.small === true && one.unanswered === undefined);
    let receipts = 0;
    const { found } = await each(states, async (page, _state, at) => {
      if ((await page.locator("#request-receipt").count()) === 0) return [];
      receipts += 1;
      return (await cutAtFoot(page, "#request-receipt", ".sv-request-top")).map((one) => `${at}: what was just allowed: ${one}`);
    });
    expect(receipts, "no small-window state drew what was just allowed").toBeGreaterThan(1);
    expect(found, "a person would read these as cut").toEqual([]);
  }, 600_000);
});
