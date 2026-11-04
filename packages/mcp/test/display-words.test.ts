/**
 * What the display tools' descriptions tell an agent (W5-512), read as listed:
 * no broker is asked, only the words an agent is given.
 *
 * A connect by a monitor's own id opens a session for that monitor alone
 * (W5-300; the owner, 2026-11-03: "Connect opens one monitor"), its points are
 * in a screenshot's pixels or in display space naming the monitor, and an act
 * the person allowed with a key or a click waits out their hands before it runs
 * (W5-419; the owner, 2026-11-03: "Wait, then run"). The tools said none of it:
 * an agent met each as a refusal it had not been told of.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildMcpServer } from "../src/server.js";

const io = { out: () => undefined, err: () => undefined };
let dir: string;
let close: (() => Promise<void>) | undefined;
const said = new Map<string, { description: string; schema: string }>();

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "yam-mcp-display-words-"));
  const built = await buildMcpServer({ io, sessionId: `display-words-${String(Date.now())}`, brokerRegistry: join(dir, "registry.json"), profiles: ["surface", "computer"] });
  const [client, server] = InMemoryTransport.createLinkedPair();
  await built.server.connect(server);
  const agent = new Client({ name: "display-words", version: "0" });
  await agent.connect(client);
  for (const tool of (await agent.listTools()).tools) said.set(tool.name, { description: tool.description ?? "", schema: JSON.stringify(tool.inputSchema) });
  close = async () => {
    await agent.close();
    await built.close();
  };
});
afterAll(async () => {
  await close?.();
  rmSync(dir, { recursive: true, force: true });
});

describe("what the display tools tell an agent (W5-512)", () => {
  it("says a connect by a monitor's own id holds that monitor alone", () => {
    const connect = said.get("surface_connect")!;
    expect(connect.schema).toMatch(/A second monitor's own id[^"]*opens a session for that monitor alone/);
    expect(connect.schema).toMatch(/its screenshots, its snapshot's windows and its points never leave it/);
  });

  it("says which coordinates a point is in, and what a one-monitor session refuses", () => {
    const input = said.get("surface_input")!.description;
    expect(input).toMatch(/a screenshot's pixels/);
    expect(input).toMatch(/display space \(\{x, y, space: "display", display\}, the display's units, its origin the main screen's top-left\)/);
    expect(input).toMatch(/In a session for one monitor, a point off it, or a click, scroll or press with no point while the pointer is off it, is refused INVALID_ARGUMENT before anything is sent/);
  });

  it("says what a call gets back while an act the person allowed waits out their hands (W5-419)", () => {
    const input = said.get("surface_input")!.description;
    expect(input).toMatch(/waits until their hands have been off the keyboard and mouse for 3 seconds, then runs/);
    expect(input).toMatch(/CONTROL_BUSY \(next: wait-for-release, details\.request naming the request\)/);
    expect(input).toMatch(/ACCESS_STOPPED/);
    expect(input).toMatch(/SESSION_CLOSED/);
  });

  it("says a drag that succeeded was sent, and that whether anything took the drop is not known (W5-710)", () => {
    expect(said.get("surface_input")!.description).toMatch(/the press, the moves and the release were sent, and whether anything took the drop is not known; look at a screenshot after it/);
  });

  it("says a one-monitor session's screenshot and snapshot are that monitor's", () => {
    expect(said.get("surface_screenshot")!.description).toMatch(/A display session for one monitor takes that monitor's screenshots/);
    expect(said.get("surface_snapshot")!.description).toMatch(/A display session for one monitor lists that monitor and the windows that show on it/);
  });
});
