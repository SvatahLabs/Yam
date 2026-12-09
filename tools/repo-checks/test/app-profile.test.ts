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
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { launchSites, type LaunchSite } from "../src/launch-sites.js";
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

/** Every script under a directory, for the rules that hold of all of them. */
function scriptsUnder(dir: string): string[] {
  return readdirSync(fromRoot(dir), { recursive: true, encoding: "utf8" })
    .filter((one) => /\.(mjs|js|ts)$/.test(one) && !one.includes("node_modules") && !one.endsWith(".d.ts"))
    .map((one) => join(dir, one).split("\\").join("/"));
}

/**
 * Every file a harness is written in: the scripts, the evals, the desktop
 * app's own harnesses, and `yam eval self`'s launcher. The packages' test
 * suites are not here. The three whose tests start a broker or a service —
 * `packages/cli`, `packages/mcp`, `packages/surface-control` — name one of their
 * own for the whole suite in their vitest configuration (`YAM_BROKER_STATE_DIR`,
 * ended by `scripts/vitest-broker.mjs`), and what they spawn inherits it.
 */
function harnessFiles(): string[] {
  return [...scriptsUnder("scripts"), ...scriptsUnder("evals"), ...scriptsUnder("apps/desktop/test"), "packages/cli/src/commands/eval-self.ts"];
}

/** A profile of its own on the app's command line: `--user-data-dir`, or a throwaway profile's `args`. */
const PROFILE = /--user-data-dir=|\bprofile\.args\b/;

/**
 * A broker state and a stop registry of its own, named in the text: a
 * throwaway profile's (`profile.env`, `profile.openEnv`), one chosen for the
 * run (`suiteBroker()`, `ownBroker()`), or both variables — or, for the command
 * line, the state with `--registry`.
 */
function ownState(text: string): boolean {
  if (/\bprofile\.(?:env|openEnv)\b|\b(?:suiteBroker|ownBroker)\(\)/.test(text)) return true;
  return /\bYAM_BROKER_STATE_DIR\b/.test(text) && /\bYAM_STOP_REGISTRY\b|"--registry"/.test(text);
}

/** The command line's subcommands that run in the command and reach no broker. */
const IN_PROCESS = new Set(["doctor", "conform", "grant", "install-browser"]);

/** The command line's subcommands that start or reach a broker, or start a service that will. */
const REACHES = new Set(["serve", "ui", "access", "stop", "explore", "mcp"]);

/** Whether a way of running the command line starts or reaches a broker; one the source does not spell might. */
function reachesBroker(words: readonly string[] | undefined): boolean {
  if (words === undefined) return true;
  const [first, second] = words;
  if (first === "surface") return second === undefined || !IN_PROCESS.has(second);
  return first !== undefined && REACHES.has(first);
}

/** The launches of the packaged app, or of the development Electron that shares the person's profile. */
const APP_KINDS = new Set<LaunchSite["kind"]>(["open", "executable", "electron", "config"]);

/**
 * What is wrong with one launch, or `undefined` when nothing is (W2U-40):
 *
 * - the app, however it is started — `open -a`, its executable, the
 *   development Electron, or the `app.launch` of a configuration a harness
 *   writes for `yam` — carries a profile and a broker state and stop registry of
 *   its own in what *that call* hands it;
 * - the command line, where it starts or reaches a broker or a service, is
 *   given them, or inherits this process's environment after the run chose them;
 * - the MCP server is given an environment with Yam's variables in it —
 *   `yamEnvironment()`, or this process's — and the run chose its broker before;
 *   the SDK's default environment carries none of Yam's (W2-18).
 */
