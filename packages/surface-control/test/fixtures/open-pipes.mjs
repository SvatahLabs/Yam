/**
 * Open each named pipe given, to write, from `after` milliseconds on and every
 * 100 ms after that, until this is killed (W2U-38).
 *
 *   node open-pipes.mjs <after-ms> <pipe> [<pipe>...]
 *
 * A test that shows a reading waiting on a named pipe needs the wait to end:
 * opening a pipe to read waits until something opens it to write, and a
 * synchronous read holds the test's whole process, its timers included. Each
 * open here cannot wait: with nothing reading the pipe it fails at once and
 * is tried again, so a reading that never opens a pipe — what the stop does
 * now — leaves this to be killed, and one that waits is let go `after` ms on,
 * which the test can time.
 */
import { closeSync, constants, openSync } from "node:fs";

const [after, ...pipes] = process.argv.slice(2);
const again = () => {
  for (const pipe of pipes) {
    try {
      closeSync(openSync(pipe, constants.O_WRONLY | constants.O_NONBLOCK));
    } catch {
      // Nothing is reading it yet, or it is gone.
    }
  }
  setTimeout(again, 100);
};
setTimeout(again, Number(after));
