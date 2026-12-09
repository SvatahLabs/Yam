/**
 * One access policy for MCP agents and command-line programs (Yam 0.2.13;
 * docs/spec/computer-control/release-0.2.13.md §8.1).
 *
 * The owner's audit of 2026-12-07: Codex drove System Settings through 41
 * `yam` commands, each "An unnamed program · command line · pid N", each
 * allowed by the catalogue's default, and Access showed none of it. The
 * owner, 2026-12-08: "ask user for System Settings/Passwords or anything which
 * should user approved. Rest could be resolved by the harness/approval
 * system. Deny should be rare and only for absolutely dangerous command -
 * configurable by the user in Yam", and for the set, "Narrow: settings +
 * passwords".
 *
 * Each case runs against the broker over HTTP as the CLI reaches it, with a
 * process table giving the chain `node (yam) → zsh → codex → Codex.app`.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentSurface } from "@svatah/yam-surface";
import { accessBroker, callBroker, createAdapterFactory, generateToken, helloBroker, openAccessEvents, startBroker, type BrokerAddress, type ProcessFacts, type ProcessTable, type RunningBroker } from "../src/index.js";

function fakeSurface(kind: string): AgentSurface {
  return {
    kind,
    capabilities: () => ({}),
    open: async () => undefined,
    close: async () => undefined,
    request: async () => ({ status: 200, statusText: "OK", headers: {}, body: "", durationMs: 1 }),
    snapshot: async () => ({ ref: "s0", nodes: [], text: "", tokensEstimate: 0, hash: "h" }),
    act: async () => undefined,
    read: async () => undefined,
    check: async () => undefined,
    describe: async () => undefined,
    screenshot: async () => undefined,
  } as unknown as AgentSurface;
}

const proc = (pid: number, parent: number, extra: Partial<ProcessFacts> = {}): ProcessFacts => ({
  pid,
  parent,
  start: `t${pid}`,
  executable: "/usr/bin/node",
  command: ["node"],
  session: 500,
  group: pid,
  terminal: 0,
  foreground: pid,
  stdinTerminal: false,
  stdoutTerminal: false,
  ...extra,
});
const CODEX_APP = "/Applications/Codex.app/Contents/MacOS/Codex";
const CODEX = "/Applications/Codex.app/Contents/Resources/codex";
const TREE = [
  proc(1, 0, { session: 1, executable: "/sbin/launchd" }),
  // The person's own terminal.
  proc(30, 1, { session: 30, terminal: 34816, stdinTerminal: true, stdoutTerminal: true, executable: "/bin/zsh" }),
  // Codex's app, its agent and its shell, and two `yam` commands of one run.
  proc(500, 1, { executable: CODEX_APP }),
  proc(510, 500, { executable: CODEX, command: [CODEX, "app-server"] }),
  proc(520, 510, { executable: "/bin/zsh", command: ["/bin/zsh", "-c", "yam"] }),
  proc(530, 520, { command: ["node", "/usr/local/bin/yam"] }),
  proc(531, 520, { command: ["node", "/usr/local/bin/yam"] }),
  // Another run of Codex: its own process, so its own run.
  proc(610, 1, { executable: CODEX, command: [CODEX] }),
  proc(620, 610, { executable: "/bin/zsh" }),
  proc(630, 620, { command: ["node", "/usr/local/bin/yam"] }),
  // An MCP agent.
  proc(700, 1, { executable: "/usr/local/bin/claude" }),
  proc(710, 700, { command: ["node", "/usr/local/lib/yam-mcp/index.js"] }),
];
const byPid = new Map(TREE.map((one) => [one.pid, one]));

/**
 * The desktop adapter this host's broker accepts: the fake surface stands in
 * for it, but the broker refuses an adapter another platform owns (`ax` is
 * macOS's), and the policy judges the application by the name it is asked for
 * on every platform.
 */
const DESKTOP = process.platform === "darwin" ? "ax" : process.platform === "win32" ? "uia" : "atspi";
const table: ProcessTable = { verifies: true, read: async (pid) => byPid.get(pid), ownsConnection: async (pid) => byPid.has(pid) };

