#!/usr/bin/env node
/**
 * Package the app, as the product or as the suite's own build (T11.1, P10-F7).
 *
 *   node scripts/package-app.mjs            # apps/desktop/out,      "Yam"
 *   node scripts/package-app.mjs --test     # apps/desktop/out-test, "Yam Test"
 *                                           #   (on Linux out-test/yam-test-linux-<arch>/yam-test, W5-51)
 *   node scripts/package-app.mjs --make     # installers instead of a directory
 *
 * Electron Forge takes its configuration from a file and not from the command
 * line, so the only way to ask for a second identity is an environment
 * variable — and setting one inline in an npm script is not portable to
 * Windows, where the whole point of the desktop work is that it runs. One file
 * that sets it and spawns Forge is the portable version of `FOO=1 pnpm …`.
 *
 * Why the second identity exists: the Playwright cases and the desktop gate
 * both drive *a packaged app*, both stopped leftovers by executable path, and
 * both addressed the process called `Yam`. Run at the same time — which
 * is what `pnpm -r test` beside a gate run is — each stopped the other's
 * application mid-case, and the Phase 10 verification saw exactly that. With
 * its own product name, bundle identifier and output directory, the suite's
 * build is invisible to the gate, to a person's own app, and to `pkill -f`.
 */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnPnpmSync } from "./lib/pnpm.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const APP_DIR = join(ROOT, "apps", "desktop");
const args = process.argv.slice(2);
const test = args.includes("--test");
const command = args.includes("--make") ? "make" : "package";

// `stage-capture-helper` builds the macOS capture helper Forge puts in Contents/Helpers; off macOS it does nothing.
for (const step of [["ensure-electron"], ["stage-cli"], ["stage-capture-helper"]]) {
  const ran = spawnPnpmSync(["run", ...step], { cwd: APP_DIR, stdio: "inherit" });
  if (ran.status !== 0) process.exit(ran.status ?? 1);
}

const forge = spawnPnpmSync(["exec", "electron-forge", command], {
  cwd: APP_DIR,
  stdio: "inherit",
  env: { ...process.env, ...(test ? { YAM_APP_TEST_BUILD: "1" } : {}) },
});
process.exit(forge.status ?? 1);
