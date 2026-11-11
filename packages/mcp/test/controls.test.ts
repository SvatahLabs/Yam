/**
 * A switch turned Off on Access refuses its route through MCP, whatever the
 * agent's configuration allows (D12, W2U-90; computer-control design §5.4).
 *
 * A broker of its own process and a state and registry of this file's own; an
 * MCP server built in this process, whose flags allow a program and grant the
 * screen, with its configuration confirmed (D10), so what it is refused is the
 * switch and nothing else. Before the switch, the program starts — the flags
 * allow it; after it, it does not, and the screen says the switch rather than
 * that nobody is watching.
 *
 * Shown failing (the W2U-90 commit says how): with the switch line taken out of
 * `decide`, the program starts after Programs was turned off.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { connectToBroker } from "@svatah/yam";
import { discoverBroker, setSwitch } from "@svatah/yam-surface-control";
import { buildMcpServer } from "../src/server.js";
import { confirmClient } from "./fixtures/confirm.js";
import { endWithThisProcess } from "./fixtures/ends-with.js";

const io = { out: () => undefined, err: () => undefined };
const posix = process.platform === "linux" || process.platform === "darwin";

let state: string;
let before: string | undefined;

beforeAll(async () => {
  if (!posix) return;
  before = process.env["YAM_BROKER_STATE_DIR"];
  state = mkdtempSync(join(tmpdir(), "yam-mcp-controls-"));
  process.env["YAM_BROKER_STATE_DIR"] = state;
  // Ended with this file's process, or with the run, however either ends: killed part-way, the file left its broker running, re-parented to 1 (W5-31).
  endWithThisProcess({ stateDir: state });
  await connectToBroker(io, { registry: join(state, "registry") });
}, 60_000);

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

type Answer = { status: string; result?: { sessionId?: string }; error?: { code: string; message: string; details?: { kind?: string } } };

describe.skipIf(!posix)("a switch Off, through MCP (D12)", () => {
  it("refuses a program its flags allow, and the screen its flags grant, once the switch is Off", async () => {
    const built = await buildMcpServer({ allowPrograms: ["/bin/echo"], grants: ["screen.view=*"], sessionId: "controls", io });
    const client = new Client({ name: "controls-agent", version: "0" });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await Promise.all([built.server.connect(serverSide), client.connect(clientSide)]);
    const call = async (name: string, args: Record<string, unknown>): Promise<Answer> => {
      const result = (await client.callTool({ name, arguments: args })) as { content: Array<{ text?: string }> };
      return JSON.parse(result.content[0]?.text ?? "{}") as Answer;
    };
    try {
      await confirmClient(client, state);
      // Programs at Ask: the flags allow it, and it starts.
      const started = await call("surface_connect", { adapter: "process", app: "/bin/echo" });
      expect(started.status, JSON.stringify(started)).toBe("succeeded");
      if (started.result?.sessionId !== undefined) await call("surface_close", { session: started.result.sessionId });
      // The screen at Ask, with nobody watching: refused because nobody watches (D6), not by a switch.
      const unwatched = await call("surface_connect", { display: "primary" });
      expect(unwatched.status).toBe("refused");
      expect(unwatched.error?.details?.kind).not.toBe("off");

      setSwitch(state, "programs", "off");
      setSwitch(state, "screen", "off");
      const program = await call("surface_connect", { adapter: "process", app: "/bin/echo" });
      expect(program.status, JSON.stringify(program)).toBe("refused");
      expect(program.error?.code).toBe("PERMISSION_REQUIRED");
      expect(program.error?.details?.kind).toBe("off");
      expect(program.error?.message).toMatch(/^Programs is turned off on Access/);
      const screen = await call("surface_connect", { display: "primary" });
      expect(screen.status).toBe("refused");
      expect(screen.error?.details?.kind).toBe("off");
      expect(screen.error?.message).toMatch(/^The screen is turned off on Access/);
    } finally {
      setSwitch(state, "programs", "ask");
      setSwitch(state, "screen", "ask");
      await client.close();
      await built.close();
    }
  }, 120_000);
});
