/**
 * The driver conformance suite against the fake driver, and each case against
 * the broken fake made for it (CA-K03's Done; verification contract step 8).
 *
 * Every case passes against the fake. Every case fails against its broken
 * fake — the stuck-key cases included — and the fake each is broken from is
 * the same driver, so the failure is the one rule taken away.
 */
import { describe, expect, it } from "vitest";
import { appendFileSync } from "node:fs";
import { DRIVER_CASES, Mismatch, runCase } from "../src/conformance.js";
import { fakeBench } from "../src/drivers/fake.js";
import { BROKEN } from "./broken-drivers.js";

describe("the driver conformance suite, against the fake driver (CA-K03)", () => {
  it.each(DRIVER_CASES.map((one) => [one.id, one] as const))("%s", async (_id, one) => {
    const answer = await runCase(async () => fakeBench(), one);
    expect(answer.skipped).toBeUndefined();
  }, 20_000);
});

describe("each case fails against the broken fake made for it (CA-K03)", () => {
  it("has a broken fake for every case", () => {
    expect(DRIVER_CASES.map((one) => one.id).filter((id) => BROKEN[id] === undefined)).toEqual([]);
  });

  it.each(DRIVER_CASES.map((one) => [one.id, one] as const))("%s", async (id, one) => {
    const Broken = BROKEN[id]!;
    // The oracle disagrees — a mismatch, not a crash: the broken rule is what the case caught.
    const failed = await runCase(async () => fakeBench((screen) => new Broken(screen)), one).then(() => undefined, (error: unknown) => error);
    expect(failed).toBeInstanceOf(Mismatch);
    // `YAM_BROKEN_REPORT=<file>` keeps what each broken fake was caught by, for the record.
    if (process.env["YAM_BROKEN_REPORT"]) appendFileSync(process.env["YAM_BROKEN_REPORT"], `${id}\t${new Broken(undefined as never).name}\t${(failed as Error).message}\n`);
  }, 20_000);
});
