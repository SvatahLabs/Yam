/**
 * A profile of its own for every harness that starts the app (W1B-31).
 *
 * A packaged Yam refuses a debugging port unless the developer setting is on
 * in its profile (computer-control design §10.2, D11): `developer.json`, beside
 * the preferences, in the directory Electron calls `userData`. Every harness
 * here drives the app over that port, so since D11 each one was refused —
 * "Yam did not start" — unless a person had turned the setting on in their own
 * profile, which is the one thing a test must not touch.
 *
 * So each run gets a throwaway profile, made the way a person setting up a test
 * would make one: a new directory, owner-only, with the setting on in it, given
 * to the app with `--user-data-dir`. The person's own profile — their setting,
 * their recent projects, their window size — is never read or written. The
 * setting counts only in this profile, so it opens nothing on the person's own
 * Yam. A harness that needs a project in the Recent list seeds it here too,
 * in the shape the app writes.
 *
 * The development Electron that two of the scripts start is not packaged and
 * is not refused, but it would otherwise share the person's profile, so it gets
 * one of these all the same.
 */
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

/**
 * Make a throwaway profile with the developer setting on.
 *
 * @param {{ recentProjects?: string[], prefix?: string }} [options]
 * @returns {{ dir: string, args: string[], remove: () => void }}
 */
export function throwawayProfile(options = {}) {
  const dir = mkdtempSync(join(tmpdir(), options.prefix ?? "yam-profile-"));
  chmodSync(dir, 0o700);
  const setting = join(dir, "developer.json");
  // Owner-only, or the app does not count it (`debuggingAllowed`).
  writeFileSync(setting, `${JSON.stringify({ allowDebugging: true })}\n`, { mode: 0o600 });
  chmodSync(setting, 0o600);
  if (options.recentProjects !== undefined) {
    writeFileSync(
      join(dir, "preferences.json"),
      `${JSON.stringify(
        {
          theme: "system",
          window: { width: 1280, height: 860 },
          recentProjects: options.recentProjects.map((one) => resolve(one)),
        },
        null,
        2,
      )}\n`,
      { mode: 0o600 },
    );
  }
  return {
    dir,
    args: [`--user-data-dir=${dir}`],
    remove: () => rmSync(dir, { recursive: true, force: true }),
  };
}
