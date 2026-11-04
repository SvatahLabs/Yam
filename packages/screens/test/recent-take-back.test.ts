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
import { applyAccessEvent, fakeService, screenById, type AccessState, type FakeResponses } from "../src/index.js";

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

/*
 * A take-back names all it took (W5-1002). Taking back an Allow once takes
 * back every grant of its answer, and the banner said all three of an act's
 * permissions, while Recent and the record said the one pressed: "You took
 * back claude-code's permission to see the windows of gedit". The broker's
 * line now carries the others (`also`), and Recent says them in the fewest
 * words; a view drops every row taken.
 */
describe("a take-back of an answer of several permissions (W5-1002)", () => {
  const also = (...rest: Array<[grant: string, permission: string, scope: string]>) => rest.map(([grant, permission, scope]) => ({ grant, permission, scope: [scope] }));
  it("says an app's seeing, clicking and typing once, for the app", async () => {
    const detail = { principal: "p_claude", permission: "screen.view", scope: ["TextEdit"], also: also(["g_point", "input.pointer", "TextEdit"], ["g_type", "input.keyboard", "TextEdit"]) };
    const state = await load({ status: { ...FIXTURE.status, recent: [revoked(detail)] }, agents: FIXTURE.agents, os: FIXTURE.os });
    expect(line(state)).toBe("You took back Claude Code's permission to see, click and type in TextEdit");
  });

  it("says each in its own words when they are not one app's", async () => {
    const detail = { principal: "p_claude", permission: "input.pointer", scope: ["TextEdit"], also: also(["g_type", "input.keyboard", "xterm"]) };
    const state = await load({ status: { ...FIXTURE.status, recent: [revoked(detail)] }, agents: FIXTURE.agents, os: FIXTURE.os });
    expect(line(state)).toBe("You took back Claude Code's permission to move and click your pointer in TextEdit; type and press keys in xterm");
  });

  it("drops every row it took back from Access, not only the one pressed", async () => {
    const state = await load({ status: FIXTURE.status, agents: FIXTURE.agents, os: FIXTURE.os });
    const row = (id: string, permission: string) => ({ ...state.grants[0]!, id, permission, scope: ["TextEdit"] });
    const before = { ...state, grants: [row("g_click", "input.pointer"), row("g_point", "screen.view"), row("g_type", "input.keyboard"), row("g_other", "input.keyboard")] };
    const after = applyAccessEvent(before, { kind: "access.revoked", grant: "g_click", principal: "p_claude", permission: "input.pointer", scope: ["TextEdit"], also: also(["g_point", "screen.view", "TextEdit"], ["g_type", "input.keyboard", "TextEdit"]), by: "You (app)" });
    expect(after.grants.map((one) => one.id)).toEqual(["g_other"]);
  });
});
