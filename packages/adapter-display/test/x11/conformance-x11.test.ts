/**
 * The driver conformance suite on a real X server (CA-K04's Done): every case
 * the fake passes, against the X11 driver and oracle clients the X server
 * tells apart, on Xvfb — with a window manager and without one, as the
 * environment it runs in has started it (`scripts/display-conformance.mjs`).
 *
 * Skipped, saying why, where there is no X server to drive, or it lacks
 * XTEST or the X Resource extension, or libXRes is not installed — as CI's
 * workspace job may (no window manager, and libxres1 not known to be on the
 * runner); CA-K08 gives the X11 suite a leg of its own.
 */
import { appendFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DRIVER_CASES, runCase } from "../../src/conformance.js";
import { x11Bench, x11Here } from "./bench.js";

const here = x11Here();
const where = process.env["YAM_X11_WM"] === undefined ? "" : ` (window manager: ${process.env["YAM_X11_WM"]})`;

describe.skipIf(!here.ready)(`the driver conformance suite on X11${here.ready ? ` at ${here.display!}${where}` : ` — skipped: ${here.why ?? ""}`}`, () => {
  it.each(DRIVER_CASES.map((one) => [one.id, one] as const))("%s", async (id, one) => {
    const started = Date.now();
    let outcome = "pass";
    try {
      const answer = await runCase(async () => await x11Bench({ display: here.display! }), one);
      if (answer.skipped !== undefined) outcome = `skipped: ${answer.skipped}`;
    } catch (error) {
      outcome = `FAIL: ${error instanceof Error ? error.message : String(error)}`;
      throw error;
    } finally {
      // `YAM_X11_REPORT=<file>` keeps every case's result with its time, for the record.
      if (process.env["YAM_X11_REPORT"]) appendFileSync(process.env["YAM_X11_REPORT"], `${id}\t${String(Date.now() - started)} ms\t${outcome}\n`);
    }
    expect(outcome).not.toMatch(/^FAIL/);
  }, 60_000);
});
