/**
 * A test worker that ends with the run that forked it (W4-80).
 *
 * Vitest runs each test file in a process it forks (the `forks` pool) and
 * talks to it over the IPC channel `fork` opens. Killed as a person's alarm
 * kills it (`perl -e 'alarm 5; exec @ARGV' pnpm exec vitest run <file>`), or
 * with SIGKILL, or with its terminal, vitest's own process goes and the worker
 * does not: re-parented to 1, nothing left to read it, its loop spun at a full
 * core and its memory grew past 4 GB until it aborted 70 to 80 s later. A
 * `globalSetup` teardown (vitest-broker.mjs) runs in the run's own process,
 * so it never sees this.
 *
 * The channel's close is what tells the worker its run went: Node emits
 * `disconnect` on it at once, before the spin starts (seen at the same second
 * as the kill). So the worker ends itself there, with SIGKILL: vitest has
 * replaced `process.exit` with one that throws, and a file's code may hold
 * SIGTERM. Only this process: its process group is the run's, and may be a
 * whole `pnpm -r test`'s.
 *
 * Nothing changes for a worker vitest ends itself, a file done: it is sent
 * SIGTERM, and its channel closes as it exits. A worker thread (the `threads`
 * pool) has no channel, and ends with its process anyway.
 *
 * What a file started outside its own process (a broker, a pty helper) is the
 * ends-with fixture's (packages/{cli,mcp}/test/fixtures/ends-with.ts), which
 * watches this process and ends those once it is gone.
 */
const ONCE = Symbol.for("yam.vitest-worker.ends-with-run");

if (typeof process.send === "function" && process.connected && globalThis[ONCE] !== true) {
  globalThis[ONCE] = true;
  process.once("disconnect", () => {
    process.kill(process.pid, "SIGKILL");
  });
}
