/**
 * What the computer tools' descriptions say, read as registered: no broker,
 * no transport, only the words an agent is given.
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { describe, expect, it } from "vitest";
import { registerComputerTools } from "../src/computer.js";

/** Each computer tool's description, by name. */
function descriptions(): Map<string, string> {
  const said = new Map<string, string>();
  const server = { registerTool: (name: string, config: { description?: string }) => void said.set(name, config.description ?? "") } as unknown as McpServer;
  registerComputerTools(server, {
    call: async () => ({ schemaVersion: "1.0", status: "succeeded", result: {} }),
    text: (value) => ({ content: [{ type: "text", text: JSON.stringify(value) }] }),
    holder: () => "agent",
  });
  return said;
}

describe("what the computer tools' descriptions say", () => {
  /*
   * W4-94. A middle click needs permission to read the clipboard on every
   * platform, since some Mac applications (iTerm2 among them) paste on it as
   * Linux does; the description said it pastes "On Linux", untrue of a Mac
   * where the same refusal comes.
   */
  it("says a middle click pastes in some applications, not only on Linux (W4-94)", () => {
    const middle = descriptions().get("computer_middle_click") ?? "";
    expect(middle).not.toMatch(/On Linux/);
    expect(middle).toMatch(/pastes in some applications, which needs permission to read the clipboard/);
  });
});
