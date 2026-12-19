/**
 * A list of targets does not wait out the screen helper's start (run 50460592452).
 *
 * On a busy Windows runner the screen helper's cold start, which compiles its
 * C#, outlasted the service's 10 s read, and `GET /targets` answered 503. A
 * list now waits a bounded time, says the screen is still starting, keeps
 * nothing, and lets the one start go on, so the next read has its answer. The
 * doctor, which asks without a bound, still waits for it.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { registerAdapterProbe, type AdapterProbeAnswer } from "@svatah/yam-surface";
import { forgetProbes, probeAdapter, STILL_STARTING } from "../src/probes.js";

let asks = 0;
let answer: (value: AdapterProbeAnswer) => void = () => undefined;

registerAdapterProbe("display", () => {
  asks += 1;
  return new Promise<AdapterProbeAnswer>((resolve) => (answer = resolve));
});

beforeEach(() => {
  forgetProbes();
  asks = 0;
});

describe("the screen's readiness while its helper starts", () => {
  it("is said as still starting by a list, which asks the helper once and has its answer once it comes", async () => {
    const first = await probeAdapter("display", { waitMs: 20 });
    expect(first.present).toBe(false);
    expect(first.reason).toBe(STILL_STARTING);
    // Still starting: waited on, not asked again, and not kept as an answer.
    const second = await probeAdapter("display", { waitMs: 20 });
    expect(second.reason).toBe(STILL_STARTING);
    expect(asks).toBe(1);
    answer({ present: true, version: "helper 1" });
    const third = await probeAdapter("display", { waitMs: 20 });
    expect(third.present).toBe(true);
    expect(third.version).toBe("helper 1");
    expect(asks).toBe(1);
  });

  it("is waited for by a caller that gives no bound, as the doctor does", async () => {
    const asked = probeAdapter("display");
    setTimeout(() => answer({ present: false, reason: "no X server" }), 50);
    const said = await asked;
    expect(said.present).toBe(false);
    expect(said.reason).toBe("no X server");
    expect(asks).toBe(1);
  });
});
