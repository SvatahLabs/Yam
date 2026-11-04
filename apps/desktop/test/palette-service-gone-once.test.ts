/**
 * With Yam's service gone, the palette says why once, at its top (W5-984).
 *
 * c97's frames: with the service stopped, every greyed row said the same two
 * sentences under its words, "Yam's service stopped, so this cannot be done
 * now. Press Start Yam's service again, at the bottom of the window, first.",
 * and at 1280x800 at 200 % only three rows were in sight. The reason, and what
 * to do, is said once above the rows; a greyed row says only what is its own,
 * or nothing; every row keeps its words, its tag and its key. Measured on
 * Access, in headless Chromium, at 1100x732, at 1280x800 at 200 % and at
 * 1214x550.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "@playwright/test";
import { bridgeScript, buildRenderer, settle, startHost } from "./see/host.js";
import { open } from "./see/run.js";
import { SEE_NOW, SEE_STATES } from "./see/states.js";

const AGENT = {
  darwin: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Yam/0.2.0 Chrome/138 Electron/37 Safari/537.36",
  linux: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36",
} as const;
const SIZES = [
  { name: "1100x732", width: 1100, height: 732, scale: 1 },
  { name: "1280x800 at 200 %", width: 640, height: 400, scale: 2 },
  { name: "1214x550", width: 1214, height: 550, scale: 1 },
] as const;
const REASON = "Yam's service stopped";

let renderer: ReturnType<typeof buildRenderer>;
let browser: Browser;
beforeAll(async () => {
  renderer = buildRenderer();
  browser = await chromium.launch();
}, 300_000);
afterAll(async () => {
  await browser?.close();
  renderer?.remove();
});

type Row = { id: string; label: string; area: string; key: string };
/** The rows wholly inside the palette's list. */
const inSight = (page: Page): Promise<number> =>
  page.locator(".sv-palette-rows").evaluate((list) => {
    const box = list.getBoundingClientRect();
    return [...list.querySelectorAll(".sv-palette-row")].filter((row) => {
      const one = row.getBoundingClientRect();
      return one.top >= box.top - 0.5 && one.bottom <= box.bottom + 0.5;
    }).length;
  });
const rowsOf = (page: Page): Promise<Row[]> =>
  page.locator(".sv-palette-row").evaluateAll((all) =>
    all.map((row) => ({
      id: row.id,
      label: row.getAttribute("aria-label") ?? "",
      area: (row.querySelector(".sv-palette-area")?.textContent ?? "").trim(),
      key: (row.querySelector("kbd, .sv-kbd")?.textContent ?? "").trim(),
    })),
  );

describe("with Yam's service gone, the palette says why once, at its top (W5-984)", () => {
  for (const system of ["darwin", "linux"] as const) {
    for (const size of SIZES) {
      it(`on ${system}, at ${size.name}`, async () => {
        // Its own host, closed under the window: the service gone.
        const alone = await startHost(renderer.dir);
        const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: size.scale, reducedMotion: "reduce", userAgent: AGENT[system] });
        await context.addInitScript(bridgeScript());
        const page = await context.newPage();
        const chord = system === "darwin" ? "Meta+k" : "Control+k";
        const found: string[] = [];
        try {
          await page.clock.setFixedTime(new Date(SEE_NOW));
          await open(page, alone, SEE_STATES.find((one) => one.name === "access-one-request")!, "light");
          await page.locator("#rail-access").click();
          await settle(page);
          await page.keyboard.press(chord);
          await page.locator(".sv-palette-row").first().waitFor();
          const before = await rowsOf(page);
          const up = await inSight(page);
          await page.keyboard.press("Escape");
          await alone.close();
          await page.locator("#service-chip", { hasText: "stopped" }).waitFor({ state: "attached", timeout: 20_000 });
          await page.keyboard.press(chord);
          await page.locator(".sv-palette-row[disabled]").first().waitFor();
          await settle(page);
          const after = await rowsOf(page);
          // Every row keeps its words, its tag and its key.
          for (const one of before) {
            const now = after.find((row) => row.id === one.id);
            if (now === undefined) found.push(`"${one.label}" is gone`);
            else if (now.label !== one.label || now.area !== one.area || now.key !== one.key) found.push(`"${one.label}" [${one.area}] ${one.key} became "${now.label}" [${now.area}] ${now.key}`);
          }
          const measured = await page.locator(".sv-palette").evaluate((palette, reason) => {
            const faults: string[] = [];
            const said = (palette.textContent ?? "").split(reason).length - 1;
            if (said !== 1) faults.push(`"${reason}" is said ${String(said)} times`);
            const notice = palette.querySelector<HTMLElement>(".sv-palette-notice");
            const list = palette.querySelector<HTMLElement>(".sv-palette-rows")!.getBoundingClientRect();
            const rows = [...palette.querySelectorAll<HTMLElement>(".sv-palette-row")];
            if (notice === null || notice.offsetHeight === 0) faults.push("nothing above the rows says why they are grey");
            else {
              const text = (notice.textContent ?? "").replace(/\s+/g, " ").trim();
              if (!text.includes(reason) || !text.includes("Start Yam's service again")) faults.push(`the top says "${text}"`);
              const box = notice.getBoundingClientRect();
              const whole = palette.getBoundingClientRect();
              if (box.top < whole.top - 0.5 || box.bottom > list.top + 0.5) faults.push(`the reason is not above the rows (${String(Math.round(box.top))}..${String(Math.round(box.bottom))} against the rows' top ${String(Math.round(list.top))})`);
            }
            const inSight = rows.filter((row) => {
              const box = row.getBoundingClientRect();
              return box.top >= list.top - 0.5 && box.bottom <= list.bottom + 0.5;
            }).length;
            for (const row of rows.filter((one) => (one as HTMLButtonElement).disabled)) {
              const detail = (row.querySelector(".sv-palette-detail")?.textContent ?? "").trim();
              if (detail.includes(reason) || detail.includes("Start Yam's service again")) faults.push(`"${row.getAttribute("aria-label") ?? ""}" repeats the reason: "${detail}"`);
            }
            return { faults, inSight, greyed: rows.filter((one) => (one as HTMLButtonElement).disabled).length };
          }, REASON);
          found.push(...measured.faults.slice(0, 6));
          if (measured.greyed === 0) found.push("no row is greyed");
          // The reason costs its own two lines once, not two lines on every row: about as many rows in sight as with the service up, and at 200 % more than c97's three.
          if (measured.inSight < up - 2) found.push(`${String(measured.inSight)} rows in sight, against ${String(up)} with the service up`);
          if (size.scale === 2 && measured.inSight < 5) found.push(`${String(measured.inSight)} rows in sight at 200 %, fewer than 5`);
          console.log(`W5-984 ${system} ${size.name}: ${String(measured.inSight)} rows in sight (${String(up)} with the service up), ${String(measured.greyed)} greyed`);
        } finally {
          await context.close();
          await alone.close().catch(() => undefined);
        }
        expect(found, found.join("\n")).toEqual([]);
      }, 180_000);
    }
  }
});