let broker: RunningBroker;
let token: string;
let state: string;
beforeEach(async () => {
  token = generateToken();
  state = mkdtempSync(join(tmpdir(), "yam-cli-policy-"));
  broker = await startBroker({
    token,
    stateDir: state,
    processTable: table,
    registeredAdapters: ["http", DESKTOP, "playwright"],
    factory: createAdapterFactory(async (adapter) => fakeSurface(adapter === "http" ? "http" : adapter === DESKTOP ? "app" : "web"), () => ["http", DESKTOP, "playwright"]),
  });
});
afterEach(async () => {
  await broker.close();
  rmSync(state, { recursive: true, force: true });
});

let n = 0;
const person = (): BrokerAddress => ({ url: broker.url, token, instance: `person-${(n += 1)}`, hello: { kind: "person", channel: "terminal", transport: "cli", pid: 30 } });
/** A `yam` command as Codex runs it: no kind, as the CLI's own hello sends none. */
const codex = (pid = 530, askWaitMs?: number): BrokerAddress => ({
  url: broker.url,
  token,
  instance: `cli-${(n += 1)}`,
  hello: { transport: "cli", pid, ...(askWaitMs === undefined ? {} : { askWaitMs }) } as BrokerAddress["hello"],
});

type Answer = { status: string; error?: { code: string; message: string; next?: { kind: string } }; result?: { sessionId?: string } };
const op = async (as: BrokerAddress, operation: Parameters<typeof callBroker>[1], args: Record<string, unknown>): Promise<Answer> => (await callBroker(as, operation, args)) as Answer;
type Row = { kind: string; who?: string; detail?: Record<string, unknown> };
const recent = async (event: string): Promise<Row[]> => {
  const status = (await accessBroker(person(), "GET", "/access")).body as { recent?: Row[] };
  return (status.recent ?? []).filter((one) => one.kind === "access" && one.detail?.["event"] === event);
};
const pending = async (): Promise<Array<{ id: string; agent?: string; label?: string; asks?: Array<{ permission: string; scope: string[] }> }>> => {
  const listed = (await accessBroker(person(), "GET", "/access/requests")).body as { requests?: Array<{ id: string; status?: string }> };
  return (listed.requests ?? []).filter((one) => one.status === undefined || one.status === "pending") as never;
};
const firstRequest = async (): Promise<{ id: string } & Record<string, unknown>> => {
  for (let tries = 0; tries < 300; tries += 1) {
    const [one] = await pending();
    if (one !== undefined) return one as never;
    await new Promise((done) => setTimeout(done, 10));
  }
  throw new Error("no request was made");
};
const watching = async (body: (stop: () => void) => Promise<void>): Promise<void> => {
  const controller = new AbortController();
  const view = await openAccessEvents(person(), controller.signal);
  expect(view.status).toBe(200);
  try {
    await body(() => controller.abort());
  } finally {
    controller.abort();
  }
};

describe("a command-line program is named by the program it runs under (§4.1)", () => {
  it("is Codex (command line), one id for two commands of one run, and another for another run", async () => {
    const one = (await helloBroker(codex(530))).principal as { id: string; label: string; kind: string };
    const two = (await helloBroker(codex(531))).principal as { id: string; label: string };
    const other = (await helloBroker(codex(630))).principal as { id: string; label: string };
    expect(one.kind).toBe("unattributed");
    expect(one.label).toBe("Codex (command line)");
    expect(two.id).toBe(one.id);
    expect(other.label).toBe("Codex (command line)");
    expect(other.id).not.toBe(one.id);
    // Access lists each run.
    const status = (await accessBroker(person(), "GET", "/access")).body as { programs?: Array<{ id: string; label: string; executable: string; live: boolean }> };
    expect(status.programs?.map((row) => row.id).sort()).toEqual([one.id, other.id].sort());
    expect(status.programs?.every((row) => row.executable === CODEX && row.live)).toBe(true);
  });
});

