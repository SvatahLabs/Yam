/**
 * `yam stop` reaches every broker it can, whatever one of them does (PA-08,
 * PA-21, computer-control design §8; W1B-11).
 *
 * The stop is written into each broker's state directory, one after another.
 * One directory the stop could not be written into — an agent's configuration
 * chooses its broker's — threw out of the loop, so every broker after it was
 * neither stopped on disk nor told.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { discoverBroker, stopPath } from "@svatah/yam-surface-control";
import { connectToBroker } from "../src/commands/surface-control.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const CLI = join(HERE, "..", "dist", "bin.js");
const io = { out: () => undefined, err: () => undefined };
const posix = process.platform === "linux" || process.platform === "darwin";

let root: string;
let registry: string;
let good: string;
let before: string | undefined;

beforeAll(async () => {
  if (!posix) return;
  root = mkdtempSync(join(tmpdir(), "yam-stop-reach-"));
  registry = join(root, "registry");
  good = join(root, "good");
  before = process.env["YAM_BROKER_STATE_DIR"];
  process.env["YAM_BROKER_STATE_DIR"] = good;
  await connectToBroker(io, { registry });
}, 60_000);

afterAll(() => {
  if (!posix) return;
  const broker = discoverBroker(good);
  if (broker !== undefined) {
    try {
      process.kill(broker.pid, "SIGTERM");
    } catch {
      // Gone already.
    }
  }
  if (before === undefined) delete process.env["YAM_BROKER_STATE_DIR"];
  else process.env["YAM_BROKER_STATE_DIR"] = before;
  rmSync(root, { recursive: true, force: true });
});

function run(args: readonly string[], env: Record<string, string>): Promise<{ code: number | null; out: string }> {
  return new Promise((done) => {
    const child = spawn(process.execPath, [CLI, ...args], { env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", (chunk) => (out += String(chunk)));
    child.stderr.on("data", (chunk) => (out += String(chunk)));
    child.on("exit", (code) => done({ code, out }));
  });
}

describe.skipIf(!posix)("yam stop reaches every broker it can (PA-08)", () => {
  it("stops the brokers it can reach when one state directory cannot be written, and says which", async () => {
    // A state directory whose `access` is a file: no stop can be written there.
    const broken = join(root, "broken");
    mkdirSync(broken, { recursive: true });
    writeFileSync(join(broken, "access"), "not a directory\n");

    const stopped = await run(["stop", "--registry", registry, "--json"], { YAM_BROKER_STATE_DIR: broken });
    expect(existsSync(stopPath(good)), stopped.out).toBe(true);
    // A stop that did not reach everything is not reported done (W1B-23): it exits failed, and says so.
    expect(stopped.code).toBe(1);
    const answer = JSON.parse(stopped.out.slice(stopped.out.indexOf("{"))) as { ok: boolean; told: number; failed?: Array<{ stateDir: string }> };
    expect(answer.ok).toBe(false);
    expect(answer.told).toBe(1);
    expect(answer.failed?.map((one) => one.stateDir)).toEqual([broken]);
    rmSync(stopPath(good), { force: true });
  }, 60_000);

  /*
   * W1B-23, from the independent re-check of W1B-11 (2026-10-10): a registry
   * that cannot be read threw out of `yam stop` before it wrote a stop
   * anywhere, the command's own broker's state included, and it exited 1 on
   * an uncaught error.
   */
  it("still stops its own broker when the registry cannot be read, and says the registry could not be", async () => {
    const notADirectory = join(root, "registry-file");
    writeFileSync(notADirectory, "not a directory\n");
    rmSync(stopPath(good), { force: true });
    const stopped = await run(["stop", "--registry", notADirectory, "--json"], { YAM_BROKER_STATE_DIR: good });
    expect(existsSync(stopPath(good)), stopped.out).toBe(true);
    expect(stopped.code).toBe(1);
    const answer = JSON.parse(stopped.out.slice(stopped.out.indexOf("{"))) as { ok: boolean; failed?: Array<{ stateDir: string; reason: string }> };
    expect(answer.ok).toBe(false);
    expect(answer.failed?.map((one) => one.stateDir)).toEqual([notADirectory]);
    rmSync(stopPath(good), { force: true });
  }, 60_000);

  /*
   * W2-34, from the wave 2 re-check of W1B-23: a broker's record in the
   * registry that cannot be read — mode 000, or not a record — was passed over
   * without a word, so `yam stop` answered `ok: true` and exited 0 while the
   * broker it names went on. A record of a broker that is gone is no failure:
   * its name is the pid it was written for.
   */
  it("says so when a broker's record cannot be read, and not when its broker is gone (W2-34)", async () => {
    // Named for a process that is running — this one — and that cannot be read, or is no record.
    const unreadable = join(registry, `${String(process.pid)}.json`);
    writeFileSync(unreadable, "not a record\n", { mode: 0o000 });
    // Named for a process that has gone.
    const gone = spawnSync(process.execPath, ["-e", ""]).pid;
    const stale = join(registry, `${String(gone)}.json`);
    writeFileSync(stale, "not a record\n", { mode: 0o000 });
    try {
      rmSync(stopPath(good), { force: true });
      const stopped = await run(["stop", "--registry", registry, "--json"], { YAM_BROKER_STATE_DIR: good });
      // The broker it can find is stopped and told, whatever the record beside it is.
      expect(existsSync(stopPath(good)), stopped.out).toBe(true);
      expect(stopped.code, stopped.out).toBe(1);
      const answer = JSON.parse(stopped.out.slice(stopped.out.indexOf("{"))) as { ok: boolean; told: number; failed?: Array<{ stateDir: string; reason: string }> };
      expect(answer.ok).toBe(false);
      expect(answer.told).toBe(1);
      expect(answer.failed?.map((one) => one.stateDir)).toEqual([unreadable]);
      // A gone broker's record is removed, as one that can be read is.
      expect(existsSync(stale), "the record of a broker that is gone was kept").toBe(false);
    } finally {
      rmSync(unreadable, { force: true });
      rmSync(stale, { force: true });
      rmSync(stopPath(good), { force: true });
    }
  }, 60_000);
});
