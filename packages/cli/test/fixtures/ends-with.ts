/**
 * What a suite file starts outside its own process tree, ended with it
 * (W4-80).
 *
 * The same as packages/mcp/test/fixtures/ends-with.ts, whose test
 * (ends-with.test.ts) is this one's too: one package's tests do not import
 * another's.
 *
 * A broker is started detached, as it must be: it outlives the command that
 * needed it. So when a suite file is killed, or its `afterAll` times out before
 * it ends the broker, nothing ends it, and it stays running, re-parented to 1,
 * with whatever it was driving. A watcher of its own — detached too, so the
 * signal that kills the file's process group does not reach it — looks at the
 * test process twice a second. Once that is gone, however it went, it ends
 * the broker the file's state names now (`broker.json`: a broker a stop
 * re-spawned is not the pid the file started) and each pid it was given. Once
 * the file has cleaned up — those pids ended and its state, once there,
 * removed — it ends itself and touches nothing. A state not there yet is
 * waited for: a file may hand it over before its broker writes it.
 *
 * The run that started the test process is watched too. Killed as a person's
 * alarm kills it (`perl -e 'alarm 5; exec @ARGV' pnpm exec vitest run
 * <file>`), vitest's own process goes and the worker it forked for the file
 * does not: re-parented to 1, its loop spinning, it ran on for over a minute,
 * so the test process was not gone and nothing was ended. Once the run is
 * gone, the test process, an orphan nothing reads, is ended first, then what
 * it started. And the run's own broker (the `YAM_BROKER_STATE_DIR` the
 * package's vitest config names, which only the run's teardown ends) is
 * handed, once a run, to a watcher of the run: `endWithThisRun`.
 *
 * Nothing else is ended: a pid only while it is the process it was (the same
 * start time), the state's broker only while its command is a broker's. A
 * process that has ended but that nobody reaps (a zombie, as under a
 * container's init that does not) counts as gone.
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { closeSync, openSync } from "node:fs";

/** What a watcher is called, as `ps` shows it: no watcher ends another. */
const TITLE = "yam-ends-with-watcher";

const WATCHER = String.raw`
const { execFileSync } = require("node:child_process");
const { existsSync, readFileSync, rmSync } = require("node:fs");
const { join } = require("node:path");
const [watched, stateDir, ends, run, mark] = JSON.parse(process.argv[1]);
const ps = (pid, field) => { try { return execFileSync("ps", ["-p", String(pid), "-o", field + "="], { encoding: "utf8" }).trim(); } catch { return ""; } };
const gone = (pid) => {
  try { process.kill(pid, 0); } catch (error) { if (error.code !== "EPERM") return true; }
  return ps(pid, "stat").startsWith("Z");
};
const same = (one) => one.start !== "" && ps(one.pid, "lstart") === one.start;
const end = (pid) => { try { process.kill(pid, "SIGCONT"); process.kill(pid, "SIGTERM"); } catch {} };
const runGone = () => run !== null && (gone(run.pid) || !same(run));
// Every process under pid but a watcher: what the test process started and still holds.
const under = (pid) => {
  let rows = [];
  try { rows = execFileSync("ps", ["-A", "-o", "pid=,ppid="], { encoding: "utf8" }).trim().split("\n").map((row) => row.trim().split(/\s+/).map(Number)); } catch {}
  const found = [];
  for (let at = 0, from = [pid]; at < from.length; at += 1) for (const [one, parent] of rows) if (parent === from[at] && one !== process.pid) { from.push(one); found.push(one); }
  return found.filter((one) => !ps(one, "args").includes("${TITLE}")).map((one) => ({ pid: one, start: ps(one, "lstart") }));
};
const brokerOfState = () => {
  if (stateDir === null) return;
  let pid;
  try { pid = JSON.parse(readFileSync(join(stateDir, "broker.json"), "utf8")).pid; } catch {}
  if (Number.isInteger(pid) && !gone(pid) && ps(pid, "args").includes("surface broker")) end(pid);
};
let asked = 0;
let seen = false;
let ending = 0;
let lingers = 1;
const held = [];
setInterval(() => {
  if (ending === 0) {
    const left = ends.filter((one) => !gone(one.pid));
    if (stateDir !== null && existsSync(stateDir)) seen = true;
    if (!gone(watched.pid)) {
      if (!runGone()) {
        if (mark === null && (seen || ends.length > 0) && left.length === 0 && (stateDir === null || !existsSync(stateDir))) process.exit(0);
        return;
      }
      if (same(watched)) {
        for (const one of under(watched.pid)) if (!held.some((known) => known.pid === one.pid)) held.push(one);
        asked += 1;
        if (asked > 10) { try { process.kill(watched.pid, "SIGKILL"); } catch {} } else end(watched.pid);
        return;
      }
    }
    // A run that went may still have a command starting what it starts: ended for five seconds more.
    if (runGone() || mark !== null) lingers = 10;
  }
  for (const one of [...ends, ...held]) if (!gone(one.pid) && same(one)) end(one.pid);
  brokerOfState();
  ending += 1;
  if (ending < lingers) return;
  if (mark !== null) rmSync(mark, { force: true });
  process.exit(0);
}, 500);
`;

