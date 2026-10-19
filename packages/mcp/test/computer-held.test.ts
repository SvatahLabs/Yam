/**
 * What the computer tools say of a mouse button left down across calls
 * (CA-K11), against a broker of this file's own: a stub that answers each
 * operation, and a server that only keeps the handlers it is given.
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { describe, expect, it } from "vitest";
import { registerComputerTools } from "../src/computer.js";

type Handler = (args: Record<string, unknown>) => Promise<{ content: Array<{ type: string; text?: string }> }>;

/** The computer tools, over a broker whose `input` answers `ran`. */
function tools(ran: Record<string, unknown>): Map<string, Handler> {
  const handlers = new Map<string, Handler>();
  const server = { registerTool: (name: string, _config: unknown, handler: Handler) => void handlers.set(name, handler) } as unknown as McpServer;
  registerComputerTools(server, {
    call: async (operation) => (operation === "connect" ? { schemaVersion: "1.0", status: "succeeded", result: { sessionId: "s-1" } } : ran),
    text: (value) => ({ content: [{ type: "text", text: JSON.stringify(value) }] }),
    holder: () => "agent",
  });
  return handlers;
}

const HELD = { button: "left", letGoAfterMs: 10_000 };
const said = async (ran: Record<string, unknown>): Promise<string> => {
  const answer = await tools(ran).get("computer_mouse_move")!({ coordinate: [300, 300], screenshot: false });
  return answer.content.map((one) => one.text ?? "").join("\n");
};

describe("what an answer says of a button held across calls (CA-K11)", () => {
  it("says the button is still down after a move that succeeded", async () => {
    expect(await said({ schemaVersion: "1.0", status: "succeeded", result: { outcomes: [{ index: 0, type: "move", status: "succeeded" }], held: HELD } })).toMatch(/still down/);
  });

  /*
   * W4-02. The words came from `result.held` whatever the status, so a
   * refused move — the button let go by the refusal — told the agent the
   * button was still down and to keep moving it.
   */
  it("never says the button is still down on a refusal (W4-02)", async () => {
    const refused = {
      schemaVersion: "1.0",
      status: "refused",
      error: { code: "INVALID_ARGUMENT", message: "That point is off the display. Nothing was sent.", retryable: false },
      result: { outcomes: [{ index: 0, type: "move", status: "refused", code: "INVALID_ARGUMENT" }], held: HELD },
    };
    expect(await said(refused)).not.toMatch(/still down/);
  });
});
