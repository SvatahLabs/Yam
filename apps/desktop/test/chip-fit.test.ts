/**
 * The chip names what an agent is using in the room it has, and Stop stays
 * where it is (design §16.2; W3A-47, from the wave 3a re-check of W2U-75).
 *
 * W2U-75 named what an agent holds as a person reads it — an app by its
 * name, a page by its address — and an address can be longer than any
 * window, as an agent's own name can be up to 80 characters (W2U-52). The
 * chip drew its sentence whole, on one line: a page with a long address
 * pushed Stop out of the small window, at 380×300 and at 380×254, and off the
 * main window at 200 %. The chip now gives way before Stop does, as the
 * cockpit's status line does (W2U-52): the agent's own name first, then what
 * it is using, each shortened with "…", the whole sentence a hover away and
 * in what a screen reader hears.
 *
 * Measured as a Mac draws the top bar and as Linux does (W5-183): the bar's
 * buttons name their keys as the computer's user agent says, "⌘" on a Mac
 * and "Ctrl" on Linux, so the room the chip has beside them is each
 * system's own. Measured as the host happened to be, the test asked a
 * Linux computer for the Mac's room, and CI's Linux leg failed.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser } from "@playwright/test";
import { bridgeScript, buildRenderer, startHost, type SeeHost } from "./see/host.js";
import { open } from "./see/run.js";
import { SEE_NOW, SEE_STATES } from "./see/states.js";
import { fitChipWords } from "../src/renderer/shell/Access.js";

/** Each system as its user agent names it, which is how the renderer tells them apart (design-layout.test.ts's). */
const AGENT = {
  darwin: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Yam/0.2.0 Chrome/138 Electron/37 Safari/537.36",
  linux: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36",
} as const;
type System = keyof typeof AGENT;
const SYSTEMS = ["darwin", "linux"] as const;
const SIZES = [
  { name: "1280×800", width: 1280, height: 800, scale: 1, small: false },
  { name: "900×680", width: 900, height: 680, scale: 1, small: false },
  { name: "1280×800 at 200 %", width: 640, height: 400, scale: 2, small: false },
  { name: "380×300", width: 380, height: 300, scale: 1, small: true },
  { name: "380×254", width: 380, height: 254, scale: 1, small: true },
];
const MAIN = ["session-long-hold"];
const SMALL = ["small-long-hold", "small-long-named-hold"];
/** What the chip says whole, by state: the agent's name, then what it is using. */
const WHOLE: Record<string, string> = {
  "session-long-hold": "Visual Studio Code Insiders Agent Extension is using docs.google.com/document/d/1aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789/edit#heading=h.quarterly",
  "small-long-named-hold": "Visual Studio Code Insiders Agent Extension is using docs.google.com/document/d/1aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789/edit#heading=h.quarterly",
  "small-long-hold": "Claude Code is using docs.google.com/document/d/1aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789/edit#heading=h.quarterly",
};

interface Seen {
  readonly system: System;
  readonly state: string;
  readonly size: string;
  /** Stop, wholly inside the window. */
  readonly stopWhole: boolean;
  /** The chip's words as drawn, and whether any of them is cut by the box they are in. */
  readonly words: string;
  readonly cut: boolean;
  readonly label: string;
  readonly title: string;
}

let renderer: ReturnType<typeof buildRenderer>;
let host: SeeHost;
let browser: Browser;
const seen: Seen[] = [];

beforeAll(async () => {
  renderer = buildRenderer();
  host = await startHost(renderer.dir);
  browser = await chromium.launch();
  for (const system of SYSTEMS) {
    for (const size of SIZES) {
      const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, colorScheme: "light", deviceScaleFactor: size.scale, reducedMotion: "reduce", userAgent: AGENT[system] });
      await context.addInitScript(bridgeScript());
      const page = await context.newPage();
      await page.clock.setFixedTime(new Date(SEE_NOW));
      for (const name of size.small ? SMALL : MAIN) {
        const state = SEE_STATES.find((one) => one.name === name);
        if (state === undefined) throw new Error(`no see state ${name}`);
        await open(page, host, state, "light");
        const one = await page.evaluate(() => {
          const stop = document.querySelector("#access-chip-stop")?.getBoundingClientRect();
          const words = document.querySelector<HTMLElement>(".sv-access-chip-words");
          return {
            stopWhole: stop !== undefined && stop.left >= 0 && stop.top >= 0 && stop.right <= innerWidth + 1 && stop.bottom <= innerHeight + 1 && stop.width > 0,
            words: words?.textContent ?? "",
            cut: words === null || words.scrollWidth > words.clientWidth + 1 || words.getBoundingClientRect().right > innerWidth + 1,
            label: document.querySelector("#access-chip")?.getAttribute("aria-label") ?? "",
            title: document.querySelector("#access-chip-open")?.getAttribute("title") ?? "",
          };
        });
        seen.push({ system, state: name, size: size.name, ...one });
      }
      await context.close();
    }
  }
}, 600_000);

afterAll(async () => {
  await browser?.close();
  await host?.close();
  renderer?.remove();
});

