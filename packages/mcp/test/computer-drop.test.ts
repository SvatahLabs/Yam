/**
 * What an agent reads after a drag (W5-710): that the press, the moves and the
 * release were sent, that whether anything took the drop is not known, and
 * how to see (a screenshot after it).
 *
 * The answer was the envelope and nothing else: `"status":"succeeded"` on a
 * drag on GNOME whose drop Chromium never made (W5-417, round 0). The display
 * surface now says `drop: "unknown"` on the event that let go of a drag; the
 * tools put that in words beside it, against a broker of this file's own.
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { registerComputerTools } from "../src/computer.js";

type Handler = (args: Record<string, unknown>) => Promise<{ content: Array<{ type: string; text?: string }> }>;

/** The computer tools, over a broker whose `input` answers `ran`, and each tool's description. */
function tools(ran: Record<string, unknown>): { handlers: Map<string, Handler>; described: Map<string, string> } {
  const handlers = new Map<string, Handler>();
  const described = new Map<string, string>();
  const server = {
    registerTool: (name: string, config: { description?: string }, handler: Handler) => {
      handlers.set(name, handler);
      described.set(name, config.description ?? "");
    },
  } as unknown as McpServer;
  registerComputerTools(server, {
    call: async (operation) => (operation === "connect" ? { schemaVersion: "1.0", status: "succeeded", result: { sessionId: "s-1" } } : ran),
    text: (value) => ({ content: [{ type: "text", text: JSON.stringify(value) }] }),
    holder: () => "agent",
  });
  return { handlers, described };
}

const FRAME = { id: "f_1", display: "primary", origin: { x: 0, y: 0 }, scale: 1, width: 800, height: 600, takenAt: "2026-11-03T00:00:00.000Z", masked: [] };
const ran = (outcome: Record<string, unknown>, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  schemaVersion: "1.0",
  status: outcome["status"],
  result: { outcomes: [outcome], verified: false, ...extra },
});
const said = async (tool: string, answer: Record<string, unknown>, args: Record<string, unknown>): Promise<string> =>
  (await tools(answer).handlers.get(tool)!(args)).content.map((one) => one.text ?? "").join("\n");

const dir = mkdtempSync(join(tmpdir(), "yam-mcp-drop-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
/** A settled screenshot's file, as the broker leaves one for the answer to carry. */
const shot = (): string => {
  const path = join(dir, `${String(Date.now())}-${String(Math.random()).slice(2)}.png`);
  writeFileSync(path, Buffer.from("89504e470d0a1a0a", "hex"));
  return path;
};

const DROP = /The press, the moves and the release were sent\. Whether anything took the drop is not known/;

describe("what an agent reads after a drag (W5-710)", () => {
  it("a drag that was sent: the press, the moves and the release were sent, the drop is not known, and the screenshot it returns shows it", async () => {
    const text = await said("computer_left_click_drag", ran({ index: 0, type: "drag", status: "succeeded", drop: "unknown" }, { frame: FRAME, path: shot() }), { start_coordinate: [10, 10], coordinate: [200, 200] });
    expect(text).toMatch(DROP);
    expect(text).toMatch(/Look at the screenshot this returns/);
  });

  it("with no screenshot back, says to take one", async () => {
    const text = await said("computer_left_click_drag", ran({ index: 0, type: "drag", status: "succeeded", drop: "unknown" }), { start_coordinate: [10, 10], coordinate: [200, 200], screenshot: false });
    expect(text).toMatch(DROP);
    expect(text).toMatch(/Take a screenshot/);
  });

  it("the up that ends a drag made in steps says the same", async () => {
    expect(await said("computer_left_mouse_up", ran({ index: 0, type: "up", status: "succeeded", drop: "unknown" }), { screenshot: false })).toMatch(DROP);
  });

  it("a refused drag and a click say nothing of a drop", async () => {
    const refused = { schemaVersion: "1.0", status: "refused", error: { code: "OUT_OF_SCOPE", message: "Not allowed there. Nothing was sent.", retryable: false }, result: { outcomes: [{ index: 0, type: "drag", status: "refused", code: "OUT_OF_SCOPE" }], verified: false } };
    expect(await said("computer_left_click_drag", refused, { start_coordinate: [10, 10], coordinate: [200, 200] })).not.toMatch(/drop is not known/);
    expect(await said("computer_left_click", ran({ index: 0, type: "click", status: "succeeded" }), { coordinate: [10, 10] })).not.toMatch(/drop/);
  });

  /*
   * A frame masked whole is not offered as proof (W5-911): g6's L84-3 drag
   * said "Look at the screenshot this returns to see what it did." of a frame
   * Yam had painted over end to end, so the agent was sent to a picture with
   * nothing of the screen in it. It says so, and what the agent can do instead.
   */
  it("a screenshot masked whole is not offered as proof of the drop, and says what to do instead", async () => {
    const hidden = { ...FRAME, masked: [{ box: [0, 0, 800, 600], reason: "excluded" }] };
    const text = await said("computer_left_click_drag", ran({ index: 0, type: "drag", status: "succeeded", drop: "unknown" }, { frame: hidden, path: shot() }), { start_coordinate: [10, 10], coordinate: [200, 200] });
    expect(text).toMatch(DROP);
    expect(text).not.toMatch(/Look at the screenshot this returns/);
    expect(text).toMatch(/The screenshot this returns shows nothing of the screen: Yam painted all of it over \(excluded\), so it cannot show what the drag did\. Ask the person whether anything took the drop\./);
  });

  it("a screenshot masked in part still shows the drop", async () => {
    const part = { ...FRAME, masked: [{ box: [600, 0, 200, 100], reason: "excluded" }] };
    const text = await said("computer_left_click_drag", ran({ index: 0, type: "drag", status: "succeeded", drop: "unknown" }, { frame: part, path: shot() }), { start_coordinate: [10, 10], coordinate: [200, 200] });
    expect(text).toMatch(/Look at the screenshot this returns/);
  });

  it("the drag tool says before it is called that an answer of succeeded is what was sent, not a drop", () => {
    const { described } = tools({});
    expect(described.get("computer_left_click_drag")).toMatch(/succeeded says the press, the moves and the release were sent; whether anything took the drop is not known/);
    expect(described.get("computer_left_mouse_up")).toMatch(/whether anything took the drop is not known/);
  });
});
