/**
 * A test worker ends with the run that forked it (W4-80's residual).
 *
 * Killed as a person's alarm kills it (`perl -e 'alarm 5; exec @ARGV' pnpm
 * exec vitest run <file>`), vitest's own process goes and the worker it forked
 * for the file does not: re-parented to 1, nothing left to read it, its loop
 * spun at a full core and its memory grew past 4 GB until it aborted 70 to
 * 80 s later. In F1's survey, twelve files of the cli and mcp suites left
 * that alone.
 *
 * Here the package's own configuration runs a file that holds its worker
 * (fixtures/hold-worker.ts), and the run is killed with SIGKILL, which no
 * teardown sees. The worker must be gone within seconds, not when its file
 * would have ended.
 *
 * Within seconds, not at once (W5-1286, the wave 5 verify): the worker ends
 * itself on its channel's `disconnect` (scripts/vitest-worker.mjs), which Node
 * emits at the kill, but what this test reads is `ps` every 100 ms until the
 * process is gone, and on a loaded machine the verify saw 3 s or more. It
 * holds the worker to 10 s, which a worker left to its file (120 s) or to its
 * spin (70 to 80 s) never meets.
 *
 * The same as packages/cli/test/worker-ends-with-run.test.ts, for this
 * package's configuration: one package's tests do not import another's.
 *
 * Shown failing first: without scripts/vitest-worker.mjs in the
 * configuration's setupFiles, the worker was still running 10 s later.
 */
import { spawn, spawnSync } from "node:child_process";
import { closeSync, existsSync, mkdtempSync, openSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const PACKAGE = join(dirname(fileURLToPath(import.meta.url)), "..");
const VITEST = join(PACKAGE, "node_modules", "vitest", "vitest.mjs");
const posix = process.platform === "linux" || process.platform === "darwin";

/** Running, as `ps` says: an ended process nobody has reaped yet (a zombie) is gone. */
function running(pid: number): boolean {
  const stat = spawnSync("ps", ["-o", "stat=", "-p", String(pid)], { encoding: "utf8" }).stdout.trim();
  return stat !== "" && !stat.startsWith("Z");
}

async function until<T>(read: () => T | undefined, within: number): Promise<T | undefined> {
  const end = Date.now() + within;
  for (;;) {
    const value = read();
    if (value !== undefined || Date.now() > end) return value;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

it.runIf(posix)("a worker whose run is killed ends within seconds of the kill (10 s at most), not when its file would have", async () => {
  const dir = mkdtempSync(join(tmpdir(), "yam-worker-ends-"));
  const pidFile = join(dir, "worker.pid");
  const log = openSync(join(dir, "run.log"), "w");
  // This run's own: not this worker's VITEST_* or TINYPOOL_* variables.
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("VITEST") && !name.startsWith("TINYPOOL")));
  const run = spawn(process.execPath, [VITEST, "run", "--config", "test/fixtures/vitest.hold.config.ts"], {
    cwd: PACKAGE,
    env: { ...env, YAM_HOLD_PID_FILE: pidFile },
    stdio: ["ignore", log, log],
  });
  closeSync(log);
  let worker: number | undefined;
  try {
    worker = await until(() => (existsSync(pidFile) && readFileSync(pidFile, "utf8") !== "" ? Number(readFileSync(pidFile, "utf8")) : undefined), 60_000);
    expect(worker, `the held file never started:\n${readFileSync(join(dir, "run.log"), "utf8")}`).toBeTypeOf("number");
    expect(worker).not.toBe(run.pid);
    expect(running(run.pid ?? 0)).toBe(true);
    process.kill(run.pid ?? 0, "SIGKILL");
    const held = worker ?? 0;
    const gone = await until(() => (running(held) ? undefined : true), 10_000);
    expect(gone, `the worker (${String(held)}) still ran 10 s after its run was killed`).toBe(true);
  } finally {
    // Only what this test started, by pid.
    for (const pid of [run.pid, worker]) if (pid !== undefined && running(pid)) process.kill(pid, "SIGKILL");
    rmSync(dir, { recursive: true, force: true });
  }
}, 90_000);
