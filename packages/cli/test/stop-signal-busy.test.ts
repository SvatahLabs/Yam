/**
 * `SIGUSR2` to a busy broker stops every agent anyway (W4-18; design §8,
 * security.md's "One action stops every agent").
 *
 * Every other trigger writes the stop to disk and signals the helpers itself,
 * so a broker whose loop is held cannot delay it. `SIGUSR2` to the broker was
 * the one that went through the broker's loop: Node runs a signal's handler on
 * the main thread's loop, and the broker ran there. Wave 4's checker held that
 * loop 2.5 s during a fifty-event batch and sent the signal ten times; the
 * whole batch ran each time, its last event 1957–2035 ms after the signal.
 * The owner moved the trigger off the broker's loop (Q17, 2026-10-25).
 *
 * Here the broker's loop — the thread that serves its API — is held by a
 * preloaded module, as the checkers held it, a helper is registered as a
 * helper registers itself, and the broker is sent `SIGUSR2`. The stop must be
 * on disk, and the helper signalled, while the loop is still held; the next
 * call, once it is free, is refused `ACCESS_STOPPED` (exit 24). The live case
 * — a real helper's fifty-event batch, its last event within 200 ms, nothing
 * left down — is the Prove phase's, on Xvfb and in the macOS guest.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { discoverBroker, processStart, readStop, registerHelper, stopPath } from "@svatah/yam-surface-control";
import { endWithThisProcess } from "./fixtures/ends-with.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const CLI = join(HERE, "..", "dist", "bin.js");
const BLOCK = pathToFileURL(join(HERE, "fixtures", "block-loop.mjs")).href;
const posix = process.platform === "linux" || process.platform === "darwin";
/** How long the broker's loop is held: wave 4's checker held it 2.5 s. */
const HELD_MS = 2_500;

let root: string;
let state: string;
let blocks: string;
let broker: ChildProcess | undefined;
let helper: ChildProcess | undefined;
let brokerOut = "";

const pause = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

async function until<T>(what: string, read: () => T | undefined, ms: number): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const value = read();
    if (value !== undefined) return value;
    if (Date.now() > end) throw new Error(`${what} within ${String(ms)} ms. The broker said:\n${brokerOut}`);
    await pause(5);
  }
}

function blockLog(): { start?: number; end?: number }[] {
  try {
    return readFileSync(join(blocks, "block.log"), "utf8")
      .trim()
      .split("\n")
      .filter((line) => line !== "")
      .map((line) => JSON.parse(line) as { start?: number; end?: number });
  } catch {
    return [];
  }
}

/** The command line, as a script runs it; its exit code. */
function run(args: readonly string[]): Promise<number | null> {
  return new Promise((done) => {
    const child = spawn(process.execPath, [CLI, ...args], {
      env: { ...process.env, YAM_BROKER_STATE_DIR: state, YAM_PRINCIPAL: "" },
      stdio: "ignore",
    });
    child.on("exit", (code) => done(code));
  });
}

beforeAll(async () => {
  if (!posix) return;
  root = mkdtempSync(join(tmpdir(), "yam-stop-busy-"));
  state = join(root, "state");
  blocks = join(root, "blocks");
  mkdirSync(state, { recursive: true, mode: 0o700 });
  mkdirSync(blocks, { recursive: true });
  // Ended with this file's process however it ends (W4-80).
  endWithThisProcess({ stateDir: state });
  broker = spawn(process.execPath, ["--import", BLOCK, CLI, "surface", "broker", "--registry", join(root, "registry")], {
    env: { ...process.env, YAM_BROKER_STATE_DIR: state, YAM_TEST_BLOCK_DIR: blocks },
    stdio: ["ignore", "pipe", "pipe"],
  });
  broker.stdout!.on("data", (chunk) => (brokerOut += String(chunk)));
  broker.stderr!.on("data", (chunk) => (brokerOut += String(chunk)));
  await until("the broker started", () => discoverBroker(state), 60_000);
}, 70_000);

afterAll(async () => {
  if (!posix) return;
  helper?.kill("SIGKILL");
  if (broker !== undefined && broker.exitCode === null) {
    const gone = new Promise((done) => broker!.once("exit", done));
    broker.kill("SIGTERM");
    await Promise.race([gone, pause(10_000)]);
    if (broker.exitCode === null) broker.kill("SIGKILL");
  }
  rmSync(root, { recursive: true, force: true });
}, 20_000);

describe.skipIf(!posix)("SIGUSR2 to a broker whose loop is held (W4-18)", () => {
  it("is the broker's own process that takes it: the pid in its descriptor is the one that was started", () => {
    expect(discoverBroker(state)!.pid).toBe(broker!.pid);
  });

  it("writes the stop and signals every helper while the broker's loop is still held, and the next call is refused", async () => {
    // A helper, registered as a helper registers itself: it notes when it heard the signal.
    const heard = join(root, "heard");
    helper = spawn(
      process.execPath,
      ["-e", `const fs = require("node:fs"); process.on("SIGUSR2", () => fs.writeFileSync(process.argv[1], String(Date.now()))); console.log("ready"); setInterval(() => {}, 1000);`, heard],
      { stdio: ["ignore", "pipe", "ignore"] },
    );
    await new Promise((done) => helper!.stdout!.once("data", done));
    const start = await processStart(helper.pid!);
    expect(start, "the process table could not read the helper's start").toBeDefined();
    registerHelper(state, { pid: helper.pid!, kind: "fake", startedAt: new Date().toISOString(), start: start! });

    // The broker's loop held, as a long `spawnSync` or a big screenshot holds it.
    writeFileSync(join(blocks, "block.req"), JSON.stringify({ ms: HELD_MS }));
    const held = await until("the broker's loop was held", () => blockLog().find((one) => one.start !== undefined)?.start, 10_000);
    await pause(100);

    const sent = Date.now();
    process.kill(broker!.pid!, "SIGUSR2");
    const onDisk = await until("the stop on disk", () => (existsSync(stopPath(state)) ? Date.now() : undefined), HELD_MS + 5_000);
    const signalled = await until("the helper signalled", () => (existsSync(heard) ? Number(readFileSync(heard, "utf8")) : undefined), HELD_MS + 5_000);
    const freed = await until("the broker's loop freed", () => blockLog().find((one) => one.end !== undefined)?.end, HELD_MS + 5_000);
    console.log(
      `W4-18: the loop held at ${String(held - sent)} ms; the stop on disk ${String(onDisk - sent)} ms and the helper signalled ` +
        `${String(signalled - sent)} ms after SIGUSR2; the loop freed at ${String(freed - sent)} ms`,
    );
    expect(onDisk, "the stop was written only once the broker's loop was free").toBeLessThan(freed);
    expect(signalled, "the helper was signalled only once the broker's loop was free").toBeLessThan(freed);
    expect(readStop(state).global).toBe(true);
    expect(readStop(state).by).toBe("a signal to the broker");

    // The next call, once the broker answers again: refused, with the stop's own exit code (design §14.1).
    expect(await run(["surface", "connect", "--app", "bash", "--adapter", "process", "--json"])).toBe(24);
  }, 30_000);

  it("still ends on SIGTERM, and takes its descriptor with it", async () => {
    const gone = new Promise<number | null>((done) => broker!.once("exit", (code) => done(code)));
    broker!.kill("SIGTERM");
    expect(await gone).toBe(0);
    expect(discoverBroker(state)).toBeUndefined();
  }, 20_000);
});
