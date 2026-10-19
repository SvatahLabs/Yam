#!/usr/bin/env node
/**
 * An agent's host for `scripts/display-scenarios.mjs`: an unmodified MCP SDK
 * client with Yam's MCP server (`--profile computer`) under it, in a process
 * tree of its own.
 *
 *   node scripts/lib/display-agent.mjs <folder> [<name>]
 *
 * Why a tree of its own: a broker counts everything under an agent's host as
 * the agent (PA-02, W1A-03) — a terminal it opened, a script it ran. Started
 * under the scenarios' script, the agent made every command the script ran
 * for the person the agent's too, and the person's view and `yam access log`
 * were rightly refused. The scenarios start this detached, so its parent is
 * the system's first process, as an agent host's is not the person's
 * terminal.
 *
 * It takes calls as files: `<folder>/call-<n>.json` holds `{ name, arguments }`
 * (or `{ close: true }`), and it answers `<folder>/answer-<n>.json` with the
 * tool's content. `<folder>/ready` says it is connected. Its server gets this
 * process's environment, Yam's variables in it (W2-18): the broker its parent
 * chose, or one of its own. Its client gives `<name>` as its name ("a generic
 * agent" when none is given): an agent nobody paired is its name's
 * configuration (design §5.3), with its own budget of requests.
 */
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { ownBroker } from "./app-profile.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const folder = process.argv[2];
const name = process.argv[3] ?? "a generic agent";
const ESM = join(ROOT, "packages", "mcp", "node_modules", "@modelcontextprotocol", "sdk", "dist", "esm");
const { Client } = await import(pathToFileURL(join(ESM, "client", "index.js")).href);
const { StdioClientTransport } = await import(pathToFileURL(join(ESM, "client", "stdio.js")).href);

const write = (name, value) => {
  const path = join(folder, name);
  writeFileSync(`${path}.tmp`, JSON.stringify(value));
  renameSync(`${path}.tmp`, path);
};

ownBroker();
const client = new Client({ name, version: "0" });
await client.connect(new StdioClientTransport({ command: process.execPath, args: [join(ROOT, "packages", "mcp", "dist", "bin.js"), "--profile", "computer"], cwd: ROOT, stderr: "ignore", env: { ...process.env } }));
write("ready", { pid: process.pid, parent: process.ppid });

const until = Date.now() + 10 * 60_000;
for (let n = 0; Date.now() < until; ) {
  const call = join(folder, `call-${String(n)}.json`);
  if (!existsSync(call)) {
    await new Promise((done) => setTimeout(done, 50));
    continue;
  }
  const asked = JSON.parse(readFileSync(call, "utf8"));
  if (asked.close === true) break;
  try {
    const answer = await client.callTool({ name: asked.name, arguments: asked.arguments ?? {} });
    write(`answer-${String(n)}.json`, { content: answer.content });
  } catch (error) {
    write(`answer-${String(n)}.json`, { error: String(error) });
  }
  n += 1;
}
await client.close().catch(() => undefined);
process.exit(0);
