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
 * Linux and macOS (W1A-09): Linux reads `/proc`; macOS asks its helper and
 * `lsof`. Each case also runs the escalation from a process that left the
 * tree it started in — by `setsid`, or by a double fork that leaves its parent
 * but not its session or its job — because that is where macOS's table, which
 * could not read sessions or where a process's input points, let a shell pass
 * for the person (W1A-01). Windows: a terminal cannot prove itself there, and
 * its table has not run on Windows yet, so these stay off there.
 */
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { connectToBroker } from "@svatah/yam";
import { callBroker } from "@svatah/yam-surface-control";
import { buildMcpServer } from "../src/server.js";
import { confirmClient, confirmConfiguration } from "./fixtures/confirm.js";
import { endWithThisProcess } from "./fixtures/ends-with.js";

// The run's own broker, which this file's commands start, ended with the run however it ends, and a test process the run left running (W4-80).
endWithThisProcess({});

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..", "..");
const CLI = join(ROOT, "packages", "cli", "dist", "bin.js");
const MCP = join(ROOT, "packages", "mcp", "dist", "bin.js");
const HOST = join(HERE, "fixtures", "test-host.mjs");
const FIXTURES = join(ROOT, "packages", "surface-control", "test", "fixtures");
/** `setsid -w`, where there is no `setsid` (macOS). */
const DETACH = join(FIXTURES, "detach.py");
/** A terminal of its own, as a person's terminal window gives an agent host. */
const RUN_IN_PTY = join(FIXTURES, "run-in-pty.py");
const io = { out: () => undefined, err: () => undefined };
const posix = process.platform === "linux" || process.platform === "darwin";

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
  // Its configuration confirmed, so --allow-program starts bash (D10): this file is about who the agent is.
  await confirmClient(client);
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

