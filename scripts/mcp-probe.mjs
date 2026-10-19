#!/usr/bin/env node
/**
 * An ordinary MCP client, against an installed `yam` (T19, SF-07, SF-20).
 *
 *   node scripts/mcp-probe.mjs <path to the yam binary>
 *
 * It prints `{ "tools": [...] }` and nothing else on stdout. The point is the
 * word *ordinary*: the official SDK, the stdio transport it would use for any
 * server, no Yam-specific anything — which is what SF-07's "no client-specific
 * plugin is required" has to mean if it means anything.
 *
 * The server is given an environment, as any client's server configuration
 * may give one, and in it a broker of this run's own (W2U-40): the SDK starts
 * a server with a short list of the caller's variables and none of Yam's
 * (W2-18), so a probe that named none ran its server on the person's broker.
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport, getDefaultEnvironment } from "@modelcontextprotocol/sdk/client/stdio.js";
import { ownBroker } from "./lib/app-profile.mjs";

const binary = process.argv[2];
if (binary === undefined) {
  process.stderr.write("usage: node scripts/mcp-probe.mjs <path to the yam binary>\n");
  process.exit(2);
}

const transport = new StdioClientTransport({
  command: process.execPath,
  args: [binary, "mcp"],
  env: { ...getDefaultEnvironment(), ...ownBroker() },
  stderr: "ignore",
});
const client = new Client({ name: "mcp-probe", version: "0" });
try {
  await client.connect(transport);
  const listed = await client.listTools();
  process.stdout.write(`${JSON.stringify({ tools: listed.tools.map((one) => one.name) })}\n`);
} finally {
  await client.close().catch(() => undefined);
}
