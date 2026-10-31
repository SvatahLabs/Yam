/**
 * A broker told to close while a call is running is gone once it answers that
 * call (W5-130).
 *
 * W4-77 keeps an idle connection open for `KEEP_ALIVE_MS`, 15 s, so a killed
 * MCP server's connection closes while its button is held. `close()` ends
 * with `server.close()`, which closes the connections idle at that moment and
 * waits for the rest: one whose call was still running stayed open, idle, for
 * 15 s after its answer. A broker stopped by `yam stop`, or idle, kept its
 * port and its descriptor that long; and cli's process-connect.test.ts, whose
 * session's close was answered five seconds into the broker's close (the pty's
 * lost SIGTERM, also W5-130), timed out in afterAll at 10 s.
 *
 * Here the call is an introduction held in the process table's read, which is
 * released once the broker has begun to close.
 */
import { afterAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { callBroker, generateToken, startBroker, type ProcessFacts, type ProcessTable } from "../src/index.js";

const proc = (pid: number, parent: number, extra: Partial<ProcessFacts> = {}): ProcessFacts => ({
  pid,
  parent,
  start: `t${String(pid)}`,
  executable: "/usr/bin/node",
  command: ["node"],
  session: 10,
  group: pid,
  terminal: 34816,
  foreground: pid,
  stdinTerminal: true,
  stdoutTerminal: true,
  ...extra,
});
/** A person's terminal (30), under a shell. */
const byPid = new Map([proc(1, 0, { session: 1, terminal: 0 }), proc(10, 1, { executable: "/bin/bash" }), proc(30, 10, { group: 30, foreground: 30 })].map((one) => [one.pid, one]));

/** The next read waits for `released`, and says it has begun by `entered`. */
let hold: { entered: () => void; released: Promise<void> } | undefined;
const table: ProcessTable = {
  verifies: true,
  read: async (pid) => {
    const held = hold;
    hold = undefined;
    if (held !== undefined) {
      held.entered();
      await held.released;
    }
    return byPid.get(pid);
  },
  ownsConnection: async (pid) => byPid.has(pid),
};

const state = mkdtempSync(join(tmpdir(), "yam-close-answered-"));
afterAll(() => rmSync(state, { recursive: true, force: true }));

describe("a broker closed while it runs a call (W5-130)", () => {
  it("is gone within a second or two of answering it, not after the 15 s an idle connection is kept", async () => {
    const token = generateToken();
    const broker = await startBroker({ token, stateDir: state, processTable: table, registeredAdapters: [], factory: async () => Promise.reject(new Error("no adapter here")) });
    let release!: () => void;
    const released = new Promise<void>((done) => (release = done));
    let entered!: () => void;
    const reading = new Promise<void>((done) => (entered = done));
    hold = { entered, released };

    const call = callBroker({ url: broker.url, token, instance: "w5-130", hello: { kind: "person", channel: "terminal", transport: "cli", pid: 30 } }, "sessions", {}).then(
      () => "answered",
      (error: unknown) => `ended: ${String(error)}`,
    );
    await reading;
    const from = Date.now();
    const closing = broker.close();
    // The close has begun, and the server is closing, while the call still runs.
    await new Promise((done) => setTimeout(done, 200));
    release();
    await closing;
    const took = Date.now() - from;
    await call;
    expect(took, "the close waited for an idle connection's keep-alive").toBeLessThan(3_000);
  }, 40_000);
});
