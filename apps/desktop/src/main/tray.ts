/**
 * The tray's menu, set on the tray (W5-53's menu; W5-840).
 *
 * On GNOME 46, with Ubuntu's appindicator extension, neither a left nor a
 * right click on Yam's icon drew a menu, though D-Bus held its five items
 * (GetLayout on /org/chromium/DbusMenu): "Stop every agent" could not be
 * reached from the tray (g4+2). The app replaced the whole menu on each of
 * the tray's clicks, and on every access or agent event whatever it said.
 * Electron's tray on Linux is a StatusNotifierItem whose menu the shell reads
 * over D-Bus: a click there is an activation (Electron's own words), which
 * comes as the shell opens the menu, and a menu replaced then is a layout the
 * shell has not read. So the menu is set as the tray is made, replaced only
 * when what it says changed, and on Linux never on a click. On macOS and
 * Windows a click still reads the status again, and replaces nothing unless
 * it changed.
 */
import type { TrayLine } from "./residency.js";

/** What of Electron's Tray the menu uses: a seam, so a test records what is set on it and in what order. */
export interface TrayLike<M> {
  setContextMenu(menu: M): void;
  setToolTip(text: string): void;
  on(event: "click", listener: () => void): unknown;
}

export interface ShownTrayMenu {
  /** Show these lines: a new menu only when they differ from what the tray shows. */
  show(lines: readonly TrayLine[]): void;
}

export function trayMenuFor<M>(
  tray: TrayLike<M>,
  options: {
    readonly platform: NodeJS.Platform;
    /** The platform's menu from the lines: Electron's `Menu.buildFromTemplate`, in the app. */
    readonly build: (lines: readonly TrayLine[]) => M;
    /** Read the status again and show it: on a click, where a click is the person's and not the shell's. */
    readonly refresh: () => void;
    /** What the menu says as the tray is made. */
    readonly lines: readonly TrayLine[];
  },
): ShownTrayMenu {
  let shown: string | undefined;
  const show = (lines: readonly TrayLine[]): void => {
    const said = JSON.stringify(lines);
    if (said === shown) return;
    shown = said;
    tray.setToolTip(`Yam · ${lines[0]?.label ?? ""}`);
    tray.setContextMenu(options.build(lines));
  };
  show(options.lines);
  if (options.platform !== "linux") tray.on("click", options.refresh);
  return { show };
}
