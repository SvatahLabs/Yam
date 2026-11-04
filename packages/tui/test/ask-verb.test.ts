/**
 * W5-990 — one verb for an ask: the request's pane says "asks to", as panel 2
 * and the request's card do.
 *
 * Found by c88 in its PTY frames (2026-11-04): panel 2 said "Claude Code #2
 * asks to type and press keys in TextEdit" (W5-947) while pane 3, beside it,
 * said "wants to type and press keys in TextEdit".
 */
import { describe, expect, it } from "vitest";
import { fakeService, screenById, type FakeResponses } from "@svatah/yam-screens";
import { paneModel } from "../src/rows.js";
import { twoAsking } from "./two-asking-harness.js";

describe("an ask is said with one verb (W5-990)", () => {
  it("the request's pane says asks to, never wants to", async () => {
    const state = await screenById("access").load(fakeService(twoAsking() as FakeResponses), {});
    const panes = paneModel(state, Date.now()) as unknown as Record<string, { lines: ReadonlyArray<{ cells: ReadonlyArray<{ text: string }> }> }>;
    const said = Object.values(panes).flatMap((pane) => pane.lines.map((line) => line.cells.map((cell) => cell.text).join(" ")));
    expect(said.join("\n")).not.toContain("wants to");
    expect(said.filter((one) => /^asks to\s+type and press keys in TextEdit/.test(one.trim())), said.join("\n")).not.toHaveLength(0);
  });
});