function wrongWith(site: LaunchSite): string | undefined {
  /** A broker state named without a stop registry beside it: its Stop still reaches every broker on the account. */
  const stateOnly = /\bYAM_BROKER_STATE_DIR\b/.test(site.handed);
  if (APP_KINDS.has(site.kind)) {
    if (!PROFILE.test(site.handed)) return "the app is started on the person's profile";
    if (ownState(site.handed)) return undefined;
    return stateOnly
      ? "the app has a broker state of its own but no stop registry, so its Stop reaches every broker on the person's account"
      : "the app's broker runs on the person's state, and its Stop reaches every broker on their account";
  }
  if (site.kind === "mcp") {
    if (site.env === undefined) return "the MCP server gets the SDK's default environment: none of Yam's variables, so the person's broker";
    if (ownState(site.env)) return undefined;
    if (!/\byamEnvironment\(\)|\.\.\.process\.env\b/.test(site.env)) return "the MCP server's environment has none of Yam's variables, so the person's broker";
    return site.chosen ? undefined : "the MCP server is handed Yam's variables, but the run never chose a broker of its own";
  }
  if (!site.subcommands.some(reachesBroker)) return undefined;
  if (ownState(site.handed)) return undefined;
  const inherits = site.env === undefined || /\.\.\.process\.env\b/.test(site.env);
  if (inherits && site.chosen) return undefined;
  if (stateOnly) return "the command line is given a broker state of its own but no stop registry, so its Stop reaches every broker on the person's account";
  if (!inherits) return "the command line is given an environment with no broker of its own in it";
  return "the command line inherits this process's environment, and the run never chose a broker of its own";
}

/**
 * Every harness starts what it starts on state of its own (W2-10, W2U-40).
 *
 * W2-10's check was a regular expression over each of seven files: did the
 * file name `YAM_BROKER_STATE_DIR` or a profile's environment *anywhere*. Wave
 * 2U's re-check took the broker hand-off out of yam-on-yam's `launch.mjs`, and
 * every check still passed — W2-18 had put `YAM_BROKER_STATE_DIR` into
 * `suiteBroker()` in the same file. And the seven were a list written by hand:
 * `app-launch-loop`, `desktop-conformance` (`pnpm conform:desktop`),
 * `self-relocalize`, `app-smoke` (`pnpm app:smoke`) and `self-record` started
 * the packaged app on the person's own profile and broker state, and were on
 * no list.
 *
 * So this reads every harness file and every launch in it, one call at a time
 * (`../src/launch-sites.ts`), and holds each call to `wrongWith`: what that call
 * hands the program it starts, not what the file says elsewhere.
 */
