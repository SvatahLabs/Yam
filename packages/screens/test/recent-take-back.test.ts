/**
 * Recent's take-back says what was taken back, and whose (W5-991).
 *
 * c88's rig wrote the broker's record lines, and Recent said "You took back a
 * permission": neither what nor whose. The broker's `access.revoked` line
 * names only the grant (surface-control server.ts); the grant's own line,
 * `access.granted`, says whose and what, and a revoke line that carries them
 * is read first.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fakeService, screenById, type AccessState, type FakeResponses } from "../src/index.js";

const FIXTURE = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "fixtures", "access-person.json"), "utf8")) as { status: Record<string, unknown>; agents: unknown; os: unknown };
const load = async (access: FakeResponses["access"]): Promise<AccessState> => (await screenById("access").load(fakeService({ access }))) as AccessState;
const granted = { at: "2026-09-09T18:42:00.000Z", kind: "access", who: "You (app)", detail: { event: "access.granted", grant: "g_click", permission: "input.pointer", scope: ["TextEdit"], principal: "p_claude" } };
const revoked = (detail: Record<string, unknown> = {}) => ({ at: "2026-09-09T18:45:00.000Z", kind: "access", who: "You (app)", detail: { event: "access.revoked", grant: "g_click", ...detail } });
const line = (state: AccessState): string => {
  const one = state.recent.at(-1)!;
  return `${one.agent} ${one.summary}`;
};

describe("Recent's take-back (W5-991)", () => {
  it("says whose permission, and to do what, from the grant's own line", async () => {
    const state = await load({ status: { ...FIXTURE.status, recent: [granted, revoked()] }, agents: FIXTURE.agents, os: FIXTURE.os });
    expect(line(state)).toBe("You took back Claude Code's permission to move and click your pointer in TextEdit");
  });

  it("reads whose and what from the revoke line itself when it carries them", async () => {
    const state = await load({ status: { ...FIXTURE.status, recent: [revoked({ principal: "p_claude", permission: "input.pointer", scope: ["TextEdit"] })] }, agents: FIXTURE.agents, os: FIXTURE.os });
    expect(line(state)).toBe("You took back Claude Code's permission to move and click your pointer in TextEdit");
  });

  it("with neither, says a permission it can no longer name", async () => {
    const state = await load({ status: { ...FIXTURE.status, recent: [revoked()] }, agents: FIXTURE.agents, os: FIXTURE.os });
    expect(line(state)).toBe("You took back a permission");
  });
});
