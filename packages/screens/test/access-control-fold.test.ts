/**
 * A take and a release reach Access as they happen (W2U-77): the broker said
 * `control.changed` for each, with the session and the action, and the fold
 * read only a release that named its target, so the chip learnt of a take or
 * a release on its next reload, up to fifteen seconds on.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { applyAccessEvent, screenById, fakeService, type AccessState } from "../src/index.js";

const FIXTURE = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "fixtures", "access-person.json"), "utf8")) as { status: Record<string, unknown>; agents: unknown; os: unknown };

const quiet = async (): Promise<AccessState> =>
  (await screenById("access").load(fakeService({ access: { status: { ...FIXTURE.status, holds: [], requests: [] }, agents: FIXTURE.agents, os: FIXTURE.os } }))) as AccessState;

describe("a take and a release are folded as they happen (W2U-77)", () => {
  it("draws a take as a hold, with what it is on, and a release takes it away", async () => {
    const before = await quiet();
    const taken = applyAccessEvent(before, { kind: "control.changed", session: "s_page", action: "take", by: "Claude Code (MCP)", target: "web:s_page", holder: "a_claude", label: "Checkout" });
    expect(taken.holds).toEqual([expect.objectContaining({ target: "web:s_page", holder: "a_claude" })]);
    expect(taken.holds[0]!.targetName).toContain("Checkout");
    const released = applyAccessEvent(taken, { kind: "control.changed", session: "s_page", action: "release", by: "Claude Code (MCP)", target: "web:s_page", released: "released" });
    expect(released.holds).toEqual([]);
  });
});
