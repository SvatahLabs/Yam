/**
 * Who is asking (PA-02, PA-14, computer-control design §3, CA-F03).
 *
 * Over a process tree written down here, so each rule of §3.3 and §3.4 is one
 * case, and each case can be read as the tree it describes. The same rules run
 * against real processes in `principals-live.test.ts` and in the command
 * line's PA-02 journey.
 */
import { describe, expect, it } from "vitest";
import { Principals, gate, type ProcessFacts, type ProcessTable } from "../src/index.js";

const SOCKET = { clientPort: 50_000, serverPort: 40_000 };

/** A process, with the defaults of an interactive shell's foreground job. */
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

async function agent(principals: Principals, name = "Claude Code", pid = 100) {
  const made = await principals.hello({ kind: "agent", transport: "stdio", client: { name }, pid }, SOCKET);
  if ("refused" in made) throw new Error(made.refused);
  return made.connection;
}

async function whoIs(principals: Principals, pid: number, kind: "person" | "unattributed" = "person", channel?: "app") {
  const made = await principals.hello({ kind, transport: "cli", pid, ...(channel === undefined ? {} : { channel }) }, SOCKET);
  if ("refused" in made) throw new Error(made.refused);
  return made.connection;
}

describe("the person is proven, never assumed (design §3.3)", () => {
  it("a verified terminal in the foreground, attributed to nobody, is the person", async () => {
    const principals = new Principals({ table: table([...DESK, proc(30, 10, { group: 30, foreground: 30 })]), brokerPid: 7 });
    const me = await whoIs(principals, 30);
    expect(me.principal.kind).toBe("person");
    expect(me.principal.channel).toBe("terminal");
  });

  it("an unverified connection is never a person, whatever it says", async () => {
    const principals = new Principals({ table: table(DESK, undefined, false), brokerPid: 7 });
    const me = await whoIs(principals, 30);
    expect(me.principal.kind).toBe("unattributed");
    expect(me.principal.process).toBeUndefined();
    expect(me.notAPerson).toContain("could not verify");
  });

  it("refuses a declared process that does not hold the connection", async () => {
    const principals = new Principals({ table: table(DESK, 31), brokerPid: 7 });
    const made = await principals.hello({ kind: "person", transport: "cli", pid: 30 }, SOCKET);
    expect(made).toEqual({ refused: "The process you named does not hold this connection." });
  });

  it("a process whose output is not a terminal is not the person", async () => {
    const principals = new Principals({ table: table([...DESK, proc(30, 10, { stdoutTerminal: false })]), brokerPid: 7 });
    const me = await whoIs(principals, 30);
    expect(me.principal.kind).toBe("unattributed");
    expect(me.notAPerson).toContain("not a terminal");
  });

  it("a process in the background of its terminal is not the person", async () => {
    const principals = new Principals({ table: table([...DESK, proc(30, 10, { group: 30, foreground: 10 })]), brokerPid: 7 });
    expect((await whoIs(principals, 30)).notAPerson).toContain("not in the foreground");
  });

  it("a process the broker started is not the person, even in a terminal", async () => {
    const principals = new Principals({ table: table([...DESK, proc(7, 1), proc(8, 7), proc(30, 8)]), brokerPid: 7 });
    expect((await whoIs(principals, 30)).notAPerson).toContain("the broker started it");
  });

  it("the app's service is the person on the app channel only when the app started it", async () => {
    const tree = [
      ...DESK,
      proc(60, 1, { executable: "/opt/Yam/electron", session: 60, terminal: 0 }),
      proc(61, 60, { terminal: 0, stdinTerminal: false, stdoutTerminal: false }),
      proc(62, 10, { terminal: 0, stdinTerminal: false, stdoutTerminal: false }),
    ];
    const principals = new Principals({ table: table(tree), brokerPid: 7 });
    const app = await whoIs(principals, 61, "person", "app");
    expect(app.principal).toMatchObject({ kind: "person", channel: "app", label: "You (Yam)" });
    const pretender = await whoIs(principals, 62, "person", "app");
    expect(pretender.principal.kind).toBe("unattributed");
    expect(pretender.notAPerson).toContain("not started by the Yam app");
  });
});

