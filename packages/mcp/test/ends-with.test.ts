/**
 * What a suite file starts outside its own process tree ends with it (W4-80).
 *
 * A broker a suite starts is detached, as it must be (it outlives the command
 * that started it), so nothing ends it with the test process: a file killed,
 * or whose `afterAll` timed out, left its broker running, re-parented to 1.
 * `endWithThisProcess` hands the file's broker state, and pids, to a watcher
 * of its own, which ends the broker the state names (a stop may have
 * re-spawned it) once the test process is gone, however it went, and ends
 * itself once the file has cleaned up.
 *
 * Shown failing first: without the watcher (no `endWithThisProcess`), the
 * stand-in broker outlives the stand-in test process killed with SIGKILL.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { endWithThisProcess } from "./fixtures/ends-with.js";

const posix = process.platform === "linux" || process.platform === "darwin";
const started: ChildProcess[] = [];
afterEach(() => {
  // Only what this file started, by its own handle.
  for (const child of started.splice(0)) if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
});

/** A process that does nothing for a minute: a stand-in, detached as a broker is, or not, as a test process is not. */
function standIn(detached: boolean): ChildProcess {
  const child = spawn("sleep", ["60"], { detached, stdio: "ignore" });
  started.push(child);
  return child;
}

/** A stand-in broker: a process whose command says it is one, as `ps` shows it. */
function standInBroker(): ChildProcess {
  const child = spawn(process.execPath, ["-e", "setTimeout(() => undefined, 60_000)", "surface", "broker"], { detached: true, stdio: "ignore" });
  started.push(child);
  return child;
}

/** A broker state of a test's own, naming `pid` as its broker, as `broker.json` does. */
function stateNaming(pid: number): string {
  const state = mkdtempSync(join(tmpdir(), "yam-ends-with-"));
  writeFileSync(join(state, "broker.json"), JSON.stringify({ pid, url: "http://127.0.0.1:1", token: "t" }));
  return state;
}

/** Whether `child` ends within `ms`, and how. */
async function endsWithin(child: ChildProcess, ms: number): Promise<string | undefined> {
  if (child.exitCode !== null || child.signalCode !== null) return child.signalCode ?? String(child.exitCode);
  const timer = new Promise<undefined>((done) => setTimeout(() => done(undefined), ms));
  const ended = once(child, "exit").then(([code, signal]) => (signal as string | null) ?? String(code));
  return await Promise.race([ended, timer]);
}

describe.skipIf(!posix)("a broker a suite file starts ends with the file's process (W4-80)", () => {
  it("is ended once the test process is gone, though it was killed outright", async () => {
    const test = standIn(false);
    const broker = standIn(true);
    endWithThisProcess({ pids: [broker.pid!] }, test.pid!);
    test.kill("SIGKILL");
    expect(await endsWithin(broker, 5_000)).toBe("SIGTERM");
  });

  it("ends the broker the file's state names when the test process is gone, though a stop re-spawned it", async () => {
    const test = standIn(false);
    const first = standInBroker();
    const respawned = standInBroker();
    const state = stateNaming(respawned.pid!);
    try {
      endWithThisProcess({ stateDir: state, pids: [first.pid!] }, test.pid!);
      first.kill("SIGTERM");
      await endsWithin(first, 2_000);
      test.kill("SIGKILL");
      expect(await endsWithin(respawned, 5_000)).toBe("SIGTERM");
    } finally {
      rmSync(state, { recursive: true, force: true });
    }
  });

  it("leaves alone a process the state names that is not a broker", async () => {
    const test = standIn(false);
    const other = standIn(true);
    const state = stateNaming(other.pid!);
    try {
      const watcher = endWithThisProcess({ stateDir: state }, test.pid!);
      test.kill("SIGKILL");
      expect(await endsWithin(watcher, 3_000)).toBe("0");
      expect(await endsWithin(other, 500)).toBeUndefined();
    } finally {
      rmSync(state, { recursive: true, force: true });
    }
  });

  it("is let be while the test process runs", async () => {
    const test = standIn(false);
    const broker = standIn(true);
    endWithThisProcess({ pids: [broker.pid!] }, test.pid!);
    expect(await endsWithin(broker, 1_500)).toBeUndefined();
  });

  it("ends itself, touching nothing, once the file has removed its state", async () => {
    const test = standIn(false);
    const broker = standInBroker();
    const state = stateNaming(broker.pid!);
    const watcher = endWithThisProcess({ stateDir: state, pids: [broker.pid!] }, test.pid!);
    broker.kill("SIGTERM");
    await endsWithin(broker, 2_000);
    rmSync(state, { recursive: true, force: true });
    expect(await endsWithin(watcher, 3_000)).toBe("0");
    expect(test.exitCode).toBeNull();
  });

  it("ends itself, touching nothing, once what it watches has ended on its own", async () => {
    const test = standIn(false);
    const broker = standIn(true);
    const watcher = endWithThisProcess({ pids: [broker.pid!] }, test.pid!);
    broker.kill("SIGTERM");
    await endsWithin(broker, 2_000);
    expect(await endsWithin(watcher, 3_000)).toBe("0");
    // The test process it watched is still running, and was never its to end.
    expect(test.exitCode).toBeNull();
    expect(test.signalCode).toBeNull();
  });
});
