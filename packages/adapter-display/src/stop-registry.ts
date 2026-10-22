/**
 * The stop registry a screen helper's own chord reads (design §8; W3B-69):
 * the one `yam stop` and the service's stop read, so the chord stops every
 * broker state it names, as they do, and not only its own.
 *
 * The same rule as `@svatah/yam-surface-control`'s `registryDir`, which this
 * package cannot import: a suite's own (`YAM_STOP_REGISTRY`, as the service's
 * stop route reads it); else a test's own registry inside its moved state
 * (`YAM_TEST_REGISTRY`, W3A-05); else the account's, beside the canonical
 * state, from the account record rather than `$HOME`. A change to either
 * is a change to both; `test/x11-stop.test.ts` holds this one to the rule.
 */
import { userInfo } from "node:os";
import { join, resolve, sep } from "node:path";

export function stopRegistryDir(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string {
  const suite = env["YAM_STOP_REGISTRY"];
  if (suite !== undefined && suite !== "") return resolve(suite);
  const state = env["YAM_BROKER_STATE_DIR"];
  const asked = env["YAM_TEST_REGISTRY"];
  if (state !== undefined && state !== "" && asked !== undefined && asked !== "") {
    const root = resolve(state);
    if (asked === "1") return join(root, "registry");
    const dir = resolve(asked);
    if (dir.startsWith(`${root}${sep}`)) return dir;
  }
  const home = userInfo().homedir;
  const canonical =
    platform === "darwin"
      ? join(home, "Library", "Application Support", "yam")
      : platform === "win32"
        ? join(home, "AppData", "Roaming", "yam")
        : join(home, ".local", "state", "yam");
  return join(canonical, "brokers");
}