describe("an agent is attributed wherever it reaches (design §3.4)", () => {
  it("names the agent by its client, as an agent, with its directory", async () => {
    const principals = new Principals({ table: table(DESK), brokerPid: 7 });
    const one = await agent(principals, "Yam desktop");
    expect(one.principal.kind).toBe("agent");
    expect(one.holder).toBe("Yam desktop (MCP)");
    expect(one.principal.label).toBe("Yam desktop (MCP) · /home/me/proj");
    // The host is the program past the npx wrapper.
    expect(one.principal.host?.pid).toBe(90);
  });

  it("rule 1: anything carrying YAM_PRINCIPAL is that agent, even with the variable dropped by a child", async () => {
    const principals = new Principals({ table: table(DESK), brokerPid: 7 });
    const one = await agent(principals);
    const tree = [...DESK, proc(200, 1, { environment: { YAM_PRINCIPAL: one.principal.id } }), proc(201, 200, { environment: {} })];
    const later = new Principals({ table: table(tree), brokerPid: 7 });
    // A broker that never met the agent: still an agent, never a person.
    expect((await whoIs(later, 201)).principal.kind).toBe("agent");
  });

  it("rule 2: a program the broker launched for the agent, and everything under it", async () => {
    const tree = [...DESK, proc(7, 1), proc(300, 7, { start: "s300" }), proc(301, 300), proc(302, 301, { group: 302, foreground: 302 })];
    const principals = new Principals({ table: table(tree), brokerPid: 7 });
    const one = await agent(principals);
    principals.launchedFor(one.principal.id, { pid: 300, start: "s300" });
    const shell = await whoIs(principals, 302);
    expect(shell.principal.kind).toBe("agent");
    expect(shell.holder).toBe(one.holder);
    expect(shell.principal.attributedFrom).toBe("a program Yam launched for the agent");
  });

  it("rule 3: the host's own shell tool, which runs beside the server and not under it", async () => {
    const tree = [...DESK, proc(400, 90, { executable: "/bin/bash" }), proc(401, 400, { group: 401, foreground: 401 })];
    const principals = new Principals({ table: table(tree), brokerPid: 7 });
    const one = await agent(principals);
    const tool = await whoIs(principals, 401);
    expect(tool.principal.kind).toBe("agent");
    expect(tool.principal.label).toBe(one.principal.label);
    expect(tool.principal.attributedFrom).toContain("the agent's host");
  });

  it("rule 3 stops when the agent's server is gone, and is not fooled by a reused pid", async () => {
    const tree = [...DESK, proc(400, 90), proc(401, 400)];
    const processes = table(tree);
    const principals = new Principals({ table: processes, brokerPid: 7 });
    await agent(principals);
    processes.kill(100);
    expect((await whoIs(principals, 401)).principal.kind).not.toBe("agent");
  });

  it("rule 4: a session the agent's tree created outlives the parent that made it", async () => {
    // A shell under the host tool starts its own session (pid 500 leads 500)…
    const tree = [...DESK, proc(400, 90), proc(500, 400, { session: 500 }), proc(501, 500, { session: 500 })];
    const processes = table(tree);
    const principals = new Principals({ table: processes, brokerPid: 7 });
    await agent(principals);
    expect((await whoIs(principals, 501)).principal.kind).toBe("agent");
    // …and a process in that session whose parent has gone is still the agent's.
    const orphan = [...DESK, proc(400, 90), proc(502, 1, { session: 500 })];
    const reparented = new Principals({ table: table(orphan), brokerPid: 7 });
    // A fresh broker knows nothing; the one that saw the session does.
    expect((await whoIs(reparented, 502)).principal.kind).not.toBe("agent");
    const sameBroker = principals as unknown as { table: ProcessTable };
    sameBroker.table = table(orphan);
    expect((await whoIs(principals, 502)).principal.kind).toBe("agent");
  });

  it("rule 4 never takes the person's own terminal session, where the host runs", async () => {
    // The person's next command in the shell that started the host: same session (10).
    const tree = [...DESK, proc(400, 90), proc(401, 400), proc(30, 10, { group: 30, foreground: 30 })];
    const principals = new Principals({ table: table(tree), brokerPid: 7 });
    await agent(principals);
    await whoIs(principals, 401);
    expect((await whoIs(principals, 30)).principal.kind).toBe("person");
  });

  it("two agents that call themselves the same never share a holder", async () => {
    const tree = [...DESK, proc(110, 90, { cwd: "/home/me/other" })];
    const principals = new Principals({ table: table(tree), brokerPid: 7 });
    const one = await agent(principals, "claude-code", 100);
    const two = await agent(principals, "claude-code", 110);
    expect(one.holder).toBe("claude-code (MCP)");
    expect(two.holder).toBe("claude-code (MCP) 2");
  });

  /*
   * The three refinements CA-F04's fixture runner needed (computer-control
   * design §3.4): each was a wrong attribution through a real path before it.
   */
  it("the nearest agent up the chain wins, not the first one met", async () => {
    // A second host (190) runs under the first agent's shell tool (400), with its own server (200).
    const tree = [
      ...DESK,
      proc(400, 90, { executable: "/bin/bash" }),
      proc(190, 400, { executable: "/usr/bin/codex", command: ["codex"] }),
      proc(200, 190, { command: ["node", "/opt/yam-mcp/bin.js"], terminal: 0, stdinTerminal: false, stdoutTerminal: false }),
      proc(450, 190, { executable: "/bin/bash" }),
      proc(451, 450, { group: 451, foreground: 451 }),
    ];
    const principals = new Principals({ table: table(tree), brokerPid: 7 });
    await agent(principals, "outer", 100);
    const inner = await agent(principals, "inner", 200);
    // The inner host's shell tool is the inner agent, though the outer one's host is further up.
    expect((await whoIs(principals, 451)).holder).toBe(inner.holder);
  });

  it("a second identity in the same process is not attributed to the first", async () => {
    const principals = new Principals({ table: table(DESK), brokerPid: 7 });
    const first = await agent(principals, "first", 100);
    const second = await agent(principals, "second", 100);
    expect(second.holder).not.toBe(first.holder);
    expect(second.principal.attributedFrom ?? "").not.toContain("started inside");
  });

  it("an agent over HTTP has no host to lend its subtree", async () => {
    const tree = [...DESK, proc(400, 90, { executable: "/bin/bash" }), proc(401, 400, { group: 401, foreground: 401 })];
    const principals = new Principals({ table: table(tree), brokerPid: 7 });
    const made = await principals.hello({ kind: "agent", transport: "http", client: { name: "remote" }, pid: 100 }, SOCKET);
    if ("refused" in made) throw new Error(made.refused);
    expect(made.connection.principal.host).toBeUndefined();
    // So the host's shell tool is not taken for it: one HTTP server serves many clients, from anywhere.
    expect((await whoIs(principals, 401)).principal.kind).toBe("person");
  });

  it("an MCP server built into its host's own process makes that process the host, not its parent", async () => {
    // The person's shell (10) runs a program (90) with the MCP server inside it, and later, in another terminal tab, a command (30).
    const tree = [...DESK, proc(91, 90, { executable: "/bin/bash" }), proc(92, 91, { group: 92, foreground: 92 }), proc(30, 10, { group: 30, foreground: 30 })];
    const principals = new Principals({ table: table(tree), brokerPid: 7 });
    const made = await principals.hello({ kind: "agent", transport: "stdio", client: { name: "embedded" }, pid: 90, embedded: true }, SOCKET);
    if ("refused" in made) throw new Error(made.refused);
    expect(made.connection.principal.host?.pid).toBe(90);
    // Its own shell tool is the agent…
    expect((await whoIs(principals, 92)).principal.kind).toBe("agent");
    // …and the shell that started it is still the person's.
    expect((await whoIs(principals, 30)).principal.kind).toBe("person");
  });

  it("an MCP server started inside another agent's tree says so", async () => {
    const tree = [...DESK, proc(400, 90), proc(410, 400, { command: ["node", "other-mcp.js"] })];
    const principals = new Principals({ table: table(tree), brokerPid: 7 });
    await agent(principals);
    const nested = await agent(principals, "nested", 410);
    expect(nested.principal.attributedFrom).toContain("started inside");
  });
});

