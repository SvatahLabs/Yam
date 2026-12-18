import { spawnSync } from "node:child_process";
import { rmSync } from "node:fs";

/*
 * How a suite that started a broker of its own ends it and removes its state.
 *
 * A broker writes its audit as it stops. The suites used to send SIGTERM and
 * remove the directory at once, so the stopping broker could add a file
 * between rm's listing and its rmdir: ENOTEMPTY in `afterAll`, which fails the
 * file however its tests went (macOS CI, cockpit-request, 2026-12-14).
 * Node 22's `rmSync({ maxRetries })` does not help: checked against a writer
 * that outlives one pass, it failed every time with ENOTEMPTY.
 *
 * So: wait until the broker has exited, then remove, calling rmSync again
 * while something still adds files. Only teardown is retried here.
 */

const pause = (ms: number): void => {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
};

/*
 * A process that has exited but that nobody has reaped yet (a zombie) counts
 * as gone, as in ends-with.ts. A broker that is this process's own child stays
 * one for as long as this wait blocks the loop that would reap it.
 */
const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
  if (process.platform === "win32") return true;
  const stat = spawnSync("ps", ["-p", String(pid), "-o", "stat="], { encoding: "utf8" }).stdout.trim();
  return stat !== "" && !stat.startsWith("Z");
};

/** Sends SIGTERM and waits for the process to exit; SIGKILL after `deadlineMs`. */
export function endBroker(pid: number | undefined, deadlineMs = 10_000): void {
  if (pid === undefined) return;
  try {
    process.kill(pid, "SIGTERM");
  } catch {
    return; // Gone already.
  }
  const end = Date.now() + deadlineMs;
  while (alive(pid)) {
    if (Date.now() >= end) {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        // Gone between the two.
      }
      return;
    }
    pause(50);
  }
}

/** Removes a directory tree, trying again while something is still writing into it. */
export function removeTree(root: string, attempts = 10): void {
  for (let attempt = 1; ; attempt += 1) {
    try {
      rmSync(root, { recursive: true, force: true });
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if ((code !== "ENOTEMPTY" && code !== "EBUSY" && code !== "EPERM") || attempt >= attempts) throw error;
      pause(100 * attempt);
    }
  }
}
