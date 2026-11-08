#!/usr/bin/env node
/**
 * The `yam` executable.
 *
 * Everything the command does is in `main`, which takes its argv and its output
 * streams, so the CLI is testable without spawning a process — and so the exit
 * code, which is part of the contract in LLD §15, is a return value rather than a
 * side effect.
 */
import { plainStop } from "./stop-argv.js";

/**
 * Let the output reach the other end before the process goes (T18, SF-06).
 *
 * `process.exit()` discards whatever is still buffered, and when stdout is a
 * **pipe** — which it is for `yam … --json | jq`, and for every suite that
 * reads this command's output — a large answer is still buffered when `main`
 * returns. The result was a hard 65 536-byte truncation, exactly one pipe
 * buffer, producing JSON that does not parse:
 *
 *   $ yam surface snapshot --session s_… --max-nodes 400 --json | wc -c
 *   65536                       # truncated mid-token
 *   $ yam surface snapshot --session s_… --max-nodes 400 --json > out.json
 *   130764                      # complete, and parses
 *
 * SF-06 asks that "JSON stdout contains only the result" and that a pipe parses
 * exactly one JSON result per call; half a result is neither. It went unseen
 * because every existing suite redirected to a file or read answers small
 * enough to fit, and it surfaced the first time Yam read a *native*
 * accessibility tree of its own window, which is three hundred nodes.
 *
 * The empty write is the flush: its callback fires once everything queued
 * before it has been handed to the OS. Bounded, because a reader that has gone
 * away must not turn a finished command into a hung one.
 */
async function flush(stream: NodeJS.WriteStream): Promise<void> {
  if (stream.writableLength === 0) return;
  await Promise.race([
    new Promise<void>((done) => stream.write("", () => done())),
    new Promise<void>((done) => setTimeout(done, 5_000).unref()),
  ]);
}

const argv = process.argv.slice(2);
const io = {
  out: (text: string) => process.stdout.write(`${text}\n`),
  err: (text: string) => process.stderr.write(`${text}\n`),
};

/*
 * `yam stop` before anything else is loaded (W3B-82; PA-08, design §8: every
 * way of stopping within 200 ms). The command table imports every adapter —
 * Playwright's, Appium's, the bindings' whole command line — and `yam stop`
 * waited 420–458 ms for them before it wrote its stop, 2.4 s on a loaded
 * machine. A plain stop goes straight to the module that writes it; anything
 * else, `yam stop --help` included, is the whole command line's. Both are
 * imported here, not at the top, so neither loads for the other (the build
 * splits them, tsup.config.ts).
 */
const fast = plainStop(argv);
let code: number;
if (fast !== undefined) {
  const { stop, useRegistry } = await import("./commands/stop.js");
  useRegistry(fast.registry);
  code = await stop(fast.agent, fast.json, io);
} else {
  try {
    code = await (await import("./cli.js")).main(argv, io);
  } catch (error) {
    // A sentence for the person ends the command in words, not a stack trace (W5-1414).
    if (!(error instanceof Error) || error.name !== "YamSaid") throw error;
    io.err(error.message);
    code = 1;
  }
}

await flush(process.stdout);
await flush(process.stderr);
process.exit(code);
