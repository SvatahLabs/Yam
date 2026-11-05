/**
 * Main tells the window each report of the stop keys it gives the service
 * (W5-1131, the renderer's half).
 *
 * g9 (k1, s2): main re-read GNOME's shortcuts after the person's undo and told
 * the service, which sends no event for a chord report; Access, open in the
 * window, never heard it and kept "The stop keys are Yam's again". The window
 * now hears the same report main gives the service, at every place main gives
 * one: at start, on GNOME's change, and after the button's free.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { chordReport, reportChord } from "../src/main/residency.ts";

const main = readFileSync(new URL("../src/main/index.ts", import.meta.url), "utf8");
const preload = readFileSync(new URL("../src/preload/index.ts", import.meta.url), "utf8");
const GNOME = [{ schema: "org.gnome.desktop.wm.keybindings", key: "cycle-panels-backward", rest: [] }];

describe("main tells the window what it tells the service of the stop keys (W5-1131)", () => {
  it("the report is one body, the one the service is given", async () => {
    const posted: unknown[] = [];
    const fetchImpl = (async (_url: unknown, init?: { body?: string }) => {
      posted.push(JSON.parse(init?.body ?? "null"));
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } });
    }) as unknown as typeof fetch;
    for (const [registered, gnome] of [[true, GNOME], [true, []], [false, []]] as const) {
      posted.length = 0;
      await reportChord({ url: "http://127.0.0.1:1", token: "t", secret: "s" }, registered, fetchImpl, "linux", gnome);
      expect(posted).toEqual([chordReport(registered, "linux", gnome)]);
    }
    expect(chordReport(true, "linux", GNOME)).toMatchObject({ registered: false, reason: expect.stringContaining("cycle-panels-backward") });
    expect(chordReport(true, "linux", [])).toEqual({ keys: expect.any(String), registered: true });
  });

  it("every report main gives the service also goes to the window, on its own channel", () => {
    // One place reports the chord: the start, GNOME's change and the free all go through it.
    expect([...main.matchAll(/\breportChord\(/g)]).toHaveLength(1);
    const telling = main.slice(main.indexOf("function tellChord"), main.indexOf("function tellChord") + 900);
    expect(telling).toMatch(/reportChord\(/);
    expect(telling).toMatch(/webContents\.send\("access:stop-keys", /);
    expect([...main.matchAll(/\btellChord\(/g)].length).toBeGreaterThanOrEqual(4);
    expect(preload).toMatch(/ipcRenderer\.on\("access:stop-keys", /);
  });
});
