/**
 * The status line says a name as it is written, and a sentence as a sentence (W2U-16).
 *
 * Wave 2U saw screens whose status line began in lower case ("this project's
 * settings…") and mended it in the shell, by capitalising the first letter of
 * whatever a screen said. A screen's status is as often a name as a sentence —
 * a file, a run, a binding, a named request — and a name is not a sentence: the
 * shell drew the file data.yaml as "Data.yaml", the run comp as "Comp" and the
 * binding checkout.pay-button as "Checkout.pay-button", names that are not the
 * project's. A sentence is now written as one where it is made, in the screens'
 * model, and the shell draws what the screen said.
 *
 * Read from the real renderer, over the fixture states the words pass draws
 * (`see/states.ts`), at one size: what the line says does not change with it.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "@playwright/test";
import { bridgeScript, buildRenderer, startHost, type SeeHost } from "./see/host.js";
import { open } from "./see/run.js";
import { SEE_NOW, SEE_STATES } from "./see/states.js";

/** The states whose status line is a name, and the name as the project writes it. */
const NAMES: Readonly<Record<string, string>> = {
  flows: "guards-and-compensation.flow",
  runs: "comp",
  run: "comp · 7 steps · 9.29 s",
  heal: "comp",
  bindings: "checkout.pay-button",
  api: "active count",
  data: "data.yaml",
};

/** What the status line drew, and whether it begins with a command a person may type. */
interface Said {
  readonly text: string;
  readonly command: boolean;
}

let renderer: ReturnType<typeof buildRenderer>;
let host: SeeHost;
let browser: Browser;
let page: Page;
const said = new Map<string, Said | undefined>();

beforeAll(async () => {
  renderer = buildRenderer();
  host = await startHost(renderer.dir);
  browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: "light", deviceScaleFactor: 1, reducedMotion: "reduce" });
  await context.addInitScript(bridgeScript());
  page = await context.newPage();
  await page.clock.setFixedTime(new Date(SEE_NOW));
  for (const state of SEE_STATES) {
    if (state.failedToOpen !== undefined) continue;
    await open(page, host, state, "light");
    said.set(
      state.name,
      await page.evaluate(() => {
        const line = document.querySelector("#status-context");
        if (line === null) return undefined;
        const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
        let first: Node | null = null;
        for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
          if ((node.textContent ?? "").trim() !== "") {
            first = node;
            break;
          }
        }
        return {
          text: (line.textContent ?? "").replace(/\s+/g, " ").trim(),
          command: first?.parentElement?.closest("code, kbd, [data-command]") != null,
        };
      }),
    );
  }
}, 600_000);

afterAll(async () => {
  await browser?.close();
  await host?.close();
  renderer?.remove();
});

describe("the status line (W2U-16)", () => {
  it("reads a name exactly as the project writes it", () => {
    const drawn = Object.fromEntries(Object.keys(NAMES).map((name) => [name, said.get(name)?.text]));
    expect(drawn).toEqual(NAMES);
  });

  it("begins every sentence as a sentence: a capital, a number, or a command as it is typed", () => {
    const lower = [...said]
      .filter(([name, one]) => !(name in NAMES) && one !== undefined && one.text !== "")
      .filter(([, one]) => !one!.command && !/^[\p{Lu}\p{N}`]/u.test(one!.text))
      .map(([name, one]) => `${name}: "${one!.text}"`);
    expect(said.size, "no state was read").toBeGreaterThan(20);
    expect(lower).toEqual([]);
  });
});
