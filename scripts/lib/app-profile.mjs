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
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

/**
 * Make a throwaway profile with the developer setting on.
 *
 * It carries a broker of its own too (W2-10): `env` for a spawned app, and
 * `openEnv` for one `open` starts, since LaunchServices hands the app none of
 * the caller's environment. On macOS the person's broker state is
 * `~/Library/Application Support/yam` — the folder Yam's own profile is in —
 * and the app's service starts its broker there unless `YAM_BROKER_STATE_DIR`
 * moves it, so a profile alone still ran the harness's app on the person's
 * broker: its calls in their audit, its broker in their registry. And the
 * app's Stop, like `yam stop`, reaches every broker on the account unless
 * `YAM_STOP_REGISTRY` names a registry of its own.
 *
 * @param {{ recentProjects?: string[], prefix?: string }} [options]
 * @returns {{ dir: string, args: string[], env: Record<string, string>, openEnv: string[], remove: () => void }}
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
  const env = { YAM_BROKER_STATE_DIR: join(dir, "broker"), YAM_STOP_REGISTRY: join(dir, "stop-registry") };
  return {
    dir,
    args: [`--user-data-dir=${dir}`],
    env,
    openEnv: Object.entries(env).flatMap(([name, value]) => ["--env", `${name}=${value}`]),
    remove: () => {
      // The app's broker can outlive the app's service by a moment: gone first, so it does not write into a removed state.
      try {
        process.kill(JSON.parse(readFileSync(join(env.YAM_BROKER_STATE_DIR, "broker.json"), "utf8")).pid, "SIGTERM");
      } catch {
        // No broker started, or it went with the app.
      }
      // An app that is still quitting writes its caches as the folder goes (ENOTEMPTY, seen in wave 2U's shoot): retried, not given up on.
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    },
  };
}
