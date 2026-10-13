/**
 * The driver conformance suite against the fake driver, and each case against
 * the broken fake made for it (CA-K03's Done; verification contract step 8).
 *
 * Every case passes against the fake. Every case fails against its broken
 * fake — the stuck-key cases included — and the fake each is broken from is
 * the same driver, so the failure is the one rule taken away. And every case
 * runs against every broken fake: each fails its own case and no other, so
 * each breaks the thing its case names and nothing else (W3A-12); a broken
 * driver whose rule many cases stand on is caught by at least one.
 */
import { describe, expect, it } from "vitest";
import { appendFileSync, writeFileSync } from "node:fs";
import { DRIVER_CASES, Mismatch, runCase, type DriverCase } from "../src/conformance.js";
import { fakeBench, type FakeDriver, type FakeScreen } from "../src/drivers/fake.js";
import { BROKEN, CAUGHT } from "./broken-drivers.js";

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

describe("every case against every broken fake (W3A-12; verification contract step 8)", () => {
  type Broken = new (screen: FakeScreen) => FakeDriver;
  const fails = async (Make: Broken, one: DriverCase): Promise<boolean> => (await runCase(async () => fakeBench((screen) => new Make(screen)), one).then(() => undefined, (error: unknown) => error)) instanceof Mismatch;

  it("each broken fake fails its own case and no other, and each in CAUGHT fails at least one", async () => {
    const rows: Array<{ Make: Broken; own: string[] }> = [];
    for (const [id, Make] of Object.entries(BROKEN)) {
      const row = rows.find((one) => one.Make === Make);
      if (row === undefined) rows.push({ Make, own: [id] });
      else row.own.push(id);
    }
    for (const Make of CAUGHT) rows.push({ Make, own: [] });
    // Six fakes at a time, each case in turn: a case that times what it sees can be late under that load,
    // so an answer off the diagonal is asked again alone before it counts.
    const failing = new Map<Broken, string[]>();
    let next = 0;
    const worker = async (): Promise<void> => {
      for (let r = next++; r < rows.length; r = next++) {
        const { Make, own } = rows[r]!;
        const found: string[] = [];
        for (const one of DRIVER_CASES) {
          let failed = await fails(Make, one);
          if (failed !== own.includes(one.id)) failed = await fails(Make, one);
          if (failed) found.push(one.id);
        }
        failing.set(Make, found);
      }
    };
    await Promise.all(Array.from({ length: 6 }, worker));
    const lines = rows.map(({ Make, own }) => `${new Make(undefined as never).name}\t${own.join(",") || "-"}\t${failing.get(Make)!.join(",")}`);
    // `YAM_BROKEN_MATRIX=<file>` keeps which cases each broken fake failed, for the record.
    if (process.env["YAM_BROKEN_MATRIX"]) writeFileSync(process.env["YAM_BROKEN_MATRIX"], `${lines.join("\n")}\n`);
    const same = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((one) => b.includes(one));
    const wrong = rows.filter(({ Make, own }) => (own.length === 0 ? failing.get(Make)!.length === 0 : !same(failing.get(Make)!, own)));
    expect(wrong.map(({ Make, own }) => `${new Make(undefined as never).name} (${own.join(",") || "caught by some case"}) failed ${failing.get(Make)!.join(",") || "nothing"}`)).toEqual([]);
  }, 600_000);
});

describe("a case a slow oracle cannot beat (W3A-91)", () => {
  it("release-explicit catches a release() that does nothing, however late the bench says what is down", async () => {
    const one = DRIVER_CASES.find((each) => each.id === "release-explicit")!;
    // What is down, read at once and answered 700 ms late, as xinput under load is: the batch's own end must not
    // let go before the case has seen what release() did.
    const slow = async () => {
      const bench = fakeBench((screen) => new BROKEN["release-explicit"]!(screen));
      return {
        ...bench,
        pressed: async () => {
          const now = await bench.pressed();
          await new Promise((done) => setTimeout(done, 700));
          return now;
        },
      };
    };
    const failed = await runCase(slow, one).then(() => undefined, (error: unknown) => error);
    expect(failed).toBeInstanceOf(Mismatch);
  }, 30_000);
});