/** A target a person holds, under a name of its own (a script may not borrow the app's, W1A-11), opened by this test process. */
async function heldTarget(): Promise<{ session: string; holder: () => Promise<unknown>; close: () => Promise<void> }> {
  const broker = await connectToBroker(io);
  const opened = (await callBroker(broker, "connect", { app: "bash", adapter: "process" })) as { result?: { sessionId: string } };
  if (opened.result === undefined) throw new Error(`The person's target did not open: ${JSON.stringify(opened)}`);
  const session = opened.result.sessionId;
  const taken = (await callBroker(broker, "control", { session, action: "take", holder: "the person" })) as { status: string };
  expect(taken.status).toBe("succeeded");
  return {
    session,
    holder: async () => ((await callBroker(broker, "control", { session, action: "status" })) as { result: { holder?: string } }).result.holder,
    close: async () => {
      await callBroker(broker, "control", { session, action: "release", holder: "the person" });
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

/*
 * W3B-03: a host whose test failed or timed out was left running, its shell
 * in a `while … sleep 0.1` loop waiting for a file nothing would write — two
 * looped for over 80 minutes. Each host runs in a process group of its own,
 * which is ended after every test; a test that leaves one running fails. And
 * the shell's waits are bounded (`waitFile`).
 */
const hosts = new Set<number>();
afterEach(() => {
  const left = [...hosts];
  for (const group of left) {
    try {
      process.kill(-group, "SIGKILL");
    } catch {
      // Gone between the test's end and this.
    }
  }
  hosts.clear();
  expect(left, "a stand-in agent host was still running when its test ended").toEqual([]);
});

/** A shell wait for a file (`-e` there, `-s` not empty), for at most a minute. */
const waitFile = (path: string, test: "-e" | "-s" = "-s"): string => `n=0; while [ ! ${test} ${q(path)} ] && [ $n -lt 600 ]; do sleep 0.1; n=$((n+1)); done`;

/** Run a stand-in agent host, its shell running `command`, optionally inside a terminal of its own. */
function hostRun(command: string, options: { terminal?: boolean } = {}): Promise<string> {
  return new Promise<string>((done, fail) => {
    const argv = [HOST, MCP, command];
    const host = options.terminal === true
      ? spawn("python3", ["-I", RUN_IN_PTY, process.execPath, ...argv], { env: process.env, stdio: ["ignore", "pipe", "pipe"], detached: true })
      : spawn(process.execPath, argv, { env: process.env, stdio: ["ignore", "pipe", "pipe"], detached: true });
    if (host.pid !== undefined) hosts.add(host.pid);
    host.on("exit", () => {
      if (host.pid !== undefined) hosts.delete(host.pid);
    });
    let text = "";
    let errors = "";
    host.stdout.on("data", (chunk) => (text += String(chunk)));
    host.stderr.on("data", (chunk) => (errors += String(chunk)));
    host.on("exit", (code) => (code === 0 ? done(text) : fail(new Error(`host exited ${code}: ${errors}${text}`))));
  });
}

describe.skipIf(!posix)("a shell an agent was given is the agent (PA-02)", () => {
  it("refuses the escalation from a terminal the agent opened, after setsid, and from a job that left it", async () => {
    const target = await heldTarget();
    const agent = await agentServer("test-agent");
    const dir = mkdtempSync(join(tmpdir(), "yam-attribution-"));
    made.push(dir);
    try {
      const shell = await agent.tool("surface_connect", { app: "bash", adapter: "process" });
      const terminal = (shell["result"] as { sessionId: string }).sessionId;
      const state = String(process.env["YAM_BROKER_STATE_DIR"]);
      writeFileSync(join(dir, "setsid.sh"), `${escalation(target.session, join(dir, "setsid.json"))}\n`);
      writeFileSync(join(dir, "left.sh"), `${escalation(target.session, join(dir, "left.json"))}\n`);
      const line =
        `export YAM_BROKER_STATE_DIR=${q(state)}; ` +
        `${escalation(target.session, join(dir, "plain.json"))}; ` +
        // A session of its own (setsid -w; macOS has no setsid command).
        `python3 -I ${q(DETACH)} /bin/sh ${q(join(dir, "setsid.sh"))}; ` +
        // A double fork: its parent gone, its session the agent's terminal's.
        `( /bin/sh ${q(join(dir, "left.sh"))} & )\n`;
      const typed = await agent.tool("surface_act", { session: terminal, action: "type", args: { value: line } });
      expect(typed["status"]).toBe("succeeded");

      refusedAs(await waitForJson(join(dir, "plain.json")), "test-agent");
      refusedAs(await waitForJson(join(dir, "setsid.json")), "test-agent");
      refusedAs(await waitForJson(join(dir, "left.json")), "test-agent");
      // What reached the target: the person still holds it.
      expect(await target.holder()).toBe("the person");
      await agent.tool("surface_close", { session: terminal });
    } finally {
      await agent.close();
      await target.close();
    }
  }, 90_000);

  it("refuses the escalation from the agent host's own shell tool, beside its server", async () => {
    const target = await heldTarget();
    try {
      const out = await hostRun(escalation(target.session, "/dev/stdout").replace(" > '/dev/stdout' 2>&1", ""));
      refusedAs(JSON.parse(out) as Record<string, unknown>, "host-agent");
      expect(await target.holder()).toBe("the person");
    } finally {
      await target.close();
    }
  }, 90_000);

  /*
   * An agent host in a person's terminal, as Claude Code runs. Its shell tool
   * double-forks: the escalation leaves the host's tree and stays in the
   * person's terminal session, in the foreground job, with a controlling
   * terminal. Before CA-F12 that was the person on macOS — the table counted
   * "has a terminal" as "is a terminal" — and it is the job the person's shell
   * made for the host that says whose it is (W1A-01).
   */
  it("refuses the escalation from a process that left the host's tree, in a host running in a terminal", async () => {
    const target = await heldTarget();
    const dir = mkdtempSync(join(tmpdir(), "yam-attribution-"));
    made.push(dir);
    try {
      const out = join(dir, "left-host.json");
      writeFileSync(join(dir, "left-host.sh"), `${escalation(target.session, out)}\n`);
      // The host stays while its job runs, as a host does while its tool call is out.
      await hostRun(`( /bin/sh ${q(join(dir, "left-host.sh"))} & ); ${waitFile(out)}`, { terminal: true });
      refusedAs(await waitForJson(out), "host-agent");
      expect(await target.holder()).toBe("the person");
    } finally {
      await target.close();
    }
  }, 90_000);

  /*
   * W1A-03: a terminal the host's shell tool opens with `yam surface connect`
   * is the agent's — the command line that opened it was attributed to the
   * agent, and what it launched was recorded under that command line's own
   * connection, which names no agent.
   */
  it("refuses the escalation from a terminal the host's own shell tool opened through the command line", async () => {
    const target = await heldTarget();
    const dir = mkdtempSync(join(tmpdir(), "yam-attribution-"));
    made.push(dir);
    try {
      const out = join(dir, "opened.json");
      const state = String(process.env["YAM_BROKER_STATE_DIR"]);
      writeFileSync(join(dir, "type.json"), JSON.stringify({ value: `export YAM_BROKER_STATE_DIR=${q(state)}; ${escalation(target.session, out)}\n` }));
      const yam = `${q(process.execPath)} ${q(CLI)} surface`;
      /*
       * The host's server allows bash with --allow-program, which waits for a
       * person to confirm its configuration (D10): the host's shell says which
       * configuration it is, and this test confirms it, as the person would,
       * before the shell goes on.
       */
      const status = join(dir, "status.json");
      const confirmed = join(dir, "confirmed");
      const script =
        `${q(process.execPath)} ${q(CLI)} access status --json > ${q(status)}; ` +
        `${waitFile(confirmed, "-e")}; ` +
        `${yam} connect --app bash --adapter process --json > ${q(join(dir, "connect.json"))}; ` +
        `S=$(${q(process.execPath)} -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).result.sessionId)' ${q(join(dir, "connect.json"))}); ` +
        `${yam} act --session "$S" --action type --input ${q(join(dir, "type.json"))} --json > /dev/null; ` +
        `${waitFile(out)}; ` +
        `${yam} close --session "$S" --json > /dev/null`;
      const running = hostRun(script);
      const configuration = ((await waitForJson(status)) as { you?: { configuration?: string } }).you?.configuration;
      if (configuration === undefined) throw new Error("the host's shell did not say its configuration");
      confirmConfiguration(state, configuration);
      writeFileSync(confirmed, "");
      await running;
      refusedAs(await waitForJson(out), "host-agent");
      expect(await target.holder()).toBe("the person");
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
