// @vitest-environment jsdom
/**
 * W5-1204 (g10, L1181-1's Recent half): with two connected agents that both
 * call themselves "claude-code", Access and Agents said "claude-code #1" and
 * "claude-code #2", and Recent said "claude-code" on every line. Recent's
 * lines are told apart as the rest of the window tells them (W5-1181):
 *
 * - a line that names the agent in its sentence ("You allowed claude-code's
 *   request to …") says its number there, not only in the agent's column;
 * - a request answered and gone from the list keeps the number its lines had
 *   while it waited: the window remembers who asked it.
 */
import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { fakeService, screenById, type AccessState, type FakeResponses } from "@svatah/yam-screens";
import { useAccess } from "../src/renderer/shell/access-state.js";
import { toldApart } from "../src/renderer/shell/told-apart.js";
import { access, pending } from "./shell-harness.js";

afterEach(cleanup);

type Raw = Record<string, unknown>;

/** Two that call themselves "claude-code"; p_first connected first. */
const TWINS = {
  agents: [
    { id: "p_second", label: "claude-code (MCP)", connected: true, transport: "http", verified: false, paired: true, holder: "claude-code (MCP)", since: "2026-09-09T18:25:00.000Z" },
    { id: "p_first", label: "claude-code (MCP)", connected: true, transport: "http", verified: false, paired: true, holder: "claude-code (MCP)", since: "2026-09-09T18:20:00.000Z" },
  ],
};

const ASKS = [{ permission: "program.start", scope: ["uptime"] }];
const asked = (request: string, agent: string, at: string): Raw => ({ at, who: agent, kind: "access", detail: { event: "access.requested", agent, request, asks: ASKS } });
const decided = (request: string, agent: string, at: string): Raw => ({ at, who: "You (Yam)", kind: "access", detail: { event: "access.decided", agent, request, status: "approved", by: "You (Yam)", asks: ASKS } });

const answers = (change: Raw): NonNullable<FakeResponses["access"]> => ({ ...access(change), agents: TWINS });
const load = async (given: NonNullable<FakeResponses["access"]>): Promise<AccessState> => (await screenById("access").load(fakeService({ access: given }), {})) as AccessState;
const lines = (state: AccessState | undefined): string[] => (state?.recent ?? []).map((one) => `${one.agent} ${one.summary}`);

describe("Recent tells two agents of one name apart (W5-1204)", () => {
  it("says the number in the sentence of a line that names the agent in it", async () => {
    const state = toldApart(
      await load(
        answers({
          requests: [pending("r_2", "uptime", "p_second")],
          recent: [asked("r_2", "p_second", "2026-09-09T18:30:00.000Z"), decided("r_2", "p_second", "2026-09-09T18:31:00.000Z")],
        }),
      ),
    );
    const said = lines(state);
    expect(said.join("\n")).toContain("claude-code #2 asked to");
    expect(said.find((one) => one.startsWith("You "))).toContain("claude-code #2");
    for (const one of said) expect(one, said.join("\n")).not.toMatch(/claude-code(?! #)/);
  });

  it("keeps a request's number on its lines after it was answered and left the list", async () => {
    const waiting = await load(answers({ requests: [pending("r_2", "uptime", "p_second")], recent: [asked("r_2", "p_second", "2026-09-09T18:30:00.000Z")] }));
    const answered = await load(answers({ requests: [], recent: [asked("r_2", "p_second", "2026-09-09T18:30:00.000Z"), decided("r_2", "p_second", "2026-09-09T18:31:00.000Z")] }));
    let next = waiting;
    const { result } = renderHook(() => useAccess(() => Promise.resolve(next)));
    await waitFor(() => expect(lines(result.current.access).join("\n")).toContain("claude-code #2 asked to"));
    next = answered;
    await act(async () => result.current.reload());
    // The answer's line is the request's one line now (W5-992): it says what was asked.
    await waitFor(() => expect(lines(result.current.access).some((one) => one.startsWith("You "))).toBe(true));
    const said = lines(result.current.access);
    expect(said.find((one) => one.startsWith("You ")), said.join("\n")).toContain("claude-code #2");
    for (const one of said) expect(one, said.join("\n")).not.toMatch(/claude-code(?! #)/);
  });
});
