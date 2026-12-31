/**
 * Deleting the throwaway profile of an app that was just told to stop.
 *
 * `yam eval self` deleted the profile straight after it sent `SIGTERM` to the
 * app's broker. A broker told to stop closes its sessions first, and the app's
 * helper processes can outlive the app's own; one that writes in the profile
 * while it is being deleted puts a file back, and the delete ends in
 * `ENOTEMPTY`. That error ended the whole command before it wrote its report
 * (CI run 52946310768, 2026-12-31).
 *
 * So: wait for them to end, delete, try again for a while, and never throw. A
 * folder left in the temporary directory is worth a sentence, not the result
 * of a run that took most of an hour.
 */
import { spawnSync } from "node:child_process";
import { rmSync } from "node:fs";

/** How long the processes get to end: the app allows its own service 8 s. */
const END_WITHIN_MS = 15_000;
/** How long the delete is tried for, once they have ended or their time is up. */
const DELETE_WITHIN_MS = 5_000;
const POLL_MS = 100;

/** Wait without giving the event loop a turn: the gate's sources are synchronous. */
function pause(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * The processes with this path on their command line: Electron hands
 * `--user-data-dir` to its helpers, so this finds those that outlive the app.
 */
export function processesNaming(path: string): number[] {
  const literal = path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return (spawnSync("pgrep", ["-f", literal], { encoding: "utf8" }).stdout ?? "")
    .split("\n")
    .filter((one) => one.trim() !== "")
    .map(Number);
}

/**
 * Delete `dir` once nothing in `running` is left, and say on `err` what could
 * not be done. Answers whether the folder is gone; it does not throw.
 */
export function deleteOnceEnded(options: {
  readonly dir: string;
  /** The processes that may still write there, asked again until there are none. */
  readonly running: () => readonly number[];
  readonly err: (line: string) => void;
  readonly endWithinMs?: number;
  readonly deleteWithinMs?: number;
}): boolean {
  const { dir, running, err } = options;

  const endWithinMs = options.endWithinMs ?? END_WITHIN_MS;
  const endBy = Date.now() + endWithinMs;
  let left = running();
  while (left.length > 0 && Date.now() < endBy) {
    pause(POLL_MS);
    left = running();
  }
  if (left.length > 0) {
    err(`  still running ${endWithinMs / 1000} s after being told to stop: process ${left.join(", ")}`);
  }

  /*
   * A loop of its own, not `rmSync`'s `maxRetries`: Node 22 lists a folder once
   * and then retries only the `rmdir`, so a file written after the listing
   * makes every retry fail the same way.
   */
  const deleteBy = Date.now() + (options.deleteWithinMs ?? DELETE_WITHIN_MS);
  for (;;) {
    try {
      rmSync(dir, { recursive: true, force: true });
      return true;
    } catch (error) {
      if (Date.now() >= deleteBy) {
        err(`  could not delete the throwaway profile ${dir}: ${error instanceof Error ? error.message : String(error)}`);
        return false;
      }
    }
    pause(POLL_MS);
  }
}
