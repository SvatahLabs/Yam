/**
 * Whether the tray is seen (W5-1317; vg/lin runL5 b3): on Ubuntu's GNOME with
 * the AppIndicator extension off, nothing on the session bus shows a tray
 * item (no org.kde.StatusNotifierWatcher). hasTray() took
 * XDG_CURRENT_DESKTOP "ubuntu:GNOME" to mean a tray, so closing Yam with an
 * attended grant live left it running with no window, no small window and
 * no mark in the top bar. Whether a tray is seen is the bus's to say where
 * it can; the desktop's name decides only when the bus cannot be asked.
 */
import { describe, expect, it } from "vitest";
import { trayIsSeen } from "../src/main/residency.js";

const UBUNTU = { XDG_CURRENT_DESKTOP: "ubuntu:GNOME", DESKTOP_SESSION: "ubuntu" };
const owner = (answer: boolean | undefined) => async (name: string) => {
  expect(name).toBe("org.kde.StatusNotifierWatcher");
  return answer;
};

describe("a tray is one the desktop shows (W5-1317)", () => {
  it("Ubuntu's GNOME with nothing watching tray items has none", async () => {
    expect(await trayIsSeen("linux", UBUNTU, owner(false))).toBe(false);
  });

  it("with the AppIndicator extension on, it has one", async () => {
    expect(await trayIsSeen("linux", UBUNTU, owner(true))).toBe(true);
  });

  it("stock GNOME with an extension that watches tray items has one", async () => {
    expect(await trayIsSeen("linux", { XDG_CURRENT_DESKTOP: "GNOME" }, owner(true))).toBe(true);
  });

  it("where the bus cannot be asked, the desktop's name decides, as before", async () => {
    expect(await trayIsSeen("linux", UBUNTU, owner(undefined))).toBe(true);
    expect(await trayIsSeen("linux", { XDG_CURRENT_DESKTOP: "GNOME" }, owner(undefined))).toBe(false);
    expect(await trayIsSeen("linux", UBUNTU, async () => Promise.reject(new Error("no gdbus")))).toBe(true);
  });

  it("macOS and Windows always have one, and the small window's switch still wins", async () => {
    const never = async (): Promise<boolean> => Promise.reject(new Error("not asked"));
    expect(await trayIsSeen("darwin", {}, never)).toBe(true);
    expect(await trayIsSeen("win32", {}, never)).toBe(true);
    expect(await trayIsSeen("linux", { ...UBUNTU, YAM_APP_SMALL_WINDOW: "1" }, owner(true))).toBe(false);
  });
});
