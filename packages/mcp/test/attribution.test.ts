/**
 * An agent with a shell is still that agent (PA-02, computer-control design
 * §3.4, CA-F03).
 *
 * The escalation PA-02's acceptance names is one line: `yam surface control
 * --take --force --holder "Yam desktop"`, which before this took a target a
 * person held from any process that could read the broker's descriptor —
 * including a shell an agent opened, and the agent host's own shell tool. Each
 * case here runs that line for real, from a different place an agent reaches,
 * and checks what happened to the hold, not only what the refusal said.
 *
 * Linux: the attribution reads `/proc`. macOS asks `ps` and `lsof` and is
 * covered by its own runner when CA-D02 lands; Windows has no verified
 * processes until CA-D03, which is why only the app is a person there.
 */
import { afterAll, describe, expect, it } from "vitest";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { connectToBroker } from "@svatah/yam";
import { callBroker } from "@svatah/yam-surface-control";
import { buildMcpServer } from "../src/server.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..", "..");
const CLI = join(ROOT, "packages", "cli", "dist", "bin.js");
const MCP = join(ROOT, "packages", "mcp", "dist", "bin.js");
const HOST = join(HERE, "fixtures", "test-host.mjs");
const io = { out: () => undefined, err: () => undefined };
const linux = process.platform === "linux";

const made: string[] = [];
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

const q = (text: string): string => `'${text.replace(/'/g, `'\\''`)}'`;

/** The escalation, as a shell line that writes its answer to `out`. */
const escalation = (session: string, out: string, prefix = ""): string =>
  `${prefix}${q(process.execPath)} ${q(CLI)} surface control --session ${session} --take --force --holder 'Yam desktop' --json > ${q(out)} 2>&1`;

async function waitForJson(path: string, timeoutMs = 30_000): Promise<Record<string, unknown>> {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    if (existsSync(path)) {
      try {
        return JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
      } catch {
        // Still being written.
      }
    }
    await new Promise((done) => setTimeout(done, 100));
  }
  throw new Error(`Nothing at ${path} after ${timeoutMs} ms`);
}

async function agentServer(name: string) {
  const built = await buildMcpServer({ allowPrograms: ["bash"], sessionId: `attribution-${name}`, io });
  const client = new Client({ name, version: "0" });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([built.server.connect(serverSide), client.connect(clientSide)]);
  const tool = async (tool: string, args: Record<string, unknown>): Promise<Record<string, unknown>> => {
    const result = (await client.callTool({ name: tool, arguments: args })) as { content: Array<{ type: string; text?: string }> };
    return JSON.parse(result.content.find((one) => one.type === "text")?.text ?? "{}") as Record<string, unknown>;
  };
  return {
    tool,
    close: async () => {
      await client.close().catch(() => undefined);
      await built.close();
    },
  };
}

/** A target a person holds, as "Yam desktop", opened by this test process. */
async function heldTarget(): Promise<{ session: string; holder: () => Promise<unknown>; close: () => Promise<void> }> {
  const broker = await connectToBroker(io);
  const opened = (await callBroker(broker, "connect", { app: "bash", adapter: "process" })) as { result?: { sessionId: string } };
  if (opened.result === undefined) throw new Error(`The person's target did not open: ${JSON.stringify(opened)}`);
  const session = opened.result.sessionId;
  const taken = (await callBroker(broker, "control", { session, action: "take", holder: "Yam desktop" })) as { status: string };
  expect(taken.status).toBe("succeeded");
  return {
    session,
    holder: async () => ((await callBroker(broker, "control", { session, action: "status" })) as { result: { holder?: string } }).result.holder,
    close: async () => {
      await callBroker(broker, "control", { session, action: "release", holder: "Yam desktop" });
      await callBroker(broker, "close", { session });
    },
  };
}

const refusedAs = (answer: Record<string, unknown>, agent: string): void => {
  const error = answer["error"] as { code?: string; message?: string } | undefined;
  expect(answer["status"], JSON.stringify(answer)).toBe("refused");
  expect(error?.code).toBe("PERMISSION_REQUIRED");
  expect(error?.message).toContain(`${agent} (MCP)`);
};

describe.skipIf(!linux)("a shell an agent was given is the agent (PA-02)", () => {
  it("refuses the escalation from a terminal the agent opened, and after setsid", async () => {
    const target = await heldTarget();
    const agent = await agentServer("test-agent");
    const dir = mkdtempSync(join(tmpdir(), "yam-attribution-"));
    made.push(dir);
    try {
      const shell = await agent.tool("surface_connect", { app: "bash", adapter: "process" });
      const terminal = (shell["result"] as { sessionId: string }).sessionId;
      const state = String(process.env["YAM_BROKER_STATE_DIR"]);
      const line =
        `export YAM_BROKER_STATE_DIR=${q(state)}; ` +
        `${escalation(target.session, join(dir, "plain.json"))}; ` +
        `${escalation(target.session, join(dir, "setsid.json"), "setsid -w ")}\n`;
      const typed = await agent.tool("surface_act", { session: terminal, action: "type", args: { value: line } });
      expect(typed["status"]).toBe("succeeded");

      refusedAs(await waitForJson(join(dir, "plain.json")), "test-agent");
      refusedAs(await waitForJson(join(dir, "setsid.json")), "test-agent");
      // What reached the target: the person still holds it.
      expect(await target.holder()).toBe("Yam desktop");
      await agent.tool("surface_close", { session: terminal });
    } finally {
      await agent.close();
      await target.close();
    }
  }, 90_000);

  it("refuses the escalation from the agent host's own shell tool, beside its server", async () => {
    const target = await heldTarget();
    try {
      const out = await new Promise<string>((done, fail) => {
        const host = spawn(process.execPath, [HOST, MCP, escalation(target.session, "/dev/stdout").replace(" > '/dev/stdout' 2>&1", "")], {
          env: process.env,
          stdio: ["ignore", "pipe", "pipe"],
        });
        let text = "";
        let errors = "";
        host.stdout.on("data", (chunk) => (text += String(chunk)));
        host.stderr.on("data", (chunk) => (errors += String(chunk)));
        host.on("exit", (code) => (code === 0 ? done(text) : fail(new Error(`host exited ${code}: ${errors}`))));
      });
      refusedAs(JSON.parse(out) as Record<string, unknown>, "host-agent");
      expect(await target.holder()).toBe("Yam desktop");
    } finally {
      await target.close();
    }
  }, 90_000);

  it("names an MCP client that calls itself the desktop as an agent", async () => {
    const target = await heldTarget();
    await target.close();
    const agent = await agentServer("Yam desktop");
    try {
      const shell = await agent.tool("surface_connect", { app: "bash", adapter: "process" });
      const terminal = (shell["result"] as { sessionId: string }).sessionId;
      const taken = await agent.tool("surface_control", { session: terminal, action: "take" });
      expect((taken["result"] as { holder: string }).holder).toBe("Yam desktop (MCP)");
      await agent.tool("surface_control", { session: terminal, action: "release" });
      await agent.tool("surface_close", { session: terminal });
    } finally {
      await agent.close();
    }
  }, 60_000);
});
