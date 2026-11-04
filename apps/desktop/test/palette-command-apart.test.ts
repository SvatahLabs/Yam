/**
 * A palette row says the person's words first, the command apart from them,
 * and the key last (W5-937).
 *
 * g5: "record Bind targets yam record --flow <file> B" ran the area word, the
 * person's words, the command and the key together, the area word in
 * monospace before the words as if it began the sentence. The command stays
 * (LLD §13.7, REQ-ADE-10: the palette teaches the command line), in its own
 * place: a quieter line under the words that says what it is, "in a terminal:
 * yam record --flow <file>". The area word is a tag after the words, in the
 * window's own type. Measured on the Bind targets row, on Flows and on
 * Access, at 1100x732 and at 1280x800 at 200 %, where the command is not
 * drawn (W5-404).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser } from "@playwright/test";
import { bridgeScript, buildRenderer, settle, startHost, type SeeHost } from "./see/host.js";
import { open } from "./see/run.js";
import { SEE_NOW, SEE_STATES } from "./see/states.js";

const AGENT = {
  darwin: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Yam/0.2.0 Chrome/138 Electron/37 Safari/537.36",
  linux: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36",
} as const;
const SIZES = [
  { name: "1100x732", width: 1100, height: 732, scale: 1 },
  { name: "1280x800 at 200 %", width: 640, height: 400, scale: 2 },
] as const;
const SCREENS = [
  { name: "Flows", state: "flows", rail: undefined },
  { name: "Access", state: "access-one-request", rail: "#rail-access" },
] as const;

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

type Measured = { faults: string[]; cli: string; cliShown: boolean };

describe("a palette row: the person's words, the command apart, the key last (W5-937)", () => {
  for (const system of ["darwin", "linux"] as const) {
    for (const size of SIZES) {
      it(`on ${system}, at ${size.name}, on Flows and on Access`, async () => {
        const found: string[] = [];
        for (const where of SCREENS) {
          const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: size.scale, reducedMotion: "reduce", userAgent: AGENT[system] });
          await context.addInitScript(bridgeScript());
          const page = await context.newPage();
          try {
            await page.clock.setFixedTime(new Date(SEE_NOW));
            await open(page, host, SEE_STATES.find((one) => one.name === where.state)!, "light");
            if (where.rail !== undefined) await page.locator(where.rail).click();
            await settle(page);
            await page.keyboard.press(system === "darwin" ? "Meta+k" : "Control+k");
            await page.locator(".sv-palette-row").first().waitFor();
            await page.keyboard.type("bind targets");
            await settle(page);
            const measured = await page.locator("#palette-record-start").evaluate((row): Measured => {
              const faults: string[] = [];
              const label = row.querySelector<HTMLElement>(".sv-palette-label")!;
              const area = row.querySelector<HTMLElement>(".sv-palette-area")!;
              const key = row.querySelector<HTMLElement>("kbd, .sv-kbd");
              const cli = row.querySelector<HTMLElement>(".sv-palette-cli");
              const words = document.createRange();
              words.selectNodeContents(label.firstChild!);
              const said = words.getBoundingClientRect();
              const text = (label.firstChild!.textContent ?? "").trim();
              if (text !== "Bind targets") faults.push(`the words are "${text}"`);
              if (label.scrollWidth > label.clientWidth + 1) faults.push("the words are cut");
              const boxes = [...row.children].filter((one) => one !== label && (one as HTMLElement).offsetWidth > 0).map((one) => [one, one.getBoundingClientRect()] as const);
              // The person's words first: nothing is drawn before them on their line.
              for (const [one, box] of boxes) if (box.left < said.left - 0.5) faults.push(`"${(one.textContent ?? "").trim()}" is drawn before the words`);
              // The area word does not read as part of the sentence, and is in the window's own type.
              const areaBox = area.getBoundingClientRect();
              if (area.offsetWidth > 0 && areaBox.left < said.right + 8) faults.push(`the area word "${area.textContent}" runs on with the words (${String(Math.round(areaBox.left))} against their end ${String(Math.round(said.right))})`);
              const probe = document.createElement("span");
              probe.className = "sv-mono";
              row.appendChild(probe);
              const mono = getComputedStyle(probe).fontFamily;
              probe.remove();
              if (getComputedStyle(area).fontFamily === mono) faults.push(`the area word "${area.textContent}" is in monospace`);
              // The key last.
              if (key !== null) {
                const keyBox = key.getBoundingClientRect();
                for (const [one, box] of boxes) if (one !== key && box.right > keyBox.left + 0.5) faults.push(`"${(one.textContent ?? "").trim()}" ends after the key starts`);
              }
              const cliShown = cli !== null && cli.offsetWidth > 0;
              if (cliShown) {
                const cliBox = cli.getBoundingClientRect();
                // In its own place: on a line of its own under the words, said as what it is, and quieter.
                if (cliBox.top < said.bottom - 0.5) faults.push(`the command shares the words' line (${String(Math.round(cliBox.top))} against ${String(Math.round(said.bottom))})`);
                if (parseFloat(getComputedStyle(cli).fontSize) >= parseFloat(getComputedStyle(label).fontSize)) faults.push("the command is as large as the words");
                if (!(row as HTMLButtonElement).disabled && getComputedStyle(cli).color === getComputedStyle(label).color) faults.push("the command is in the words' ink");
              }
              return { faults, cli: (cli?.textContent ?? "").replace(/\s+/g, " ").trim(), cliShown };
            });
            for (const fault of measured.faults) found.push(`${where.name}: ${fault}`);
            if (size.scale === 1) {
              if (!measured.cliShown) found.push(`${where.name}: the command is not drawn at ${size.name}`);
              if (measured.cli !== "in a terminal: yam record --flow <file>") found.push(`${where.name}: the command reads "${measured.cli}"`);
            } else if (measured.cliShown) found.push(`${where.name}: the command is drawn at ${size.name} (W5-404)`);
          } finally {
            await context.close();
          }
        }
        expect(found, found.join("\n")).toEqual([]);
      }, 180_000);
    }
  }
});
