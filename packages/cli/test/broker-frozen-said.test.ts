/**
 * W5-1300 (wave 5's verification, the macOS and GNOME guests): with Yam's
 * broker frozen (SIGSTOP), `yam access status` sat for twelve and more seconds
 * with no words. Finding the broker (`connectToBroker`) read a broker that does
 * not answer its health check as busy, and waited up to a minute for it in
 * silence. It says now, once, that it is waiting, and for what.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import type { Socket } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { writeBrokerDescriptor } from "@svatah/yam-surface-control";

const CLI = join(dirname(fileURLToPath(import.meta.url)), "..", "dist", "bin.js");

/** The sentence the command says once while it waits for the broker. */
const WAITING = "Yam's background service is running and has not answered; waiting up to a minute for it";

/*
 * The command, with this file's state and registry, and everything it has said so far. The wait never reaches a real
 * broker.
 */
function accessStatus(): { command: ChildProcess; said: () => string; closed: Promise<number | null> } {
  const command = spawn(process.execPath, [CLI, "access", "status"], {
    env: { ...process.env, YAM_BROKER_STATE_DIR: join(root, "state"), YAM_STOP_REGISTRY: join(root, "registry") },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let said = "";
  command.stderr.on("data", (chunk: Buffer) => (said += chunk.toString()));
  command.stdout.on("data", (chunk: Buffer) => (said += chunk.toString()));
  const closed = new Promise<number | null>((done) => command.on("close", (exit) => done(exit)));
  return { command, said: () => said, closed };
}

const held: Socket[] = [];
let broker: Server;
let root: string;

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "yam-broker-frozen-"));
  // A broker that takes every connection and never answers, as a frozen one does.
  broker = createServer((request) => void held.push(request.socket));
  const port = await new Promise<number>((done) => broker.listen(0, "127.0.0.1", () => done((broker.address() as { port: number }).port)));
  writeBrokerDescriptor({ url: `http://127.0.0.1:${String(port)}`, token: "frozen", pid: process.pid, startedAt: new Date().toISOString() }, join(root, "state"));
});

afterAll(async () => {
  for (const one of held) one.destroy();
  await new Promise<void>((done) => broker.close(() => done()));
  rmSync(root, { recursive: true, force: true });
});

describe("a command, while Yam's broker does not answer (W5-1300)", () => {
  /*
   * The promise is that the person hears of the wait while it lasts, not after the minute as before W5-1300. The test
   * waited a fixed six seconds and then looked, so it measured the runner too: the CLI's start and its two health
   * checks of two seconds each took longer than that on a busy macOS runner, which had said nothing yet (CI runs
   * 49285602520 and 49318465392, `expected '' to contain`). It waits for the sentence itself now, and holds the
   * command to have said it while it was still waiting: a command that says it only at the minute has ended by then.
   */
  it("says that it is waiting for the broker while it waits", async () => {
    const { command, said, closed } = accessStatus();
    let ended = false;
    void closed.then(() => (ended = true));
    await new Promise<void>((done) => {
      const look = setInterval(() => {
        if (said().includes(WAITING) || ended) {
          clearInterval(look);
          done();
        }
      }, 50);
    });
    const endedFirst = ended;
    command.kill("SIGKILL");
    await closed;
    expect(endedFirst, `the command ended before it said it was waiting; it said: ${said()}`).toBe(false);
    expect(said()).toContain(WAITING);
  }, 90_000);

  /*
   * W5-1414 (the wave 5 re-verify, rg lin/run/case-app-s1b.log): after the minute, the command ended in an uncaught
   * Error and a Node stack trace, exit 1, telling the person to run the developer command `yam surface broker`.
   */
  it("after the minute, says in a sentence what to do, with no stack trace (W5-1414)", async () => {
    const { said: saidSoFar, closed } = accessStatus();
    const code = await closed;
    const said = saidSoFar();
    expect(code).toBe(1);
    expect(said).not.toMatch(/\n\s+at /);
    expect(said).not.toContain("Error:");
    expect(said).not.toContain("yam surface broker");
    expect(said).toContain(`has not answered for a minute`);
    expect(said).toContain(`kill ${String(process.pid)}`);
    // Said once over the whole minute, though the command asks the broker again every few seconds (W5-1300).
    expect(said.split(WAITING).length - 1).toBe(1);
  }, 90_000);
});
