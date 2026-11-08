/**
 * What a sentence to an agent calls it (W5-1316, W5-1327; vg runN caseN2,
 * runI 08-agent-later): a paired agent was named by its MCP client's name —
 * "Yam asked the person to let vg-client see everything on your screen" —
 * while Access, the log and every person's view named it by the name the
 * person gave when pairing (vga). A paired agent is called that name; an
 * unpaired one, the name its client declared, as before.
 */
import { describe, expect, it } from "vitest";
import { Principals, type ProcessFacts, type ProcessTable } from "../src/index.js";

const SOCKET = { clientPort: 50_000, serverPort: 40_000 };

function proc(pid: number, parent: number, extra: Partial<ProcessFacts> = {}): ProcessFacts {
  return {
    pid,
    parent,
    start: `t${pid}`,
    executable: "/usr/bin/node",
    command: ["node"],
    session: 10,
    group: pid,
    terminal: 34816,
    foreground: pid,
    stdinTerminal: true,
    stdoutTerminal: true,
    ...extra,
  };
}

/** A table over a fixed tree, in which `owner` holds the socket. */
function table(processes: ProcessFacts[], owner?: number, verifies = true): ProcessTable & { kill(pid: number): void } {
  const byPid = new Map(processes.map((one) => [one.pid, one]));
  return {
    verifies,
    async read(pid) {
      return byPid.get(pid);
    },
    async ownsConnection(pid) {
      return verifies && (owner === undefined || owner === pid);
    },
    kill(pid) {
      byPid.delete(pid);
    },
  };
}

/** The usual desk: a terminal session (10) whose shell (20) runs an agent host (90). */
const DESK = [
  proc(1, 0, { session: 1, terminal: 0 }),
  proc(5, 1, { executable: "/usr/bin/gnome-terminal", session: 5, terminal: 0 }),
  proc(10, 5, { executable: "/bin/bash", session: 10 }),
  proc(90, 10, { executable: "/usr/bin/claude", command: ["claude"] }),
  // The host's MCP server, started through npx.
  proc(95, 90, { command: ["node", "/usr/bin/npx", "-y", "@svatah/yam-mcp"], terminal: 0, stdinTerminal: false, stdoutTerminal: false }),
  proc(100, 95, { command: ["node", "/opt/yam-mcp/bin.js"], cwd: "/home/me/proj", terminal: 0, stdinTerminal: false, stdoutTerminal: false }),
];

const PAIRED = { id: "a_vga", name: "vga" };
const credentialOf = (credential: string | undefined) => (credential === "key-vga" ? PAIRED : undefined);

async function connect(principals: Principals, name: string, credential?: string) {
  const made = await principals.hello({ kind: "agent", transport: "stdio", client: { name }, pid: 100, ...(credential === undefined ? {} : { credential }) }, SOCKET);
  if ("refused" in made) throw new Error(made.refused);
  return made.connection;
}

describe("a sentence calls a paired agent by the name the person gave it (W5-1316)", () => {
  it("paired: the person's name, not its client's", async () => {
    const principals = new Principals({ table: table(DESK), brokerPid: 7, paired: credentialOf });
    const connection = await connect(principals, "vg-client", "key-vga");
    expect(principals.agentOf(connection)?.name).toBe("vga");
  });

  it("renamed: the new name", async () => {
    const principals = new Principals({ table: table(DESK), brokerPid: 7, paired: credentialOf });
    const connection = await connect(principals, "vg-client", "key-vga");
    principals.renamePaired("a_vga", "the build agent");
    expect(principals.agentOf(connection)?.name).toBe("the build agent");
  });

  it("unpaired: the name its client declared, as before", async () => {
    const principals = new Principals({ table: table(DESK), brokerPid: 7, paired: credentialOf });
    const connection = await connect(principals, "vg-client");
    expect(principals.agentOf(connection)?.name).toBe("vg-client");
  });
});
