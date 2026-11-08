// @vitest-environment jsdom
/**
 * W5-1224's app half (p2e continuation 3, "UX seen"; c129 fixed the
 * cockpit's in 8d904137): the app's Agents and tools said "idempotent" or
 * "side effects" beside each tool, under a "side effects" column, "Side
 * effects: idempotent" or "declares side effects" in the tool's inspector,
 * and "Every exposed story is idempotent." under Refused: a programmer's
 * words. It says the cockpit's now (packages/tui rows.ts): "safe to repeat"
 * and "changes things", "Run again: safe to repeat" or "changes things each
 * time", "Every exposed story is safe to repeat."
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { actionsForScreen, type AgentsState } from "@svatah/yam-screens";
import { AgentsInspector, AgentsScreen } from "../src/renderer/shell/Secondary.js";

afterEach(cleanup);

const shared = { params: {}, actions: actionsForScreen("agents"), onAction: () => undefined, onParams: () => undefined };
const tool = (name: string, idempotent: boolean, selected: boolean) => ({ name, story: `${name}-story`, idempotent, inputs: [], selected });
const state = (selected: "read" | "send", refused: AgentsState["refused"] = []): AgentsState =>
  ({ screen: "agents", title: "Agents and tools", subtitle: "", status: "", sources: [], tools: [tool("read", true, selected === "read"), tool("send", false, selected === "send")], invocations: [], refused }) as unknown as AgentsState;
const flat = (node: Element): string => (node.textContent ?? "").replace(/\s+/g, " ");
const PROGRAMMERS = /idempotent|side effects/i;

describe("the app's Agents and tools in a person's words (W5-1224)", () => {
  it("says safe to repeat or changes things beside each tool, under Run again", () => {
    const { container } = render(<AgentsScreen state={state("read")} {...shared} />);
    const table = flat(container.querySelector("#agents-tools")!);
    expect(table).toContain("safe to repeat");
    expect(table).toContain("changes things");
    expect(table).toMatch(/run again/i);
    expect(table).not.toMatch(PROGRAMMERS);
  });

  it("says in the tool's inspector whether running it again is safe, and under Refused that every story is", () => {
    for (const [chosen, said] of [
      ["read", "safe to repeat"],
      ["send", "changes things each time"],
    ] as const) {
      const { container } = render(<AgentsInspector state={state(chosen)} {...shared} />);
      const text = flat(container);
      expect(text).toContain(`Run again${said}`);
      expect(text).toContain("Every exposed story is safe to repeat.");
      expect(text).not.toMatch(PROGRAMMERS);
      cleanup();
    }
  });
});
