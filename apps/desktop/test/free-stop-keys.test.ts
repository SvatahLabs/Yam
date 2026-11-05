/**
 * Yam frees the stop keys from GNOME, only on the person's click in its own
 * window (W5-1061; the owner, 2026-11-04: "Offer to free them").
 *
 * On GNOME Xorg, GNOME's default cycle-panels-backward holds
 * Ctrl+Alt+Shift+Esc, and Mutter takes the keys from Yam after any keyboard
 * change (g8, X RECORD). Main clears exactly the GNOME key or keys on the
 * chord — keeping any other accelerator they hold — registers Yam's chord
 * again and reports it. It refuses off Linux and without gsettings, and
 * answers only the main window's own frame. No gsettings runs here: the
 * runner is injected and records argv.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { freeFromMainWindow, freeStopKeys, type KeysFreed } from "../src/main/free-stop-keys.ts";
import type { GnomeShortcut } from "../src/main/residency.ts";

const WM = "org.gnome.desktop.wm.keybindings";
const CHORD = "'<Shift><Control><Alt>Escape'";

/** gsettings as GNOME answers it, with the chord on `held` until a `set` clears it; every argv recorded. */
function gnome(held: Record<string, string>, fail?: string): { run: (args: string[]) => Promise<string>; argv: string[][] } {
  const listing = { ...held };
  const argv: string[][] = [];
  return {
    argv,
    run: async (args) => {
      argv.push(args);
      if (args[0] === "--version") return "2.80.0\n";
      if (args[0] === "list-recursively") return Object.entries(listing).filter(([at]) => at.startsWith(`${args[1]} `)).map(([at, value]) => `${at} ${value}`).join("\n");
      if (args[0] === "set") {
        if (fail !== undefined) throw new Error(fail);
        listing[`${args[1]} ${args[2]}`] = args[3]!;
        return "";
      }
      throw new Error(`unexpected gsettings ${args.join(" ")}`);
    },
  };
}

function free(run: (args: string[]) => Promise<string>, platform: NodeJS.Platform = "linux"): { done: Promise<KeysFreed>; registered: number[]; reported: Array<[boolean, readonly GnomeShortcut[]]> } {
  const registered: number[] = [];
  const reported: Array<[boolean, readonly GnomeShortcut[]]> = [];
  const done = freeStopKeys({
    platform,
    run,
    register: () => registered.push(1) > 0,
    report: async (yes, found) => void reported.push([yes, found]),
  });
  return { done, registered, reported };
}

const sets = (argv: string[][]): string[][] => argv.filter((one) => one[0] === "set" || one[0] === "reset");

describe("freeing the stop keys from GNOME (W5-1061)", () => {
  it("clears exactly GNOME's shortcut on the chord, registers the chord again and reports the keys Yam's", async () => {
    const g = gnome({ [`${WM} cycle-panels-backward`]: `[${CHORD}]`, [`${WM} close`]: "['<Alt>F4']" });
    const { done, registered, reported } = free(g.run);
    const said = await done;
    expect(sets(g.argv)).toEqual([["set", WM, "cycle-panels-backward", "[]"]]);
    expect(registered).toHaveLength(1);
    expect(reported).toEqual([[true, []]]);
    expect(said).toMatchObject({ ok: true, registered: true, undo: [`gsettings reset ${WM} cycle-panels-backward`] });
  });

  it("keeps the other accelerators a shortcut holds besides the chord", async () => {
    const g = gnome({ [`${WM} cycle-panels-backward`]: `['<Super>Escape', ${CHORD}]` });
    await free(g.run).done;
    expect(sets(g.argv)).toEqual([["set", WM, "cycle-panels-backward", "['<Super>Escape']"]]);
  });

  it("refuses off Linux, and runs nothing", async () => {
    for (const platform of ["darwin", "win32"] as const) {
      const g = gnome({ [`${WM} cycle-panels-backward`]: `[${CHORD}]` });
      const { done, registered } = free(g.run, platform);
      const said = await done;
      expect(said.ok).toBe(false);
      expect(said.said).toMatch(/Linux/);
      expect(g.argv).toEqual([]);
      expect(registered).toEqual([]);
    }
  });

  it("refuses when gsettings is missing, and says so", async () => {
    const argv: string[][] = [];
    const missing = async (args: string[]): Promise<string> => {
      argv.push(args);
      throw Object.assign(new Error("spawn gsettings ENOENT"), { code: "ENOENT" });
    };
    const { done, registered } = free(missing);
    const said = await done;
    expect(said.ok).toBe(false);
    expect(said.said).toMatch(/gsettings is not on this computer/);
    expect(sets(argv)).toEqual([]);
    expect(registered).toEqual([]);
  });

  it("says what gsettings said when it fails", async () => {
    const g = gnome({ [`${WM} cycle-panels-backward`]: `[${CHORD}]` }, "No such key “cycle-panels-backward”");
    const said = await free(g.run).done;
    expect(said.ok).toBe(false);
    expect(said.said).toContain("No such key “cycle-panels-backward”");
    expect(said.undo).toEqual([]);
  });
});

describe("who can free the keys (W5-1061)", () => {
  const mainFrame = { name: "main frame" };
  const window = { webContents: { mainFrame } };
  const freed: KeysFreed = { ok: true, freed: [], undo: [], registered: true };

  it("answers the main window's own frame", async () => {
    let asked = 0;
    const said = await freeFromMainWindow({ sender: window.webContents, senderFrame: mainFrame }, window, async () => (asked++, freed));
    expect(asked).toBe(1);
    expect(said.ok).toBe(true);
  });

  it("refuses any other sender or frame, and frees nothing", async () => {
    let asked = 0;
    const other = { webContents: { mainFrame: {} } };
    for (const ask of [
      { sender: other.webContents, senderFrame: other.webContents.mainFrame },
      { sender: window.webContents, senderFrame: { name: "a frame inside" } },
      { sender: window.webContents, senderFrame: null },
    ]) {
      const said = await freeFromMainWindow(ask, window, async () => (asked++, freed));
      expect(said.ok).toBe(false);
      expect(said.said).toMatch(/only from Yam's own window/);
    }
    expect(await freeFromMainWindow({ sender: window.webContents, senderFrame: mainFrame }, undefined, async () => (asked++, freed))).toMatchObject({ ok: false });
    expect(asked).toBe(0);
  });

  it("is reached only through its own handler: never at start, from the tray, or by the service", () => {
    const main = readFileSync(new URL("../src/main/index.ts", import.meta.url), "utf8");
    const calls = [...main.matchAll(/freeStopKeys\(/g)];
    expect(calls).toHaveLength(1);
    const handler = main.indexOf(`ipcMain.handle("access:free-stop-keys"`);
    expect(handler).toBeGreaterThan(0);
    expect(calls[0]!.index! - handler).toBeLessThan(400);
    expect(main).not.toMatch(/"set",\s*schema|\["set"/);
  });
});
