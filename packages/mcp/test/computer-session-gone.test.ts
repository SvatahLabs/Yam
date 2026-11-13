/**
 * The computer tools' display session once it is gone (YB-16), and what a
 * screenshot hidden almost whole says (YB-09), against a broker of this
 * file's own: a stub that answers each operation, and a server that only
 * keeps the handlers it is given.
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { afterAll, describe, expect, it } from "vitest";
import { hiddenWords, registerComputerTools, type ComputerTools } from "../src/computer.js";

type Handler = (args: Record<string, unknown>) => Promise<{ content: Array<{ type: string; text?: string }> }>;
type Answer = (operation: string, args: Record<string, unknown>) => Record<string, unknown> | undefined;

const dir = mkdtempSync(join(tmpdir(), "yam-computer-gone-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** The computer tools over a broker that opens s-1, s-2, … on each connect, and answers the rest with `answer`. */
function tools(answer: Answer): { handlers: Map<string, Handler>; calls: Array<{ operation: string; args: Record<string, unknown> }>; told: ComputerTools } {
  const handlers = new Map<string, Handler>();
  const calls: Array<{ operation: string; args: Record<string, unknown> }> = [];
  let opened = 0;
  const server = { registerTool: (name: string, _config: unknown, handler: Handler) => void handlers.set(name, handler) } as unknown as McpServer;
  const told = registerComputerTools(server, {
    call: async (operation, args) => {
      calls.push({ operation, args });
      if (operation === "connect") return { schemaVersion: "1.0", status: "succeeded", result: { sessionId: `s-${String((opened += 1))}` } };
      return answer(operation, args) ?? { schemaVersion: "1.0", status: "succeeded", result: {} };
    },
    text: (value) => ({ content: [{ type: "text", text: JSON.stringify(value) }] }),
    holder: () => "agent",
  });
  return { handlers, calls, told };
}

const sessionsOf = (calls: Array<{ operation: string; args: Record<string, unknown> }>): unknown[] => calls.filter((one) => one.operation !== "connect").map((one) => one.args["session"]);
const gone = (code: string) => ({ schemaVersion: "1.0", status: "refused", error: { code, message: "There is no such session.", retryable: false } });
const said = (answer: { content: Array<{ text?: string }> }): string => answer.content.map((one) => one.text ?? "").join("\n");