describe("every launch carries a profile and a broker of its own (W2-10, W2U-40)", () => {
  const found = harnessFiles().flatMap((path) => launchSites(fromRoot(path)).map((site) => ({ path, ...site })));
  const where = (site: (typeof found)[number]): string => `${site.path}:${site.line} — ${site.what}: ${wrongWith(site)}`;

  it("finds the launches it is about", () => {
    /*
     * A floor, not the list: a reading that stopped finding launches would
     * otherwise pass everything. Every launch below is one this check was
     * written against.
     */
    const at = (kind: LaunchSite["kind"]): string[] => [...new Set(found.filter((one) => one.kind === kind).map((one) => one.path))];
    expect(at("open")).toEqual(
      expect.arrayContaining([
        "evals/self/yam-on-yam/launch.mjs",
        "packages/cli/src/commands/eval-self.ts",
        "scripts/app-launch-loop.mjs",
        "scripts/desktop-conformance.mjs",
        "scripts/os-holder.mjs",
        "scripts/self-relocalize.mjs",
        "scripts/tree-agreement.mjs",
      ]),
    );
    expect(at("executable")).toEqual(
      expect.arrayContaining(["apps/desktop/test/shell.spec.ts", "scripts/app-launch-loop.mjs", "scripts/app-smoke.mjs", "scripts/desktop-conformance.mjs", "scripts/shoot-app.mjs"]),
    );
    expect(at("electron")).toEqual(expect.arrayContaining(["scripts/app-smoke.mjs", "scripts/desktop-grounding-cases.mjs", "scripts/record-desktop-tree.mjs"]));
    expect(at("config")).toEqual(expect.arrayContaining(["scripts/self-parity-bite.mjs", "scripts/self-record.mjs"]));
    expect(at("mcp")).toEqual(expect.arrayContaining(["evals/self/yam-on-yam/drivers.mjs", "scripts/front-door-self.mjs", "scripts/mcp-probe.mjs"]));
    expect(at("cli")).toEqual(
      expect.arrayContaining(["evals/self/yam-on-yam/drivers.mjs", "scripts/self-http.mjs", "scripts/self-sdk.mjs", "scripts/smoke-clients.mjs", "scripts/capture-tui.mjs"]),
    );
  });

  it("starts the packaged app on a profile, a broker state and a stop registry of its own", () => {
    const bare = found.filter((site) => APP_KINDS.has(site.kind) && wrongWith(site) !== undefined);
    expect(bare.map(where), "these start the app on the person's own profile or broker state").toEqual([]);
  });

  it("runs the command line, where it reaches a broker or a service, on a broker of its own", () => {
    const bare = found.filter((site) => site.kind === "cli" && wrongWith(site) !== undefined);
    expect(bare.map(where), "these run `yam` on the person's own broker").toEqual([]);
  });

  /*
   * What the reading cannot see: a command taken from a document at run time.
   * The surface quick start runs `examples/surface-control/README.md`'s
   * commands verbatim through `sh -c` — `yam surface connect` and the rest — so
   * it is named here and held to choosing a broker of its own, at the top of the
   * script, before it runs any of them.
   */
  it.each(["scripts/surface-quick-start.mjs"])("%s, which runs commands from a document, chooses its broker first", (path) => {
    expect(readFileSync(fromRoot(path), "utf8"), `${path} runs a document's \`yam surface\` commands on the person's broker`).toMatch(/^ownBroker\(\);$/m);
  });

  /*
   * The reading is per call, and these are the shapes that got past the file
   * regex or would have: written out small, so a change to the reading that
   * loses one fails here even if no harness has that shape today.
   */
  it("reads each call, not the file around it", () => {
    const dir = mkdtempSync(join(tmpdir(), "yam-launch-sites-"));
    const verdict = (source: string): Array<string | undefined> => {
      const path = join(dir, `case-${String(Math.random()).slice(2)}.mjs`);
      writeFileSync(path, source, "utf8");
      return launchSites(path).map((site) => wrongWith(site));
    };
    try {
      // The W2-10 survivor: a broker named for something else, and `open` handed none of it.
      expect(
        verdict(
          'const suite = { YAM_BROKER_STATE_DIR: "s", YAM_STOP_REGISTRY: "r" };\n' +
            'const args = ["-n", "-F"];\nargs.push("-a", BUNDLE, "--args", ...profile.args);\nspawnSync("open", args);\n',
        ),
      ).toEqual(["the app's broker runs on the person's state, and its Stop reaches every broker on their account"]);
      expect(verdict('const args = ["-n"];\nargs.push(...profile.openEnv);\nargs.push("-a", BUNDLE, "--args", ...profile.args);\nspawnSync("open", args);\n')).toEqual([undefined]);
      // The environment `open` is handed comes through the loop it is pushed in.
      expect(
        verdict(
          'const args = ["-n"];\nconst broker = profile.env;\nfor (const [k, v] of Object.entries(broker)) args.push("--env", `${k}=${v}`);\n' +
            'args.push("-a", BUNDLE, "--args", ...profile.args);\nspawnSync("open", args);\n',
        ),
      ).toEqual([undefined]);
      // A helper's subcommand is what its callers pass it, and a table's rows are read.
      const helper = 'const CLI = join(ROOT, "packages", "cli", "dist", "bin.js");\nconst yam = (...argv) => spawnSync(process.execPath, [CLI, ...argv]);\n';
      expect(verdict(`${helper}yam("serve", ".");\n`)).toEqual([
        "the command line inherits this process's environment, and the run never chose a broker of its own",
      ]);
      expect(verdict(`${helper}yam("compile", ".");\n`)).toEqual([undefined]);
      expect(verdict(`ownBroker();\n${helper}yam("serve", ".");\n`)).toEqual([undefined]);
      // A broker state with no stop registry beside it is half of one.
      expect(
        verdict('const CLI = join(ROOT, "packages", "cli", "dist", "bin.js");\nspawn(process.execPath, [CLI, "serve", "."], { env: { ...process.env, YAM_BROKER_STATE_DIR: dir } });\n'),
      ).toEqual(["the command line is given a broker state of its own but no stop registry, so its Stop reaches every broker on the person's account"]);
      expect(
        verdict(
          'const CLI = join(ROOT, "packages", "cli", "dist", "bin.js");\nfunction run(args) { spawn(process.execPath, [CLI, ...args], { env: { PATH: "/bin" } }); }\n' +
            'const checks = [{ args: ["lint", "."] }, { args: ["surface", "connect"] }];\nfor (const check of checks) run(check.args);\n',
        ),
      ).toEqual(["the command line is given an environment with no broker of its own in it"]);
      // The MCP server: the SDK's default environment is none of Yam's (W2-18).
      const transport = (env: string): string => `const t = new StdioClientTransport({ command: process.execPath, args: [MCP_SERVER], ${env} });\n`;
      expect(verdict(transport("env: { ...getDefaultEnvironment() }"))).toEqual([
        "the MCP server's environment has none of Yam's variables, so the person's broker",
      ]);
      expect(verdict(transport("stderr: \"ignore\""))).toEqual([
        "the MCP server gets the SDK's default environment: none of Yam's variables, so the person's broker",
      ]);
      expect(verdict(transport("env: { ...getDefaultEnvironment(), ...yamEnvironment() }"))).toEqual([
        "the MCP server is handed Yam's variables, but the run never chose a broker of its own",
      ]);
      expect(verdict(`function driver() {\n  suiteBroker();\n  ${transport("env: { ...getDefaultEnvironment(), ...yamEnvironment() }")}}\n`)).toEqual([undefined]);
      // Spawned rather than through the SDK, the server inherits this process's environment, as the command line does.
      expect(verdict('const MCP_SERVER = join(ROOT, "packages", "mcp", "dist", "bin.js");\nspawn(process.execPath, [MCP_SERVER]);\n')).toEqual([
        "the command line inherits this process's environment, and the run never chose a broker of its own",
      ]);
      // A configuration written for `yam` to launch the app from.
      expect(verdict('writeFileSync(join(p, "yam.config.yaml"), text.replace(/bundle: ".*"/, `bundle: ${bundle}`));\n')).toEqual([
        "the app is started on the person's profile",
      ]);
      expect(verdict('writeFileSync(join(p, "yam.config.yaml"), launchedOn(text, { bundle, args: profile.args, env: profile.env }));\n')).toEqual([undefined]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a throwaway profile carries both, inside itself, and its removal leaves nothing", async () => {
    const { throwawayProfile } = (await import(pathToFileURL(fromRoot("scripts", "lib", "app-profile.mjs")).href)) as {
      throwawayProfile(options?: { prefix?: string }): { dir: string; env?: Record<string, string>; openEnv?: string[]; remove(): void };
    };
    const profile = throwawayProfile({ prefix: "yam-profile-w2-10-" });
    try {
      expect(profile.env?.["YAM_BROKER_STATE_DIR"]?.startsWith(profile.dir)).toBe(true);
      expect(profile.env?.["YAM_STOP_REGISTRY"]?.startsWith(profile.dir)).toBe(true);
      // And a registry of its own inside its broker's state (W3A-05): the app's broker never joins the account's.
      expect(profile.env?.["YAM_TEST_REGISTRY"]?.startsWith(profile.env?.["YAM_BROKER_STATE_DIR"] ?? "?")).toBe(true);
      expect(profile.openEnv).toEqual([
        "--env",
        `YAM_BROKER_STATE_DIR=${profile.env?.["YAM_BROKER_STATE_DIR"]}`,
        "--env",
        `YAM_STOP_REGISTRY=${profile.env?.["YAM_STOP_REGISTRY"]}`,
        "--env",
        `YAM_TEST_REGISTRY=${profile.env?.["YAM_TEST_REGISTRY"]}`,
      ]);
    } finally {
      profile.remove();
    }
    expect(existsSync(profile.dir)).toBe(false);
  });

  /*
   * Ending only what it started. The harnesses used to quit "Yam" by its bundle
   * identifier and `pkill` the build's executable, which reach the person's own
   * Yam as readily; a profile's `quit()` reaches the processes that name it.
   * Two stand-ins here, one on the profile and one beside it, and only the
   * first may go. (Windows has no `ps`, and the harnesses keep their own route
   * there.)
   */
  it.skipIf(process.platform === "win32")("a profile's quit ends what was started on it, and nothing beside it", async () => {
    const { throwawayProfile } = (await import(pathToFileURL(fromRoot("scripts", "lib", "app-profile.mjs")).href)) as {
      throwawayProfile(options?: { prefix?: string }): {
        dir: string;
        processes(): number[];
        quit(options?: { gracefulMs?: number; signalMs?: number }): { gone: boolean; route: string; ms: number };
        remove(): void;
      };
    };
    const profile = throwawayProfile({ prefix: "yam-profile-quit-" });
    const elsewhere = mkdtempSync(join(tmpdir(), "yam-profile-bystander-"));
    const standIn = (dir: string) =>
      spawn(process.execPath, ["-e", "setTimeout(() => {}, 120000)", "--", `--user-data-dir=${dir}`], { stdio: "ignore" });
    const mine = standIn(profile.dir);
    const bystander = standIn(elsewhere);
    try {
      for (let waited = 0; waited < 5_000 && !profile.processes().includes(mine.pid!); waited += 100) {
        await new Promise((done) => setTimeout(done, 100));
      }
      expect(profile.processes()).toEqual([mine.pid]);
      const ended = profile.quit({ gracefulMs: 2_000, signalMs: 5_000 });
      expect(ended.gone).toBe(true);
      expect(["graceful", "signal"]).toContain(ended.route);
      expect(profile.processes()).toEqual([]);
      expect(bystander.exitCode, "a process on another profile was ended").toBeNull();
      expect(() => process.kill(bystander.pid!, 0), "a process on another profile was ended").not.toThrow();
    } finally {
      mine.kill("SIGKILL");
      bystander.kill("SIGKILL");
      profile.remove();
      rmSync(elsewhere, { recursive: true, force: true });
    }
  });

  /*
   * A profile goes only once nothing started on it is running (W2U-40b).
   *
   * CA-X07 gave the removal `maxRetries: 10, retryDelay: 200` against "an app
   * that is still quitting writes its caches". Node 22's `rmSync` lists a
   * directory once and then retries only its `rmdir`, so a file written after
   * the listing fails every retry, eleven seconds of them (W2U-22 measured it).
   * And `quit()` found the app's processes by the profile on their command
   * lines, which not every helper carries: an Electron app's audio and capture
   * services do not, and the app's group outlives the app.
   *
   * The stand-ins: an app named by `--user-data-dir`, whose helper — named by
   * nothing — adds a file to `Default` every 2 ms until it is killed; the same
   * helper left in the app's group after the app has died; and a broker in the
   * profile's broker state that does not go on SIGTERM. Each case asks that
   * `remove()` succeed, that the folder stay gone, and that nothing is left.
   */
  const WRITER = (marker: string): string =>
    `/* ${marker} */ const { mkdirSync, writeFileSync } = require("node:fs"); const { join } = require("node:path");` +
    ` const into = join(process.env.STAND_IN_PROFILE, process.env.STAND_IN_INTO ?? "Default"); let n = 0;` +
    ` if (process.env.STAND_IN_IGNORES_TERM === "1") process.on("SIGTERM", () => undefined);` +
    ` setInterval(() => { try { mkdirSync(into, { recursive: true }); writeFileSync(join(into, ".org.chromium.Chromium." + process.pid + "." + n++), "x"); } catch {} }, 2);`;
  const APP = (marker: string): string =>
    `/* ${marker} */ const { spawn } = require("node:child_process");` +
    ` const dir = process.argv.find((one) => one.startsWith("--user-data-dir=")).slice("--user-data-dir=".length);` +
    ` spawn(process.execPath, ["-e", process.env.STAND_IN_WRITER], { stdio: "ignore", env: { ...process.env, STAND_IN_PROFILE: dir } });` +
    ` setInterval(() => undefined, 1000);`;
  /** The stand-ins still running, by the marker in their code. */
  const running = (marker: string): number[] =>
    (spawnSync("pgrep", ["-f", marker], { encoding: "utf8" }).stdout ?? "")
      .split("\n")
      .map((one) => Number(one.trim()))
      .filter((one) => Number.isInteger(one) && one > 0);
  const until = async (condition: () => boolean, ms = 10_000): Promise<void> => {
    for (const deadline = Date.now() + ms; !condition(); ) {
      if (Date.now() > deadline) throw new Error("the stand-in never started writing");
      await new Promise((done) => setTimeout(done, 50));
    }
  };
  const written = (dir: string): number => (existsSync(dir) ? readdirSync(dir).length : 0);
  /** `remove()`, and what is left of the profile a moment later. */
  const removed = async (profile: { dir: string; remove(): void }, marker: string): Promise<{ error: string | undefined; ms: number; there: boolean; left: number[] }> => {
    const startedAt = Date.now();
    let error: string | undefined;
    try {
      profile.remove();
    } catch (caught) {
      error = caught instanceof Error ? caught.message : String(caught);
    }
    const ms = Date.now() - startedAt;
    await new Promise((done) => setTimeout(done, 300));
    return { error, ms, there: existsSync(profile.dir), left: running(marker) };
  };
  const profiles = async (): Promise<{ throwawayProfile(options?: { prefix?: string }): { dir: string; env: Record<string, string>; processes(): number[]; remove(): void } }> =>
    (await import(pathToFileURL(fromRoot("scripts", "lib", "app-profile.mjs")).href)) as never;

  it.skipIf(process.platform === "win32")("removes a profile only once the app and every process it started have gone (W2U-40b)", async () => {
    const profile = (await profiles()).throwawayProfile({ prefix: "yam-profile-writer-" });
    const marker = `w2u40b-${String(Math.random()).slice(2, 10)}`;
    const app = spawn(process.execPath, ["-e", APP(marker), "--", `--user-data-dir=${profile.dir}`], {
      stdio: "ignore",
      env: { ...process.env, STAND_IN_WRITER: WRITER(marker) },
    });
    try {
      await until(() => written(join(profile.dir, "Default")) > 3);
      const after = await removed(profile, marker);
      expect(after.error, `remove() failed after ${after.ms} ms`).toBeUndefined();
      expect(after.there, "something the app started still writes into its profile").toBe(false);
      expect(after.left, "the app or a process it started is still running").toEqual([]);
    } finally {
      app.kill("SIGKILL");
      for (const pid of running(marker)) process.kill(pid, "SIGKILL");
      rmSync(profile.dir, { recursive: true, force: true });
    }
  });

  it.skipIf(process.platform === "win32")("ends the helpers an app leaves in its group when the app goes first (W2U-40b)", async () => {
    const profile = (await profiles()).throwawayProfile({ prefix: "yam-profile-orphan-" });
    const marker = `w2u40b-${String(Math.random()).slice(2, 10)}`;
    // Detached: a group of its own, as LaunchServices gives an app.
    const app = spawn(process.execPath, ["-e", APP(marker), "--", `--user-data-dir=${profile.dir}`], {
      stdio: "ignore",
      detached: true,
      env: { ...process.env, STAND_IN_WRITER: WRITER(marker) },
    });
    try {
      await until(() => written(join(profile.dir, "Default")) > 3);
      expect(profile.processes(), "the profile does not see its app").toContain(app.pid);
      app.kill("SIGKILL");
      await until(() => app.exitCode !== null || app.signalCode !== null);
      const after = await removed(profile, marker);
      expect(after.error, `remove() failed after ${after.ms} ms`).toBeUndefined();
      expect(after.there, "a helper the app left behind still writes into its profile").toBe(false);
      expect(after.left, "a helper the app left behind is still running").toEqual([]);
    } finally {
      app.kill("SIGKILL");
      for (const pid of running(marker)) process.kill(pid, "SIGKILL");
      rmSync(profile.dir, { recursive: true, force: true });
    }
  });

  it.skipIf(process.platform === "win32")("waits for the profile's broker to go, and ends it if it will not, before the folder goes (W2U-40b)", async () => {
    const profile = (await profiles()).throwawayProfile({ prefix: "yam-profile-broker-" });
    const marker = `w2u40b-${String(Math.random()).slice(2, 10)}`;
    const state = profile.env["YAM_BROKER_STATE_DIR"]!;
    // A broker as the app's service starts it: its own command line, its descriptor in the state it writes to.
    const broker = spawn(process.execPath, ["-e", WRITER(marker), "surface", "broker"], {
      stdio: "ignore",
      env: { ...process.env, STAND_IN_PROFILE: profile.dir, STAND_IN_INTO: "broker", STAND_IN_IGNORES_TERM: "1" },
    });
    try {
      await until(() => written(state) > 3);
      writeFileSync(join(state, "broker.json"), `${JSON.stringify({ pid: broker.pid, url: "http://127.0.0.1:1", token: "t" })}\n`);
      const after = await removed(profile, marker);
      expect(after.error, `remove() failed after ${after.ms} ms`).toBeUndefined();
      expect(after.there, "the broker still writes into the profile's broker state").toBe(false);
      expect(after.left, "the profile's broker is still running").toEqual([]);
    } finally {
      broker.kill("SIGKILL");
      for (const pid of running(marker)) process.kill(pid, "SIGKILL");
      rmSync(profile.dir, { recursive: true, force: true });
    }
  });

  it.skipIf(process.platform === "win32")("sees a Yam it did not start, by the name the app is read by", async () => {
    const { yamsRunning } = (await import(pathToFileURL(fromRoot("scripts", "lib", "app-profile.mjs")).href)) as {
      yamsRunning(name?: string): Array<{ pid: number; command: string }>;
    };
    /*
     * A stand-in with a name of its own, so nothing else on the machine is
     * mistaken for it or by it: `sleep` run through a link, which the process
     * table names after the link (a copy of a system binary is not allowed to
     * run on macOS). On Linux it is Node through the link: Ubuntu 26.04's
     * coreutils is one binary that runs the tool its link is named after, so
     * `sleep` under another name exits at once (CI run 48127700207).
     */
    const dir = mkdtempSync(join(tmpdir(), "yam-running-"));
    const name = "w2u40probe";
    const linux = process.platform === "linux";
    symlinkSync(linux ? process.execPath : "/bin/sleep", join(dir, name));
    const standIn = spawn(join(dir, name), linux ? ["-e", "setTimeout(() => {}, 120_000)"] : ["120"], { stdio: "ignore" });
    try {
      let seen: Array<{ pid: number; command: string }> = [];
      for (let waited = 0; waited < 5_000 && seen.length === 0; waited += 100) {
        await new Promise((done) => setTimeout(done, 100));
        seen = yamsRunning(name);
      }
      expect(seen.map((one) => one.pid)).toEqual([standIn.pid]);
      expect(seen[0]?.command).toContain(name);
    } finally {
      standIn.kill("SIGKILL");
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("chooses a broker of the run's own for a harness with no app, and removes it with the run", () => {
    const helper = pathToFileURL(fromRoot("scripts", "lib", "app-profile.mjs")).href;
    const environment = { ...process.env };
    delete environment["YAM_BROKER_STATE_DIR"];
    delete environment["YAM_STOP_REGISTRY"];
    const chosen = (env: NodeJS.ProcessEnv): Record<string, string> => {
      const ran = spawnSync(
        process.execPath,
        ["--input-type=module", "-e", `const m = await import(${JSON.stringify(helper)}); const a = m.ownBroker(); const b = m.ownBroker(); console.log(JSON.stringify({ ...a, same: a === b, inherited: process.env.YAM_BROKER_STATE_DIR === a.YAM_BROKER_STATE_DIR }));`],
        { encoding: "utf8", env },
      );
      expect(ran.status, ran.stderr).toBe(0);
      return JSON.parse(ran.stdout.trim()) as Record<string, string>;
    };
    const made = chosen(environment);
    expect(made["YAM_BROKER_STATE_DIR"]?.startsWith(realpathSync(tmpdir())) || made["YAM_BROKER_STATE_DIR"]?.startsWith(tmpdir())).toBe(true);
    expect(made["YAM_STOP_REGISTRY"]).toBeDefined();
    expect(made["same"]).toBe(true);
    expect(made["inherited"]).toBe(true);
    // The folder it made for the state and the registry, which is what a run that forgot would leave.
    expect(existsSync(dirname(made["YAM_BROKER_STATE_DIR"]!)), "a broker state the run made is removed with it").toBe(false);

    // A run given a state keeps it, with a registry inside it.
    const given = mkdtempSync(join(tmpdir(), "yam-given-broker-"));
    try {
      const kept = chosen({ ...environment, YAM_BROKER_STATE_DIR: given });
      expect(kept["YAM_BROKER_STATE_DIR"]).toBe(given);
      expect(kept["YAM_STOP_REGISTRY"]).toBe(join(given, "registry"));
      expect(existsSync(given), "a state the run was given is not the run's to remove").toBe(true);
    } finally {
      rmSync(given, { recursive: true, force: true });
    }
  });
});

/**
 * No harness reaches into the person's own Yam folder, but one script, named
 * (W2U-40).
 *
 * `~/Library/Application Support/Yam` on macOS — `%APPDATA%\Yam` on Windows,
 * `~/.config/Yam` on Linux — is the person's profile, and on macOS their broker
 * state too. `app-launch-loop` read its debug log there and deleted it; it uses
 * its throwaway profile's now. One script reaches it on purpose:
 * `seed-app-recents.mjs` puts a project into the Recent list of the person who
 * runs it, for the accessibility side of `yam eval self`, which still starts the
 * app on the person's own profile (W2-06). It is named here with that reason,
 * and held to refusing under a test runner and without `--my-profile`.
 */
describe("no harness reaches into the person's own Yam folder, but the one named (W2U-40)", () => {
  const PERSONS_FOLDER = [/"Application Support",\s*"[Yy]am"/, /APPDATA[^\n]*"[Yy]am"/, /XDG_(?:CONFIG|STATE)_HOME[^\n]*"[Yy]am"/];
  const MAY_WRITE_THE_PERSONS_PROFILE = new Map([
    [
      "scripts/seed-app-recents.mjs",
      "it exists to put a project into the Recent list of the person running it: the accessibility side of `yam eval self` " +
        "still starts the app on their profile (W2-06). It refuses under a test runner, and without --my-profile.",
    ],
  ]);

  it("names the person's folder in no harness but the one that exists to write it", () => {
    const reaching = harnessFiles().filter((path) => PERSONS_FOLDER.some((pattern) => pattern.test(readFileSync(fromRoot(path), "utf8"))));
    expect(reaching.filter((path) => !MAY_WRITE_THE_PERSONS_PROFILE.has(path)), "these reach into the person's own Yam folder").toEqual([]);
    expect(reaching, "the named exception no longer reaches the person's folder; take it off the list").toEqual([...MAY_WRITE_THE_PERSONS_PROFILE.keys()]);
  });

  /*
   * Run with a home of its own, so that even a version of the script that
   * wrote anyway would write a throwaway folder rather than the person's.
   */
  it("and that one refuses under a test runner, and without being told", () => {
    const home = mkdtempSync(join(tmpdir(), "yam-seed-home-"));
    try {
      const run = (env: NodeJS.ProcessEnv, args: string[]) =>
        spawnSync(process.execPath, [fromRoot("scripts", "seed-app-recents.mjs"), ...args], {
          encoding: "utf8",
          env: { ...env, HOME: home, APPDATA: join(home, "AppData"), XDG_CONFIG_HOME: join(home, ".config") },
        });
      const underRunner = run({ ...process.env, VITEST: "true" }, ["--my-profile"]);
      expect(underRunner.status).toBe(2);
      expect(underRunner.stderr).toMatch(/test runner/);
      const outside = { ...process.env };
      for (const name of ["VITEST", "VITEST_POOL_ID", "VITEST_WORKER_ID", "JEST_WORKER_ID", "NODE_TEST_CONTEXT"]) delete outside[name];
      const unasked = run(outside, []);
      expect(unasked.status).toBe(2);
      expect(unasked.stderr).toMatch(/--my-profile/);
      expect(readdirSync(home), "it wrote a profile it was not told to").toEqual([]);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});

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

  /*
   * W2-18's own check asked only that the transport had an `env:` at all, and
   * `env: { ...getDefaultEnvironment() }` — an environment with none of Yam's
   * variables, which is W2-18's defect itself — passed every repo check. This
   * holds every MCP transport a harness opens to `wrongWith`: Yam's variables in
   * its environment, and a broker the run chose before it. `proto-walk.mjs` and
   * `ux-review.mjs` started the suite's server through `mcpDriver()` without
   * choosing one, so the driver chooses it now.
   */
  it("hands every MCP server it starts Yam's variables, and a broker the run chose", () => {
    const transports = harnessFiles().flatMap((path) =>
      launchSites(fromRoot(path))
        .filter((site) => site.kind === "mcp")
        .map((site) => ({ path, ...site })),
    );
    expect(transports.some((one) => one.path === "evals/self/yam-on-yam/drivers.mjs"), "the suite's MCP driver was not found").toBe(true);
    const bare = transports.filter((site) => wrongWith(site) !== undefined);
    expect(bare.map((site) => `${site.path}:${site.line} — ${wrongWith(site)}`), "the server starts on the person's broker").toEqual([]);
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
    expect(existsSync(dirname(chosen["YAM_BROKER_STATE_DIR"]!)), "a broker state the suite made is removed with it").toBe(false);
  });

  it("removes a broker it made even when the entry never stops it", () => {
    const launch = pathToFileURL(fromRoot("evals", "self", "yam-on-yam", "launch.mjs")).href;
    const environment = { ...process.env };
    delete environment["YAM_BROKER_STATE_DIR"];
    delete environment["YAM_STOP_REGISTRY"];
    const ran = spawnSync(
      process.execPath,
      ["--input-type=module", "-e", `const m = await import(${JSON.stringify(launch)}); console.log(JSON.stringify(m.suiteBroker()));`],
      { encoding: "utf8", env: environment },
    );
    expect(ran.status, ran.stderr).toBe(0);
    const chosen = JSON.parse(ran.stdout.trim()) as Record<string, string>;
    expect(existsSync(dirname(chosen["YAM_BROKER_STATE_DIR"]!)), "the suite's broker state outlived the run").toBe(false);
  });
});

