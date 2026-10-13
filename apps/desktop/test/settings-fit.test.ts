/**
 * Settings shows every setting it lists (EX-03; the wave 3a verification,
 * W3A-07).
 *
 * The screen is a column of three tables — Project, Run, Service — and each
 * table sits in a box that scrolls sideways when its columns do not fit
 * (CA-X02). A box that scrolls one way scrolls the other too, and a flex
 * column shrinks a scrolling box to fit: at 1280×800 the Project table showed
 * three of its five rows, and with a request docked above the screen every
 * table shrank to its header, so Settings showed no setting at all — in the
 * committed screenshot since wave 2U (`reports/app-settings.png`). The see
 * pass counts what a scrolling box holds as reachable (W2U-85), so it passed.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser } from "@playwright/test";
import { bridgeScript, buildRenderer, startHost, type SeeHost } from "./see/host.js";
import { open } from "./see/run.js";
import { PERSON_REQUEST, SEE_NOW, SEE_STATES, project } from "./see/states.js";

const SIZES = [
  { name: "1280×800", width: 1280, height: 800 },
  { name: "1100×760", width: 1100, height: 760 },
  { name: "1100×732", width: 1100, height: 732 },
];

let renderer: ReturnType<typeof buildRenderer>;
let host: SeeHost;
let browser: Browser;
const hidden: string[] = [];

beforeAll(async () => {
  renderer = buildRenderer();
  host = await startHost(renderer.dir);
  browser = await chromium.launch();
  const settings = SEE_STATES.find((one) => one.name === "settings");
  if (settings === undefined) throw new Error("no see state settings");
  const states = [
    { label: "Settings", state: settings },
    { label: "Settings with a request docked", state: { ...settings, name: "settings-with-a-request", responses: project({ access: PERSON_REQUEST }) } },
  ];
  for (const size of SIZES) {
    const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, colorScheme: "light", deviceScaleFactor: 1, reducedMotion: "reduce" });
    await context.addInitScript(bridgeScript());
    const page = await context.newPage();
    await page.clock.setFixedTime(new Date(SEE_NOW));
    for (const { label, state } of states) {
      await open(page, host, state as never, "light");
      const tables = await page.evaluate(() =>
        ["settings-project", "settings-run", "settings-service"].map((id) => {
          const table = document.getElementById(id);
          const wrap = table?.closest(".sv-table-wrap") as HTMLElement | null | undefined;
          return {
            id,
            found: table !== null && table !== undefined && wrap !== null && wrap !== undefined,
            rows: table?.querySelectorAll("tbody tr").length ?? 0,
            cut: wrap === null || wrap === undefined ? 0 : wrap.scrollHeight - wrap.clientHeight,
          };
        }),
      );
      for (const one of tables) {
        if (!one.found) hidden.push(`${label} at ${size.name}: no table ${one.id}`);
        else if (one.rows === 0) hidden.push(`${label} at ${size.name}: ${one.id} lists nothing`);
        else if (one.cut > 1) hidden.push(`${label} at ${size.name}: ${one.id} hides ${one.cut} px of its ${one.rows} rows in a box of its own`);
      }
    }
    await context.close();
  }
}, 600_000);

afterAll(async () => {
  await browser?.close();
  await host?.close();
  renderer?.remove();
});

describe("Settings (W3A-07)", () => {
  it("shows every row of every table, with or without a request docked above it", () => {
    expect(hidden).toEqual([]);
  });
});
