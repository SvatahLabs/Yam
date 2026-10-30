/**
 * The exit code each envelope a display session answers means (design §14.1,
 * SF-06; W4-50, the owner's answer of 2026-10-25).
 *
 * A script tells outcomes apart by the exit code alone. W4-50: `NOT_HELD` and
 * `BUTTON_HELD` are an event refused, exit 1, as the input's table says, and
 * `OUT_OF_SCOPE` is an application the agent may not use, exit 22 with the
 * permissions it was given as.
 */
import { describe, expect, it } from "vitest";
import { OPERATIONS } from "@svatah/yam-contract";
import { exitFor } from "../src/commands/surface-control.js";

const refused = (code: string): Record<string, unknown> => ({ status: "refused", error: { code, message: "", retryable: false } });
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
