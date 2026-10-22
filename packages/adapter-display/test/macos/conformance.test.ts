/**
 * The driver conformance suite on macOS (CA-D02's Done): every case the fake
 * and X11 pass, against the macOS driver and oracle applications the window
 * server tells apart, in a macOS guest.
 *
 * Skipped, saying why, anywhere else: off macOS, without `YAM_MACOS_LIVE=1`,
 * on a Mac that is not a virtual machine (`kern.hv_vmm_present` 0), or with
 * no oracle to run — no Swift toolchain to build it, and `YAM_MACOS_ORACLE`
 * naming none built elsewhere. Nothing here clicks, types or opens a window
 * unless all of that holds. A case macOS cannot arrange (a grab, a window
 * inside another application's) is skipped, saying why, not failed.
 */
import { appendFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { DRIVER_CASES, runCase } from "../../src/conformance.js";
import { macBench, macHere, oracleBinary } from "./bench.js";

const here = macHere();

describe.skipIf(!here.ready)(`the driver conformance suite on macOS${here.ready ? "" : ` — skipped: ${here.why ?? ""}`}`, () => {
  let oracle = "";
  beforeAll(() => {
    oracle = oracleBinary();
  }, 240_000);

  it.each(DRIVER_CASES.map((one) => [one.id, one] as const))("%s", async (id, one) => {
    const started = Date.now();
    let outcome = "pass";
    try {
      const answer = await runCase(async () => await macBench({ oracle }), one);
      if (answer.skipped !== undefined) outcome = `skipped: ${answer.skipped}`;
    } catch (error) {
      outcome = `FAIL: ${error instanceof Error ? error.message : String(error)}`;
      throw error;
    } finally {
      // `YAM_MACOS_REPORT=<file>` keeps every case's result with its time, for the record.
      if (process.env["YAM_MACOS_REPORT"]) appendFileSync(process.env["YAM_MACOS_REPORT"], `${id}\t${String(Date.now() - started)} ms\t${outcome}\n`);
    }
    expect(outcome).not.toMatch(/^FAIL/);
  }, 90_000);
});
