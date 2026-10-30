/*
 * Preloaded into a broker (`node --import block-loop.mjs bin.js surface
 * broker`) to hold the broker's own loop on request, as wave 3b's and wave
 * 4's checkers did with their `block.cjs` (W4-18). The broker's loop is the
 * one that serves its API: the thread that calls `listen`. Any other thread of
 * the process is left alone. Not Yam's code; it changes nothing else.
 *
 *   <YAM_TEST_BLOCK_DIR>/block.req  {"ms": 2500}   one busy block of ms
 *   <YAM_TEST_BLOCK_DIR>/block.log  one JSON line as the block starts, and one as it ends (Date.now)
 */
import fs from "node:fs";
import net from "node:net";
import { setInterval } from "node:timers";

const dir = process.env.YAM_TEST_BLOCK_DIR;
if (dir) {
  let serving = false;
  const listen = net.Server.prototype.listen;
  net.Server.prototype.listen = function (...args) {
    serving = true;
    return listen.apply(this, args);
  };
  const timer = setInterval(() => {
    if (!serving) return;
    let request;
    try {
      request = JSON.parse(fs.readFileSync(`${dir}/block.req`, "utf8"));
      fs.unlinkSync(`${dir}/block.req`);
    } catch {
      return;
    }
    const start = Date.now();
    fs.appendFileSync(`${dir}/block.log`, `${JSON.stringify({ start, ms: request.ms })}\n`);
    while (Date.now() - start < request.ms) {
      // The broker's own loop, held.
    }
    fs.appendFileSync(`${dir}/block.log`, `${JSON.stringify({ end: Date.now() })}\n`);
  }, 20);
  timer.unref();
}
