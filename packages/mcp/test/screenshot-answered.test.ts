/**
 * A display session's screenshot, once answered (computer-control design
 * §11.5, D8; W3B-91).
 *
 * `surface_screenshot` moved the broker's file beside the trajectory when
 * there was one, and with none it left the masked picture of the screen in
 * the broker's screenshot folder, for its ten-minute sweep (the wave 3b
 * verification's oracle, F5: two files left after CC-02). The design says a
 * display screenshot is deleted once it has been returned; the computer
 * tools already did so (`imageOf`), and this tool did not.
 *
 * The broker here is a fake one, answering `screenshot` with a file it has
 * just written, as the broker's store does: what is checked is what this
 * server leaves of it.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

/** A PNG's signature and nothing after it: enough for the server to answer it as an image. */
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
let store: string;
/** Every file the fake broker wrote, in order. */
const written: string[] = [];

vi.mock("@svatah/yam", async (actual) => ({
  ...(await actual<Record<string, unknown>>()),
  connectToBroker: async () => ({ url: "http://127.0.0.1:1", token: "t", pid: process.pid }),
}));
vi.mock("@svatah/yam-surface-control", async (actual) => ({
  ...(await actual<Record<string, unknown>>()),
  callBroker: async (_address: unknown, operation: string) => {
    if (operation !== "screenshot") return { schemaVersion: "1.0", status: "succeeded", result: {} };
    const path = join(store, `${String(written.length)}.png`);
    writeFileSync(path, PNG);
    written.push(path);
    const frame = { id: "f_1", display: "primary", origin: { x: 0, y: 0 }, scale: 1, width: 1, height: 1, takenAt: new Date().toISOString(), masked: [] };
    return { schemaVersion: "1.0", status: "succeeded", sessionId: "s_display", result: { path, width: 1, height: 1, frame } };
  },
}));

const { buildMcpServer } = await import("../src/server.js");
const io = { out: () => undefined, err: () => undefined };

beforeAll(() => {
  store = mkdtempSync(join(tmpdir(), "yam-mcp-screenshot-answered-"));
});
afterAll(() => {
  rmSync(store, { recursive: true, force: true });
});

async function screenshot(trajectoryPath?: string): Promise<{ path?: string; image: boolean }> {
  const built = await buildMcpServer({ sessionId: "answered", io, ...(trajectoryPath === undefined ? {} : { trajectoryPath }) });
  const client = new Client({ name: "answered-agent", version: "0" });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([built.server.connect(serverSide), client.connect(clientSide)]);
  try {
    const answer = (await client.callTool({ name: "surface_screenshot", arguments: { session: "s_display" } })) as { content: Array<{ type: string; text?: string }> };
    const envelope = JSON.parse(answer.content[0]?.text ?? "{}") as { status: string; result: { path?: string } };
    expect(envelope.status, JSON.stringify(envelope)).toBe("succeeded");
    return { path: envelope.result.path, image: answer.content.some((one) => one.type === "image") };
  } finally {
    await client.close();
    await built.close();
  }
}

describe("a display session's screenshot, once answered (W3B-91)", () => {
  it("is gone from the broker's folder when there is no trajectory to keep it", async () => {
    const answered = await screenshot();
    expect(answered.image).toBe(true);
    expect(existsSync(written.at(-1)!)).toBe(false);
    // Nor does the result name a file that is not there.
    expect(answered.path).toBeUndefined();
  });

  it("is kept beside the trajectory when there is one, and gone from the broker's folder", async () => {
    const answered = await screenshot(join(store, "run", "trajectory.jsonl"));
    expect(answered.image).toBe(true);
    expect(answered.path!.startsWith(join(store, "run", "screenshots"))).toBe(true);
    expect(existsSync(answered.path!)).toBe(true);
    expect(existsSync(written.at(-1)!)).toBe(false);
  });
});
