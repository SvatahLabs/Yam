/**
 * What the built MCP server offers an agent, profile by profile
 * (docs/spec/computer-control/release-0.2.12.md § 4): the tools `tools/list`
 * answers for `surface`, `surface,computer` and `surface,automation`, and the
 * server's instructions. Read from `packages/mcp/dist` over an in-memory
 * transport, so no broker is reached and nothing is started.
 *
 * `scripts/docs.mjs` writes `docs/reference/generated/mcp-tools.md` from it,
 * and `tools/repo-checks/test/agent-guide.test.ts` checks the Agent guide
 * against it.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

/** The profiles, in the order a reader meets them; `surface` is in every server. */
export const PROFILES = ["surface", "computer", "automation"];

const sdk = (root, path) => pathToFileURL(join(root, "packages", "mcp", "node_modules", "@modelcontextprotocol", "sdk", "dist", "esm", path)).href;

/**
 * `{ instructions, profiles: { surface, computer, automation } }`: each a list
 * of `{ name, title, description, inputSchema }`; `surface` is everything the
 * default server offers, `computer` and `automation` what each adds to it.
 * `instructions` is the computer profile's, without its closing version line.
 */
export async function mcpToolsByProfile(root) {
  const { buildMcpServer } = await import(pathToFileURL(join(root, "packages", "mcp", "dist", "index.js")).href);
  const { Client } = await import(sdk(root, "client/index.js"));
  const { InMemoryTransport } = await import(sdk(root, "inMemory.js"));
  const quiet = { write: () => true };
  const list = async (profiles) => {
    const project = profiles.includes("automation") ? mkdtempSync(join(tmpdir(), "yam-mcp-tools-")) : undefined;
    const built = await buildMcpServer({
      io: { stdout: quiet, stderr: quiet },
      profiles,
      build: { version: "0.0.0", commit: "docs" },
      ...(project === undefined ? {} : { root: project }),
    });
    const [server, client] = InMemoryTransport.createLinkedPair();
    await built.server.connect(server);
    const agent = new Client({ name: "yam-docs", version: "0.0.0" });
    await agent.connect(client);
    try {
      const { tools } = await agent.listTools();
      return { tools, instructions: agent.getInstructions() ?? "" };
    } finally {
      await agent.close();
      await built.close();
      if (project !== undefined) rmSync(project, { recursive: true, force: true });
    }
  };
  const surface = await list(["surface"]);
  const computer = await list(["surface", "computer"]);
  const automation = await list(["surface", "automation"]);
  const base = new Set(surface.tools.map((one) => one.name));
  const shape = (one) => ({ name: one.name, title: one.title ?? one.annotations?.title ?? "", description: one.description ?? "", inputSchema: one.inputSchema ?? {} });
  return {
    instructions: computer.instructions.replace(/\s*Yam MCP 0\.0\.0 \(docs\)\.\s*$/, ""),
    profiles: {
      surface: surface.tools.map(shape),
      computer: computer.tools.filter((one) => !base.has(one.name)).map(shape),
      automation: automation.tools.filter((one) => !base.has(one.name)).map(shape),
    },
  };
}
