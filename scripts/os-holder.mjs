#!/usr/bin/env node
/**
 * Which program holds the operating system's permissions, for a broker the
 * app starts and for one a terminal starts (PA-12, CA-U06). macOS only.
 *
 *   node scripts/os-holder.mjs [--app <path to Yam Test.app>]
 *
 * macOS attaches Accessibility and Screen Recording to the *responsible*
 * program, and hands responsibility down only from an application launchd
 * started. So the app is launched as a person launches it — through
 * LaunchServices, `open -n` — with a profile, a broker state and a registry of
 * this script's own, and its broker is asked, as a person at a terminal, for
 * its rows (`yam access os --json`). Then the same of a broker this script
 * starts from the terminal. Expected: the app's broker is held by Yam and may
 * ask; the terminal's is not, and may not. Nothing is asked of macOS: an ask
 * is once per program, ever, and is the owner's to spend.
 *
 * Everything started here is stopped before it exits.
 */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const CLI = join(ROOT, "packages", "cli", "dist", "bin.js");
const RUN_IN_PTY = join(ROOT, "packages", "surface-control", "test", "fixtures", "run-in-pty.py");
const args = process.argv.slice(2);
const outTest = join(ROOT, "apps", "desktop", "out-test");
const APP = args.includes("--app")
  ? args[args.indexOf("--app") + 1]
  : existsSync(outTest)
      ? readdirSync(outTest).map((one) => join(outTest, one, "Yam Test.app")).find((one) => existsSync(one))
      : undefined;
if (process.platform !== "darwin") {
  process.stdout.write("macOS only: elsewhere no program holds these permissions.\n");
  process.exit(0);
}
if (APP === undefined || !existsSync(APP)) {
  process.stderr.write("No packaged test app: run pnpm --filter @svatah/yam-desktop package:test first.\n");
  process.exit(2);
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const root = mkdtempSync(join(tmpdir(), "yam-os-holder-"));
const kill = (pid) => {
  try {
    process.kill(pid, "SIGTERM");
  } catch {
    // Gone.
  }
};

/** `yam access os --json` as a person, in a terminal of its own, against one broker state. */
function rowsOf(state, registry) {
  const ran = spawnSync("python3", ["-I", RUN_IN_PTY, "/bin/sh", "-c", 'exec "$@" 2>/dev/null', "sh", process.execPath, CLI, "access", "os", "--json", "--registry", registry], {
    encoding: "utf8",
    env: { ...process.env, YAM_BROKER_STATE_DIR: state },
    timeout: 60_000,
  });
  return JSON.parse((ran.stdout ?? "").replace(/\r\n/g, "\n")).rows;
}

async function brokerPid(state) {
  const file = join(state, "broker.json");
  for (let waited = 0; !existsSync(file) && waited < 60_000; waited += 250) await sleep(250);
  return JSON.parse(readFileSync(file, "utf8")).pid;
}

const results = [];
const started = [];
try {
  /* The app, as a person opens it. */
  const appState = join(root, "app-state");
  const appRegistry = join(root, "app-registry");
  const profile = join(root, "profile");
  execFileSync("open", ["-n", "-g", "-a", APP, "--env", `YAM_BROKER_STATE_DIR=${appState}`, "--env", `YAM_STOP_REGISTRY=${appRegistry}`, "--args", `--user-data-dir=${profile}`]);
  let appPid;
  for (let waited = 0; appPid === undefined && waited < 30_000; waited += 250) {
    const found = spawnSync("pgrep", ["-f", "--", `--user-data-dir=${profile}`], { encoding: "utf8" }).stdout.trim().split("\n").filter(Boolean);
    appPid = found.length > 0 ? Number(found[0]) : undefined;
    if (appPid === undefined) await sleep(250);
  }
  if (appPid === undefined) throw new Error("the app did not start");
  started.push(appPid);
  const appBroker = await brokerPid(appState);
  started.push(appBroker);
  results.push({ started: "by the app, through LaunchServices", rows: rowsOf(appState, appRegistry) });

  /* A broker a terminal starts. */
  const termState = join(root, "terminal-state");
  const termRegistry = join(root, "terminal-registry");
  const terminal = spawn(process.execPath, [CLI, "surface", "broker", "--registry", termRegistry], {
    stdio: "ignore",
    env: { ...process.env, YAM_BROKER_STATE_DIR: termState },
  });
  started.push(terminal.pid);
  started.push(await brokerPid(termState));
  results.push({ started: "from a terminal", rows: rowsOf(termState, termRegistry) });
} finally {
  // The app first, so that its service does not start another broker; then the rest, children included.
  for (const pid of started) {
    for (const child of spawnSync("pgrep", ["-P", String(pid)], { encoding: "utf8" }).stdout.trim().split("\n").filter(Boolean)) kill(Number(child));
    kill(pid);
  }
  await sleep(1_000);
  rmSync(root, { recursive: true, force: true });
}

for (const one of results) {
  process.stdout.write(`broker started ${one.started}:\n`);
  for (const row of one.rows) {
    process.stdout.write(`  ${row.permission}: ${row.state}, held by ${row.holder?.program ?? "?"}${row.holder?.isYam ? " (Yam)" : " (not Yam)"}, may ask: ${row.canRequest ? "yes" : "no"}\n`);
  }
}
const [app, terminal] = results;
const ok =
  app !== undefined &&
  terminal !== undefined &&
  app.rows.length > 0 &&
  app.rows.every((row) => row.holder?.isYam === true) &&
  terminal.rows.every((row) => row.holder?.isYam !== true && row.canRequest !== true);
process.stdout.write(ok ? "as expected: the app's broker is held by Yam, the terminal's is not\n" : "NOT as expected\n");
process.exit(ok ? 0 : 1);
