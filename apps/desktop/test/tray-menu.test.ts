/**
 * The tray's menu on each desktop (W5-840; W5-53's menu).
 *
 * On GNOME 46 (Ubuntu's appindicator extension) neither a left nor a right
 * click on Yam's icon drew a menu, though D-Bus held its five items
 * (GetLayout on /org/chromium/DbusMenu), so "Stop every agent" could not be
 * reached from the tray (g4+2). The app replaced the whole menu on each of the
 * tray's clicks — on Linux an activation, which comes as the shell opens the
 * menu — and on every access or agent event, whatever it said. Electron's
 * Linux tray exports the menu over D-Bus, and a menu replaced while the shell
 * reads it is a new layout it has not read.
 *
 * Checked through the tray's seam: a fake Tray that records what is set on
 * it, and in what order. Nothing is drawn.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { trayMenu } from "../src/main/residency.js";
import { trayMenuFor, type TrayLike } from "../src/main/tray.js";
import type { TrayLine } from "../src/main/residency.js";

type Call = { readonly call: "setContextMenu"; readonly labels: readonly string[] } | { readonly call: "setToolTip"; readonly text: string } | { readonly call: "on"; readonly event: string };

const fakeTray = (): TrayLike<readonly TrayLine[]> & { calls: Call[]; click: () => void } => {
  const calls: Call[] = [];
  const listeners: Array<() => void> = [];
  return {
    calls,
    setContextMenu: (menu) => void calls.push({ call: "setContextMenu", labels: menu.map((line) => line.label) }),
    setToolTip: (text) => void calls.push({ call: "setToolTip", text }),
    on: (event, listener) => {
      calls.push({ call: "on", event });
      listeners.push(listener);
    },
    click: () => {
      for (const one of listeners) one();
    },
  };
};

const NOTHING_WAITING = trayMenu({ requests: [] });
const ONE_WAITING = trayMenu({ requests: [{ status: "pending" }] });
const STOPPED = trayMenu({ stop: { global: true }, you: { kind: "person" } });
const menus = (calls: readonly Call[]): Array<readonly string[]> => calls.flatMap((one) => (one.call === "setContextMenu" ? [one.labels] : []));

describe("the tray's menu (W5-840)", () => {
  it("is set as the tray is made, with its five items, before anyone clicks", () => {
    const tray = fakeTray();
    trayMenuFor(tray, { platform: "linux", build: (lines) => lines, refresh: () => undefined, lines: NOTHING_WAITING });
    expect(menus(tray.calls)).toEqual([["No request waiting", "Open Access", "Stop every agent", "Let agents act again", "Quit Yam"]]);
    expect(tray.calls[0]).toEqual({ call: "setToolTip", text: "Yam · No request waiting" });
  });

  it("on Linux, is not replaced by a click: the shell's activation comes as it opens the menu", () => {
    const tray = fakeTray();
    let refreshed = 0;
    trayMenuFor(tray, { platform: "linux", build: (lines) => lines, refresh: () => void (refreshed += 1), lines: NOTHING_WAITING });
    tray.click();
    expect(tray.calls.filter((one) => one.call === "on")).toEqual([]);
    expect(refreshed).toBe(0);
    expect(menus(tray.calls)).toHaveLength(1);
  });

  it("is replaced only when what it says changed, on every desktop", () => {
    for (const platform of ["linux", "darwin", "win32"] as const) {
      const tray = fakeTray();
      const shown = trayMenuFor(tray, { platform, build: (lines) => lines, refresh: () => undefined, lines: NOTHING_WAITING });
      // An access or agent event that changes nothing the menu says: the menu the shell may be reading stays.
      shown.show(trayMenu({ requests: [] }));
      shown.show(trayMenu({ requests: [{ status: "approved" }] }));
      expect(menus(tray.calls), platform).toHaveLength(1);
      // A request comes, then a stop: each is a new menu, in that order.
      shown.show(ONE_WAITING);
      shown.show(ONE_WAITING);
      shown.show(STOPPED);
      expect(menus(tray.calls).map((labels) => labels[0]), platform).toEqual(["No request waiting", "1 request waiting", "Agents are stopped"]);
      expect(tray.calls.filter((one) => one.call === "setToolTip").map((one) => (one as { text: string }).text), platform).toEqual(["Yam · No request waiting", "Yam · 1 request waiting", "Yam · Agents are stopped"]);
    }
  });

  it("on macOS and Windows, reads the status again on a click, and replaces the menu only if it changed", () => {
    for (const platform of ["darwin", "win32"] as const) {
      const tray = fakeTray();
      let now: readonly TrayLine[] = NOTHING_WAITING;
      const shown: ReturnType<typeof trayMenuFor> = trayMenuFor(tray, { platform, build: (lines) => lines, refresh: () => shown.show(now), lines: NOTHING_WAITING });
      expect(tray.calls.filter((one) => one.call === "on"), platform).toEqual([{ call: "on", event: "click" }]);
      tray.click();
      expect(menus(tray.calls), platform).toHaveLength(1);
      now = ONE_WAITING;
      tray.click();
      expect(menus(tray.calls).map((labels) => labels[0]), platform).toEqual(["No request waiting", "1 request waiting"]);
    }
  });

  it("is the only way the app's main process sets the tray's menu or listens to its clicks", () => {
    const main = readFileSync(join(import.meta.dirname, "..", "src", "main", "index.ts"), "utf8");
    expect(main).toMatch(/trayMenuFor\(/);
    expect(main).not.toMatch(/tray\??\.setContextMenu\(/);
    expect(main).not.toMatch(/tray\??\.on\("click"/);
  });
});
