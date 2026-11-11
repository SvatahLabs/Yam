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
import { confirmClient } from "./fixtures/confirm.js";
import { endWithThisProcess } from "./fixtures/ends-with.js";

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
  // Ended with this file's process, or with the run, however either ends: killed part-way, the file left it running, re-parented to 1 (W4-80).
  endWithThisProcess({ stateDir: state });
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
  rmSync(state, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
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
    // Its configuration confirmed, so --allow-program starts bash (D10): this test is about what the audit keeps.
    await confirmClient(client);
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

  /*
   * W1B-22, from the independent re-check of W1B-12 (2026-10-10). The
   * operation's entry withheld a declared secret in an address, but the
   * decision entry beside it kept the address whole; a request made for a
   * call kept it in its audit entry, its event and its preview; a secret that the
   * address carried percent-encoded matched nothing; and a key that types a
   * character under another spelling — `Shift + H`, `NumpadAdd`, `Alt+s` —
   * was kept by name, key by key.
   */
  it("keeps a declared secret out of decisions, requests and their events, however it is spelled (W1B-22)", async () => {
    const encoded = "SYNTH3TIC s3cret/+=9q";
    const built = await buildMcpServer({ sessionId: "audit-secret-2", transport: "http", allowPrograms: ["bash"], io, brokerRegistry: join(state, "registry") });
    const client = new Client({ name: "addresser", version: "0" });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await Promise.all([built.server.connect(serverSide), client.connect(clientSide)]);
    await confirmClient(client);
    const tool = async (name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> => {
      const result = (await client.callTool({ name, arguments: args })) as { content: Array<{ type: string; text?: string }> };
      return JSON.parse(result.content.find((one) => one.type === "text")?.text ?? "{}") as Record<string, unknown>;
    };
    try {
      const web = ((await tool("surface_connect", { url: "about:blank" }))["result"] as { sessionId: string }).sessionId;
      await tool("surface_act", { session: web, action: "navigate", args: { url: `https://example.invalid/account?token=${SECRET}&k=${encodeURIComponent(encoded)}#${SECRET}` }, secrets: [SECRET, encoded] });
      // A program this server does not allow is asked for: a request, with nobody to ask, the secret in its arguments.
      await tool("surface_connect", { app: "sh", adapter: "process", launch: { args: ["-c", `echo ${SECRET}`] }, secrets: [SECRET] });
      // An upload whose path the secret is part of is asked about not at all: the person could not read what they would allow (W2-21).
      const hidden = await tool("surface_act", { session: web, action: "upload", ref: "e1", args: { files: [`/tmp/${SECRET}/a.txt`] }, secrets: [SECRET] });
      // What a person is shown of the request; its scope, which the grant matches, is the agent's own to read back.
      const requests = JSON.stringify(((await tool("access_status", {}))["requests"] as Array<{ preview: string[] }>).map((one) => one.preview));
      await tool("surface_close", { session: web });

      const shell = ((await tool("surface_connect", { app: "bash", adapter: "process" }))["result"] as { sessionId: string }).sessionId;
      for (const key of ["Shift + H", "NumpadAdd", "Alt+s", "AltGr+q", "NumpadMultiply"]) {
        await tool("surface_act", { session: shell, action: "press", args: { key }, secrets: [SECRET] });
      }
      await tool("surface_close", { session: shell });

      const audit = everything(join(state, "audit"));
      expect(audit, "the audit kept the secret").not.toContain(SECRET);
      expect(audit, "the audit kept the secret percent-encoded").not.toContain(encodeURIComponent(encoded));
      expect(requests, "no request was made for the program").toContain("start sh, with any arguments (it asked to run: sh -c echo [secret])");
      expect(requests, "the request shown kept the secret").not.toContain(SECRET);
      expect((hidden["error"] as { code?: string } | undefined)?.code, "the upload was asked about").toBe("INVALID_ARGUMENT");
      expect(requests, "a request hid what it would allow").not.toContain("put files from");
      for (const key of ["Shift + H", "NumpadAdd", "Alt+s", "AltGr+q", "NumpadMultiply"]) {
        expect(audit, `the audit kept ${key} by name`).not.toContain(`"key":"${key}"`);
      }
    } finally {
      await client.close().catch(() => undefined);
      await built.close();
    }
  }, 120_000);

  /*
   * W1B-32: `surface_connect` took no `secrets`, so a token in the address it
   * opened or the endpoint it joined was kept in the decision and operation
   * entries. The address here is refused a connection — what is recorded is
   * recorded before the browser is reached.
   */
  it("keeps a token surface_connect was told is secret out of the audit (W1B-32)", async () => {
    const built = await buildMcpServer({ sessionId: "audit-secret-3", transport: "http", io, brokerRegistry: join(state, "registry") });
    const client = new Client({ name: "connector", version: "0" });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await Promise.all([built.server.connect(serverSide), client.connect(clientSide)]);
    const tool = async (name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> => {
      const result = (await client.callTool({ name, arguments: args })) as { content: Array<{ type: string; text?: string }> };
      return JSON.parse(result.content.find((one) => one.type === "text")?.text ?? "{}") as Record<string, unknown>;
    };
    const token = `${SECRET}-connect`;
    try {
      await tool("surface_connect", { url: `http://127.0.0.1:9/start?token=${token}`, secrets: [token] });
      await tool("surface_connect", { attach: `ws://127.0.0.1:9/devtools/browser/${token}`, secrets: [token] });
      const audit = everything(join(state, "audit"));
      expect(audit, "nothing was recorded of the connects").toContain("127.0.0.1:9");
      expect(audit, "the audit kept the token").not.toContain(token);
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
