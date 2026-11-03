/**
 * Access's rows and the doctor's are compared within one hold of what they
 * read (W5-32; PA-12, CA-U06).
 *
 * `access-os.test.ts` compares two programs' reads of this Mac's permissions,
 * taken at different moments. Typing (`display/secure-input`) is a live
 * state: it is "denied" while any application's password field holds Secure
 * Event Input. Once, at load 9, the doctor read it as granted and the broker
 * as denied, and the test failed with nothing wrong. So the doctor reads
 * before the broker and again after it. A row whose state the doctor read
 * differently those two times changed while it was read: its state is not
 * compared. The rest of that row is, and every other row whole.
 *
 * A hold can also fall inside the broker's read alone: the doctor read
 * granted both times and the broker denied, at b441597c's gate, at load 9
 * again (W5-166). One read cannot tell that from a real disagreement, but a
 * hold that short does not recur on every read. So the three reads are taken
 * again, at most three times, and the first that agrees is compared.
 */
import { describe, expect, it } from "vitest";
import type { AccessOsRow } from "../src/commands/surface-doctor.js";
import { comparedRows, steadyComparison } from "./fixtures/steady-rows.js";

const row = (check: string, permission: string, state: AccessOsRow["state"], program = "Terminal"): AccessOsRow =>
  ({ check, permission, state, holder: { program, isYam: false }, enables: [], canRequest: false });
const accessibility = row("ax/accessibility", "Accessibility", "granted");
const typing = (state: AccessOsRow["state"]) => row("display/secure-input", "Typing", state);

describe("Access's rows and the doctor's, compared while what they read holds (W5-32)", () => {
  it("does not compare the state of a row that changed between the doctor's two reads", () => {
    // A password field took Secure Event Input after the doctor's first read, and the broker read after it.
    const compared = comparedRows([accessibility, typing("granted")], [accessibility, typing("denied")], [accessibility, typing("denied")]);
    expect(compared.broker).toEqual(compared.doctor);
    // And the other way: it let go of it between the broker's read and the doctor's second.
    const released = comparedRows([accessibility, typing("denied")], [accessibility, typing("denied")], [accessibility, typing("granted")]);
    expect(released.broker).toEqual(released.doctor);
  });

  it("compares a row's state when the doctor's two reads agree on it, so a real disagreement still fails", () => {
    const compared = comparedRows([accessibility, typing("granted")], [accessibility, typing("denied")], [accessibility, typing("granted")]);
    expect(compared.broker).not.toEqual(compared.doctor);
    const accessibilityDenied = comparedRows([accessibility, typing("granted")], [row("ax/accessibility", "Accessibility", "denied"), typing("granted")], [accessibility, typing("granted")]);
    expect(accessibilityDenied.broker).not.toEqual(accessibilityDenied.doctor);
  });

  it("compares the holder, the ask and the order of a row whose state changed", () => {
    const compared = comparedRows([accessibility, typing("granted")], [accessibility, row("display/secure-input", "Typing", "denied", "Yam")], [accessibility, typing("denied")]);
    expect(compared.broker).not.toEqual(compared.doctor);
    const reordered = comparedRows([accessibility, typing("granted")], [typing("denied"), accessibility], [accessibility, typing("denied")]);
    expect(reordered.broker).not.toEqual(reordered.doctor);
  });

  it("refuses two doctor reads that name different rows: the comparison would be of nothing held", () => {
    expect(() => comparedRows([accessibility], [accessibility, typing("granted")], [accessibility, typing("granted")])).toThrow(/different rows/);
  });
});

describe("Access's rows and the doctor's, read again when a hold fell inside the broker's read alone (W5-166)", () => {
  it("reads again when only the broker saw Typing held, and compares the reads that agree", () => {
    const reads = [
      { before: [accessibility, typing("granted")], broker: [accessibility, typing("denied")], after: [accessibility, typing("granted")] },
      { before: [accessibility, typing("granted")], broker: [accessibility, typing("granted")], after: [accessibility, typing("granted")] },
    ];
    let taken = 0;
    const compared = steadyComparison(() => reads[taken++]!);
    expect(compared.broker).toEqual(compared.doctor);
    expect(taken).toBe(2);
  });

  it("still fails a disagreement that every read shows, after three reads", () => {
    let taken = 0;
    const compared = steadyComparison(() => {
      taken += 1;
      return { before: [accessibility, typing("granted")], broker: [accessibility, typing("denied")], after: [accessibility, typing("granted")] };
    });
    expect(compared.broker).not.toEqual(compared.doctor);
    expect(taken).toBe(3);
  });

  it("reads once when the first reads agree", () => {
    let taken = 0;
    steadyComparison(() => {
      taken += 1;
      return { before: [accessibility, typing("granted")], broker: [accessibility, typing("granted")], after: [accessibility, typing("granted")] };
    });
    expect(taken).toBe(1);
  });
});
