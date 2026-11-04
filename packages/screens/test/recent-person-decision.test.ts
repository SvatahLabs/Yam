/**
 * W5-917 (screens' half) and W5-992 — Recent says a decision the person made
 * as theirs, and one answered request is one line.
 *
 * g6 (GNOME, r4) and c91's frames: the app's Recent read "cursor was refused
 * what it asked · by you", and the cockpit only read it the person's way
 * because tui rewrote the screens' line. c88's frames (W5-992): one allow
 * once was two lines, "Claude Code asked to … · allowed" and "Claude Code was
 * allowed what it asked · by you", and neither said "once".
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { applyAccessEvent, fakeService, NOT_PAIRED, screenById, type AccessState } from "../src/index.js";

const FIXTURE = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "fixtures", "access-person.json"), "utf8")) as {
  status: Record<string, unknown>;
  agents: unknown;
  os: unknown;
};
const asks = [{ permission: "input.pointer", scope: ["gedit"] }];
const ASKED = "move and click your pointer in gedit";

const load = async (lines: readonly Record<string, unknown>[]): Promise<AccessState> =>
  (await screenById("access").load(
    fakeService({ access: { status: { ...FIXTURE.status, requests: [], holds: [], recent: [...((FIXTURE.status["recent"] as unknown[]) ?? []), ...lines] }, agents: FIXTURE.agents } }),
  )) as AccessState;

const asked = (request: string, agent: string, at: string): Record<string, unknown> => ({ at, kind: "access", detail: { event: "access.requested", request, agent, status: "pending", asks } });
const decided = (request: string, agent: string, at: string, status: string, by: string, more: Record<string, unknown> = {}): Record<string, unknown> => ({
  at,
  kind: "access",
  who: by,
  detail: { event: "access.decided", request, agent, status, by, asks, ...more },
});
const linesOf = (state: AccessState, request: string) => state.recent.filter((one) => one.request === request || one.summary.includes(ASKED));

describe("a decision the person made is said as theirs (W5-917)", () => {
  it("You refused cursor's request, with what it asked, as one line", async () => {
    const state = await load([asked("ar_1", "p_cursor", "2026-09-09T18:40:20.000Z"), decided("ar_1", "p_cursor", "2026-09-09T18:40:40.000Z", "denied", "You (Yam)")]);
    const lines = linesOf(state, "ar_1");
    expect(lines.map((one) => [one.agent, one.summary, one.outcome])).toEqual([["You", `refused cursor's request to ${ASKED}`, ""]]);
    expect(state.recent.map((one) => one.summary).join("\n")).not.toContain("was refused what it asked");
  });

  it("names what it asked from the decision's own line when the asking line is gone", async () => {
    const state = await load([decided("ar_2", "p_claude", "2026-09-09T18:40:40.000Z", "approved", "You (app)")]);
    expect(linesOf(state, "ar_2").map((one) => [one.agent, one.summary, one.outcome])).toEqual([["You", `allowed Claude Code's request to ${ASKED}`, ""]]);
  });

  it("keeps \"was refused … by <who>\" for a decision that is not a person's", async () => {
    const state = await load([asked("ar_3", "p_claude", "2026-09-09T18:40:20.000Z"), decided("ar_3", "p_claude", "2026-09-09T18:40:40.000Z", "denied", "the policy")]);
    expect(linesOf(state, "ar_3").map((one) => [one.agent, one.summary, one.outcome])).toEqual([["Claude Code", `was refused its request to ${ASKED}`, "by the policy"]]);
  });

  it("says who is not paired without the name in front, and names the agent on the person's line", async () => {
    const state = await load([asked("ar_4", "p_cursor", "2026-09-09T18:39:20.000Z"), asked("ar_5", "p_cursor", "2026-09-09T18:40:20.000Z"), decided("ar_5", "p_cursor", "2026-09-09T18:40:40.000Z", "denied", "You (Yam)")]);
    const waiting = state.recent.find((one) => one.request === "ar_4")!;
    expect(waiting.unpaired).toBe(NOT_PAIRED);
    const mine = state.recent.find((one) => one.agent === "You" && one.summary.startsWith("refused cursor's"))!;
    expect(mine.unpaired).toBe(`cursor is ${NOT_PAIRED}`);
    expect(mine.about).toBe("cursor");
    expect(state.recent.some((one) => one.unpaired?.startsWith("cursor: ") === true)).toBe(false);
  });

  it("as it happens: the live decision folds the asking line and says it the person's way", async () => {
    let state = await load([]);
    state = applyAccessEvent(state, { kind: "access.requested", at: "2026-09-09T18:49:00.000Z", request: { id: "ar_6", principal: "p_cursor", asks, preview: ["use gedit"], risk: "medium", status: "pending", expiresAt: "2026-09-09T18:59:00.000Z" } });
    state = applyAccessEvent(state, { kind: "access.decided", at: "2026-09-09T18:50:00.000Z", request: { id: "ar_6", principal: "p_cursor", status: "denied", asks }, by: "You (cockpit)" });
    const lines = state.recent.filter((one) => one.summary.includes(ASKED));
    expect(lines.map((one) => [one.agent, one.summary, one.outcome, one.unpaired])).toEqual([["You", `refused cursor's request to ${ASKED}`, "", `cursor is ${NOT_PAIRED}`]]);
  });
});

describe("one answered request is one Recent line, and says once when it was (W5-992)", () => {
  it("an allow once from the record: one line, with once", async () => {
    const state = await load([asked("ar_7", "p_claude", "2026-09-09T18:40:20.000Z"), decided("ar_7", "p_claude", "2026-09-09T18:40:40.000Z", "approved", "You (app)", { lifetime: "once" })]);
    expect(linesOf(state, "ar_7").map((one) => [one.agent, one.summary, one.outcome])).toEqual([["You", `allowed Claude Code's request to ${ASKED}, once`, ""]]);
  });

  it("an allow without a lifetime says none", async () => {
    const state = await load([asked("ar_8", "p_claude", "2026-09-09T18:40:20.000Z"), decided("ar_8", "p_claude", "2026-09-09T18:40:40.000Z", "approved", "You (app)")]);
    const lines = linesOf(state, "ar_8");
    expect(lines).toHaveLength(1);
    expect(lines[0]!.summary).not.toMatch(/once/);
  });

  it("an allow once as it happens: one line, with once", async () => {
    let state = await load([]);
    state = applyAccessEvent(state, { kind: "access.requested", at: "2026-09-09T18:49:00.000Z", request: { id: "ar_9", principal: "p_claude", asks, preview: ["use gedit"], risk: "medium", status: "pending", expiresAt: "2026-09-09T18:59:00.000Z" } });
    state = applyAccessEvent(state, { kind: "access.decided", at: "2026-09-09T18:50:00.000Z", request: { id: "ar_9", principal: "p_claude", status: "approved", asks }, by: "You (app)", lifetime: "once" });
    expect(state.recent.filter((one) => one.summary.includes(ASKED)).map((one) => [one.agent, one.summary])).toEqual([["You", `allowed Claude Code's request to ${ASKED}, once`]]);
  });

  it("a request nobody answered keeps the line that asked it", async () => {
    const state = await load([asked("ar_10", "p_claude", "2026-09-09T18:40:20.000Z"), decided("ar_10", "p_claude", "2026-09-09T18:41:20.000Z", "expired", "")]);
    expect(linesOf(state, "ar_10").map((one) => one.summary)).toEqual([`asked to ${ASKED}`, "asked, and nobody answered in time"]);
  });
});
