/**
 * The exit code each envelope a display session answers means (design §14.1,
 * SF-06; W4-50, the owner's answer of 2026-10-25).
 *
 * A script tells outcomes apart by the exit code alone. W4-50: `NOT_HELD` and
 * `BUTTON_HELD` are an event refused, exit 1, as the input's table says, and
 * `OUT_OF_SCOPE` is an application the agent may not use, exit 22 with the
 * permissions it was given as.
 *
 * W4-76: a window change and a clipboard write that did not take both failed
 * `CHECK_FAILED`, exit 20, and the tables say so; neither says exit 1.
 */
import { describe, expect, it } from "vitest";
import { OPERATIONS } from "@svatah/yam-contract";
import { exitFor } from "../src/commands/surface-control.js";

const refused = (code: string): Record<string, unknown> => ({ status: "refused", error: { code, message: "", retryable: false } });
const failed = (code: string): Record<string, unknown> => ({ status: "failed", error: { code, message: "", retryable: false, details: { outcome: "NOT_TAKEN" } } });
const table = (name: string): Map<number, string> => new Map(OPERATIONS.find((one) => one.name === name)!.cli.exitCodes.map((one) => [one.code, one.meaning]));

describe("W4-50: the codes a held button and an application out of scope answer, by exit code", () => {
  it("exits 1 for NOT_HELD and BUTTON_HELD, an event refused, and 22 for OUT_OF_SCOPE", () => {
    expect(exitFor(refused("NOT_HELD"))).toBe(1);
    expect(exitFor(refused("BUTTON_HELD"))).toBe(1);
    expect(exitFor(refused("OUT_OF_SCOPE"))).toBe(22);
    expect(exitFor(refused("PERMISSION_REQUIRED"))).toBe(22);
  });

  it("says so in the input's and the window's exit tables", () => {
    expect(table("input").get(22)).toMatch(/application it may not use/);
    expect(table("window").get(22)).toMatch(/application it may not use/);
  });
});

describe("W4-76: a window change and a clipboard write that did not take, by exit code", () => {
  it("exits 20 for a failed check", () => {
    expect(exitFor(failed("CHECK_FAILED"))).toBe(20);
  });

  it("says exit 20 in the clipboard's and the window's tables, and neither says 1", () => {
    expect(table("clipboard").get(20)).toMatch(/clipboard did not take the text/);
    expect(table("window").get(20)).toMatch(/window did not take the change/);
    expect(table("clipboard").has(1)).toBe(false);
    expect(table("window").has(1)).toBe(false);
  });
});
