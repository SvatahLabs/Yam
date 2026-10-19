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
 * given to: its directory is on that app's command line, and on most of its
 * helpers'. So `quit()` asks that app, by its process id, and signals only
 * what was started on the profile — the processes that name it, every process
 * they started, and the group the app leads (W2U-40b); `remove()` ends all of
 * that, and the profile's broker, before the folder goes, and says what it could
 * not end rather than removing around it. And `yamsRunning()` lets a harness see
 * a Yam it did not start, and refuse to start beside it rather than end it.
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
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

/** A pause for the synchronous waits here, which also run from `process.on("exit")`. */
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/**
 * Every running process on the machine: its id, its parent's, its group's, and
 * its command line. Not zombies, which write nothing, and not this process.
 * None on Windows, which has no `ps`.
 */
function processTable() {
  if (process.platform === "win32") return [];
  const listed = spawnSync("ps", ["-A", "-ww", "-o", "pid=,ppid=,pgid=,stat=,command="], { encoding: "utf8" });
  return (listed.stdout ?? "").split("\n").flatMap((line) => {
    const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(line);
    if (match === null || Number(match[1]) === process.pid || match[4].startsWith("Z")) return [];
    return [{ pid: Number(match[1]), ppid: Number(match[2]), pgid: Number(match[3]), command: match[5] }];
  });
}

/** Every running process with its command line. */
function commandLines() {
  return processTable().map(({ pid, command }) => ({ pid, command }));
}

/** Signal a process, if it is still there to signal. */
function signalOne(pid, name) {
  try {
    process.kill(pid, name);
  } catch {
    // It went between the look and the signal.
  }
}