/** When the process started, as `ps` says: what tells it from a later one with the same pid. */
function startOf(pid: number): string {
  return spawnSync("ps", ["-p", String(pid), "-o", "lstart="], { encoding: "utf8" }).stdout?.trim() ?? "";
}

/** A pid with its start, to end it only while it is still that process. */
function identified(pid: number): { readonly pid: number; readonly start: string } {
  return { pid, start: startOf(pid) };
}

/**
 * The run this test process belongs to: vitest's own process, when this is a
 * worker it forked (its parent; a worker thread's process is the run's own).
 */
function thisRun(): number | undefined {
  return process.send !== undefined && process.ppid > 1 ? process.ppid : undefined;
}

/** The run's own broker state, as the package's vitest config set it before this file's tests could change it. */
const RUN_STATE = process.env["YAM_BROKER_STATE_DIR"];

function watch(watched: number, stateDir: string | null, pids: readonly number[], run: number | undefined, mark: string | null): ChildProcess {
  // A run whose start `ps` cannot read cannot be told from a later process with its pid: it is not watched.
  const theRun = run === undefined ? null : identified(run);
  const args = [identified(watched), stateDir, pids.map(identified), theRun === null || theRun.start === "" ? null : theRun, mark];
  const watcher = spawn(process.execPath, [`--title=${TITLE}`, "-e", WATCHER, JSON.stringify(args)], { detached: true, stdio: "ignore" });
  watcher.unref();
  return watcher;
}

/**
 * End the broker `stateDir` names, and `pids`, with the test process
 * (`watched`: this one, unless a test says otherwise) or with the run
 * (`run`: vitest's own process), whichever goes first; a test process left
 * running by a run that went is ended first. Given neither, it watches for
 * that orphan alone, until the test process ends. The run's own broker is
 * handed to `endWithThisRun` too. The watcher is returned, for a test to see
 * it end.
 */
export function endWithThisProcess(
  what: { readonly stateDir?: string; readonly pids?: readonly number[] },
  watched: number = process.pid,
  run: number | undefined = thisRun(),
): ChildProcess {
  if (watched === process.pid) endWithThisRun();
  return watch(watched, what.stateDir ?? null, what.pids ?? [], run, null);
}

/**
 * End the broker the run's own state names (`state`) once the run is gone,
 * not before: every file of the run shares it. One watcher a run, however
 * many files ask (`<state>.ends-with` says one is watching); `undefined` when
 * one already is, or there is no run state to watch.
 */
export function endWithThisRun(state: string | undefined = RUN_STATE, run: number = thisRun() ?? process.pid): ChildProcess | undefined {
  if (state === undefined || state.trim() === "") return undefined;
  const mark = `${state}.ends-with`;
  try {
    closeSync(openSync(mark, "wx"));
  } catch {
    return undefined;
  }
  return watch(run, state, [], undefined, mark);
}
