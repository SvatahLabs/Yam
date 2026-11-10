/**
 * What `surface_connect`'s fields tell an agent (YB-02, YB-05, YB-12, RC-5),
 * read as listed: no broker is asked, only the words an agent is given.
 *
 * `app` was "an application that is already running", untrue of ax and uia
 * with `launch`, where it is needed too; `launch.bundle` said nothing, and a
 * bundle id failed where a path works; `launch.path` was described only as a
 * terminal's directory; `launch.args` did not say that a macOS application
 * gets them as arguments, never as a document to open. And `keyboard: false`
 * read as "this session cannot type", while ax types with `surface_act type`.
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
const tools = new Map<string, { description: string; schema: Record<string, unknown> }>();

type Field = { description?: string; properties?: Record<string, Field> };

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "yam-mcp-connect-words-"));
  const built = await buildMcpServer({ io, sessionId: `connect-words-${String(Date.now())}`, brokerRegistry: join(dir, "registry.json"), profiles: ["surface"] });
  const [client, server] = InMemoryTransport.createLinkedPair();
  await built.server.connect(server);
  const agent = new Client({ name: "connect-words", version: "0" });
  await agent.connect(client);
  for (const tool of (await agent.listTools()).tools) tools.set(tool.name, { description: tool.description ?? "", schema: tool.inputSchema as Record<string, unknown> });
  close = async () => {
    await agent.close();
    await built.close();
  };
});
afterAll(async () => {
  await close?.();
  rmSync(dir, { recursive: true, force: true });
});

function fields(): Record<string, Field> {
  return (tools.get("surface_connect")!.schema as { properties: Record<string, Field> }).properties;
}

describe("what surface_connect's fields tell an agent (RC-5)", () => {
  it("says what each adapter does with `app` (YB-02, YB-12)", () => {
    const app = fields()["app"]!.description ?? "";
    expect(app).toMatch(/ax \(macOS\) and uia \(Windows\): the process name to drive/);
    expect(app).toMatch(/needed with `launch` too/);
    expect(app).toMatch(/process \(a terminal\): the program to run/);
  });

  it("says `launch.bundle` is the path of a .app, not a bundle id, and a terminal does not use it (YB-02)", () => {
    const bundle = fields()["launch"]!.properties!["bundle"]!.description ?? "";
    expect(bundle).toMatch(/the path of the \.app to start/);
    expect(bundle).toMatch(/not a bundle id/);
    expect(bundle).toMatch(/A terminal does not use it/);
  });

  it("says `launch.path` is a terminal's directory and an executable elsewhere, and the program is `app` (YB-12)", () => {
    const path = fields()["launch"]!.properties!["path"]!.description ?? "";
    expect(path).toMatch(/process \(a terminal\): the directory the program runs in/);
    expect(path).toMatch(/the program is `app`/);
    expect(path).toMatch(/uia \(Windows\): the executable to start/);
  });

  it("says `launch.args` are arguments, not documents to open, and how to open one (YB-05)", () => {
    const args = fields()["launch"]!.properties!["args"]!.description ?? "";
    expect(args).toMatch(/not as documents to open/);
    expect(args).toMatch(/use its own Open dialog with surface_act/);
  });

  it("names tool fields, never a config key or a command-line flag", () => {
    const said = JSON.stringify(tools.get("surface_connect")!.schema);
    expect(said).not.toMatch(/yam\.config|processName|--app|app\.launch/);
  });

  it("says `keyboard` is keys sent to the screen, and an application's session types with surface_act type", () => {
    for (const name of ["surface_targets", "surface_capabilities"]) {
      const said = tools.get(name)!.description;
      expect(said, name).toMatch(/`keyboard` (are|is) clicks and keys sent to the screen|`pointer` and `keyboard` are clicks and keys sent to the screen/);
      expect(said, name).toMatch(/surface_act type/);
    }
  });
});
