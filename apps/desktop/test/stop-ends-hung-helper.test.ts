/**
 * The app's stop ends a helper that was signalled and still holds a key, as
 * `yam stop` does (PA-08, design §8; W3A-30, W3A-31; W5-1043).
 *
 * A screen helper that was signalled and still holds a key or a button —
 * hung, or stopped with SIGSTOP — is ended by `yam stop` with
 * adapter-display's `endHelpersStillHolding` (macOS: `macEndHelpersStillHolding`),
 * and what it noted pressed is let go of. The app's own stop wrote the stop
 * and signalled the helpers, and left such a helper as it was, so with the
 * service gone a key could stay down.
 *
 * The real ending reads the helper's pressed note and, on macOS, lets go of
 * what it noted by posting the key's release: nothing may be posted on this
 * Mac, so the ending is the seam here, and the fake one ends the test's own
 * hung child by its pid, as the real one ends a helper. Which real one the app
 * takes on each platform is checked by identity. The state and registry are
 * the test's own (YAM_TEST_REGISTRY=1 inside a temporary
 * YAM_BROKER_STATE_DIR), and the test checks so.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { endHelpersStillHolding, macEndHelpersStillHolding } from "@svatah/yam-adapter-display";
import { brokerStateDir, readStop, registryDir } from "@svatah/yam-surface-control";
import { stopEveryAgent } from "../src/main/residency.js";
import { endHelpersFor } from "../src/main/stop-direct.js";

let root: string;
let helper: ChildProcess;
let gone: Promise<NodeJS.Signals | null>;
/** How the helper's end is seen: Windows ends a process by TerminateProcess, and reports no signal for it. */
const KILLED = process.platform === "win32" ? null : "SIGKILL";
const saved = { state: process.env["YAM_BROKER_STATE_DIR"], registry: process.env["YAM_TEST_REGISTRY"] };

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "yam-w5-1043-"));
  process.env["YAM_BROKER_STATE_DIR"] = join(root, "own");
  process.env["YAM_TEST_REGISTRY"] = "1";
  // A hung helper: it takes no notice of SIGTERM, and waits a second at a time.
  helper = spawn(process.execPath, ["-e", "process.on('SIGTERM', () => {}); process.stdout.write('up'); setInterval(() => {}, 1000);"], { stdio: ["ignore", "pipe", "ignore"] });
  gone = new Promise((done) => helper.once("exit", (_code, signal) => done(signal)));
  await new Promise<void>((done) => helper.stdout?.once("data", () => done()));
});

afterEach(async () => {
  // Ended by its own pid, if the stop did not end it.
  if (helper.exitCode === null && helper.signalCode === null && helper.pid !== undefined) {
    process.kill(helper.pid, "SIGKILL");
    await gone;
  }
  rmSync(root, { recursive: true, force: true });
  for (const [name, value] of [["YAM_BROKER_STATE_DIR", saved.state], ["YAM_TEST_REGISTRY", saved.registry]] as const) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

describe("the app's stop ends a helper still holding a key (W5-1043)", () => {
  it("uses the test's own state and registry, never the account's", () => {
    expect(brokerStateDir().startsWith(`${root}${sep}`)).toBe(true);
    expect(registryDir().startsWith(`${root}${sep}`)).toBe(true);
  });

  it("takes yam stop's ending for the platform, from adapter-display", () => {
    expect(endHelpersFor("darwin")).toBe(macEndHelpersStillHolding);
    expect(endHelpersFor("linux")).toBe(endHelpersStillHolding);
  });

  it("with the service gone, a hung helper in the app's state is ended before the stop answers", async () => {
    const asked: string[] = [];
    const pid = helper.pid!;
    const endHelpers = async (stateDir: string): Promise<{ ended: number[]; released: Array<{ pid: number; names: string[] }> }> => {
      asked.push(stateDir);
      // As the real ending does for a helper whose note still holds a key: by its pid.
      if (stateDir !== join(root, "own")) return { ended: [], released: [] };
      process.kill(pid, "SIGKILL");
      return { ended: [pid], released: [{ pid, names: ["Shift"] }] };
    };
    const done = await stopEveryAgent(undefined, "keys", fetch, { endHelpers });
    expect(readStop(join(root, "own")).global).toBe(true);
    expect(asked).toEqual([join(root, "own")]);
    expect(done.ended).toEqual([pid]);
    expect(await gone).toBe(KILLED);
  });

  it("with the service up, the stop is written before the ending, and the ending is still done", async () => {
    const order: string[] = [];
    const endHelpers = async (stateDir: string): Promise<{ ended: number[]; released: Array<{ pid: number; names: string[] }> }> => {
      order.push(readStop(stateDir).global ? "ended after the stop was written" : "ended before the stop");
      process.kill(helper.pid!, "SIGKILL");
      return { ended: [helper.pid!], released: [] };
    };
    const answering = async (): Promise<Response> => new Response(JSON.stringify({ ok: true, brokers: 1, told: 1 }), { status: 200 });
    const done = await stopEveryAgent({ url: "http://127.0.0.1:9", token: "t", secret: "s" }, "tray", answering, { endHelpers });
    expect(order).toEqual(["ended after the stop was written"]);
    expect(done.ended).toEqual([helper.pid]);
    expect(await gone).toBe(KILLED);
  });
});
