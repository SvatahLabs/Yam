// The process that owns a helper, for the fault harness: it starts the X11
// driver, presses Shift and the left button inside a long wait, says so, and
// then either waits to be killed or blocks its own event loop (`--block <ms>`)
// as a broker busy in a synchronous call would — once, or `--stall <ms>` of
// every `--every <ms>` for as long as it runs, as a broker making synchronous
// calls all the time would. Run with the built package.
import { readFileSync } from "node:fs";
import { setInterval } from "node:timers";
import { X11Driver } from "../../dist/index.js";

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const at = args.indexOf(`--${name}`);
  return at === -1 ? fallback : args[at + 1];
};
const display = option("display", process.env.DISPLAY);
const state = option("state", undefined);
const linger = Number(option("linger", "0"));
const block = Number(option("block", "0"));
const stall = Number(option("stall", "0"));
const every = Number(option("every", "1000"));
const events = option("events", undefined);
const box = JSON.parse(option("box", "[100,100,400,300]"));
const pids = JSON.parse(option("pids", "[]"));

// A helper changed to show a rule failing without it (the fault harness's mutations).
const script = process.env.YAM_TEST_HELPER_SCRIPT ? readFileSync(process.env.YAM_TEST_HELPER_SCRIPT, "utf8") : undefined;
const driver = new X11Driver({ display, stateDir: state, lingerMs: linger, ...(script === undefined ? {} : { script }) });
const hello = await driver.start();
const chord = args.includes("--grab-stop") ? await driver.grabStop(() => process.stdout.write(`${JSON.stringify({ chord: true, at: Date.now() })}\n`)) : undefined;
const app = pids.length > 0 ? { pids } : { all: true };
const guard = { view: app, pointer: app, keyboard: app, excluded: {} };
const at = { x: box[0] + 20, y: box[1] + 20 };
const batch = events === undefined
  ? [{ type: "keyDown", keysym: "Shift_L" }, { type: "down", button: "left", at }, { type: "wait", durationMs: 10_000 }]
  : JSON.parse(events);
const running = driver.run({ events: batch, guard });
setTimeout(() => {
  process.stdout.write(`${JSON.stringify({ ready: true, helper: hello.pid, owner: process.pid, chord })}\n`);
  if (block > 0) {
    // Busy, synchronously: nothing on this event loop runs until it is over.
    const until = Date.now() + block;
    while (Date.now() < until) {
      // spin
    }
    process.stdout.write(`${JSON.stringify({ unblocked: true, at: Date.now() })}\n`);
  }
  if (stall > 0) {
    setInterval(() => {
      const until = Date.now() + stall;
      while (Date.now() < until) {
        // spin
      }
    }, every).unref();
  }
}, 400);
const outcomes = await running;
process.stdout.write(`${JSON.stringify({ outcomes })}\n`);
await driver.close();
