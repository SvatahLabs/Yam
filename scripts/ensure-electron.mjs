#!/usr/bin/env node
/**
 * Make sure Electron's runtime binary is on disk (T3.6).
 *
 * `electron`'s postinstall downloads the runtime, and under pnpm it does not
 * reliably run: `onlyBuiltDependencies` lists it, and a store hit still installs
 * the package without its binary. The failure is confusing — `electron-forge
 * package` gets a long way in and then cannot find an executable — and the fix
 * is one idempotent command, so the app's own scripts run it first rather than
 * leaving a person to discover it.
 *
 * `install.js` is Electron's own downloader: it checks `path.txt`, verifies the
 * checksum, and does nothing when the runtime is already there.
 *
 * **The download is tried three times.** It comes from GitHub's release host.
 * On the 2026-11-08 nightly, that host answered 504 to every job that packaged
 * the app, and nine CI jobs failed in "Package the app" or "Make" for a reason
 * no commit had. Only the download is retried. A checksum that does not match
 * fails all three attempts the same way. A run that needed a retry says so, and
 * on GitHub Actions it says so as a warning on the run.
 */
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";

const require_ = createRequire(import.meta.url);

let root;
try {
  root = dirname(require_.resolve("electron/package.json"));
} catch {
  process.stderr.write("`electron` is not installed. Run `pnpm install` first.\n");
  process.exit(1);
}

if (existsSync(join(root, "path.txt"))) process.exit(0);

const ATTEMPTS = 3;
const WAIT_S = [15, 45];

process.stderr.write("fetching the Electron runtime (first run only)…\n");
for (let attempt = 1; ; attempt++) {
  try {
    execFileSync(process.execPath, [join(root, "install.js")], { cwd: root, stdio: "inherit" });
  } catch (error) {
    if (attempt === ATTEMPTS) {
      process.stderr.write(`the Electron download failed ${ATTEMPTS} times; giving up\n`);
      process.exit(typeof error?.status === "number" && error.status !== 0 ? error.status : 1);
    }
    const wait = WAIT_S[attempt - 1];
    process.stderr.write(`the Electron download failed (attempt ${attempt} of ${ATTEMPTS}); trying again in ${wait} s\n`);
    await new Promise((resolve) => setTimeout(resolve, wait * 1000));
    continue;
  }
  if (attempt > 1) {
    const said = `the Electron runtime was fetched on attempt ${attempt} of ${ATTEMPTS}`;
    process.stderr.write(`${said}\n`);
    if (process.env["GITHUB_ACTIONS"] === "true") process.stdout.write(`::warning::${said}: the release host failed first.\n`);
  }
  break;
}
