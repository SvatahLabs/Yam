/**
 * What the sentences on a screen say, read from the real renderer (W2U-16, W2U-18).
 *
 * Every fixture state the words pass draws (`see/states.ts`) is opened as a
 * person reaches it, at 1280×800 and at the narrowest window the pass draws
 * every state at, 1100×732 — a bar puts away into ⌘K what does not fit, and
 * a sentence that names a control is held to what is drawn — and read twice
 * over. The small window is drawn at its own size by the fixture pass, and
 * says no "Press" or "Choose".
 *
 * **The status line says a name as it is written, and a sentence as a
 * sentence (W2U-16).** Wave 2U saw screens whose status line began in lower
 * case ("this project's settings…") and mended it in the shell, by
 * capitalising the first letter of whatever a screen said. A screen's status is
 * as often a name as a sentence — a file, a run, a binding, a named request —
 * and a name is not a sentence: the shell drew the file data.yaml as
 * "Data.yaml", the run comp as "Comp" and the binding checkout.pay-button as
 * "Checkout.pay-button", names the project does not have. A sentence is now
 * written as one where it is made, in the screens' model, and the shell draws
 * what the screen said.
 *
 * **A sentence that says what to press names something a person can press
 * (W2U-18).** Flows said "Press New flow" with no New flow, Heal review "Press
 * Heal" with no Heal, Record "press Start capture" and its status line "press
 * Connect" with neither there, API "Press Send" beside a button called Send
 * request. "Press X" or "Choose X", with X a control's name, must name a control
 * in the window — unless the sentence says where X is ("on Flows", "in Do"), as
 * one that sends a person elsewhere does: that X is held to the actions Yam
 * has, since this window cannot show another screen's controls. Two sentences
 * named controls without the word: Record's inspector said "Accept, re-pick, or
 * reject." and API's zero state "Save one from the form above", beside "Choose
 * a request." with none to choose. They are checked where they are, because a
 * rule for a bare imperative would read every heading that is also an action's
 * name — "Run comp", "Record" — as an instruction.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "@playwright/test";
import { ACTIONS, RAIL } from "@svatah/yam-screens";
import { bridgeScript, buildRenderer, startHost, type SeeHost } from "./see/host.js";
import { open } from "./see/run.js";
import { SEE_NOW, SEE_STATES } from "./see/states.js";

/** The states whose status line is a name, and the name as the project writes it. */
const NAMES: Readonly<Record<string, string>> = {
  flows: "guards-and-compensation.flow",
  "flows-broken-request": "guards-and-compensation.flow",
  runs: "comp",
  run: "comp · 7 steps · 9.29 s",
  heal: "comp",
  bindings: "checkout.pay-button",
  "bindings-no-candidate": "checkout.pay-button",
  api: "active count",
  data: "data.yaml",
};

/** What one state drew. */
interface Seen {
  /** The status line, and whether it begins with a command a person may type. */
  readonly status: { readonly text: string; readonly command: boolean } | undefined;
  /** The name of every control in the window: a button's label, a tab, a link, a disclosure, a box to tick. */
  readonly controls: readonly string[];
  /** Every line of text a person reads, as the browser lays it out. */
  readonly lines: readonly string[];
  readonly inspector: string;
}

let renderer: ReturnType<typeof buildRenderer>;
let host: SeeHost;
let browser: Browser;
/** What each state drew at 1280×800, and at 1100×732. */
const seen = new Map<string, Seen>();
const narrow = new Map<string, Seen>();

/** Read what one state drew: its status line, the controls on screen, its lines and its inspector. */
async function read(page: Page): Promise<Seen> {
  return await page.evaluate(() => {
        const words = (text: string | null | undefined): string => (text ?? "").replace(/\s+/g, " ").trim();
        const line = document.querySelector("#status-context");
        let status: Seen["status"];
        if (line !== null) {
          const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
          let first: Node | null = null;
          for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
            if ((node.textContent ?? "").trim() !== "") {
              first = node;
              break;
            }
          }
          status = { text: words(line.textContent), command: first?.parentElement?.closest("code, kbd, [data-command]") != null };
        }
        // On screen: not put away into ⌘K by a bar that ran out of room, not inside a closed disclosure.
        const controls = [...document.querySelectorAll<HTMLElement>("button, [role='button'], [role='tab'], [role='link'], a[href], summary, [role='menuitem'], [role='switch'], input[type='checkbox']")]
          .filter((one) => one.closest("[hidden]") === null && one.getClientRects().length > 0)
          .map((one) =>
            words(one.getAttribute("aria-label") ?? one.querySelector(".sv-btn-label")?.textContent ?? (one instanceof HTMLInputElement ? one.labels?.[0]?.textContent : one.textContent)),
          );
        return {
          status,
          controls: controls.filter((one) => one !== ""),
          lines: document.body.innerText.split("\n").map(words).filter((one) => one !== ""),
          inspector: words((document.querySelector("#inspector") as HTMLElement | null)?.innerText),
        };
  });
}

