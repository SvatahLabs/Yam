/**
 * The small window keeps a request's answers in sight whoever asks (design
 * §8, CA-U04; W2U-73, W3A-46).
 *
 * W2U-73 put the small window's answers in sight at 380×300 and 380×254 for
 * the paired agent's request the see pass drew. A request from an agent
 * nobody paired carries a long mark beside its name, one from another copy
 * of Yam says so, and a lookalike's on another copy with one more waiting
 * has all three on its first row: at 380×254 Deny and More answers went
 * below the window's fold, and "1 more waiting on Access" was drawn a word to
 * a line. The see pass draws those states now; this runs it over them alone,
 * so a finding there is named by its state.
 */
import { describe, expect, it } from "vitest";
import { seeAll } from "./see/run.js";

describe("the small window's answers stay in sight whoever asks (W3A-46)", () => {
  it("draws an unpaired agent's, another copy's and a lookalike's request with no finding", async () => {
    const report = await seeAll({ only: (name) => ["small-unpaired", "small-elsewhere", "small-lookalike-elsewhere"].includes(name) });
    expect(report.measured).toBe(report.planned);
    expect(report.planned).toBeGreaterThan(0);
    expect(report.findings.map((one) => `${one.key}\n    ${one.detail} [${one.seen.join(", ")}]`)).toEqual([]);
  }, 600_000);
});
