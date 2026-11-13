/**
 * What a screenshot hidden almost whole tells the agent to do (YB-32): which
 * tools bring a window forward, and what to do when the application is not
 * open, in this platform's words where Yam knows them.
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { afterAll, describe, expect, it } from "vitest";
import { hiddenWords, registerComputerTools } from "../src/computer.js";

type Handler = (args: Record<string, unknown>) => Promise<{ content: Array<{ type: string; text?: string }> }>;

const dir = mkdtempSync(join(tmpdir(), "yam-hidden-front-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const whole = { width: 1353, height: 849, masked: [{ box: [0, 0, 1353, 849], reason: "not shared" }] };
const sentences = (words: string): number => words.split(/(?<=[.;])\s+(?=[A-Z`])/).length;

describe("a screenshot hidden almost whole (YB-32)", () => {
  /*
   * YB-32. iTerm2 filled the screen whenever the owner talked to the agent,
   * so its first screenshot was masked whole, with "Bring the application you
   * work in to the front". The agent did not know how: surface_snapshot lists
   * the display's windows with ids, and surface_window "focus" brings one
   * forward. When TextEdit was not running at all, no window could be.
   */
  it("names the tools that bring a window forward, says it is often the agent's own terminal, and how to start an application that is not open (macOS)", () => {
    const words = hiddenWords(whole, "darwin")!;
    expect(words).toMatch(/^The window in front is not shared with you, so it is hidden/);
    expect(words).toContain("terminal you were started from");
    expect(words).toContain("`surface_snapshot`");
    expect(words).toContain('`surface_window` with action "focus"');
    expect(words).toContain("take another screenshot");
    expect(words).toContain("not open");
    expect(words).toContain('`surface_connect` adapter "ax" with `app` and `launch.bundle`');
    expect(words).toContain('adapter "process" with app "open" and launch.args ["-a", "<App>"]');
    expect(words).not.toContain("Bring the application you work in to the front");
    expect(sentences(words)).toBeLessThanOrEqual(3);
  });

  it("says the same elsewhere, in that platform's words or with none of macOS's", () => {
    const windows = hiddenWords(whole, "win32")!;
    expect(windows).toContain('`surface_window` with action "focus"');
    expect(windows).toContain('`surface_connect` adapter "uia" with `app` and `launch.path`');
    const linux = hiddenWords(whole, "linux")!;
    for (const one of [windows, linux]) {
      expect(one).toContain("`surface_snapshot`");
      expect(one).toContain("`surface_connect`");
      expect(one).not.toMatch(/open -a|"open"|"ax"|launch\.bundle/);
      expect(sentences(one)).toBeLessThanOrEqual(3);
    }
    expect(linux).not.toContain('"uia"');
  });

  it("is said beside the screenshot the computer tools return, in this system's words", async () => {
    const png = join(dir, "shot.png");
    writeFileSync(png, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    const handlers = new Map<string, Handler>();
    const server = { registerTool: (name: string, _config: unknown, handler: Handler) => void handlers.set(name, handler) } as unknown as McpServer;
    registerComputerTools(server, {
      call: async (operation) =>
        operation === "connect"
          ? { schemaVersion: "1.0", status: "succeeded", result: { sessionId: "s-1" } }
          : { schemaVersion: "1.0", sessionId: "s-1", status: "succeeded", result: { frame: { id: "f-1", origin: { x: 0, y: 0 }, scale: 1, ...whole }, path: png } },
      text: (value) => ({ content: [{ type: "text", text: JSON.stringify(value) }] }),
      holder: () => "agent",
    });
    const answer = await handlers.get("computer_screenshot")!({});
    const said = answer.content.map((one) => one.text ?? "");
    expect(said).toContain(hiddenWords(whole, process.platform));
    expect(said.join("\n")).toContain("`surface_window`");
  });
});
