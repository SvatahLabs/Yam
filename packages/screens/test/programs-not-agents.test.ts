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
    // As English (g9, L1068-1): "Every agent and programs you run that are not agents can use Yam right now" mixed one and many.
    expect(reason.startsWith("Every agent, and every program you run that is not an agent, can use Yam right now, so Yam's own answers are off"), reason).toBe(true);
    expect(reason).not.toContain("every script");
  });

  it("says programs that are not agents alone, and among names, as English", async () => {
    const alone = await load({ status: { ...FIXTURE.status, yamDrivers: ["every script"] }, agents: FIXTURE.agents, os: FIXTURE.os });
    expect(alone.you.reason ?? "").toMatch(/^Every program you run that is not an agent can use Yam right now, so/);
    const first = await load({ status: { ...FIXTURE.status, yamDrivers: ["every script", "every agent"] }, agents: FIXTURE.agents, os: FIXTURE.os });
    expect(first.you.reason ?? "").toMatch(/^Every agent, and every program you run that is not an agent, can use Yam right now, so/);
  });

  // W5-1206 (g10, L1186-1): the broker names these drivers "programs you run
  // that are not agents" (principals.ts, W5-1161), not "every script"; the
  // banner listed those words as a name, and mixed one and many.
  it("says the broker's own label for programs that are not agents as English, in either order (W5-1206)", async () => {
    const want = /^Every agent, and every program you run that is not an agent, can use Yam right now, so/;
    for (const drivers of [["every agent", NOT_AGENTS], [NOT_AGENTS, "every agent"]]) {
      const state = await load({ status: { ...FIXTURE.status, yamDrivers: drivers }, agents: FIXTURE.agents, os: FIXTURE.os });
      expect(state.you.reason ?? "", drivers.join(" | ")).toMatch(want);
    }
    const alone = await load({ status: { ...FIXTURE.status, yamDrivers: [NOT_AGENTS] }, agents: FIXTURE.agents, os: FIXTURE.os });
    expect(alone.you.reason ?? "").toMatch(/^Every program you run that is not an agent can use Yam right now, so/);
    for (const typists of [["every agent", NOT_AGENTS], [NOT_AGENTS, "every agent"]]) {
      const state = await load({ status: { ...FIXTURE.status, you: { kind: "person", label: "You (terminal)", channel: "terminal" }, terminalTypists: typists }, agents: FIXTURE.agents, os: FIXTURE.os });
      expect(state.you.reason ?? "", typists.join(" | ")).toMatch(/^Every agent, and every program you run that is not an agent, may type into a terminal/);
    }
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
