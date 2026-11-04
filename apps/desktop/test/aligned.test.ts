/**
 * What a window stacks in a column starts at one edge (W3A-89).
 *
 * The window a project did not open in drew its heading and its button at one
 * edge and its paragraph and its alert 20 px further in: the paragraph kept a
 * zero state's padding and the alert the margin an alert has between a
 * screen's toolbar and its sections, in a page that has neither. Session's
 * connect form drew the alert of a connect that failed 20 px in from the
 * fields above it, the same margin. A rule that held every column of the app
 * to one edge named forty places where the indent is the design — a card's
 * inset under a toolbar — so these two are held to it here, at every size
 * the pass draws them at.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser } from "@playwright/test";
import { bridgeScript, buildRenderer, startHost, type SeeHost } from "./see/host.js";
import { open } from "./see/run.js";
import { SEE_NOW, SEE_STATES, sizesOf } from "./see/states.js";

let renderer: ReturnType<typeof buildRenderer>;
let host: SeeHost;
let browser: Browser;
const ragged: string[] = [];

/** For each state, the elements that start at one edge: a selector, and whether it starts at its box or at its first line of text. */
const EDGES: Readonly<Record<string, ReadonlyArray<readonly [string, "box" | "text"]>>> = {
  "welcome-failed": [
    [".sv-welcome .sv-brand", "box"],
    [".sv-welcome-head p", "text"],
    ["#project-open", "box"],
    ["#project-error", "box"],
  ],
  "session-connect-failed": [
    ["#connect-kinds", "box"],
    ["#surfaces-url", "box"],
    ["#connect-failure", "box"],
  ],
};

beforeAll(async () => {
  renderer = buildRenderer();
  host = await startHost(renderer.dir);
  browser = await chromium.launch();
  for (const state of SEE_STATES.filter((one) => EDGES[one.name] !== undefined)) {
    for (const size of sizesOf(state)) {
      const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, colorScheme: "light", deviceScaleFactor: size.scale ?? 1, reducedMotion: "reduce" });
      await context.addInitScript(bridgeScript());
      const page = await context.newPage();
      await page.clock.setFixedTime(new Date(SEE_NOW));
      await open(page, host, state, "light");
      const lefts = await page.evaluate((edges) => {
        return edges.map(([selector, how]) => {
          const element = document.querySelector(selector);
          if (element === null) return { selector, left: undefined };
          // Said by the line pinned at the window's foot instead, with its fix (W5-707): not drawn, by design.
          if (element.getClientRects().length === 0 && selector === "#connect-failure" && document.querySelector('.sv-statusbar[data-now][data-failed="surface.connect"]') !== null) return { selector, left: undefined, foot: true };
          if (how === "box") return { selector, left: element.getBoundingClientRect().left };
          const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
          for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
            if ((node.textContent ?? "").trim() === "") continue;
            const range = document.createRange();
            range.selectNodeContents(node);
            const first = Array.from(range.getClientRects()).find((rect) => rect.width > 0.5);
            if (first !== undefined) return { selector, left: first.left };
          }
          return { selector, left: undefined };
        });
      }, EDGES[state.name]!);
      const known = lefts.filter((one): one is { selector: string; left: number } => one.left !== undefined);
      for (const one of lefts) if (one.left === undefined && !("foot" in one)) ragged.push(`${state.name} at ${size.name}: ${one.selector} is not drawn`);
      const edge = Math.min(...known.map((one) => one.left));
      for (const one of known) if (one.left - edge > 1) ragged.push(`${state.name} at ${size.name}: ${one.selector} starts ${Math.round(one.left - edge)} px further in`);
      await context.close();
    }
  }
}, 900_000);

afterAll(async () => {
  await browser?.close();
  await host?.close();
  renderer?.remove();
});

describe("a column starts at one edge (W3A-89)", () => {
  it("in the window a project did not open in, and in Session's connect form with a failure", () => {
    expect(ragged).toEqual([]);
  });
});
