/**
 * What a suite file starts outside its own process tree, ended with it
 * (W4-80).
 *
 * A broker is started detached, as it must be: it outlives the command that
 * needed it. So when a suite file is killed, or its `afterAll` times out before
 * it ends the broker, nothing ends it, and it stays running, re-parented to 1,
 * with whatever it was driving. A watcher of its own — detached too, so the
 * signal that kills the file's process group does not reach it — looks at the
 * test process twice a second. Once that is gone, however it went, it ends
 * the broker the file's state names now (`broker.json`: a broker a stop
 * re-spawned is not the pid the file started) and each pid it was given. Once
 * the file has cleaned up — those pids ended and its state removed — it ends
 * itself and touches nothing.
 *
 * Nothing else is ended: a pid only while it is the process it was (the same
 * start time), the state's broker only while its command is a broker's. A
 * process that has ended but that nobody reaps (a zombie, as under a
 * container's init that does not) counts as gone.
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";

const WATCHER = String.raw`
const { execFileSync } = require("node:child_process");
const { existsSync, readFileSync } = require("node:fs");
const { join } = require("node:path");
const [watched, stateDir, ends] = JSON.parse(process.argv[1]);
const ps = (pid, field) => { try { return execFileSync("ps", ["-p", String(pid), "-o", field + "="], { encoding: "utf8" }).trim(); } catch { return ""; } };
const gone = (pid) => {
  try { process.kill(pid, 0); } catch (error) { if (error.code !== "EPERM") return true; }
  return ps(pid, "stat").startsWith("Z");
};
const end = (pid) => { try { process.kill(pid, "SIGCONT"); process.kill(pid, "SIGTERM"); } catch {} };
setInterval(() => {
  const left = ends.filter((one) => !gone(one.pid));
  if (!gone(watched)) {
    if (left.length === 0 && (stateDir === null || !existsSync(stateDir))) process.exit(0);
    return;
  }
  for (const one of left) if (one.start !== "" && ps(one.pid, "lstart") === one.start) end(one.pid);
  if (stateDir !== null) {
    let pid;
    try { pid = JSON.parse(readFileSync(join(stateDir, "broker.json"), "utf8")).pid; } catch {}
    if (Number.isInteger(pid) && !gone(pid) && ps(pid, "args").includes("surface broker")) end(pid);
  }
  process.exit(0);
}, 500);
`;

/** When the process started, as `ps` says: what tells it from a later one with the same pid. */
function startOf(pid: number): string {
  return spawnSync("ps", ["-p", String(pid), "-o", "lstart="], { encoding: "utf8" }).stdout?.trim() ?? "";
}

/**
 * End the broker `stateDir` names, and `pids`, with the test process
 * (`watched`: this one, unless a test says otherwise). The watcher is
 * returned, for a test to see it end.
 */
export function endWithThisProcess(what: { readonly stateDir?: string; readonly pids?: readonly number[] }, watched: number = process.pid): ChildProcess {
  const ends = (what.pids ?? []).map((pid) => ({ pid, start: startOf(pid) }));
  const watcher = spawn(process.execPath, ["-e", WATCHER, JSON.stringify([watched, what.stateDir ?? null, ends])], { detached: true, stdio: "ignore" });
  watcher.unref();
  return watcher;
}