/** Whether a process is still running, not a zombie. */
function runningNow(pid) {
  return processTable().some((one) => one.pid === pid);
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

/** The broker a state directory's descriptor names, when that process is still a broker. */
function brokerIn(state, table = processTable()) {
  let pid;
  try {
    pid = JSON.parse(readFileSync(join(state, "broker.json"), "utf8")).pid;
  } catch {
    return undefined;
  }
  // A descriptor outlives a broker that crashed, and its id can be anybody's by now.
  const one = table.find((each) => each.pid === pid);
  return one !== undefined && / surface broker\b/.test(one.command) ? one : undefined;
}

/**
 * End the broker a state directory's descriptor names, and wait until it has
 * gone (W2U-40b): `SIGTERM`, on which it takes its record out of the account's
 * registry and goes, then `SIGKILL` if it has not. Answers what is still
 * running, if anything is, so that a caller removes the state only once nothing
 * is writing into it.
 *
 * @param {string} state
 * @returns {{ pid: number, command: string } | undefined}
 */
export function endBrokerIn(state) {
  const broker = brokerIn(state);
  if (broker === undefined) return undefined;
  for (const [name, ms] of [["SIGTERM", 5_000], ["SIGKILL", 2_000]]) {
    signalOne(broker.pid, name);
    for (const until = Date.now() + ms; runningNow(broker.pid) && Date.now() < until; ) pause(50);
    if (!runningNow(broker.pid)) return undefined;
  }
  return broker;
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
 *   quit: (options?: { gracefulMs?: number, signalMs?: number }) => { gone: boolean, route: string, ms: number, left: { pid: number, command: string }[] },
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
  // And a registry of its own inside that state (W3A-05): the app's broker never joins the account's.
  const env = { YAM_BROKER_STATE_DIR: join(dir, "broker"), YAM_STOP_REGISTRY: join(dir, "stop-registry"), YAM_TEST_REGISTRY: join(dir, "broker", "registry") };

  /** The directory as a path on a command line, not as the start of another one's name. */
  const names = (command) => command.includes(`${dir}/`) || command.includes(`${dir} `) || command.endsWith(dir);

  /*
   * What was started on this profile, kept as it is seen (W2U-40b).
   *
   * Its name on a command line is not enough. Chromium passes `--user-data-dir`
   * to most of an app's helpers but not to all of them — an Electron app's
   * audio and video-capture services go without — and a helper outlives its app
   * by however long it takes to notice the app has gone, writing into the
   * profile all the while. So a process is the profile's when it names the
   * profile; when its parent is one of the profile's; or when it is in a process
   * group the app leads: an app LaunchServices starts leads a group of its own,
   * every helper it starts is in it, and stays in it after the app has gone.
   * A process is remembered once it has been seen, and forgotten once it has
   * gone, so that its id can be somebody else's later; a group likewise. The
   * profile's broker is not counted here: it runs in a session of its own, it
   * outlives the app on purpose, and `remove()` ends it on its own terms.
   */
  const seen = new Set();
  const groups = new Set();
  const started = () => {
    const table = processTable();
    const broker = brokerIn(env.YAM_BROKER_STATE_DIR, table)?.pid;
    const alive = new Set(table.map((one) => one.pid));
    for (const pid of [...seen]) if (!alive.has(pid)) seen.delete(pid);
    for (const group of [...groups]) if (!table.some((one) => one.pgid === group)) groups.delete(group);
    for (const one of table) {
      if (one.pid === broker || !names(one.command)) continue;
      seen.add(one.pid);
      if (one.pgid === one.pid) groups.add(one.pgid);
    }
    for (let grew = true; grew; ) {
      grew = false;
      for (const one of table) {
        if (seen.has(one.pid) || one.pid === broker) continue;
        if (seen.has(one.ppid) || groups.has(one.pgid)) {
          seen.add(one.pid);
          grew = true;
        }
      }
    }
    return table.filter((one) => seen.has(one.pid));
  };
  /** Everything started on this profile and running now: the app, every process it started, the service in its workspace. */
  const processes = () => started().map((one) => one.pid);
  /** The app itself: the process given the profile, not a helper it started (`--type=`). */
  const apps = () =>
    started()
      .filter((one) => (one.command.includes(`--user-data-dir=${dir} `) || one.command.endsWith(`--user-data-dir=${dir}`)) && !one.command.includes("--type="))
      .map((one) => one.pid);
  const askAppsToQuit = () => {
    for (const pid of apps()) askToQuit(pid);
  };
  const signal = (name) => {
    for (const one of started()) signalOne(one.pid, name);
  };
  const goneWithin = (ms) => {
    const until = Date.now() + ms;
    while (started().length > 0 && Date.now() < until) pause(100);
    return started().length === 0;
  };

  /**
   * End what was started on this profile: the app's own quit, then `SIGTERM`,
   * then `SIGKILL`, each phase on its own clock, and back only when nothing of
   * the profile's is left or the last phase has had its say — answering, then,
   * what is left. With no app to ask, as when it has died and left its helpers,
   * the signals come at once.
   */
  const quit = ({ gracefulMs = 10_000, signalMs = 15_000 } = {}) => {
    const startedAt = Date.now();
    const done = (gone, route) => ({ gone, route, ms: Date.now() - startedAt, left: gone ? [] : started().map(({ pid, command }) => ({ pid, command })) });
    if (started().length === 0) return { gone: true, route: "nothing running", ms: 0, left: [] };
    if (apps().length > 0) {
      askAppsToQuit();
      if (goneWithin(gracefulMs)) return done(true, "graceful");
    }
    signal("SIGTERM");
    if (goneWithin(signalMs)) return done(true, "signal");
    signal("SIGKILL");
    return done(goneWithin(5_000), "SIGKILL");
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
    /**
     * End everything started on the profile, then remove it once (W2U-40b).
     *
     * CA-X07 retried the removal instead, `maxRetries: 10, retryDelay: 200`,
     * against "an app that is still quitting writes its caches". The retries
     * could not help with that: Node's `rmSync` lists a directory once and
     * retries only its `rmdir`, so a file written after the listing fails every
     * retry, for eleven seconds. Nothing is writing once nothing started on the
     * profile is running, and then one removal is enough; if something cannot
     * be ended, this says what, and removes nothing.
     *
     * On Windows there is no `ps` to find what was started, and a harness ends
     * its app by its own route before this; the retries stay there for what
     * Node keeps them for, a handle Windows closes late.
     */
    remove: () => {
      if (process.platform === "win32") {
        rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
        return;
      }
      const ended = quit({ gracefulMs: 5_000, signalMs: 5_000 });
      const broker = endBrokerIn(env.YAM_BROKER_STATE_DIR);
      const left = [...ended.left, ...(broker === undefined ? [] : [broker])];
      if (left.length > 0) {
        throw new Error(
          `${dir} was not removed: what was started on it is still running after SIGKILL — ` +
            left.map(({ pid, command }) => `${pid} ${command}`).join("; "),
        );
      }
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch (error) {
        // Nothing started on it is running, so something else is writing into it: said, with what it wrote, not retried.
        const there = existsSync(dir) ? readdirSync(dir, { recursive: true }).slice(0, 8).join(", ") : "";
        throw new Error(`${dir} was not removed (${error.code ?? error.message}): something not started on it is still writing into it — ${there}`);
      }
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
 * ended and waited for first. Calling it again answers the same broker.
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
      // Its broker gone, and waited for, before its state goes: retries could not outlast a broker still writing (W2U-40b).
      const left = process.platform === "win32" ? undefined : endBrokerIn(join(made, "state"));
      if (left !== undefined) {
        process.stderr.write(`${made} was not removed: its broker is still running after SIGKILL — ${left.pid} ${left.command}\n`);
        if (process.exitCode === undefined || process.exitCode === 0) process.exitCode = 1;
        return;
      }
      rmSync(made, { recursive: true, force: true, ...(process.platform === "win32" ? { maxRetries: 10, retryDelay: 200 } : {}) });
    });
  }
  if ((process.env["YAM_STOP_REGISTRY"] ?? "").trim() === "") {
    process.env["YAM_STOP_REGISTRY"] = join(process.env["YAM_BROKER_STATE_DIR"], "registry");
  }
  chosen = { YAM_BROKER_STATE_DIR: process.env["YAM_BROKER_STATE_DIR"], YAM_STOP_REGISTRY: process.env["YAM_STOP_REGISTRY"] };
  return chosen;
}
