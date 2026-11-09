/**
 * A stand-in for an agent host (computer-control CA-F03, PA-02).
 *
 * An agent host — Claude Code, Cursor — starts the MCP server as its child and
 * runs its own shell tool *beside* it, not under it. This does the same: it
 * starts the server over stdio, introduces itself as an MCP client, then runs
 * the command it was given through `sh -c` as its own child and prints what the
 * command printed. The broker should see that shell as the agent.
 *
 *   node test-host.mjs <mcp-bin> <shell command> [server flags…]
 */
import { spawn } from "node:child_process";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const [mcpBin, command, ...flags] = process.argv.slice(2);
const transport = new StdioClientTransport({
  command: process.execPath,
  // The server's flags: what the person who configured it allowed (bash, unless told otherwise, or told these exactly, none included: W5-1456).
  args: [mcpBin, ...(flags.length > 0 || process.env.YAM_TEST_HOST_FLAGS === "exact" ? flags : ["--allow-program", "bash"])],
  env: Object.fromEntries(Object.entries(process.env).filter(([, value]) => value !== undefined)),
  stderr: "ignore",
});
const client = new Client({ name: "host-agent", version: "0" });
await client.connect(transport);
// Any tool call: the server introduces the agent to the broker on its first one.
await client.callTool({ name: "surface_sessions", arguments: {} });

const shell = spawn("sh", ["-c", command], { stdio: ["ignore", "pipe", "pipe"] });
let out = "";
shell.stdout.on("data", (chunk) => (out += String(chunk)));
shell.stderr.on("data", (chunk) => (out += String(chunk)));
await new Promise((done) => shell.on("exit", done));
process.stdout.write(out);
await client.close();
