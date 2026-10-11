/**
 * Every harness that opens the app's debugging port gives it a profile of its
 * own (W1B-31).
 *
 * A packaged Yam refuses `--remote-debugging-port` unless the developer setting
 * is on in its profile (computer-control design §10.2, D11). Once that landed,
 * every harness that drove the packaged app was refused — "Yam did not start"
 * — and the only one that still ran did so by turning the setting on in the
 * person's own profile and putting it back. The owner's answer (2026-10-10):
 * each harness starts the app on a throwaway profile with the setting on, as a
 * person setting up a test would, and never touches the person's own.
 *
 * This reads every file that starts the app with a debugging port and holds
 * each to that: a profile of its own on the same command line, and no write to
 * the person's `developer.json`. A new harness that forgets either fails here
 * rather than on the first machine with a packaged build.
 */
import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { fromRoot } from "../src/repo.js";

/** Every place the desktop app is started with a debugging port. */
const HARNESSES = [
  "apps/desktop/test/shell.spec.ts",
  "evals/self/yam-on-yam/launch.mjs",
  "packages/cli/src/commands/eval-self.ts",
  "scripts/shoot-app.mjs",
  "scripts/tree-agreement.mjs",
  "scripts/record-desktop-tree.mjs",
  "scripts/desktop-grounding-cases.mjs",
] as const;

/** The lines that put a debugging port on the app's command line. */
function launches(source: string): string[] {
  return source.split("\n").filter((line) => /`--remote-debugging-port=\$\{/.test(line));
}

describe("the app's debugging port opens only on a profile of its own (W1B-31)", () => {
  it.each(HARNESSES)("%s starts the app with a throwaway profile", (path) => {
    const source = readFileSync(fromRoot(path), "utf8");
    const lines = launches(source);
    expect(lines.length, `${path} no longer opens a debugging port; take it off this list`).toBeGreaterThan(0);
    for (const line of lines) {
      expect(line, `${path}: the app is started with a debugging port and no profile of its own`).toMatch(
        /--user-data-dir=|profile\.args/,
      );
    }
  });

  it.each(HARNESSES)("%s never writes the person's developer setting", (path) => {
    const source = readFileSync(fromRoot(path), "utf8");
    expect(source).not.toMatch(/"Application Support",\s*"Yam"/);
    expect(source).not.toMatch(/homedir\(\)[^\n]*developer\.json/);
  });
});

/**
 * A profile of its own is not a broker of its own (W2-10).
 *
 * On macOS the person's broker state is `~/Library/Application Support/yam`,
 * the folder Yam's own profile is in, and the app's service starts its broker
 * there unless `YAM_BROKER_STATE_DIR` says otherwise. A harness that moved only
 * the profile still ran the app's broker on the person's state: its calls in
 * their audit, its broker in their registry, and its Stop — which, like
 * `yam stop`, reaches every broker on the account unless `YAM_STOP_REGISTRY`
 * narrows it — stopping every agent they had. `open` passes the app none of
 * the caller's environment, so a LaunchServices launch has to name both.
 */
describe("every harness gives the app a broker of its own (W2-10)", () => {
  it.each(HARNESSES)("%s gives the app a broker state and a stop registry of its own", (path) => {
    const source = readFileSync(fromRoot(path), "utf8");
    expect(source, `${path}: the app's broker runs on the person's broker state`).toMatch(/YAM_BROKER_STATE_DIR|profile\.(env|openEnv)\b/);
    expect(source, `${path}: the app's Stop reaches every broker on the person's account`).toMatch(/YAM_STOP_REGISTRY|profile\.(env|openEnv)\b/);
  });

  it("a throwaway profile carries both, inside itself, and its removal leaves nothing", async () => {
    const { throwawayProfile } = (await import(pathToFileURL(fromRoot("scripts", "lib", "app-profile.mjs")).href)) as {
      throwawayProfile(options?: { prefix?: string }): { dir: string; env?: Record<string, string>; openEnv?: string[]; remove(): void };
    };
    const profile = throwawayProfile({ prefix: "yam-profile-w2-10-" });
    try {
      expect(profile.env?.["YAM_BROKER_STATE_DIR"]?.startsWith(profile.dir)).toBe(true);
      expect(profile.env?.["YAM_STOP_REGISTRY"]?.startsWith(profile.dir)).toBe(true);
      expect(profile.openEnv).toEqual([
        "--env",
        `YAM_BROKER_STATE_DIR=${profile.env?.["YAM_BROKER_STATE_DIR"]}`,
        "--env",
        `YAM_STOP_REGISTRY=${profile.env?.["YAM_STOP_REGISTRY"]}`,
      ]);
    } finally {
      profile.remove();
    }
    expect(existsSync(profile.dir)).toBe(false);
  });
});
