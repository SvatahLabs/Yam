/**
 * The computer tools' own display session, once it has lapsed (YB-33),
 * against a broker of this file's own: a stub that answers each operation,
 * and a server that only keeps the handlers it is given.
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { describe, expect, it } from "vitest";
import { registerComputerTools } from "../src/computer.js";

type Handler = (args: Record<string, unknown>) => Promise<{ content: Array<{ type: string; text?: string }>; isError?: true }>;
type Answer = (operation: string, args: Record<string, unknown>) => Record<string, unknown> | undefined;
type Call = { operation: string; args: Record<string, unknown> };

/** The computer tools over a broker that opens s-1, s-2, … on each connect (or answers `connect` itself), and answers the rest with `answer`. */
function tools(answer: Answer, connect?: (count: number) => Record<string, unknown> | undefined): { handlers: Map<string, Handler>; calls: Call[] } {
  const handlers = new Map<string, Handler>();
  const calls: Call[] = [];
  let opened = 0;
  const server = { registerTool: (name: string, _config: unknown, handler: Handler) => void handlers.set(name, handler) } as unknown as McpServer;
  registerComputerTools(server, {
    call: async (operation, args) => {
      calls.push({ operation, args });
      if (operation === "connect") {
        opened += 1;
        return connect?.(opened) ?? { schemaVersion: "1.0", status: "succeeded", result: { sessionId: `s-${String(opened)}` } };
      }
      return answer(operation, args) ?? { schemaVersion: "1.0", status: "succeeded", result: {} };
    },
    text: (value) => ({ content: [{ type: "text", text: JSON.stringify(value) }], ...((value as { status?: string }).status === "succeeded" ? {} : { isError: true as const }) }),
    holder: () => "agent",
  });
  return { handlers, calls };
}

/** What the broker answered after the session lapsed, as the owner's agent read it. */
const lapsed = (session: unknown) => ({
  schemaVersion: "1.0",
  requestId: "req_1",
  sessionId: session,
  status: "failed",
  error: { code: "SESSION_NOT_FOUND", message: `No session ${String(session)} here. It has either been closed, or it was opened against a different session holder than the one answering now. \`yam surface sessions\` lists the ones this holder has.`, retryable: false },
});
const frameOf = (session: unknown) => ({ id: `f-${String(session)}`, origin: { x: 0, y: 0 }, scale: 1, width: 100, height: 100, masked: [] });
const envelope = (answer: { content: Array<{ text?: string }> }): { status?: string; sessionId?: string; result?: { frame?: { id?: string } }; error?: { code?: string; message?: string; retryable?: boolean; next?: { kind?: string } } } =>
  JSON.parse(answer.content[0]!.text!) as never;
const said = (answer: { content: Array<{ text?: string }> }): string => answer.content.map((one) => one.text ?? "").join("\n");
const sessionsOf = (calls: Call[]): unknown[] => calls.filter((one) => one.operation !== "connect").map((one) => one.args["session"]);