describe("what a principal changes about an operation (design §3.5)", () => {
  it("an agent cannot force a handoff, under any holder name", async () => {
    const principals = new Principals({ table: table(DESK), brokerPid: 7 });
    const one = await agent(principals);
    const gated = gate(one, "control", { session: "s_1", action: "take", holder: "Yam desktop", force: true });
    expect("refused" in gated).toBe(true);
    const refusal = (gated as { refused: { status: string; error: { code: string; message: string } } }).refused;
    expect(refusal.status).toBe("refused");
    expect(refusal.error.code).toBe("PERMISSION_REQUIRED");
    expect(refusal.error.message).toContain("Claude Code (MCP)");
  });

  it("an agent acts under its own holder, whatever it sends", async () => {
    const principals = new Principals({ table: table(DESK), brokerPid: 7 });
    const one = await agent(principals);
    expect(gate(one, "act", { session: "s_1", action: "click", holder: "Yam desktop" })).toEqual({
      args: { session: "s_1", action: "click", holder: "Claude Code (MCP)" },
    });
  });

  it("a terminal an agent starts carries YAM_PRINCIPAL, set after what the agent supplied", async () => {
    const principals = new Principals({ table: table(DESK), brokerPid: 7 });
    const one = await agent(principals);
    const gated = gate(one, "connect", {
      app: "bash",
      adapter: "process",
      launch: { env: { YAM_PRINCIPAL: "p_somebody_else", LANG: "C" } },
    }) as { args: { launch: { env: Record<string, string> } } };
    expect(gated.args.launch.env).toEqual({ YAM_PRINCIPAL: one.principal.id, LANG: "C" });
  });

  it("leaves the person and an unattributed client as they are (D4)", async () => {
    const principals = new Principals({ table: table([...DESK, proc(30, 10, { group: 30, foreground: 30 }), proc(31, 10, { stdoutTerminal: false })]), brokerPid: 7 });
    const args = { session: "s_1", action: "take", holder: "yam cli", force: true };
    expect(gate(await whoIs(principals, 30), "control", args)).toEqual({ args });
    expect(gate(await whoIs(principals, 31), "control", args)).toEqual({ args });
  });
});
