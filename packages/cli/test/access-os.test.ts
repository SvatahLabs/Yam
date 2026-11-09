/**
 * The Access screen's OS permissions are the doctor's (PA-12, CA-U06).
 *
 * `yam access os` asks the broker, which measures in its own process — the one
 * that injects — with the doctor's own checks; `yam surface doctor --json`
 * measures in the command's process. Here both, on this machine: the same
 * permissions, in the same order, in the same state, held by the same kind of
 * program, wherever what they read held still between the doctor's two reads
 * around the broker's (W5-32). A broker a terminal started is not held by
 * Yam, so it offers no ask (macOS would spend its one ask on the terminal)
 * and says how to move it.
 * Run as a person, in a terminal of its own, against a broker and a registry
 * of this file's own.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { discoverBroker } from "@svatah/yam-surface-control";
import { connectToBroker } from "../src/commands/surface-control.js";
import { accessOsRows, type AccessOsRow, type SurfaceCheck } from "../src/commands/surface-doctor.js";
import { endWithThisProcess } from "./fixtures/ends-with.js";
import { steadyComparison } from "./fixtures/steady-rows.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const CLI = join(HERE, "..", "dist", "bin.js");
const RUN_IN_PTY = join(HERE, "..", "..", "surface-control", "test", "fixtures", "run-in-pty.py");
const io = { out: () => undefined, err: () => undefined };
const posix = process.platform !== "win32";
const ADAPTER = process.platform === "darwin" ? "ax" : "atspi";

let root: string;
let registry: string;
let before: string | undefined;

beforeAll(async () => {
  if (!posix) return;
  before = process.env["YAM_BROKER_STATE_DIR"];
  root = mkdtempSync(join(tmpdir(), "yam-access-os-"));
  registry = join(root, "registry");
  process.env["YAM_BROKER_STATE_DIR"] = join(root, "state");
  // Ended with this file's process, or with the run, however either ends: killed part-way, the file left its broker running, re-parented to 1 (W5-31).
  endWithThisProcess({ stateDir: join(root, "state") });
  await connectToBroker(io, { registry });
}, 60_000);

afterAll(() => {
  if (!posix) return;
  const broker = discoverBroker(join(root, "state"));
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

/** The command line as a person: in a terminal of its own, standard error kept apart. */
function asPerson(...args: string[]): { status: number | null; out: string; err: string } {
  const errFile = join(root, `err-${String(Math.random()).slice(2)}`);
  const ran = spawnSync("python3", ["-I", RUN_IN_PTY, "/bin/sh", "-c", 'exec "$@" 2>"$YAM_TEST_ERR"', "sh", process.execPath, CLI, "access", ...args, "--registry", registry], {
    encoding: "utf8",
    env: { ...process.env, YAM_TEST_ERR: errFile },
    timeout: 60_000,
  });
  let err = "";
  try {
    err = readFileSync(errFile, "utf8");
  } catch {
    // Nothing written.
  }
  return { status: ran.status, out: (ran.stdout ?? "").replace(/\r\n/g, "\n"), err };
}

/** The doctor's rows for what Access shows: the desktop adapter's, and the whole screen's on Linux (CA-K04) and on macOS (W4-142). */
function doctorRows(): AccessOsRow[] {
  const checks = [ADAPTER, ...(process.platform === "linux" || process.platform === "darwin" ? ["display"] : [])].flatMap((adapter) => {
    // As a person, as `yam access os` is asked: with no terminal the broker tells its rows to nobody, and the doctor says so (W5-1431).
    const doctor = spawnSync("python3", ["-I", RUN_IN_PTY, "/bin/sh", "-c", 'exec "$@" 2>/dev/null', "sh", process.execPath, CLI, "surface", "doctor", "--adapter", adapter, "--json"], {
      encoding: "utf8",
      env: process.env,
      timeout: 60_000,
    });
    return (JSON.parse((doctor.stdout ?? "").replace(/\r\n/g, "\n")) as { checks: SurfaceCheck[] }).checks.filter((one) => adapter === ADAPTER || one.adapter === adapter);
  });
  // Automation is the doctor's alone: it scripts System Events to know, and Access never scripts anything (W2-01, W3B-01).
  return accessOsRows(checks).filter((one) => one.check !== "ax/automation");
}

describe("yam access os is the doctor's answer (PA-12, CA-U06)", () => {
  it.runIf(posix)("names the same permissions, states and holders as yam surface doctor", () => {
    // Typing is live (it is denied while a password field holds Secure Event Input), so the doctor reads before the broker and after it, and a row's state is compared only where those two reads agree (W5-32).
    // A hold inside the broker's read alone looks like a disagreement once, not every time: the three reads are taken again, at most three times (W5-166).
    const compared = steadyComparison(() => {
      const before = doctorRows();
      const broker = (JSON.parse(asPerson("os", "--json").out) as { rows: AccessOsRow[] }).rows;
      const after = doctorRows();
      expect(after.length, "the doctor had no permission row on this platform").toBeGreaterThan(0);
      return { before, broker, after };
    });
    expect(compared.broker).toEqual(compared.doctor);
  }, 120_000);

  it.runIf(process.platform === "darwin")("a broker a terminal started is not held by Yam, and asks for nothing", () => {
    const rows = (JSON.parse(asPerson("os", "--json").out) as { rows: AccessOsRow[] }).rows;
    expect(rows.length, "the broker answered no row").toBeGreaterThan(0);
    expect(rows.every((one) => one.holder?.isYam === false && !one.canRequest)).toBe(true);
    const missing = rows.find((one) => one.state !== "granted");
    if (missing === undefined) return;
    const asked = asPerson("os", "--request", missing.permission);
    expect(asked.status).not.toBe(0);
    // A refusal says why on standard error (W5-1616).
    expect(asked.err).toContain("yam access adopt-broker");
  }, 120_000);

  it.runIf(posix)("adopt-broker sends the broker away, so that the app can start the next under itself", async () => {
    const state = join(root, "state");
    const before = discoverBroker(state);
    expect(before).toBeDefined();
    const moved = asPerson("adopt-broker");
    expect(moved.status, moved.out).toBe(0);
    let alive = true;
    for (let waited = 0; alive && waited < 10_000; waited += 200) {
      await new Promise((done) => setTimeout(done, 200));
      try {
        process.kill(before!.pid, 0);
      } catch {
        alive = false;
      }
    }
    expect(alive, "the broker was still running").toBe(false);
    expect(discoverBroker(state), "the broker's descriptor was left behind").toBeUndefined();
  }, 60_000);
});
