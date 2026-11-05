/**
 * W5-1116 — an agent's gone connections, one line for it, the same rule for
 * the app's Agents section and the cockpit's Agents pane.
 *
 * g8 on the GNOME guest (s1h): claude-code's reconnections piled up as rows of
 * one name, and "9 agents not connected now" counted connections for two.
 */
import { describe, expect, it } from "vitest";
import { foldGone, goneTimes, type AccessState } from "../src/index.js";

type Agent = AccessState["agents"][number];
const gone = (id: string, name: string, since: string, extra: Partial<Agent> = {}): Agent => ({
  id,
  label: `${name} (MCP)`,
  name,
  connected: false,
  transport: "stdio",
  verified: false,
  paired: false,
  knownBy: "the name it gives itself",
  since,
  holds: [],
  grants: 0,
  pending: 0,
  pill: { tone: "neutral", label: "gone" },
  ...extra,
});

describe("foldGone (W5-1116)", () => {
  it("folds one agent's gone connections into its latest, with how many there were, in the broker's order", () => {
    const rows = [
      gone("p1", "claude-code", "2026-09-09T18:11:00.000Z"),
      gone("p_codex", "codex", "2026-09-09T18:20:00.000Z"),
      gone("p3", "claude-code", "2026-09-09T18:30:00.000Z"),
      gone("p2", "claude-code", "2026-09-09T18:14:00.000Z"),
    ];
    const folded = foldGone(rows);
    expect(folded.map((one) => [one.name, one.id, one.times])).toEqual([
      ["claude-code", "p3", 3],
      ["codex", "p_codex", 1],
    ]);
    expect(folded.map(goneTimes)).toEqual([" connected 3 times", ""]);
  });

  it("keeps apart a paired agent and one that only gives its name, and two in different folders", () => {
    const rows = [
      gone("a", "Claude Code", "2026-09-09T18:11:00.000Z", { paired: true }),
      gone("b", "Claude Code", "2026-09-09T18:12:00.000Z"),
      gone("c", "Claude Code", "2026-09-09T18:13:00.000Z", { folder: "web" }),
    ];
    expect(foldGone(rows).map((one) => one.times)).toEqual([1, 1, 1]);
  });
});
