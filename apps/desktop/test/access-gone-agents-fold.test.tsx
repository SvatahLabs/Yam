// @vitest-environment jsdom
/**
 * An agent's gone connections are one line with a count, under Access's
 * "not connected now" fold (W5-1116).
 *
 * g8 (s1h): the agents list piled up nine rows of the same agent names, one
 * for each time claude-code had connected and gone, so the fold said "9 agents
 * not connected now" for two agents, and a person read the same name nine
 * times to find the one that differed. c103 left it for the UAT list.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { actionsForScreen, fakeService, screenById, type AccessState, type FakeResponses } from "@svatah/yam-screens";
import { AccessScreen } from "../src/renderer/shell/Access.js";

afterEach(cleanup);

const load = async (access: FakeResponses["access"]): Promise<AccessState> => (await screenById("access").load(fakeService({ access }), {})) as AccessState;
const shared = { params: {}, actions: actionsForScreen("access"), onAction: () => undefined, onParams: () => undefined } as const;
const you = { kind: "person", label: "You (Yam)", channel: "app" };
const status = { you, stopped: false, views: { app: true }, brokers: [], holds: [], shares: [], recent: [], yamDrivers: [], grants: [], requests: [] };

const row = (id: string, label: string, connected: boolean, since: string, paired = false): Record<string, unknown> => ({
  id,
  label,
  connected,
  transport: "stdio",
  verified: paired,
  paired,
  holder: label,
  since,
});

describe("an agent's gone connections fold into one line (W5-1116)", () => {
  it("draws claude-code's nine gone connections as one row that says how many", async () => {
    const gone = Array.from({ length: 9 }, (_, i) => row(`p_cc${String(i)}`, "claude-code", false, `2026-11-04T10:${String(10 + i)}:00.000Z`));
    const agents = { agents: [...gone, row("p_codex", "codex", false, "2026-11-04T09:00:00.000Z"), row("p_now", "claude-code", true, "2026-11-04T11:00:00.000Z")] };
    const screen = render(<AccessScreen state={await load({ status, agents, os: { rows: [] } })} {...shared} />).container;
    const fold = screen.querySelector<HTMLDetailsElement>("details#access-agents-gone-fold");
    expect(fold).not.toBeNull();
    expect(fold!.querySelector("summary")?.textContent, "the fold counted each connection as an agent").toBe("2 agents not connected now");
    const rows = [...screen.querySelectorAll("#access-agents-gone tbody tr")];
    expect(
      rows.map((one) => one.querySelector(".sv-who-name")?.textContent),
      "the same name piled up, one row for each time it connected",
    ).toEqual(["claude-code", "codex"]);
    expect(rows[0]?.textContent).toContain("connected 9 times");
    expect(rows[1]?.textContent).not.toContain("times");
    // The one connected now is not folded with its gone ones.
    expect([...screen.querySelectorAll("#access-agents tbody tr")].map((one) => one.querySelector(".sv-who-name")?.textContent)).toEqual(["claude-code"]);
  });

  it("keeps apart a paired agent and one that only gives its name", async () => {
    const agents = {
      agents: [row("p_a", "claude-code", false, "2026-11-04T10:00:00.000Z", true), row("p_b", "claude-code", false, "2026-11-04T10:05:00.000Z"), row("p_c", "claude-code", false, "2026-11-04T10:06:00.000Z")],
    };
    const screen = render(<AccessScreen state={await load({ status, agents, os: { rows: [] } })} {...shared} />).container;
    expect(screen.querySelector("#access-agents-gone-summary")?.textContent).toBe("2 agents not connected now");
    expect(screen.querySelectorAll("#access-agents-gone tbody tr")).toHaveLength(2);
  });
});
