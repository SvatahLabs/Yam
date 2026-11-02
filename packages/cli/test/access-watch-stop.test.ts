/**
 * `yam access watch` during a stop (design §8; W1B-06; W2U-12, W3A-24).
 *
 * W2U-12 has the app's panel and the cockpit's overlay say, while agents are
 * stopped, that an answer applies only once agents may act again, and the
 * answer say so too. The watch said nothing: a request during a stop was
 * shown as any other, and `t` printed "Allowed ar_…." Against a broker of its
 * own — its own state and registry, as access-watch-always.test.ts runs —
 * with a stop written into that state only.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { accessBroker, discoverBroker, writeResume, writeStop, type BrokerAddress } from "@svatah/yam-surface-control";
import { connectToBroker } from "../src/commands/surface-control.js";
import { endWithThisProcess } from "./fixtures/ends-with.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const CLI = join(HERE, "..", "dist", "bin.js");
const RUN_IN_PTY = join(HERE, "..", "..", "surface-control", "test", "fixtures", "run-in-pty.py");
const io = { out: () => undefined, err: () => undefined };
let root = "";
let state = "";
let registry = "";
let before: string | undefined;
let broker: BrokerAddress;
const views: ChildProcessWithoutNullStreams[] = [];

beforeAll(async () => {
  before = process.env["YAM_BROKER_STATE_DIR"];
  root = mkdtempSync(join(tmpdir(), "yam-watch-stop-"));
  state = join(root, "state");
  registry = join(root, "registry");
  process.env["YAM_BROKER_STATE_DIR"] = state;
  // Ended with this file's process, or with the run, however either ends: killed part-way, the file left its broker running, re-parented to 1 (W5-31).
  endWithThisProcess({ stateDir: state });
  broker = await connectToBroker(io, { registry });
}, 60_000);

afterAll(() => {
  for (const one of views) one.kill("SIGKILL");
  const running = discoverBroker(state);
  if (running !== undefined) {
    try {
      process.kill(running.pid, "SIGTERM");
    } catch {
      // Gone already.
    }
  }
  if (before === undefined) delete process.env["YAM_BROKER_STATE_DIR"];
  else process.env["YAM_BROKER_STATE_DIR"] = before;
  rmSync(root, { recursive: true, force: true });
});

async function watching(): Promise<{ output: () => string; press: (key: string) => void; seen: (text: string, after?: number) => Promise<void> }> {
  const child = spawn("python3", ["-I", RUN_IN_PTY, process.execPath, CLI, "access", "watch", "--registry", registry], { env: process.env, stdio: "pipe" });
  views.push(child);
  let out = "";
  child.stdout.on("data", (chunk) => (out += String(chunk)));
  child.stderr.on("data", (chunk) => (out += String(chunk)));
  const seen = async (text: string, after = 0): Promise<void> => {
    const until = Date.now() + 20_000;
    while (!out.slice(after).includes(text)) {
      if (Date.now() > until) throw new Error(`yam access watch never showed "${text}":\n${out}`);
      await new Promise((done) => setTimeout(done, 50));
    }
  };
  await seen("Watching for requests");
  return { output: () => out.replace(/\r\n/g, "\n"), press: (key) => child.stdin.write(key), seen };
}

const agent = (name: string): BrokerAddress => ({
  ...broker,
  instance: `watch-stop-${name}`,
  hello: { kind: "agent", transport: "http", client: { name }, pid: process.pid },
});

describe("yam access watch says a stop (W3A-24)", () => {
  /*
   * W5-75: a stop withdraws what the stopped agents asked (the owner,
   * 2026-11-01: "Withdraw them (Recommended)"), so no request from before a
   * stop is left for the watch to answer while agents are stopped: the
   * watch shows none, and allowing it does nothing.
   */
  it.runIf(process.platform !== "win32")("shows no request a stop withdrew, and allowing it does nothing (W5-75)", async () => {
    // Wave 3a's permission, asked ahead (access_request), before the stop.
    const asked = await accessBroker(agent("cursor"), "POST", "/access/requests", { asks: [{ permission: "input.pointer", scope: ["Terminal"] }], reason: "point at the build output" });
    const id = (asked.body as { request?: { id?: string } }).request?.id;
    expect(id, JSON.stringify(asked.body)).toMatch(/^ar_/);
    // Every agent stopped, written into this test's own state only (no account-wide stop).
    writeStop(state, { by: "recheck-panel" });
    const view = await watching();
    await new Promise((done) => setTimeout(done, 1_200));
    const shown = view.output();
    const approved = await accessBroker({ ...broker, hello: { kind: "person", transport: "http", client: { name: "watch-stop" }, pid: process.pid } } as BrokerAddress, "POST", `/access/requests/${id!}/approve`, { until: "disconnect" });
    writeResume(state, {});
    expect(shown, "the watch showed a request the stop withdrew").not.toContain(id!);
    expect(approved.status, JSON.stringify(approved.body)).not.toBe(200);
  }, 120_000);
});