describe("a display session the computer tools no longer have (YB-16)", () => {
  /*
   * YB-16. The tools kept the id of a session the agent closed with
   * surface_close, and every call after failed SESSION_NOT_FOUND: nothing
   * but a new connection opened another.
   */
  it("forgets a session the server says was closed, and opens a new one on the next call", async () => {
    const { handlers, calls, told } = tools(() => undefined);
    await handlers.get("computer_wait")!({ duration: 0, screenshot: false });
    told.closed("s-1");
    await handlers.get("computer_wait")!({ duration: 0, screenshot: false });
    expect(calls.filter((one) => one.operation === "connect")).toHaveLength(2);
    expect(sessionsOf(calls)).toEqual(["s-1", "s-2"]);
    // A close of some other session leaves this one as it was.
    told.closed("s-9");
    await handlers.get("computer_wait")!({ duration: 0, screenshot: false });
    expect(sessionsOf(calls)).toEqual(["s-1", "s-2", "s-2"]);
  });

  for (const code of ["SESSION_NOT_FOUND", "SESSION_CLOSED"]) {
    it(`forgets the session when the broker answers ${code}, says so, and opens a new one on the next call`, async () => {
      let first = true;
      const { handlers, calls } = tools((operation) => {
        if (operation !== "input" || !first) return undefined;
        first = false;
        return gone(code);
      });
      const failed = await handlers.get("computer_key")!({ text: "Return", screenshot: false });
      expect(said(failed)).toContain(code);
      // Retryable once there is a screenshot of the new session (YB-33).
      expect(said(failed)).toContain("The screen session these tools kept has ended. Nothing was done. Take a new screenshot");
      await handlers.get("computer_key")!({ text: "Return", screenshot: false });
      expect(sessionsOf(calls)).toEqual(["s-1", "s-2"]);
    });
  }

  it("forgets it from a screenshot, a zoom and the cursor too, and drops the old frame with it", async () => {
    let refuse = true;
    const frame = { id: "f-1", origin: { x: 0, y: 0 }, scale: 1, width: 100, height: 100, masked: [] };
    const { handlers, calls } = tools((operation) => {
      if (operation === "snapshot" && refuse) return gone("SESSION_CLOSED");
      return operation === "screenshot" ? { schemaVersion: "1.0", status: "succeeded", result: { frame } } : undefined;
    });
    await handlers.get("computer_screenshot")!({});
    const cursor = await handlers.get("computer_cursor_position")!({});
    expect(said(cursor)).toContain("The screen session these tools kept has ended.");
    refuse = false;
    // The frame was the old session's: a zoom has nothing to zoom into until a new screenshot.
    const zoom = await handlers.get("computer_zoom")!({ region: [0, 0, 10, 10] });
    expect(said(zoom)).toContain("There is no screenshot to zoom into yet.");
    expect(calls.filter((one) => one.operation === "connect")).toHaveLength(2);
    // An input after it names no frame of the old session.
    await handlers.get("computer_wait")!({ duration: 0, screenshot: false });
    expect(calls.at(-1)!.args["frame"]).toBeUndefined();
    expect(calls.at(-1)!.args["session"]).toBe("s-2");
  });

  it("keeps the session through any other refusal", async () => {
    const { handlers, calls } = tools((operation) => (operation === "input" ? { schemaVersion: "1.0", status: "refused", error: { code: "ACCESS_DENIED", message: "No.", retryable: false } } : undefined));
    const refused = await handlers.get("computer_key")!({ text: "Return", screenshot: false });
    expect(said(refused)).not.toContain("The screen session these tools kept has ended.");
    await handlers.get("computer_key")!({ text: "Return", screenshot: false });
    expect(sessionsOf(calls)).toEqual(["s-1", "s-1"]);
  });
});

describe("a screenshot hidden almost whole (YB-09)", () => {
  // What it says, and in which words, is YB-32's (hidden-front.test.ts); this is when it is said.
  const HIDDEN = hiddenWords({ width: 1, height: 1, masked: [{ box: [0, 0, 1, 1], reason: "not shared" }] });
  const frameWith = (masked: Array<{ box: number[]; reason: string }>) => ({ width: 1000, height: 600, masked });

  it("says why, and what to do, when (nearly) all of it is not shared", () => {
    expect(hiddenWords(frameWith([{ box: [0, 0, 1000, 600], reason: "not shared" }]))).toBe(HIDDEN);
    // A menu bar still shared, and the rest in two overlapping boxes.
    expect(hiddenWords(frameWith([{ box: [0, 25, 700, 575], reason: "not shared" }, { box: [600, 25, 400, 575], reason: "not shared" }]))).toBe(HIDDEN);
  });

  it("says nothing of a part hidden, a secure field, or no frame", () => {
    expect(hiddenWords(frameWith([{ box: [0, 0, 500, 600], reason: "not shared" }]))).toBeUndefined();
    expect(hiddenWords(frameWith([{ box: [0, 0, 1000, 600], reason: "secure field" }]))).toBeUndefined();
    expect(hiddenWords(frameWith([]))).toBeUndefined();
    expect(hiddenWords(undefined)).toBeUndefined();
  });

  it("is said beside the screenshot the computer tools return", async () => {
    const png = join(dir, "shot.png");
    writeFileSync(png, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    const frame = { id: "f-1", origin: { x: 0, y: 0 }, scale: 1, width: 1000, height: 600, masked: [{ box: [0, 0, 1000, 600], reason: "not shared" }] };
    const { handlers } = tools((operation) => (operation === "screenshot" ? { schemaVersion: "1.0", status: "succeeded", result: { frame, path: png } } : undefined));
    const answer = await handlers.get("computer_screenshot")!({});
    expect(said(answer)).toContain(HIDDEN);
    expect(answer.content.at(-1)!.type).toBe("image");
  });
});
