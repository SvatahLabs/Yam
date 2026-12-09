/**
 * `yam mcp` (D8): the CLI starts Yam's MCP server, which is its own package.
 *
 * Without the package it says what to install, and does not answer "it has
 * moved". With it — named by YAM_MCP_DIR, or staged beside the CLI as Yam.app
 * stages it — it is the server: it answers an MCP `initialize` over stdio and
 * ends when its input does.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { EXIT, parseArgs } from "@svatah/yam-bindings-cli";
import { mcpCommand } from "../src/commands/mcp.js";
import { besideThisCli, loadYamMcp, YamMcpMissing } from "../src/yam-mcp.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const CLI = join(HERE, "..", "dist", "bin.js");
const MCP_DIR = join(HERE, "..", "..", "mcp");
const empty = mkdtempSync(join(tmpdir(), "yam-mcp-none-"));
afterAll(() => rmSync(empty, { recursive: true, force: true }));

const capture = () => {
  const said = { out: [] as string[], err: [] as string[] };
  return { said, io: { out: (text: string) => said.out.push(text), err: (text: string) => said.err.push(text) } };
};
const nowhere = { env: {}, beside: empty, byName: async () => await Promise.reject(new Error("Cannot find package '@svatah/yam-mcp'")) };

describe("`yam mcp` without @svatah/yam-mcp", () => {
  it("says what to install, exits 1, and does not say it has moved", async () => {
    const { said, io } = capture();
    const code = await mcpCommand(parseArgs(["mcp"]), io, async (command) => await loadYamMcp(command, nowhere));
    expect(code).toBe(EXIT.failed);
    const text = said.err.join("\n");
    expect(text).toContain("`yam mcp`");
    expect(text).toContain("npm i -g @svatah/yam-mcp");
    expect(text).toContain("npx -y @svatah/yam-mcp");
    expect(text).toContain("Cannot find package");
    expect(text).not.toMatch(/has moved/);
    expect(said.out).toEqual([]);
  });

  it("names a YAM_MCP_DIR that holds no server, rather than looking elsewhere", async () => {
    await expect(loadYamMcp("yam mcp", { env: { YAM_MCP_DIR: empty }, beside: MCP_DIR })).rejects.toThrow(YamMcpMissing);
    await expect(loadYamMcp("yam mcp", { env: { YAM_MCP_DIR: empty }, beside: MCP_DIR })).rejects.toThrow(`YAM_MCP_DIR is ${empty}`);
  });

  it("names `yam explore` when that is the command that needed it", async () => {
    await expect(loadYamMcp("yam explore", nowhere)).rejects.toThrow("`yam explore` serves Yam to an agent over MCP");
  });
});

describe("where `yam mcp` finds the server", () => {
  it("is Resources/yam-mcp from Resources/yam/dist, as Yam.app lays them out", () => {
    // Paths as this platform writes them: on Windows, resolve puts a drive letter in front.
    expect(besideThisCli(pathToFileURL(resolve("/Applications/Yam.app/Contents/Resources/yam/dist/chunk-ABC.js")).href)).toBe(
      resolve("/Applications/Yam.app/Contents/Resources/yam-mcp"),
    );
  });

  it("loads it from beside the CLI when it is there", async () => {
    const mcp = await loadYamMcp("yam mcp", { env: {}, beside: MCP_DIR, byName: async () => await Promise.reject(new Error("not by name")) });
    expect(typeof mcp.mcpCommand).toBe("function");
    expect(typeof mcp.httpMcpCommand).toBe("function");
  }, 30_000);
});

describe("`yam mcp` with @svatah/yam-mcp", () => {
  it.skipIf(!existsSync(CLI))("is the server: answers initialize over stdio, lists its tools, and ends with its input", async () => {
    const state = mkdtempSync(join(tmpdir(), "yam-mcp-state-"));
    const child = spawn(process.execPath, [CLI, "mcp"], {
      stdio: "pipe",
      env: { ...process.env, YAM_MCP_DIR: MCP_DIR, YAM_BROKER_STATE_DIR: state },
    });
    const exited = new Promise<number | null>((done) => child.on("exit", (code) => done(code)));
    try {
      let said = "";
      child.stderr.on("data", (chunk) => (said += String(chunk)));
      let buffer = "";
      const answers = new Map<number, (value: Record<string, unknown>) => void>();
      child.stdout.on("data", (chunk) => {
        buffer += String(chunk);
        for (let at = buffer.indexOf("\n"); at !== -1; at = buffer.indexOf("\n")) {
          const message = JSON.parse(buffer.slice(0, at)) as { id?: number; result?: Record<string, unknown> };
          buffer = buffer.slice(at + 1);
          if (message.id !== undefined) answers.get(message.id)?.(message.result ?? {});
        }
      });
      let next = 0;
      const ask = (method: string, params: Record<string, unknown>) => {
        const id = (next += 1);
        child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
        // A server that ends before it answers fails here, with what it said, not at the test's timeout.
        return Promise.race([
          new Promise<Record<string, unknown>>((done) => answers.set(id, done)),
          exited.then((code) => Promise.reject(new Error(`yam mcp ended (${String(code)}) before it answered: ${said}`))),
        ]);
      };
      const hello = await ask("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "yam-mcp-test", version: "0" } });
      expect(hello["serverInfo"]).toBeDefined();
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);
      const listed = await ask("tools/list", {});
      expect((listed["tools"] as Array<{ name: string }>).map((one) => one.name)).toContain("surface_connect");
      child.stdin.end();
      const ended = await Promise.race([exited, new Promise<string>((done) => setTimeout(() => done("still running"), 5_000))]);
      expect(ended, "the server, five seconds after its input ended").toBe(0);
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
      rmSync(state, { recursive: true, force: true });
    }
  }, 60_000);
});
