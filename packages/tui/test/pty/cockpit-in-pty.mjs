/**
 * The cockpit, drawn by the built package into the terminal it is run in, over
 * a fake service whose answers are the JSON file named first, on the screen
 * named second, for the milliseconds named third (`--capture`'s way of
 * leaving). A fourth names keys a person presses, one at a time from the
 * fifth's milliseconds on. `test/pty/in-pty.ts` runs it inside `script(1)`, so
 * what it draws is drawn into a real pseudo-terminal of a size `stty` set.
 */
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { fakeService } from "@svatah/yam-screens";
import { runUi } from "../../dist/index.js";

const [file, screen = "access", ms = "2500", keys = "", from = "1200"] = process.argv.slice(2);
const responses = JSON.parse(readFileSync(file, "utf8"));

/* The keys, from a stream the cockpit reads as a terminal's: the pty's own input is nobody's here. */
class Keys extends EventEmitter {
  isTTY = true;
  data = null;
  setEncoding() {}
  setRawMode() {}
  resume() {}
  pause() {}
  ref() {}
  unref() {}
  read = () => {
    const { data } = this;
    this.data = null;
    return data;
  };
  press = (one) => {
    this.data = one;
    this.emit("readable");
    this.emit("data", one);
  };
}
const stdin = keys === "" ? undefined : new Keys();
if (stdin !== undefined) [...keys].forEach((one, at) => setTimeout(() => stdin.press(one), Number(from) + at * 300));

await runUi({
  service: fakeService(responses),
  connection: { url: "http://127.0.0.1:55702", project: "yam-fixtures" },
  screen,
  captureMs: Number(ms),
  ...(stdin === undefined ? {} : { stdin }),
});
process.exit(0);