describe("what an agent is using, named at its longest, on the chip (W3A-47)", () => {
  it("leaves Stop wholly in the window, at every size and in the small window", () => {
    expect(seen.filter((one) => !one.stopWhole).map((one) => `${one.state} at ${one.size} on ${one.system}`), "Stop pushed out of the window").toEqual([]);
  });

  it("draws its words shortened rather than cut, the whole a hover away and in what a screen reader hears", () => {
    for (const one of seen) {
      const whole = WHOLE[one.state]!;
      const where = `${one.state} at ${one.size} on ${one.system}`;
      expect(one.cut, `${where}: the chip's words are cut by their box`).toBe(false);
      expect(one.label, where).toBe(`Access: ${whole}`);
      expect(one.title, where).toBe(whole);
      expect(one.words === whole || one.words.includes("…"), `${where}: "${one.words}"`).toBe(true);
    }
  });

  it("gives way with the agent's own name first, then what it is using, and shortens nothing that fits", () => {
    const at = (system: System, state: string, size: string): string => seen.find((one) => one.system === system && one.state === state && one.size === size)?.words ?? "";
    // At 1280×800 the chip shares the top bar's one row (W5-285). The sentence, 910 px, had a row of its own, and the bar took two.
    // On a Mac the name is kept whole, and the address gives way, keeping all it has room for.
    expect(at("darwin", "session-long-hold", "1280×800")).toMatch(/^Visual Studio Code Insiders Agent Extension is using docs\.google\.com\/document\/d\/[^ ]+…$/);
    // On Linux the bar's keys are spelled out ("Ctrl"), and on a Linux host's fonts the row is some 10 px short of that (W5-183):
    // the name gives way first, keeping more than its first words, and the address keeps its site and the start of its path.
    expect(at("linux", "session-long-hold", "1280×800")).toMatch(/^Visual Studio Code Insiders[^…]*…? is using docs\.google\.com\/document\/d\/[^ ]+…$/);
    for (const system of SYSTEMS) {
      // In the small window, a long name gives way first, to its first words, and what it is using keeps its start: the page's site.
      expect(at(system, "small-long-named-hold", "380×300"), system).toMatch(/^Visual Studio… is using docs\.google\.[^ ]*…$/);
      // A short name is kept whole, and the address gives way.
      expect(at(system, "small-long-hold", "380×254"), system).toMatch(/^Claude Code is using docs\.google\.[^ ]*…$/);
      // At 900×680, on the bar's one row beside the project (W5-285), the name gives way to its first words, and the
      // address keeps its start. Its site is whole on a Mac, and a few pixels short of it on a Linux host's fonts (W5-183).
      expect(at(system, "session-long-hold", "900×680"), system).toMatch(/^Visual Studio[^…]*… is using docs\.goo[^ ]*…$/);
      // At 200 %, on the bar's one row (W5-285), what the order keeps at the least: the name's first words, and the address's start
      // ("docs.g…" on a Linux host's fonts, W5-183).
      expect(at(system, "session-long-hold", "1280×800 at 200 %"), system).toMatch(/^Visual Studio[^…]*… is using docs\.g[^ ]*…$/);
    }
  });
});

