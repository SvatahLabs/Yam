/**
 * YB-57: an answer that gives access is confirmed with Return, not taken from
 * a run of typing. The rule the cockpit and `yam access watch` share.
 */
import { describe, expect, it } from "vitest";
import { CONFIRM_SETTLE_MS, confirmLeft, confirmLine, confirmStep, confirmedBy, type PendingAnswer } from "../src/index.js";

const pending = (key = "t"): PendingAnswer => ({ key, answer: confirmedBy(key)!, request: "ar_1", at: 1_000 });

describe("which keys are confirmed (YB-57)", () => {
  it("confirms every allow, a handover and no for good, and not no this once", () => {
    expect(["o", "t", "A", "h", "N"].map(confirmedBy)).toEqual(["once", "disconnect", "always", "handover", "never"]);
    expect(confirmedBy("n")).toBeUndefined();
    expect(confirmedBy("q")).toBeUndefined();
  });
});

describe("the confirm line (YB-57)", () => {
  it("says what it allows, to whom, for how long, and the one key that does it", () => {
    expect(confirmLine("disconnect", "cursor", "start bash")).toBe("Allow cursor to start bash until it disconnects? Press Return to allow; any other key cancels.");
    expect(confirmLine("once", "cursor", "start bash")).toContain("start bash this once?");
    expect(confirmLine("always", "cursor", "start bash")).toContain("start bash always?");
    expect(confirmLine("handover", "cursor", "start bash")).toBe("Hand this computer over to cursor until it disconnects? Press Return to hand it over; any other key cancels.");
    expect(confirmLine("never", "cursor", "start bash")).toContain("Refuse cursor for good: it may never start bash?");
  });
});

describe("what a key does to a pending answer (YB-57)", () => {
  it("sends on Return past the settle time, on the request it named", () => {
    expect(confirmStep(pending(), { return: true }, 1_000 + CONFIRM_SETTLE_MS, "ar_1")).toEqual({ kind: "send" });
  });

  it("cancels on a Return that came with the typing", () => {
    const step = confirmStep(pending(), { return: true }, 1_000 + CONFIRM_SETTLE_MS - 1, "ar_1");
    expect(step.kind).toBe("cancel");
    expect(step.kind === "cancel" ? step.said : "").toContain("Nothing was allowed: Return came right after t, as it does when you type.");
  });

  it("cancels on any other key, however late", () => {
    const step = confirmStep(pending(), { return: false }, 60_000, "ar_1");
    expect(step.kind === "cancel" ? step.said : "").toBe("Nothing was allowed: a key other than Return came after t. The request still waits.");
  });

  it("cancels when the request it named is no longer shown", () => {
    const step = confirmStep(pending(), { return: true }, 60_000, "ar_2");
    expect(step.kind === "cancel" ? step.said : "").toContain("no longer the one shown");
    expect(confirmStep(pending(), { return: true }, 60_000, undefined).kind).toBe("cancel");
  });

  it("says what a cancelled handover and no for good did not do", () => {
    expect(confirmLeft(pending("h"))).toBe("Nothing was handed over. The request still waits.");
    expect(confirmLeft(pending("N"))).toBe("Nothing was refused. The request still waits.");
  });
});