beforeAll(async () => {
  renderer = buildRenderer();
  host = await startHost(renderer.dir);
  browser = await chromium.launch();
  for (const [size, into] of [[{ width: 1280, height: 800 }, seen], [{ width: 1100, height: 732 }, narrow]] as const) {
    const context = await browser.newContext({ viewport: size, colorScheme: "light", deviceScaleFactor: 1, reducedMotion: "reduce" });
    await context.addInitScript(bridgeScript());
    const page = await context.newPage();
    await page.clock.setFixedTime(new Date(SEE_NOW));
    for (const state of SEE_STATES) {
      if (state.failedToOpen !== undefined || state.small === true) continue;
      await open(page, host, state, "light");
      into.set(state.name, await read(page));
    }
    await context.close();
  }
}, 900_000);

afterAll(async () => {
  await browser?.close();
  await host?.close();
  renderer?.remove();
});

describe("the status line (W2U-16)", () => {
  it("reads a name exactly as the project writes it", () => {
    const drawn = Object.fromEntries(Object.keys(NAMES).map((name) => [name, seen.get(name)?.status?.text]));
    expect(drawn).toEqual(NAMES);
  });

  it("begins every sentence as a sentence: a capital, a number, or a command as it is typed", () => {
    const lower = [...seen]
      .filter(([name, one]) => !(name in NAMES) && one.status !== undefined && one.status.text !== "")
      .filter(([, one]) => !one.status!.command && !/^[\p{Lu}\p{N}]/u.test(one.status!.text))
      .map(([name, one]) => `${name}: "${one.status!.text}"`);
    expect(seen.size, "no state was read").toBeGreaterThan(20);
    expect(lower).toEqual([]);
  });
});

/** A key a person presses, not a control: "press Enter", "press ⌘K", "press Ctrl+K" off macOS (W3B-44). */
const KEY = /^(Enter|Return|Esc|Escape|Tab|Space|Delete|Backspace|Ctrl\+|Alt\+|Shift\+|[⌘⌥⇧^↑↓←→])/;
/** The places a sentence can send a person: a screen, or one of Session's ways of working. */
const PLACE = new RegExp(`\\b(on|in) (${[...RAIL.map((one) => one.label), "Run", "Heal review", "Do", "Record", "Say"].join("|")})\\b`);
/** Whether `said` begins with the control `name`, as a whole word. */
const names = (said: string, name: string): boolean => said.startsWith(name) && (said.length === name.length || /[\s,)]/.test(said[name.length]!));

describe("a sentence that says what to press (W2U-18)", () => {
  it("names a control that is in the window, or says where it is and names one Yam has", () => {
    const missing: string[] = [];
    for (const [name, one] of [...[...seen].map(([state, drawn]) => [state, drawn] as const), ...[...narrow].map(([state, drawn]) => [`${state} at 1100×732`, drawn] as const)]) {
      for (const line of one.lines) {
        for (const sentence of line.split(/(?<=[.;!?])\s+/)) {
          for (const found of sentence.matchAll(/\b(?:[Pp]ress|[Cc]hoose) (\p{Lu}[^.;:!?—]*)/gu)) {
            const pressed = found[1]!.trim();
            if (KEY.test(pressed)) continue;
            const known = PLACE.test(sentence) ? ACTIONS.map((action) => action.label) : one.controls;
            if (!known.some((control) => names(pressed, control))) missing.push(`${name}: "${sentence}" — nothing here is called that`);
          }
        }
      }
    }
    expect(missing).toEqual([]);
  });

  it("does not tell a person in Record to accept, re-pick or reject when none of them is there", () => {
    const record = seen.get("session-record")!;
    const absent = ["Accept", "Re-pick", "Reject"].filter((control) => !record.controls.includes(control));
    const told = record.inspector
      .split(/(?<=[.;!?])\s+/)
      .filter((sentence) => absent.some((control) => sentence.toLowerCase().startsWith(control.toLowerCase())));
    expect(told).toEqual([]);
  });

  it("does not point at a form, or ask for a choice, that the API screen with no request does not have", () => {
    const empty = seen.get("api-empty")!;
    expect(empty.controls, "the fixture state has a request to choose").not.toContain("active count");
    expect(empty.lines.filter((line) => /\bform\b|\b[Cc]hoose a (named )?request\b/.test(line))).toEqual([]);
  });
});
