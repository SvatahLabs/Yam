/**
 * An MCP server killed while its agent holds a button (W4-77; computer-control
 * design §3.4, §12.1; CA-K11).
 *
 * The design said a button held across calls is let go "when the agent's
 * connection ends". A server killed with SIGKILL says no goodbye, and the
 * broker tied no socket to an agent: it heard of the kill only at its
 * thirty-second sweep, so the button stayed down for the ten-second idle bound
 * (cx11b: 10,035–10,100 ms on Xvfb). Killed six seconds after its last call it
 * was the same, from the last call: keep-alive had already closed every socket.
 * And a killed server whose host had not yet reaped it is a zombie, with the
 * same pid and start time, which the liveness check read as running.
 *
 * The owner's answer, (a), 2026-10-30: a socket's close prompts the §3.4
 * liveness check of the agent it served; the broker keeps an idle connection
 * open past the bound, so the holder's is open whenever a button is held; and
 * a zombie counts as gone.
 *
 * Here, on this machine's own process table: a real server, the child of a
 * parent that never reaps it, so it stays a zombie once killed. Its agent's
 * display session — whose closing is what lets a helper go of a held button
 * (§8) — must close within a second or two of the kill, not at the sweep.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentSurface } from "@svatah/yam-surface";
import { createAdapterFactory, generateToken, startBroker, stopProcessHelpers, writePolicy, type RunningBroker } from "../src/index.js";

const verifying = process.platform === "linux" || process.platform === "darwin";

/** When each display session closed, by the time since the epoch. */
const closedAt: number[] = [];

function displaySurface(): AgentSurface {
  let display = "primary";
  return {
    kind: "display",
    capabilities: () => ({}),
    open: async () => undefined,
    openDisplay: async (options: { id: string }) => {
      display = options.id;
    },
    displayName: () => display,
    close: async () => void closedAt.push(Date.now()),
    snapshot: async () => ({ ref: "s0", nodes: [], text: "", tokensEstimate: 0, hash: "h" }),
    act: async () => undefined,
    read: async () => undefined,
    check: async () => undefined,
    describe: async () => undefined,
    screenshot: async () => undefined,
  } as unknown as AgentSurface;
}

let broker: RunningBroker;
let token: string;
let state: string;

beforeAll(async () => {
  state = mkdtempSync(join(tmpdir(), "yam-held-close-"));
  writePolicy(state, [
    {
      id: "g_view",
      principal: "agent:*",
      permission: "screen.view",
      scope: ["*"],
      effect: "allow",
      lifetime: { kind: "always" },
      // Nobody watches here: a grant for this display with nobody watching (§5.3).
      attendance: { unattended: { display: ":99", until: "2099-01-01T00:00:00Z" } },
      origin: "policy",
      createdBy: "You (terminal)",
      createdAt: "2026-10-30T00:00:00Z",
    },
  ]);
  token = generateToken();
  broker = await startBroker({
    token,
    stateDir: state,
    registeredAdapters: ["display"],
    factory: createAdapterFactory(async () => displaySurface(), () => ["display"]),
  });
});

afterAll(async () => {
  await broker.close();
  stopProcessHelpers();
  rmSync(state, { recursive: true, force: true });
});

/**
 * The server: it introduces itself as an agent, opens a display session over
 * fetch's keep-alive pool, as the MCP server does, says so, and waits.
 */
const SERVER = `
const [url, token] = process.argv.slice(1);
const headers = { authorization: "Bearer " + token, "content-type": "application/json" };
const hello = await (await fetch(url + "/hello", { method: "POST", headers, body: JSON.stringify({ kind: "agent", transport: "stdio", client: { name: "w4-77" }, pid: process.pid }) })).json();
const opened = await (await fetch(url + "/op", { method: "POST", headers: { ...headers, "x-yam-connection": hello.connection }, body: JSON.stringify({ operation: "connect", args: { display: ":99" } }) })).json();
console.log(JSON.stringify({ opened }));
setInterval(() => undefined, 1000);
`;

/**
 * The server, under a parent that never reaps it: `sh` starts it in the
 * background and then becomes `sleep`, which never waits. Killed, the server
 * stays a zombie until the parent ends.
 */
async function startServer(): Promise<{ pid: number; parent: ChildProcess; opened: { status: string; sessionId?: string } }> {
  const parent = spawn("/bin/sh", ["-c", '"$0" --input-type=module -e "$1" "$2" "$3" & echo "pid $!"; exec sleep 60', process.execPath, SERVER, broker.url, token], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  let out = "";
  parent.stdout!.on("data", (chunk) => (out += String(chunk)));
  for (const until = Date.now() + 10_000; Date.now() < until && !out.includes('"opened"'); ) await new Promise((done) => setTimeout(done, 20));
  const pid = Number(/pid (\d+)/.exec(out)?.[1]);
  const line = out.split("\n").find((one) => one.includes('"opened"'));
  if (line === undefined) {
    if (pid > 0) process.kill(pid, "SIGKILL");
    parent.kill("SIGKILL");
    throw new Error(`The server did not open its session: ${out}`);
  }
  return { pid, parent, opened: (JSON.parse(line) as { opened: { status: string; sessionId?: string } }).opened };
}

/** What `ps` says the process's state is: `Z` for a zombie. */
const stateOf = (pid: number): string => spawnSync("ps", ["-o", "stat=", "-p", String(pid)], { encoding: "utf8" }).stdout.trim();

async function killedAndClosed(idleMs: number): Promise<{ closedAfterMs: number | undefined; state: string }> {
  const server = await startServer();
  try {
    expect(server.opened.status, JSON.stringify(server.opened)).toBe("succeeded");
    const before = closedAt.length;
    await new Promise((done) => setTimeout(done, idleMs));
    const killed = Date.now();
    process.kill(server.pid, "SIGKILL");
    for (const until = killed + 5_000; Date.now() < until && closedAt.length === before; ) await new Promise((done) => setTimeout(done, 10));
    return { closedAfterMs: closedAt.length > before ? closedAt[before]! - killed : undefined, state: stateOf(server.pid) };
  } finally {
    // The server too, should it not have been killed above: its parent's end does not end it.
    try {
      process.kill(server.pid, "SIGKILL");
    } catch {
      // Killed above, and reaped with its parent.
    }
    server.parent.kill("SIGKILL");
  }
}

describe.skipIf(!verifying)("an MCP server killed while its agent holds a button (W4-77; design §3.4, §12.1)", () => {
  it("is found gone as its connection closes, a zombie counted as gone: its display session closes within two seconds", async () => {
    const { closedAfterMs, state: after } = await killedAndClosed(200);
    expect(after, "the killed server is a zombie its parent has not reaped").toMatch(/Z/);
    expect(closedAfterMs, "its display session closed this long after the kill (undefined: not within 5 s)").toBeLessThan(2_000);
  }, 30_000);

  it("is found gone the same way when it was killed six seconds after its last call: its connection was kept open", async () => {
    const { closedAfterMs } = await killedAndClosed(6_000);
    expect(closedAfterMs, "its display session closed this long after the kill (undefined: not within 5 s)").toBeLessThan(2_000);
  }, 30_000);

  it("tells the client to keep an idle connection past the held button's bound and its margin", async () => {
    const response = await fetch(`${broker.url}/health`, { headers: { authorization: `Bearer ${token}` } });
    await response.text();
    const seconds = Number(/timeout=(\d+)/.exec(response.headers.get("keep-alive") ?? "")?.[1]);
    // The 10 s bound, the broker's 1 s margin, and the 2 s a fetch client takes off the hint.
    expect(seconds).toBeGreaterThanOrEqual(14);
  });
});
