/**
 * The access tools reconnect when the broker is replaced (D3, YB-06).
 *
 * `accessCall` kept the first broker it found for ever, while `call` retried
 * once through `connectToBroker`. After `yam access adopt-broker` — or any
 * other end of the broker — every access tool answered "fetch failed" until
 * the client was restarted. Here a real broker, in a state directory of this
 * file's own, is ended by its pid between two `access_status` calls, and a
 * new one is started in its place.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { connectToBroker } from "@svatah/yam";
import { discoverBroker, isProcessAlive } from "@svatah/yam-surface-control";
import { buildMcpServer } from "../src/server.js";
import { endWithThisProcess } from "./fixtures/ends-with.js";

const io = { out: () => undefined, err: () => undefined };
const posix = process.platform === "linux" || process.platform === "darwin";

let state: string;
let before: string | undefined;

beforeAll(() => {
  if (!posix) return;
  before = process.env["YAM_BROKER_STATE_DIR"];
  state = mkdtempSync(join(tmpdir(), "yam-replaced-"));
  process.env["YAM_BROKER_STATE_DIR"] = state;
  endWithThisProcess({ stateDir: state });
});

afterAll(() => {
  if (!posix) return;
  const broker = discoverBroker(state);
  if (broker !== undefined) {
    try {
      process.kill(broker.pid, "SIGTERM");
    } catch {
      // Gone already.
    }
  }
  if (before === undefined) delete process.env["YAM_BROKER_STATE_DIR"];
  else process.env["YAM_BROKER_STATE_DIR"] = before;
  rmSync(state, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

describe.skipIf(!posix)("access_status after the broker is replaced (YB-06)", () => {
  it("answers from the new broker, not \"fetch failed\"", async () => {
    const registry = join(state, "registry");
    const first = await connectToBroker(io, { registry });
    const built = await buildMcpServer({ sessionId: "replaced", transport: "stdio", io, brokerRegistry: registry });
    const client = new Client({ name: "replaced", version: "0" });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await Promise.all([built.server.connect(serverSide), client.connect(clientSide)]);
    const status = async (): Promise<{ isError?: boolean; text: string }> => {
      const result = (await client.callTool({ name: "access_status", arguments: {} })) as { isError?: boolean; content: Array<{ type: string; text?: string }> };
      return { ...(result.isError === undefined ? {} : { isError: result.isError }), text: result.content.find((one) => one.type === "text")?.text ?? "" };
    };
    try {
      const once = await status();
      expect(once.isError ?? false, once.text).toBe(false);

      process.kill(first.pid, "SIGTERM");
      for (let waited = 0; waited < 10_000 && isProcessAlive(first.pid); waited += 100) await new Promise((done) => setTimeout(done, 100));
      expect(isProcessAlive(first.pid)).toBe(false);
      const second = await connectToBroker(io, { registry });
      expect(second.url).not.toBe(first.url);

      const again = await status();
      expect(again.text).not.toMatch(/fetch failed/i);
      expect(again.isError ?? false, again.text).toBe(false);
    } finally {
      await client.close();
      await built.close?.();
    }
  }, 90_000);
});
