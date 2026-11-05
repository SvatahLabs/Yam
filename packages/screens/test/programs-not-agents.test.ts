/**
 * W5-1089 and W5-1068: programs that are not agents were "every script"
 * (Access's labels, the Known programs form), which is jargon, and the
 * attended-control banner started in lower case: "every agent, every script
 * can use Yam right now, so Yam's own answers are off…" (g8, s1a
 * st-0-service-gone). A person reads "programs you run that are not agents",
 * and a sentence starts with a capital, its names joined with "and".
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { actionsForScreen, fakeService, screenById, type AccessState, type FakeResponses } from "../src/index.js";

const FIXTURE = JSON.parse(
  readFileSync(join(dirname(fileURLToPath(import.meta.url)), "fixtures", "access-person.json"), "utf8"),
) as { status: Record<string, unknown>; agents: unknown; os: unknown };

const load = async (access?: FakeResponses["access"]): Promise<AccessState> =>
  (await screenById("access").load(fakeService(access === undefined ? {} : { access }))) as AccessState;

const NOT_AGENTS = "programs you run that are not agents";

describe("programs that are not agents, in a person's words (W5-1089, W5-1068)", () => {
  it("starts the attended-control banner with a capital and says no 'every script'", async () => {
    // The broker names its drivers as it does today: "every agent", "every script".
    const state = await load({ status: { ...FIXTURE.status, yamDrivers: ["every agent", "every script"] }, agents: FIXTURE.agents, os: FIXTURE.os });
    const reason = state.you.reason ?? "";
    expect(reason.startsWith(`Every agent and ${NOT_AGENTS} can use Yam right now, so Yam's own answers are off`), reason).toBe(true);
    expect(reason).not.toContain("every script");
  });

  it("names a grant to unattributed callers as programs you run that are not agents", async () => {
    const grants = (FIXTURE.status["grants"] as Array<Record<string, unknown>>).map((one, at) => (at === 0 ? { ...one, principal: "unattributed" } : one));
    const state = await load({ status: { ...FIXTURE.status, grants }, agents: FIXTURE.agents, os: FIXTURE.os });
    expect(state.grants[0]?.agent).toBe(NOT_AGENTS);
    expect(JSON.stringify(state)).not.toContain("every script");
  });

  it("asks for 'scripts' in the grant form in the same words", () => {
    const grant = actionsForScreen("access").find((one) => one.id === "access.grant");
    const label = grant?.needs?.find((one) => one.name === "agent")?.label ?? "";
    expect(label).toBe(`Which agent, by its name; or scripts, for ${NOT_AGENTS}`);
  });
});
