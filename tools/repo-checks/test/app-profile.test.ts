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
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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

/** Every script under a directory, for the rules that hold of all of them. */
function scriptsUnder(dir: string): string[] {
  return readdirSync(fromRoot(dir), { recursive: true, encoding: "utf8" })
    .filter((one) => /\.(mjs|js|ts)$/.test(one) && !one.includes("node_modules"))
    .map((one) => join(dir, one));
}

/**
 * The yam-on-yam suite keeps to a broker of its own (W2-18).
 *
 * The suite was written when the packaged app could only use the machine's one
 * broker, so it cleared the field with `pkill -f "surface broker"` and
 * `pkill -f "bin.js serve"` — every broker and service on the machine, the
 * person's and other sessions' alike — and its MCP server, which the SDK starts
 * with a short list of the caller's variables and none of Yam's, ran on the
 * person's own broker whatever the run was given: on 2026-10-10 a verification
 * run wrote 73 entries into the person's audit that way. W2-10 gave the app a
 * broker it can be told about; the suite now chooses one before anything
 * starts, gives it to its command line, its MCP server and the app alike, and
 * stops only what it started.
 */
describe("the yam-on-yam suite keeps to a broker of its own (W2-18)", () => {
  const SUITE = ["evals/self/yam-on-yam/run.mjs", "evals/self/yam-on-yam/app-walk.mjs"] as const;

  it("no eval or script stops a broker or service but its own", () => {
    const machineWide = [...scriptsUnder("evals"), ...scriptsUnder("scripts")].filter((path) =>
      /"pkill",\s*\[\s*"-f",\s*"(surface broker|bin\.js serve)"/.test(readFileSync(fromRoot(path), "utf8")),
    );
    expect(machineWide, "these kill every broker or service on the machine").toEqual([]);
  });

  it.each(SUITE)("%s chooses its broker before it starts one", (path) => {
    expect(readFileSync(fromRoot(path), "utf8")).toMatch(/\bsuiteBroker\(\)/);
  });

  it("its MCP server is given the suite's broker, which the SDK's default environment leaves out", () => {
    const source = readFileSync(fromRoot("evals", "self", "yam-on-yam", "drivers.mjs"), "utf8");
    const transport = source.slice(source.indexOf("new StdioClientTransport("));
    expect(transport.slice(0, transport.indexOf("});")), "the server starts on the person's broker").toMatch(/\benv:/);
  });

  it("with no broker given, it chooses a new one, never the person's", () => {
    const launch = pathToFileURL(fromRoot("evals", "self", "yam-on-yam", "launch.mjs")).href;
    const environment = { ...process.env };
    delete environment["YAM_BROKER_STATE_DIR"];
    delete environment["YAM_STOP_REGISTRY"];
    const ran = spawnSync(
      process.execPath,
      ["--input-type=module", "-e", `const m = await import(${JSON.stringify(launch)}); const b = m.suiteBroker(); console.log(JSON.stringify(b)); m.stopSuiteBroker();`],
      { encoding: "utf8", env: environment },
    );
    expect(ran.status, ran.stderr).toBe(0);
    const chosen = JSON.parse(ran.stdout.trim()) as Record<string, string>;
    expect(chosen["YAM_BROKER_STATE_DIR"]?.startsWith(realpathSync(tmpdir())) || chosen["YAM_BROKER_STATE_DIR"]?.startsWith(tmpdir())).toBe(true);
    expect(chosen["YAM_STOP_REGISTRY"]).toBeDefined();
    expect(existsSync(chosen["YAM_BROKER_STATE_DIR"]!), "a broker state the suite made is removed with it").toBe(false);
  });
});
