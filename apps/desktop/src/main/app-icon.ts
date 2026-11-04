/**
 * The icon a window carries of its own (W5-1058), without Electron.
 *
 * macOS and Windows take the app's icon from the bundle the packager made.
 * A Linux window has none unless it is given one, and GNOME drew a generic
 * gear for Yam in its dock: a build run from its folder has no desktop entry
 * for the shell to take an icon from. The packaged copy is the one
 * `forge.config.ts` carries beside the bundled CLI; a checkout uses the
 * vendored mark (`packages/ui/brand/`).
 */
import { join, resolve } from "node:path";

export function windowIcon(platform: NodeJS.Platform, packaged: boolean, resourcesPath: string, appPath: string): string | undefined {
  if (platform !== "linux") return undefined;
  return packaged ? join(resourcesPath, "app-icon.png") : resolve(appPath, "..", "..", "packages", "ui", "brand", "app-icon.png");
}
