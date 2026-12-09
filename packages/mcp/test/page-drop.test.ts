/**
 * What an agent reads after a drag inside a web page (W5-780): the display's
 * words (W5-710). `surface_input` on a page session runs through the page's own
 * mouse, and its answer said `succeeded` and nothing of the drop. The page
 * surface now says `drop: "unknown"` as the display surface does, so the agent
 * reads that the press, the moves and the release were sent, and that whether
 * anything took the drop is not known — against this suite's own broker, on a
 * headless Chromium page of the sample app.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { startSampleApp, type SampleServer } from "sample-web";
import { buildMcpServer } from "../src/server.js";
import { endWithThisProcess } from "./fixtures/ends-with.js";
import { INTRODUCTION_REFUSED } from "./fixtures/windows-introduction.js";

endWithThisProcess({});

const WORDS = "The press, the moves and the release were sent. Whether anything took the drop is not known: the application under the end point decides, and tells Yam nothing.";

let app: SampleServer;
let dir: string;
let agent: Client;
let close: (() => Promise<void>) | undefined;
let session: string;

type Answer = { content: Array<{ type: string; text?: string }> };
const texts = (answer: unknown): string[] => (answer as Answer).content.filter((one) => one.type === "text").map((one) => one.text ?? "");
const json = (answer: unknown): Record<string, unknown> => JSON.parse(texts(answer)[0] ?? "{}") as Record<string, unknown>;

beforeAll(async () => {
  app = await startSampleApp(0);
  dir = mkdtempSync(join(tmpdir(), "yam-mcp-page-drop-"));
  const built = await buildMcpServer({ io: { out: () => undefined, err: () => undefined }, sessionId: `page-drop-${String(Date.now())}`, profiles: ["surface", "computer"] });
  const [client, server] = InMemoryTransport.createLinkedPair();
  await built.server.connect(server);
  agent = new Client({ name: "page-drop", version: "0" });
  await agent.connect(client);
  close = async () => {
    await agent.close().catch(() => undefined);
    await built.close();
  };
  const opened = json(await agent.callTool({ name: "surface_connect", arguments: { url: `${app.origin}/oracle` } }));
  expect(opened["status"]).toBe("succeeded");
  session = (opened["result"] as { sessionId: string }).sessionId;
}, 120_000);

afterAll(async () => {
  if (session !== undefined) await agent.callTool({ name: "surface_close", arguments: { session } }).catch(() => undefined);
  await close?.();
  await app?.close();
  rmSync(dir, { recursive: true, force: true });
});

// Needs an introduced agent: refused on Windows (fixtures/windows-introduction.ts).
describe.skipIf(INTRODUCTION_REFUSED)("surface_input on a page session says what the display says of a drop (W5-780)", () => {
  it("a drag: succeeded, drop unknown, and the words, pointing at the screenshot it returns", async () => {
    expect(json(await agent.callTool({ name: "surface_screenshot", arguments: { session } }))["status"]).toBe("succeeded");
    const answer = await agent.callTool({ name: "surface_input", arguments: { session, events: [{ type: "drag", from: { x: 500, y: 400 }, to: { x: 700, y: 500 } }], screenshot: true } });
    const outcomes = (json(answer)["result"] as { outcomes: Array<Record<string, unknown>> }).outcomes;
    expect(outcomes).toEqual([{ index: 0, type: "drag", status: "succeeded", drop: "unknown" }]);
    expect(texts(answer)).toContain(`${WORDS} Look at the screenshot this returns to see what it did.`);
  }, 60_000);

  it("an up that ends a drag made in steps says it too, and with no screenshot back says to take one", async () => {
    const answer = await agent.callTool({ name: "surface_input", arguments: { session, events: [{ type: "down", at: { x: 500, y: 400 } }, { type: "move", at: { x: 650, y: 480 } }, { type: "up" }] } });
    const outcomes = (json(answer)["result"] as { outcomes: Array<Record<string, unknown>> }).outcomes;
    expect(outcomes.map((one) => one["drop"])).toEqual([undefined, undefined, "unknown"]);
    expect(texts(answer)).toContain(`${WORDS} Take a screenshot to see what it did.`);
  }, 60_000);

  it("a click says nothing of a drop", async () => {
    const answer = await agent.callTool({ name: "surface_input", arguments: { session, events: [{ type: "click", at: { x: 100, y: 100 } }] } });
    expect(texts(answer).join("\n")).not.toMatch(/drop/);
  }, 60_000);
});