describe("System Settings and password managers are asked about, from the command line (§3.1)", () => {
  it("asks for System Settings in Yam, named as Codex (command line), and connects once the person allows it once", async () => {
    await watching(async () => {
      const waiting = op(codex(), "connect", { adapter: DESKTOP, app: "System Settings" });
      const request = await firstRequest();
      const run = ((await helloBroker(codex(531))).principal as { id: string }).id;
      expect(request["principal"]).toBe(run);
      expect(JSON.stringify(request)).toMatch(/System Settings/);
      // Access names it by the run's label, which the person's status gives with the run.
      const status = (await accessBroker(person(), "GET", "/access")).body as { programs?: Array<{ id: string; label: string }> };
      expect(status.programs?.find((one) => one.id === run)?.label).toBe("Codex (command line)");
      expect((await accessBroker(person(), "POST", `/access/requests/${request.id}/approve`, { until: "once" })).status).toBe(200);
      const answer = await waiting;
      expect(answer.status, JSON.stringify(answer)).toBe("succeeded");
    });
  });

  it("refuses it, do-not-retry, when the person denies it", async () => {
    await watching(async () => {
      const waiting = op(codex(), "connect", { adapter: DESKTOP, app: "System Settings" });
      const request = await firstRequest();
      expect((await accessBroker(person(), "POST", `/access/requests/${request.id}/deny`, {})).status).toBe(200);
      const answer = await waiting;
      expect(answer.status).not.toBe("succeeded");
      expect(answer.error?.next?.kind).toBe("do-not-retry");
    });
  });

  it("refuses it, do-not-retry, when nobody answers in the wait, and leaves the request waiting in Yam", async () => {
    await watching(async () => {
      const answer = await op(codex(530, 200), "connect", { adapter: DESKTOP, app: "System Settings" });
      expect(answer.status).not.toBe("succeeded");
      expect(answer.error?.next?.kind).toBe("do-not-retry");
      expect(answer.error?.message).toMatch(/nobody answered in Yam/);
      expect(answer.error?.message).toMatch(/Do not retry on your own/);
      expect(await pending()).toHaveLength(1);
    });
  });

  it("refuses it at once when nobody is watching, and says to tell the person", async () => {
    const started = Date.now();
    const answer = await op(codex(), "connect", { adapter: DESKTOP, app: "System Settings" });
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(answer.status).not.toBe("succeeded");
    expect(answer.error?.next?.kind).toBe("tell-person");
  });

  for (const app of ["1Password", "Keychain Access"]) {
    it(`asks for ${app} as for System Settings`, async () => {
      const answer = await op(codex(530, 100), "connect", { adapter: DESKTOP, app });
      expect(answer.status, `${app}: ${JSON.stringify(answer)}`).not.toBe("succeeded");
      expect(["tell-person", "do-not-retry"]).toContain(answer.error?.next?.kind);
    });
  }
});

describe("everything else is allowed for a command-line program, recorded and shown (§2, §5.1)", () => {
  for (const app of ["TextEdit", "Terminal", "Finder", "Visual Studio Code", "Safari"]) {
    it(`connects to ${app} unasked`, async () => {
      const answer = await op(codex(), "connect", { adapter: DESKTOP, app });
      expect(answer.status, `${app}: ${JSON.stringify(answer)}`).toBe("succeeded");
      expect(await pending()).toEqual([]);
    });
  }

  it("shows Codex (command line) used TextEdit once for two connects of one run, and again for another run", async () => {
    expect((await op(codex(530), "connect", { adapter: DESKTOP, app: "TextEdit" })).status).toBe("succeeded");
    expect((await op(codex(531), "connect", { adapter: DESKTOP, app: "TextEdit" })).status).toBe("succeeded");
    const once = await recent("access.app-used");
    expect(once).toHaveLength(1);
    expect(once[0]!.detail).toEqual(expect.objectContaining({ name: "TextEdit", via: "command-line" }));
    expect(once[0]!.who ?? JSON.stringify(once[0])).toMatch(/Codex \(command line\)/);
    expect((await op(codex(630), "connect", { adapter: DESKTOP, app: "TextEdit" })).status).toBe("succeeded");
    expect(await recent("access.app-used")).toHaveLength(2);
  });

  it("shows a web host a command-line program reached, once a run", async () => {
    expect((await op(codex(530), "connect", { adapter: "http", url: "https://www.amazon.in/s?k=x" })).status).toBe("succeeded");
    expect((await op(codex(531), "connect", { adapter: "http", url: "https://www.amazon.in/other" })).status).toBe("succeeded");
    const rows = await recent("access.web-reached");
    expect(rows).toHaveLength(1);
    expect(rows[0]!.detail).toEqual(expect.objectContaining({ via: "command-line" }));
    expect(String(rows[0]!.detail?.["host"])).toMatch(/amazon\.in$/);
  });
});