describe("the order the chip's words give way in (W3A-47), counted in characters", () => {
  const LONG = { agent: "Visual Studio Code Insiders Agent Extension", target: "docs.google.com/document/d/1aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789/edit#heading=h.quarterly" };
  const chip = (agent: string, target: string) => ({ words: `${agent} is using ${target}`, agent, target });
  const within = (room: number) => (text: string): boolean => text.length <= room;

  it("keeps the words whole when they fit, and a fixed sentence too", () => {
    expect(fitChipWords(chip("Claude Code", "TextEdit"), within(80))).toBe("Claude Code is using TextEdit");
    expect(fitChipWords({ words: "1 request waiting" }, within(80))).toBe("1 request waiting");
  });

  it("keeps a page's site and the start of its path, then the agent's first words, then the rest of the address", () => {
    const fitted = fitChipWords(chip(LONG.agent, LONG.target), within(100));
    expect(fitted).toBe("Visual Studio Code Insiders Agent Extension is using docs.google.com/document/d/1aBcDeFgHiJkLmNoPqR…");
    expect(fitChipWords(chip(LONG.agent, LONG.target), within(72))).toBe("Visual Studio Code… is using docs.google.com/document/d/1aBcDeFgHiJkLmN…");
    expect(fitChipWords(chip(LONG.agent, LONG.target), within(40))).toBe("Visual Studio… is using docs.google.com…");
    for (const room of [100, 72, 40]) expect(fitChipWords(chip(LONG.agent, LONG.target), within(room)).length).toBeLessThanOrEqual(room);
  });

  /* W5-660: at 520 px the chip was "Unpa… in gedit": the mark cut, and a person could not tell an unpaired agent from a paired one. */
  it("falls back to the model's fewer words for an unpaired agent, never cutting its mark (W5-660)", () => {
    const unpaired = { words: "Unpaired Claude Code in gedit", agent: "Unpaired Claude Code", target: "gedit", shorter: ["Unpaired agent in gedit"] };
    expect(fitChipWords(unpaired, within(29))).toBe("Unpaired Claude Code in gedit");
    expect(fitChipWords(unpaired, within(24))).toBe("Unpaired agent in gedit");
    for (const room of [12, 16, 20, 24]) expect(fitChipWords(unpaired, within(room)), `at ${String(room)}`).not.toMatch(/^Unpa(?!ired)/);
  });

  it("keeps a short name whole while the address gives way", () => {
    expect(fitChipWords(chip("Claude Code", LONG.target), within(36))).toBe("Claude Code is using docs.google.co…");
  });

  it("shortens the name past its first words only when nothing else is left to give", () => {
    expect(fitChipWords(chip(LONG.agent, LONG.target), within(24))).toBe("Visual… is using docs…");
  });

  /*
   * W4-61: what may be held came cut in a narrow chip, "A key and the left
   * mouse button may…", so the part to do (let go of it) was the part lost.
   * The model gives the same in fewer words, each whole (`shorter`); the
   * first that fits is drawn before anything is cut, and only the last, the
   * fewest words, is cut, in a room too small for it. Counted in characters:
   * no window's size is presumed.
   */
  it("draws the model's fewer words whole before it cuts any, and cuts only the fewest (W4-61)", () => {
    const held = {
      words: "A key and the left mouse button may still be held down: press and let go of each",
      shorter: ["A key and a button may be held: press and let go of each", "Keys may be held: let go of each", "Keys may be held"],
    };
    expect(fitChipWords(held, within(90))).toBe(held.words);
    expect(fitChipWords(held, within(60))).toBe("A key and a button may be held: press and let go of each");
    expect(fitChipWords(held, within(40))).toBe("Keys may be held: let go of each");
    expect(fitChipWords(held, within(20))).toBe("Keys may be held");
    expect(fitChipWords(held, within(12))).toBe("Keys may be…");
    for (const room of [90, 60, 40, 20, 12]) expect(fitChipWords(held, within(room)).length).toBeLessThanOrEqual(room);
  });
});

/*
 * W5-660's rest (c67's frames): a paired agent's chip at 520 px read "Clau… is
 * using gedit", its name cut beside Stop. The least of its words that kept
 * the chip on the top bar's row was the sentence's first twelve characters,
 * so the chip stayed beside the crumb and the name gave way. The least is the
 * name whole now; where that does not fit beside the rest, the chip takes a
 * row of its own, as it did for fewer words.
 */
describe("a paired agent's name is whole on the chip at every width (W5-660)", () => {
  it("never cuts the name where a person decides on Stop, at 380, 520 and 1100 px", async () => {
    const state = SEE_STATES.find((one) => one.name === "session-controlling")!;
    const access = JSON.parse(JSON.stringify(state.responses.access)) as { agents: { agents: Array<Record<string, unknown>> } };
    for (const agent of access.agents.agents) agent["paired"] = true;
    const paired = { ...state, name: "chip-fit-paired", responses: { ...state.responses, access } as typeof state.responses };
    const faults: string[] = [];
    for (const system of SYSTEMS) {
      for (const width of [380, 520, 1100]) {
        const context = await browser.newContext({ viewport: { width, height: 700 }, colorScheme: "light", reducedMotion: "reduce", userAgent: AGENT[system] });
        await context.addInitScript(bridgeScript());
        const page = await context.newPage();
        try {
          await page.clock.setFixedTime(new Date(SEE_NOW));
          await open(page, host, paired, "light");
          const words = (await page.locator(".sv-access-chip-words").first().textContent()) ?? "";
          if (!/^Claude Code is using /.test(words)) faults.push(`${system} at ${String(width)} px: "${words}"`);
        } finally {
          await context.close();
        }
      }
    }
    expect(faults).toEqual([]);
  }, 240_000);
});

describe("the least of the chip's words that keeps it on the bar's row (W5-660)", () => {
  it("is an agent's name whole with what it uses begun, an app's short name whole beside the agent's first word (W5-1268), and the model's fewest where it gives them", async () => {
    const { leastChipWords } = await import("../src/renderer/shell/Access.js");
    expect(leastChipWords({ words: "Claude Code is using gedit", agent: "Claude Code", target: "gedit" })).toBe("Claude… is using gedit");
    expect(leastChipWords({ words: "Claude Code is using TextEdit", agent: "Claude Code", target: "TextEdit" })).toBe("Claude… is using TextEdit");
    expect(leastChipWords({ words: "Claude Code is using docs.google.com/document", agent: "Claude Code", target: "docs.google.com/document" })).toBe("Claude Code is using docs…");
    expect(leastChipWords({ words: "Unpaired Claude Code in gedit", agent: "Unpaired Claude Code", target: "gedit", shorter: ["Unpaired agent in gedit"] })).toBe("Unpaired agent in gedit");
    expect(leastChipWords({ words: "1 request waiting" })).toBe("1 request wa");
  });
});
