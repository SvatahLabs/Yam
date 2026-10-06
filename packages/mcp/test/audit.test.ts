/**
 * A secret typed by an agent is in no log, event or trajectory (PA-13,
 * computer-control design §9; CA-F08).
 *
 * An MCP agent, with a trajectory, types a synthetic secret into a terminal it
 * opened — once as a string, and once key by key — declaring it a secret, as
 * the server's instructions tell an agent to. Then every place that could
 * have kept it is read: the audit's own files, the session's events and the
 * steps it would compile into, and the trajectory. The terminal is told not
 * to echo first, so the one place the secret should be — the screen — is not
 * where the test looks either.
 *
 * And the log itself, through the command line: `yam access log --verify` says
 * the chain is intact, and names what is wrong once a copy is changed.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { connectToBroker } from "@svatah/yam";
import { discoverBroker } from "@svatah/yam-surface-control";
import { buildMcpServer } from "../src/server.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..", "..");
const CLI = join(ROOT, "packages", "cli", "dist", "bin.js");
const RUN_IN_PTY = join(ROOT, "packages", "surface-control", "test", "fixtures", "run-in-pty.py");
const io = { out: () => undefined, err: () => undefined };
const posix = process.platform === "linux" || process.platform === "darwin";
const SECRET = "SYNTH3TIC-s3cret-7f3c";

let state: string;
let before: string | undefined;

beforeAll(async () => {
  if (!posix) return;
  before = process.env["YAM_BROKER_STATE_DIR"];
  state = mkdtempSync(join(tmpdir(), "yam-audit-journey-"));
  process.env["YAM_BROKER_STATE_DIR"] = state;
  // A registry of this file's own (PA-21), so no other suite's stop reaches its broker.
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
  rmSync(state, { recursive: true, force: true });
});

/** Everything under a directory, as one string. */
function everything(dir: string): string {
  if (!existsSync(dir)) return "";
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((one) => one.isFile())
    .map((one) => readFileSync(join(one.parentPath, one.name), "utf8"))
    .join("\n");
}

function asPerson(args: readonly string[]): Promise<{ out: string; code: number | null }> {
  return new Promise((done) => {
    const child = spawn("python3", ["-I", RUN_IN_PTY, process.execPath, CLI, "access", ...args], { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", (chunk) => (out += String(chunk)));
    child.stderr.on("data", (chunk) => (out += String(chunk)));
    child.on("exit", (code) => done({ out, code }));
  });
}

describe.skipIf(!posix)("a secret an agent types is kept nowhere (PA-13)", () => {
  it("is in no audit line, event, step or trajectory line, typed as a string or key by key", async () => {
    const trajectory = join(state, "trajectory.jsonl");
    const built = await buildMcpServer({
      sessionId: "audit-secret",
      transport: "http",
      allowPrograms: ["bash"],
      trajectoryPath: trajectory,
      io,
      brokerRegistry: join(state, "registry"),
    });
    const client = new Client({ name: "typist", version: "0" });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await Promise.all([built.server.connect(serverSide), client.connect(clientSide)]);
    const tool = async (name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> => {
      const result = (await client.callTool({ name, arguments: args })) as { content: Array<{ type: string; text?: string }> };
      return JSON.parse(result.content.find((one) => one.type === "text")?.text ?? "{}") as Record<string, unknown>;
    };
    try {
      const opened = await tool("surface_connect", { app: "bash", adapter: "process" });
      const session = (opened["result"] as { sessionId: string }).sessionId;
      await tool("surface_act", { session, action: "type", args: { value: "stty -echo\n" }, intent: "Turn off echo" });
      const typed = await tool("surface_act", { session, action: "type", args: { value: SECRET }, secrets: [SECRET], intent: "Type the password" });
      expect(typed["status"], JSON.stringify(typed)).toBe("succeeded");
      for (const key of SECRET) {
        const pressed = await tool("surface_act", { session, action: "press", args: { key }, secrets: [SECRET], intent: "Type the password again" });
        expect(pressed["status"], JSON.stringify(pressed)).toBe("succeeded");
      }
      const events = JSON.stringify(await tool("surface_events", { session }));
      await tool("surface_close", { session });

      const audit = everything(join(state, "audit"));
      const kept = readFileSync(trajectory, "utf8");
      expect(audit).not.toContain(SECRET);
      expect(events).not.toContain(SECRET);
      expect(kept).not.toContain(SECRET);
      // Key by key: no key of it in order, in any of them — each press is withheld, or kept as its length.
      for (const [where, text] of [["audit", audit], ["events", events], ["trajectory", kept]] as const) {
        for (const key of SECRET) {
          expect(text, `${where} kept the key ${key}`).not.toMatch(new RegExp(`"key":\\s*"${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`));
        }
      }
      // What the audit did keep: that it happened, and how long it was.
      expect(audit).toContain('"typed":{"length":21,"secret":true}');
      expect(audit).toContain('"key":{"printable":true,"length":1,"secret":true}');
    } finally {
      await client.close().catch(() => undefined);
      await built.close();
    }
  }, 120_000);

  it("says the chain is intact from a person's terminal, and names an edited entry in a changed copy", async () => {
    const intact = await asPerson(["log", "--verify"]);
    expect(intact.code, intact.out).toBe(0);
    expect(intact.out).toContain("The chain is intact");

    const exported = join(state, "exported.jsonl");
    const written = await asPerson(["log", "--export", exported]);
    expect(written.code, written.out).toBe(0);
    expect(readFileSync(exported, "utf8").trim().split("\n").length).toBeGreaterThan(5);

    // A changed entry in the log itself is named.
    const day = readdirSync(join(state, "audit")).find((one) => one.endsWith(".jsonl"))!;
    const path = join(state, "audit", day);
    const lines = readFileSync(path, "utf8").trim().split("\n");
    lines[1] = lines[1]!.replace(/"kind":"(\w+)"/, '"kind":"$1","note":"changed"');
    writeFileSync(path, `${lines.join("\n")}\n`);
    const broken = await asPerson(["log", "--verify"]);
    expect(broken.code).toBe(1);
    expect(broken.out).toContain("Entry 2 was changed after it was written");
  }, 60_000);
});