describe("the computer tools' display session, once it has lapsed (YB-33)", () => {
  /*
   * YB-33. After the computer tools' session lapsed, the agent's first
   * computer_screenshot failed SESSION_NOT_FOUND, retryable: false, naming a
   * session it never opened, with a CLI hint it cannot use over MCP, and
   * Yam's line that the next call opens a new one. A screenshot now opens it
   * and answers in the same call.
   */
  it("a screenshot opens a new session and answers in the same call", async () => {
    let lapse = false;
    const { handlers, calls } = tools((operation, args) => {
      if (operation !== "screenshot") return undefined;
      if (lapse && args["session"] === "s-1") return lapsed("s-1");
      return { schemaVersion: "1.0", sessionId: args["session"], status: "succeeded", result: { frame: frameOf(args["session"]) } };
    });
    await handlers.get("computer_screenshot")!({});
    lapse = true;
    const shot = await handlers.get("computer_screenshot")!({});
    expect(shot.isError).toBeUndefined();
    expect(envelope(shot)).toMatchObject({ status: "succeeded", sessionId: "s-2", result: { frame: { id: "f-s-2" } } });
    expect(said(shot)).not.toMatch(/SESSION_NOT_FOUND|yam surface sessions|has ended/);
    expect(sessionsOf(calls)).toEqual(["s-1", "s-1", "s-2"]);
    // The new frame is the one coordinates are in now.
    await handlers.get("computer_left_click")!({ coordinate: [5, 5], screenshot: false });
    expect(calls.at(-1)!.args).toMatchObject({ session: "s-2", frame: "f-s-2" });
  });

  it("opens one new session, not more: a second lapse in the same call is answered, retryable and with no CLI hint", async () => {
    const { handlers, calls } = tools((operation, args) => (operation === "screenshot" ? lapsed(args["session"]) : undefined));
    const shot = await handlers.get("computer_screenshot")!({});
    expect(calls.filter((one) => one.operation === "connect")).toHaveLength(2);
    expect(envelope(shot).error).toMatchObject({ code: "SESSION_NOT_FOUND", retryable: true });
    expect(said(shot)).not.toContain("yam surface sessions");
  });

  it("answers the refusal of the new session as it is, when the person's settings no longer let it open", async () => {
    const no = { schemaVersion: "1.0", status: "refused", error: { code: "PERMISSION_REQUIRED", message: "Seeing the screen needs the person's permission.", retryable: false } };
    let lapse = false;
    const { handlers } = tools(
      (operation, args) => (operation === "screenshot" ? (lapse ? lapsed(args["session"]) : { schemaVersion: "1.0", status: "succeeded", result: { frame: frameOf(args["session"]) } }) : undefined),
      (count) => (count === 1 ? undefined : no),
    );
    await handlers.get("computer_screenshot")!({});
    lapse = true;
    const shot = await handlers.get("computer_screenshot")!({});
    expect(envelope(shot)).toEqual(no);
  });

  for (const [tool, args] of [
    ["computer_left_click", { coordinate: [5, 5] }],
    ["computer_type", { text: "hello" }],
    ["computer_key", { text: "Return" }],
    ["computer_scroll", { coordinate: [5, 5], scroll_direction: "down", scroll_amount: 1 }],
  ] as const) {
    it(`${tool} is refused as retryable, told to take a new screenshot, sends nothing again, and names no CLI`, async () => {
      let lapse = false;
      const { handlers, calls } = tools((operation, given) => {
        if (lapse && given["session"] === "s-1") return lapsed("s-1");
        return operation === "screenshot" ? { schemaVersion: "1.0", sessionId: given["session"], status: "succeeded", result: { frame: frameOf(given["session"]) } } : undefined;
      });
      await handlers.get("computer_screenshot")!({});
      lapse = true;
      const refused = await handlers.get(tool)!({ ...args, screenshot: false });
      expect(refused.isError).toBe(true);
      const error = envelope(refused).error!;
      expect(error).toMatchObject({ code: "SESSION_NOT_FOUND", retryable: true, next: { kind: "screenshot" } });
      expect(error.message).toContain("Nothing was done");
      expect(error.message).toContain("Take a new screenshot");
      expect(error.message).toMatch(/points in the old one/i);
      expect(said(refused)).not.toMatch(/yam surface sessions|s-1|Your next computer call opens a new one/);
      // The input was not sent again in a session whose screen the agent has not seen.
      expect(calls.filter((one) => one.operation === "input")).toHaveLength(1);
      expect(calls.filter((one) => one.operation === "connect")).toHaveLength(1);
      // The screenshot it asks for opens the new session.
      const shot = await handlers.get("computer_screenshot")!({});
      expect(envelope(shot)).toMatchObject({ status: "succeeded", sessionId: "s-2" });
    });
  }

  it("a zoom and the cursor are refused the same way: their points were the old screenshot's", async () => {
    let lapse = false;
    const { handlers } = tools((operation, given) => {
      if (lapse && given["session"] === "s-1") return lapsed("s-1");
      return operation === "screenshot" ? { schemaVersion: "1.0", status: "succeeded", result: { frame: frameOf(given["session"]) } } : undefined;
    });
    await handlers.get("computer_screenshot")!({});
    lapse = true;
    const zoom = await handlers.get("computer_zoom")!({ region: [0, 0, 10, 10] });
    expect(envelope(zoom).error).toMatchObject({ code: "SESSION_NOT_FOUND", retryable: true, next: { kind: "screenshot" } });
    expect(said(zoom)).not.toContain("yam surface sessions");
    const cursor = await tools((operation) => (operation === "snapshot" ? lapsed("s-1") : undefined)).handlers.get("computer_cursor_position")!({});
    expect(envelope(cursor).error).toMatchObject({ code: "SESSION_NOT_FOUND", retryable: true, next: { kind: "screenshot" } });
    expect(said(cursor)).not.toContain("yam surface sessions");
    // The zoom forgot the session: the screenshot it asks for opens a new one.
    const shot = await handlers.get("computer_screenshot")!({});
    expect(envelope(shot)).toMatchObject({ status: "succeeded" });
  });
});
