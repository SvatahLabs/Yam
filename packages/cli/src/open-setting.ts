/**
 * Open an OS permission's setting (PA-12, CA-U06).
 *
 * The broker names the setting; the process a person is sitting at opens it:
 * the app's service for the Access screen — not the renderer, whose only door
 * is the preload bridge — and the command for `yam access os --open`. Only a
 * system-settings address is opened, whatever the answer held: this spawns the
 * platform's opener, and an `https:` or `file:` address is not a setting.
 */
import { spawn } from "node:child_process";

const SETTINGS = /^(x-apple\.systempreferences:|ms-settings:)/;

export function openSetting(
  url: unknown,
  platform: NodeJS.Platform = process.platform,
  run: (command: string, args: string[]) => void = (command, args) => {
    const child = spawn(command, args, { stdio: "ignore", detached: true });
    child.on("error", () => undefined);
    child.unref();
  },
): boolean {
  if (typeof url !== "string" || !SETTINGS.test(url)) return false;
  if (platform === "darwin") run("open", [url]);
  else if (platform === "win32") run("cmd", ["/c", "start", "", url]);
  else run("xdg-open", [url]);
  return true;
}