describe("the never-allowed list (§6)", () => {
  it("refuses cloud metadata addresses by default, do-not-retry, and allows them once the person switches the default off", async () => {
    const refused = await op(codex(), "connect", { adapter: "http", url: "http://169.254.169.254/latest/meta-data/" });
    expect(refused.status).not.toBe("succeeded");
    expect(refused.error?.next?.kind).toBe("do-not-retry");
    expect(refused.error?.message).toMatch(/never-allowed|metadata/i);
    expect((await accessBroker(person(), "POST", "/access/controls/never", { default: "metadata", off: true })).status).toBe(200);
    const allowed = await op(codex(), "connect", { adapter: "http", url: "http://169.254.169.254/latest/meta-data/" });
    expect(allowed.status, JSON.stringify(allowed)).toBe("succeeded");
    expect(JSON.parse(readFileSync(join(state, "access", "policy.json"), "utf8")).settings?.denyDefaults?.metadata).toBe(false);
  });

  it("refuses an application the person never allows, for a command-line program and an MCP agent alike, until they take it off", async () => {
    const added = (await accessBroker(person(), "POST", "/access/controls/never", { app: "Calculator" })).body as { ok: boolean; id: string };
    expect(added.ok).toBe(true);
    const cli = await op(codex(), "connect", { adapter: DESKTOP, app: "Calculator" });
    expect(cli.status).not.toBe("succeeded");
    const agent: BrokerAddress = { url: broker.url, token, instance: `agent-${(n += 1)}`, hello: { kind: "agent", transport: "stdio", client: { name: "claude-code" }, pid: 710 } };
    const mcp = await op(agent, "connect", { adapter: DESKTOP, app: "Calculator" });
    expect(mcp.status).not.toBe("succeeded");
    const controls = (await accessBroker(person(), "GET", "/access/controls")).body as { never?: { mine?: Array<{ id: string; what: string }> } };
    expect(controls.never?.mine).toEqual([expect.objectContaining({ id: added.id, what: "Calculator" })]);
    expect((await accessBroker(person(), "POST", "/access/controls/never", { remove: added.id })).status).toBe(200);
    expect((await op(codex(), "connect", { adapter: DESKTOP, app: "Calculator" })).status).toBe("succeeded");
  });

  it("is the person's alone to change", async () => {
    const tried = await accessBroker(codex(), "POST", "/access/controls/never", { default: "metadata", off: true });
    expect(tried.status).toBe(403);
  });
});

describe("a command-line program's run can be stopped and denied (§5.2)", () => {
  it("refuses a stopped run's next command, and leaves another run alone", async () => {
    const id = ((await helloBroker(codex(530))).principal as { id: string }).id;
    expect((await accessBroker(person(), "POST", "/access/stop", { agent: id })).status).toBe(200);
    expect((await op(codex(531), "connect", { adapter: DESKTOP, app: "TextEdit" })).error?.code).toBe("ACCESS_STOPPED");
    expect((await op(codex(630), "connect", { adapter: DESKTOP, app: "TextEdit" })).status).toBe("succeeded");
  });

  it("refuses every command of a program the person set to Deny", async () => {
    // A Codex that exists on disk, as `yam access known deny --program` checks its path.
    const dir = mkdtempSync(join(tmpdir(), "yam-cli-policy-codex-"));
    const path = join(realpathSync(dir), "codex");
    writeFileSync(path, "#!/bin/sh\n", { mode: 0o755 });
    try {
      byPid.set(810, proc(810, 1, { executable: path, command: [path] }));
      byPid.set(820, proc(820, 810, { command: ["node", "/usr/local/bin/yam"] }));
      expect((await op(codex(820), "connect", { adapter: DESKTOP, app: "TextEdit" })).status).toBe("succeeded");
      const set = await accessBroker(person(), "POST", "/access/controls/known", { effect: "deny", program: path });
      expect(set.status, JSON.stringify(set.body)).toBe(200);
      const answer = await op(codex(820), "connect", { adapter: DESKTOP, app: "TextEdit" });
      expect(answer.status, JSON.stringify(answer)).not.toBe("succeeded");
      // Another program is not touched.
      expect((await op(codex(630), "connect", { adapter: DESKTOP, app: "TextEdit" })).status).toBe("succeeded");
    } finally {
      byPid.delete(810);
      byPid.delete(820);
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
