/**
 * Access offers to free the stop keys again after the person's undo (W5-1131,
 * the renderer's half).
 *
 * g9 (k1 and s2, R/g9/out/s2/g9-s2-k-6-access-after-undo.png): the person
 * pressed "Free the keys from GNOME", then ran the undo Access gave them
 * (`gsettings reset … cycle-panels-backward`). GNOME held Ctrl+Alt+Shift+Esc
 * again and main said so (34873350, `gsettings monitor`), but Access still
 * said "The stop keys are Yam's again" and the button was gone: the row kept
 * the button's answer over main's newer report.
 *
 * Drawn in the real renderer, in headless Chromium, with main as the preload
 * gives it: the free answers after main's own report that the keys are Yam's,
 * as main/index.ts does it; then main reports GNOME's shortcut back.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { join } from "node:path";
import { chromium, type Browser } from "@playwright/test";
import { bridgeScript, buildRenderer, settle, startHost, type SeeHost } from "./see/host.js";
import { open } from "./see/run.js";
import { SEE_NOW, SEE_STATES, type SeeState } from "./see/states.js";

const KEYS = "Ctrl+Alt+Shift+Esc";
const SET = `gsettings set org.gnome.desktop.wm.keybindings cycle-panels-backward "[]"`;
const RESET = "gsettings reset org.gnome.desktop.wm.keybindings cycle-panels-backward";
const GNOME = { keys: KEYS, registered: false, reason: `GNOME's own shortcut takes these keys, so they may not stop agents; the other ways to stop still work. To free them, run: ${SET}` };
const YAMS = { keys: KEYS, registered: true };
const LINUX = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36";
/** Where to keep the frames, for a person to look at; none by default. */
const SHOTS = process.env["YAM_SEE_SHOTS"];

/** Main, as the preload gives it to the renderer: its reports of the stop keys, and the button's free. */
const MAIN = `(() => {
  let listeners = [];
  window.__mainReports = (report) => { for (const one of listeners) one(report); };
  window.yam.onStopKeys = (listener) => { listeners.push(listener); return () => { listeners = listeners.filter((one) => one !== listener); }; };
  window.yam.freeStopKeys = async () => {
    window.__mainReports(${JSON.stringify(YAMS)});
    return { ok: true, freed: ["org.gnome.desktop.wm.keybindings cycle-panels-backward"], undo: [${JSON.stringify(RESET)}], registered: true };
  };
})();`;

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

/** Access with a request to read, while GNOME's own shortcut holds the stop keys. */
function heldByGnome(): SeeState {
  const reading = SEE_STATES.find((one) => one.name === "access-one-request")!;
  const access = reading.responses.access!;
  const status = access.status as Record<string, unknown>;
  const stop = (status["stop"] ?? {}) as Record<string, unknown>;
  return { ...reading, name: "stop-keys-follow-undo", responses: { ...reading.responses, access: { ...access, status: { ...status, stop: { ...stop, chord: GNOME } } } } };
}

describe("Access follows main's report of the stop keys after the undo (W5-1131)", () => {
  it("after the free, then the person's undo: the row says GNOME holds the keys again and offers the button again", async () => {
    const context = await browser.newContext({ viewport: { width: 1100, height: 732 }, reducedMotion: "reduce", userAgent: LINUX });
    await context.addInitScript(bridgeScript());
    await context.addInitScript(MAIN);
    const page = await context.newPage();
    const row = page.locator("#access-stop-keys");
    const shot = async (what: string): Promise<void> => {
      if (SHOTS !== undefined) await row.screenshot({ path: join(SHOTS, `stop-keys-follow-undo-${what}.png`) });
    };
    try {
      await page.clock.setFixedTime(new Date(SEE_NOW));
      await open(page, host, heldByGnome(), "light");
      await shot("held");
      await row.locator("#access-stop-keys-free").click();
      await row.locator("#access-stop-keys-after", { hasText: "The stop keys are Yam's again." }).waitFor({ timeout: 20_000 });
      await settle(page);
      await shot("freed");
      // The person runs the undo in a terminal; main's `gsettings monitor` re-reads GNOME's shortcuts and reports them (34873350).
      await page.evaluate((gnome) => (window as unknown as { __mainReports(report: unknown): void }).__mainReports(gnome), GNOME);
      await settle(page);
      await shot("after-undo");
      const said = (await row.textContent()) ?? "";
      expect(said).not.toContain("Yam's again");
      expect(said).not.toContain(`${KEYS}, from anywhere`);
      expect(said).toContain(`GNOME's own shortcut for "cycle panels backward" holds ${KEYS}`);
      expect(await row.locator("code#access-stop-keys-command").textContent()).toBe(SET);
      expect(await row.locator("#access-stop-keys-free").isVisible()).toBe(true);
    } finally {
      await context.close();
    }
  }, 240_000);
});
