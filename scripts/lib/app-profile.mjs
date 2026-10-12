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
 *
 * ## Ending what it started, and nothing else (W2U-40)
 *
 * The harnesses that `open` the app used to stop it by name: an Apple-event
 * `quit` to the bundle identifier `com.electron.yam`, then `pkill -f` this
 * build's executable. Both reach the person's own Yam as readily as the
 * harness's — the two share the name and the identifier, and a person may well
 * run this very build — and a harness that cleared the field before it started
 * quit the person's Yam to do it. A throwaway profile names the app it was
 * given to: its directory is on that app's command line, and on its helpers'
 * and its workspace service's. So `quit()` asks that app, by its process id, and
 * signals only the processes that name the profile; `remove()` ends whatever is
 * still running on the profile before the folder goes. And `yamsRunning()` lets a
 * harness see a Yam it did not start, and refuse to start beside it rather than
 * end it.
 *
 * ## A broker of its own without an app (W2U-40)
 *
 * A harness that starts no app but runs `yam serve`, `yam surface …`,
 * `yam access …` or the MCP server starts a broker all the same — the command
 * line and the service reach one on the first call that needs it — and with
 * nothing in the environment it is the person's. `ownBroker()` is that
 * harness's `throwawayProfile()`.
 */
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

/** A pause for the synchronous waits here, which also run from `process.on("exit")`. */
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** Every process on the machine with its command line. None on Windows, which has no `ps`. */
function commandLines() {
  if (process.platform === "win32") return [];
  const listed = spawnSync("ps", ["-A", "-ww", "-o", "pid=,command="], { encoding: "utf8" });
  return (listed.stdout ?? "").split("\n").flatMap((line) => {
    const match = /^\s*(\d+)\s+(.*)$/.exec(line);
    return match === null || Number(match[1]) === process.pid ? [] : [{ pid: Number(match[1]), command: match[2] }];
  });
}

/**
 * The app's graceful quit, addressed to one process.
 *
 * On macOS the Apple-event quit, through `NSRunningApplication` by process id
 * rather than `tell application id …` by bundle identifier, which LaunchServices
 * answers with whichever Yam it likes. Elsewhere `SIGTERM`, which the app turns
 * into the same quit (`process.on("SIGTERM")` in `apps/desktop/src/main/index.ts`).
 */
const TERMINATE =
  "ObjC.import('AppKit');function run(argv){" +
  "var a=$.NSRunningApplication.runningApplicationWithProcessIdentifier(parseInt(argv[0],10));" +
  "if(a.isNil())return 'not an application';return a.terminate?'asked':'refused';}";

function askToQuit(pid) {
  if (process.platform === "darwin") {
    spawnSync("osascript", ["-l", "JavaScript", "-e", TERMINATE, String(pid)], { encoding: "utf8", timeout: 10_000 });
    return;
  }
  try {
    process.kill(pid, "SIGTERM");
  } catch {
    // Already gone.
  }
}

/** Stop the broker a state directory's descriptor names, if one is running there. */
function stopBrokerIn(state) {
  try {
    process.kill(JSON.parse(readFileSync(join(state, "broker.json"), "utf8")).pid, "SIGTERM");
  } catch {
    // No broker started, or it has gone.
  }
}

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
 * `processes()`, `askToQuit()`, `signal()` and `quit()` reach only what was
 * started on this profile (W2U-40). On Windows, where there is no `ps` to read a
 * command line from, they find nothing, and a harness keeps its own route there.
 *
 * @param {{ recentProjects?: string[], prefix?: string }} [options]
 * @returns {{
 *   dir: string, args: string[], env: Record<string, string>, openEnv: string[],
 *   processes: () => number[], askToQuit: () => void, signal: (name: NodeJS.Signals) => void,
 *   quit: (options?: { gracefulMs?: number, signalMs?: number }) => { gone: boolean, route: string, ms: number },
 *   remove: () => void,
 * }}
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

  /** The directory as a path on a command line, not as the start of another one's name. */
  const names = (command) => command.includes(`${dir}/`) || command.includes(`${dir} `) || command.endsWith(dir);
  /** Everything started on this profile: the app, its helpers, the service in its workspace. */
  const processes = () => commandLines().filter((one) => names(one.command)).map((one) => one.pid);
  /** The app itself: the process given the profile, not a helper it started (`--type=`). */
  const apps = () =>
    commandLines()
      .filter((one) => (one.command.includes(`--user-data-dir=${dir} `) || one.command.endsWith(`--user-data-dir=${dir}`)) && !one.command.includes("--type="))
      .map((one) => one.pid);
  const askAppsToQuit = () => {
    for (const pid of apps()) askToQuit(pid);
  };
  const signal = (name) => {
    for (const pid of processes()) {
      try {
        process.kill(pid, name);
      } catch {
        // Already gone.
      }
    }
  };
  const goneWithin = (ms) => {
    const until = Date.now() + ms;
    while (processes().length > 0 && Date.now() < until) pause(250);
    return processes().length === 0;
  };

  /**
   * End what was started on this profile: the app's own quit, then `SIGTERM`,
   * then `SIGKILL`, each phase on its own clock, and back only when nothing of
   * the profile's is left or the last phase has had its say.
   */
  const quit = ({ gracefulMs = 10_000, signalMs = 15_000 } = {}) => {
    const startedAt = Date.now();
    if (processes().length === 0) return { gone: true, route: "nothing running", ms: 0 };
    askAppsToQuit();
    if (goneWithin(gracefulMs)) return { gone: true, route: "graceful", ms: Date.now() - startedAt };
    signal("SIGTERM");
    if (goneWithin(signalMs)) return { gone: true, route: "signal", ms: Date.now() - startedAt };
    signal("SIGKILL");
    return { gone: goneWithin(2_000), route: "SIGKILL", ms: Date.now() - startedAt };
  };

  return {
    dir,
    args: [`--user-data-dir=${dir}`],
    env,
    openEnv: Object.entries(env).flatMap(([name, value]) => ["--env", `${name}=${value}`]),
    processes,
    askToQuit: askAppsToQuit,
    signal,
    quit,
    remove: () => {
      // Whatever is still running on it first, so nothing is writing into a folder that is going.
      quit({ gracefulMs: 5_000, signalMs: 5_000 });
      // The app's broker can outlive the app's service by a moment: gone first, so it does not write into a removed state.
      stopBrokerIn(env.YAM_BROKER_STATE_DIR);
      // An app that is still quitting writes its caches as the folder goes (ENOTEMPTY, seen in wave 2U's shoot): retried, not given up on.
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    },
  };
}

