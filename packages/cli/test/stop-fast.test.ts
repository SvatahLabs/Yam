/**
 * `yam stop` writes its stop before it loads the rest of the command line
 * (W3B-82; computer-control design §8, PA-08: every way of stopping within
 * 200 ms, from the trigger until nothing more reaches the screen).
 *
 * The executable imported every adapter — Playwright's, Appium's, the whole
 * command table — before it read the word `stop`: `yam --version` alone took
 * 449 ms, and the stop file was written 420–458 ms after the command started,
 * 2.4 s under load (the wave 3b checker "stop", step 7's `yamstop` trigger).
 *
 * What this holds is the robust half of that: a `yam stop` loads no module but
 * the ones that write the stop, signal and end the helpers and tell the
 * brokers; and the executable takes the short way only for a command line it
 * reads exactly as the argument parser would. A time would be the machine's load as much as the code's; which
 * modules ran is the code's alone. The time it took is printed beside it.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { stopPath } from "@svatah/yam-surface-control";
import { parseArgs, boolOption, stringOption } from "@svatah/yam-bindings-cli";
import { plainStop } from "../src/stop-argv.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const CLI = join(HERE, "..", "dist", "bin.js");
const posix = process.platform === "linux" || process.platform === "darwin";

/**
 * What a `yam stop` may load: this package, what writes and signals the stop
 * (surface-control), what ends a helper still holding a key (the display
 * adapter, W3A-30), the words it prints (screens), and what those stand on.
 */
const ALLOWED = new Set(["cli", "surface-control", "adapter-display", "screens", "contract", "schema", "surface"]);

/** Every module the process loads, and when, written as it exits. */
const HOOK = `
import { registerHooks } from "node:module";
import { writeFileSync } from "node:fs";
const loaded = [];
registerHooks({
  resolve(specifier, context, next) {
    const resolved = next(specifier, context);
    loaded.push({ url: resolved.url, ms: performance.now() });
    return resolved;
  },
});
process.on("exit", () => writeFileSync(process.env.STOP_FAST_LOADED, JSON.stringify({ origin: performance.timeOrigin, loaded })));
`;

let root: string;

beforeAll(() => {
  if (!posix) return;
  root = mkdtempSync(join(tmpdir(), "yam-stop-fast-"));
  writeFileSync(join(root, "hook.mjs"), HOOK);
});

afterAll(() => {
  if (posix) rmSync(root, { recursive: true, force: true });
});

/** A Yam package a URL is in, by its directory under `packages/` or its name under `@svatah/`. */
function yamPackage(url: string): string | undefined {
  return /\/packages\/([^/]+)\/dist\//.exec(url)?.[1] ?? /\/@svatah\/yam-([^/]+)\//.exec(url)?.[1];
}

describe.runIf(posix)("yam stop (W3B-82)", () => {
  it("writes the stop having loaded none of the adapters or the command table", () => {
    const state = join(root, "state");
    const out = join(root, "loaded.json");
    const ran = spawnSync(process.execPath, ["--import", join(root, "hook.mjs"), CLI, "stop", "--registry", join(root, "registry"), "--json"], {
      env: { ...process.env, YAM_BROKER_STATE_DIR: state, YAM_TEST_REGISTRY: "1", STOP_FAST_LOADED: out },
      encoding: "utf8",
    });
    expect(ran.status, ran.stderr).toBe(0);
    expect(JSON.parse(ran.stdout)).toMatchObject({ ok: true, stopped: "every agent" });
    const stop = JSON.parse(readFileSync(stopPath(state), "utf8")) as { global?: boolean; at?: string };
    expect(stop.global).toBe(true);

    const { origin, loaded } = JSON.parse(readFileSync(out, "utf8")) as { origin: number; loaded: Array<{ url: string; ms: number }> };
    const packages = [...new Set(loaded.map((one) => yamPackage(one.url)).filter((one): one is string => one !== undefined))];
    const extra = packages.filter((one) => !ALLOWED.has(one));
    expect(extra, `yam stop loaded ${extra.join(", ")}`).toEqual([]);
    // The command table and the bindings' whole command line, of which `stop` needs two small parts.
    const heavy = loaded.map((one) => one.url).filter((url) => /\/(cli|bindings-cli)\/dist\/index\.js$/.test(url) || /playwright|appium|webdriverio/.test(url));
    expect(heavy, `yam stop loaded ${heavy.join(", ")}`).toEqual([]);

    // The time, for the record: from the process's start to the stop on disk.
    if (stop.at !== undefined) console.log(`yam stop: the stop was written ${String(Date.parse(stop.at) - Math.round(origin))} ms after the process started`);
  }, 30_000);
});

describe("plainStop: the command lines the executable stops on without the parser (W3B-82)", () => {
  it("reads `stop` and its three options as parseArgs does", () => {
    const lines = [
      ["stop"],
      ["stop", "--json"],
      ["stop", "--agent", "a_1"],
      ["stop", "--agent=a_1", "--json"],
      ["stop", "--json", "--registry", "/tmp/r", "--agent", "Claude Code"],
      ["stop", "--registry=/tmp/r"],
    ];
    for (const argv of lines) {
      const parsed = parseArgs(argv);
      expect(plainStop(argv), argv.join(" ")).toEqual({
        ...(stringOption(parsed, "agent") === undefined ? {} : { agent: stringOption(parsed, "agent") }),
        ...(stringOption(parsed, "registry") === undefined ? {} : { registry: stringOption(parsed, "registry") }),
        json: boolOption(parsed, "json"),
      });
    }
  });

  it("leaves anything else to the whole command line", () => {
    for (const argv of [
      [],
      ["status"],
      ["access", "stop"],
      ["stop", "--help"],
      ["stop", "--version"],
      ["stop", "now"],
      ["stop", "--json", "false"],
      ["stop", "--json=false"],
      ["stop", "--json", "--json"],
      ["stop", "--agent"],
      ["stop", "--agent", "--json"],
      ["stop", "--agent", "a", "--agent", "b"],
      ["stop", "--registry", "/tmp/r", "extra"],
      ["stop", "--endpoint", "x"],
    ]) {
      expect(plainStop(argv), argv.join(" ")).toBeUndefined();
    }
  });
});
