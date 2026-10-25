/**
 * The service's routes during a stop (PA-08, computer-control design §8;
 * W1B-20).
 *
 * The service asks the broker before a route that runs or changes a project
 * (`DECIDED_ELSEWHERE`), and W1B-06 had a stop refuse `project.run` to
 * everyone but the app, because a run starts browsers and applications. The
 * routes that stop a run, a recording or a capture asked `project.run` too, so
 * during a stop a service started from a terminal could stop none of them:
 * a stop of agents kept the person from stopping what was running. Found by
 * the independent re-check of W1B-06 (2026-10-10). A stop only lowers, so
 * stopping what runs asks for nothing; starting a run is still refused.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { discoverBroker, writeStop } from "@svatah/yam-surface-control";
import { decideServiceRoute } from "../src/commands/serve.js";
import { connectToBroker } from "../src/commands/surface-control.js";
import { endWithThisProcess } from "./fixtures/ends-with.js";

const io = { out: () => undefined, err: () => undefined };
const posix = process.platform === "linux" || process.platform === "darwin";

let root: string;
let state: string;
let before: string | undefined;

beforeAll(async () => {
  if (!posix) return;
  root = mkdtempSync(join(tmpdir(), "yam-serve-decide-"));
  state = join(root, "state");
  before = process.env["YAM_BROKER_STATE_DIR"];
  process.env["YAM_BROKER_STATE_DIR"] = state;
  // Ended with this file's process, or with the run, however either ends: killed part-way, the file left it running, re-parented to 1 (W4-80).
  endWithThisProcess({ stateDir: state });
  // A registry of its own: nothing here views or stops another suite's broker.
  await connectToBroker(io, { registry: join(root, "registry") });
}, 60_000);

afterAll(() => {
  if (!posix) return;
  const broker = discoverBroker(state);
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

describe.skipIf(!posix)("the service's routes during a stop (W1B-20)", () => {
  it("refuses starting a run, and lets a run, a recording and a capture be stopped", async () => {
    writeStop(state, { by: "a person" });
    const started = (await decideServiceRoute("POST /run", root, { person: false })) as { error?: { code?: string } } | undefined;
    expect(started?.error?.code).toBe("ACCESS_STOPPED");
    for (const route of ["POST /runs/:id/stop", "POST /record/:id/stop", "POST /capture/:id/stop"]) {
      expect(await decideServiceRoute(route, root, { person: false }), route).toBeUndefined();
    }
  });
});
