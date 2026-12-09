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
import { spawn } from "node:child_process";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { writeBrokerDescriptor } from "@svatah/yam-surface-control";

const CLI = join(dirname(fileURLToPath(import.meta.url)), "..", "dist", "bin.js");

/*
 * How long the command is given to say it. The Windows runner starts the CLI in
 * about three seconds, before its two health checks of two seconds each (CI run
 * 48275306992: the minute's case took 67 s there), so it is given longer.
 */
const SAYS_WITHIN_MS = process.platform === "win32" ? 15_000 : 6_000;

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
  it("says within seconds that it is waiting for the broker, once", async () => {
    // A command of its own, with this file's state and registry, killed at the end: the wait never reaches a real broker.
    const command = spawn(process.execPath, [CLI, "access", "status"], {
      env: { ...process.env, YAM_BROKER_STATE_DIR: join(root, "state"), YAM_STOP_REGISTRY: join(root, "registry") },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let said = "";
    command.stderr.on("data", (chunk: Buffer) => (said += chunk.toString()));
    command.stdout.on("data", (chunk: Buffer) => (said += chunk.toString()));
    await new Promise((done) => setTimeout(done, SAYS_WITHIN_MS));
    command.kill("SIGKILL");
    expect(said).toContain("Yam's background service is running and has not answered");
    expect(said.split("has not answered").length - 1).toBe(1);
  }, SAYS_WITHIN_MS + 9_000);

  /*
   * W5-1414 (the wave 5 re-verify, rg lin/run/case-app-s1b.log): after the minute, the command ended in an uncaught
   * Error and a Node stack trace, exit 1, telling the person to run the developer command `yam surface broker`.
   */
  it("after the minute, says in a sentence what to do, with no stack trace (W5-1414)", async () => {
    const command = spawn(process.execPath, [CLI, "access", "status"], {
      env: { ...process.env, YAM_BROKER_STATE_DIR: join(root, "state"), YAM_STOP_REGISTRY: join(root, "registry") },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let said = "";
    command.stderr.on("data", (chunk: Buffer) => (said += chunk.toString()));
    command.stdout.on("data", (chunk: Buffer) => (said += chunk.toString()));
    const code = await new Promise<number | null>((done) => command.on("close", (exit) => done(exit)));
    expect(code).toBe(1);
    expect(said).not.toMatch(/\n\s+at /);
    expect(said).not.toContain("Error:");
    expect(said).not.toContain("yam surface broker");
    expect(said).toContain(`has not answered for a minute`);
    expect(said).toContain(`kill ${String(process.pid)}`);
  }, 90_000);
});