/**
 * The copies of Yam running now, by the name the accessibility API knows the
 * app by (W2U-40).
 *
 * A desktop harness finds its app by that name — the probes, `yam surface
 * conform --process Yam`, and a session that attaches to whatever of that name
 * owns a window instead of launching its own — so beside the person's own Yam
 * it would read and drive theirs. It asks this before it starts, and refuses to
 * start beside one rather than quit something it did not start.
 *
 * @returns {{ pid: number, command: string }[]}
 */
export function yamsRunning(name = "Yam") {
  if (process.platform === "win32") return [];
  const found = spawnSync("pgrep", ["-x", name], { encoding: "utf8" });
  const pids = new Set(
    (found.stdout ?? "")
      .split("\n")
      .map((one) => Number(one.trim()))
      .filter((one) => Number.isInteger(one) && one > 0),
  );
  return commandLines().filter((one) => pids.has(one.pid));
}

/** What a harness says when it will not start beside a Yam it did not start. */
export function besideAnotherYam(what, others) {
  return (
    `${what} finds the app by its name, "Yam", and a Yam this run did not start is running:\n` +
    others.map((one) => `  ${one.pid}  ${one.command}`).join("\n") +
    "\nIt would read and drive that one, and it is not this run's to quit: it may be your own. " +
    "Quit it, and run this again."
  );
}

let chosen;

/**
 * A broker of the run's own, for everything it starts that inherits its
 * environment (W2U-40).
 *
 * The state and the stop registry go into `process.env`, which every child
 * spawned with it inherits; the two variables are returned for a child that is
 * not given it — `open`, and the MCP SDK's stdio transport, which starts its
 * server with a short list of the caller's variables and none of Yam's (W2-18).
 * A run that was given `YAM_BROKER_STATE_DIR` keeps it, as yam-on-yam's
 * `suiteBroker()` does; a state this makes is gone when the run is, its broker
 * stopped first. Calling it again answers the same broker.
 *
 * @returns {{ YAM_BROKER_STATE_DIR: string, YAM_STOP_REGISTRY: string }}
 */
export function ownBroker() {
  if (chosen !== undefined) return chosen;
  if ((process.env["YAM_BROKER_STATE_DIR"] ?? "").trim() === "") {
    const made = mkdtempSync(join(tmpdir(), "yam-own-broker-"));
    chmodSync(made, 0o700);
    process.env["YAM_BROKER_STATE_DIR"] = join(made, "state");
    process.env["YAM_STOP_REGISTRY"] = join(made, "registry");
    process.on("exit", () => {
      stopBrokerIn(join(made, "state"));
      rmSync(made, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    });
  }
  if ((process.env["YAM_STOP_REGISTRY"] ?? "").trim() === "") {
    process.env["YAM_STOP_REGISTRY"] = join(process.env["YAM_BROKER_STATE_DIR"], "registry");
  }
  chosen = { YAM_BROKER_STATE_DIR: process.env["YAM_BROKER_STATE_DIR"], YAM_STOP_REGISTRY: process.env["YAM_STOP_REGISTRY"] };
  return chosen;
}
