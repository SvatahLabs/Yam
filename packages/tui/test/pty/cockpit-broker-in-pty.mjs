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

/*
 * A take-back answered as a broker answers it (c70's three
 * events, in order): access.revoked {grant}, then the session's person row
 * with no allowed and why it did not run, then access.revoked {ended}; and
 * every later read without the grant.
 */
const service = fakeService(responses);
const deleteGrant = service.deleteAccessGrantsById;
service.deleteAccessGrantsById = async (id) => {
  const answer = await deleteGrant(id);
  const status = responses.access?.status;
  if (status !== undefined) {
    status.grants = (status.grants ?? []).filter((one) => one.id !== id);
    status.presence = (status.presence ?? []).map(({ allowed, ...one }) => (allowed === undefined ? one : { ...one, notRun: { ...allowed, why: "access-changed", said: "The act you allowed did not run: your access changed while it waited. Nothing was sent." } }));
  }
  setTimeout(() => {
    service.emit({ kind: "access.revoked", grant: id, by: "You (terminal)" });
    for (const one of status?.presence ?? []) if (one.notRun !== undefined) service.emit({ kind: "display.person", ...one });
    service.emit({ kind: "access.revoked", ended: [id], by: "Yam" });
  }, 20);
  return answer;
};
await runUi({
  service,
  connection: { url: "http://127.0.0.1:55702", project: "yam-fixtures" },
  screen,
  captureMs: Number(ms),
  ...(stdin === undefined ? {} : { stdin }),
});
process.exit(0);
