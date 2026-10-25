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
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { endWithThisProcess, endWithThisRun } from "./fixtures/ends-with.js";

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

/*
 * Killed the way a person's alarm kills a run (`perl -e 'alarm 5; exec @ARGV'
 * pnpm exec vitest run <file>`), vitest's own process goes and the worker it
 * forked for the file does not: re-parented to 1, it ran on, its loop
 * spinning, for over a minute, and the test process the watcher watched was
 * still there. So the broker it started, and the run's own broker, which only
 * the run's teardown ends, outlived the run. Shown failing first: without the
 * run watched, the stand-in test process and its broker run on after the
 * stand-in run is killed (`expected undefined to be 'SIGTERM'`).
 */
describe.skipIf(!posix)("a broker a suite file starts ends with the run that started the file (W4-80)", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });
  /** Where a run's broker state would be, not there yet. */
  function runState(): string {
    const dir = mkdtempSync(join(tmpdir(), "yam-ends-with-run-"));
    dirs.push(dir);
    return join(dir, "broker-state");
  }

  it("is ended, and the test process with it, once the run is gone though the test process runs on", async () => {
    const run = standIn(false);
    const test = standIn(false);
    const broker = standIn(true);
    endWithThisProcess({ pids: [broker.pid!] }, test.pid!, run.pid!);
    run.kill("SIGKILL");
    expect(await endsWithin(test, 5_000)).toBe("SIGTERM");
    expect(await endsWithin(broker, 5_000)).toBe("SIGTERM");
  });

  it("is let be while the run and the test process run", async () => {
    const run = standIn(false);
    const test = standIn(false);
    const broker = standIn(true);
    endWithThisProcess({ pids: [broker.pid!] }, test.pid!, run.pid!);
    expect(await endsWithin(broker, 1_500)).toBeUndefined();
    expect(test.exitCode).toBeNull();
  });

  it("waits for a file's state handed over before its broker wrote it", async () => {
    const run = standIn(false);
    const test = standIn(false);
    const state = runState();
    endWithThisProcess({ stateDir: state }, test.pid!, run.pid!);
    await new Promise((done) => setTimeout(done, 1_200));
    const broker = standInBroker();
    writeStateAt(state, broker.pid!);
    test.kill("SIGKILL");
    expect(await endsWithin(broker, 5_000)).toBe("SIGTERM");
  });

  it("ends what the orphaned test process started, a broker it spawned among it, but no other watcher", { timeout: 30_000 }, async () => {
    const run = standIn(false);
    // A test process holding what a test starts: a broker of its own, and a command still running.
    const test = spawn(
      process.execPath,
      ["-e", 'const { spawn } = require("node:child_process"); const one = spawn(process.execPath, ["-e", "setTimeout(() => undefined, 60_000)", "surface", "broker"], { detached: true, stdio: "ignore" }); const two = spawn("sleep", ["60"], { stdio: "ignore" }); console.log(JSON.stringify([one.pid, two.pid])); setTimeout(() => undefined, 60_000);'],
      { stdio: ["ignore", "pipe", "ignore"] },
    );
    started.push(test);
    const [line] = (await once(test.stdout!, "data")) as [Buffer];
    const under = JSON.parse(String(line)) as number[];
    try {
      const other = endWithThisProcess({ pids: [under[0]!] }, test.pid!, run.pid!);
      endWithThisProcess({}, test.pid!, run.pid!);
      run.kill("SIGKILL");
      expect(await endsWithin(test, 5_000)).toBe("SIGTERM");
      expect(await goneWithin(under, 5_000)).toEqual(under);
      expect(await endsWithin(other, 10_000)).toBe("0");
    } finally {
      for (const pid of under) {
        try {
          process.kill(pid, "SIGKILL");
        } catch {
          // Gone, as it should be.
        }
      }
    }
  });

  it("ends the run's own broker once the run is gone, though its state did not exist when the watch began", { timeout: 30_000 }, async () => {
    const run = standIn(false);
    const state = runState();
    const watcher = endWithThisRun(state, run.pid!);
    expect(watcher).toBeDefined();
    // One watcher a run, however many files ask.
    expect(endWithThisRun(state, run.pid!)).toBeUndefined();
    // The run's broker starts later, when a command first needs it, and writes its state then.
    await new Promise((done) => setTimeout(done, 1_200));
    const broker = standInBroker();
    writeStateAt(state, broker.pid!);
    expect(await endsWithin(broker, 1_500)).toBeUndefined();
    run.kill("SIGKILL");
    expect(await endsWithin(broker, 5_000)).toBe("SIGTERM");
    // It lingers five seconds, in case a command the run left starts the broker late.
    expect(await endsWithin(watcher!, 10_000)).toBe("0");
    expect(existsSync(`${state}.ends-with`)).toBe(false);
  });

  it("leaves the run's own broker to the run while the run lives, though a test process ended", { timeout: 30_000 }, async () => {
    const run = standIn(false);
    const state = runState();
    const broker = standInBroker();
    writeStateAt(state, broker.pid!);
    const test = standIn(false);
    endWithThisRun(state, run.pid!);
    endWithThisProcess({}, test.pid!, run.pid!);
    test.kill("SIGKILL");
    expect(await endsWithin(broker, 2_000)).toBeUndefined();
    run.kill("SIGKILL");
    expect(await endsWithin(broker, 5_000)).toBe("SIGTERM");
  });
});

/** A broker state at `state`, naming `pid` as its broker, as a broker writes it when it starts. */
function writeStateAt(state: string, pid: number): void {
  mkdirSync(state, { recursive: true });
  writeFileSync(join(state, "broker.json"), JSON.stringify({ pid, url: "http://127.0.0.1:1", token: "t" }));
}

/** Which of `pids` are gone within `ms`, polled. */
async function goneWithin(pids: readonly number[], ms: number): Promise<number[]> {
  const isGone = (pid: number): boolean => {
    try {
      process.kill(pid, 0);
      return spawnSync("ps", ["-p", String(pid), "-o", "stat="], { encoding: "utf8" }).stdout.trim().startsWith("Z");
    } catch {
      return true;
    }
  };
  for (const until = Date.now() + ms; Date.now() < until && !pids.every(isGone); ) await new Promise((done) => setTimeout(done, 100));
  return pids.filter(isGone);
}
