import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import type { AdapterProbeAnswer } from "@svatah/yam-surface";

/**
 * The command that installs a browser for this Playwright (PK-03): pinned,
 * because a bare `npx playwright install` resolves whichever Playwright npx
 * finds, and another version wants another browser build.
 */
function installChromium(version: string): string {
  return /^\d+\.\d+\.\d+/.test(version) ? `npx playwright@${version} install chromium` : "npx playwright install chromium";
}

/**
 * Whether the browser this adapter launches is installed (W5-1088's cause),
 * asked of the playwright this adapter resolves — the one `./surface.js`
 * launches with — and not of one another package resolves, whose browser may
 * be another path. Loaded only when asked: naming the adapter stays cheap.
 */
export async function probePlaywright(
  load: () => Promise<{ chromium: { executablePath(): string } }> = async () => (await import("playwright")) as never,
  manifest: () => { version?: unknown } = () => createRequire(import.meta.url)("playwright/package.json") as { version?: unknown },
): Promise<AdapterProbeAnswer> {
  let version = "installed";
  try {
    const read = manifest().version;
    if (typeof read === "string") version = read;
  } catch {
    // Its manifest is not exported: the version is not known, and the install command is the unpinned one.
  }
  try {
    const browser = (await load()).chromium.executablePath();
    if (browser !== "" && existsSync(browser)) return { present: true, version };
    return { present: false, version, reason: `Playwright ${version} is installed but has no browser to drive. Run \`${installChromium(version)}\`.` };
  } catch {
    return { present: false, version, reason: `Playwright ${version} is installed but could not say where its browser is. Run \`${installChromium(version)}\`.` };
  }
}
