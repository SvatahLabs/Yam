/**
 * Today's launch refusals, unchanged, through every path (PA-01, computer-
 * control design §18, CA-F04).
 *
 * The oracle is `packages/surface-control/test/fixtures/launch-refusals.json`:
 * every case the MCP server's launch rules answered, extracted from those rules
 * as they were at `e5cd7c2`. The rules now live in the broker, and the promise
 * is that each refusal is the same code and the same message, byte for byte:
 *
 * 1. **through MCP**, which still checks first with the same functions;
 * 2. **through the command line attributed to an agent** — run by a stand-in
 *    agent host beside an MCP server configured with the case's flags, the way
 *    a host's own shell tool runs it — which reached the broker with no rules
 *    at all before this task;
 * 3. **through a raw broker call** that introduces itself as an agent with the
 *    case's flags.
 *
 * Each with an isolated state directory (this package's vitest configuration
 * names one) and no person view — there is none before wave 1b — so `ask` is
 * `deny` and the message is today's (design §4). A case the oracle allowed must
 * not be refused by any path.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { connectToBroker } from "@svatah/yam";
import { CONNECTION_HEADER, callBroker, goodbyeBroker, helloBroker, type LaunchPolicy } from "@svatah/yam-surface-control";
import { buildMcpServer } from "../src/server.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..", "..");
const CLI = join(ROOT, "packages", "cli", "dist", "bin.js");
const MCP = join(ROOT, "packages", "mcp", "dist", "bin.js");
const HOST = join(HERE, "fixtures", "test-host.mjs");
const FIXTURE = JSON.parse(
  readFileSync(join(ROOT, "packages", "surface-control", "test", "fixtures", "launch-refusals.json"), "utf8"),
) as {
  extractedFrom: string;
  cases: Array<{
    name: string;
    policy: LaunchPolicy;
    operation: "connect" | "act";
    args: Record<string, unknown>;
    expect: { status: string; code: string; message: string } | null;
  }>;
  templates: Record<"heldTarget" | "closeHeld", { status: string; code: string; message: string }>;
};

const io = { out: () => undefined, err: () => undefined };
/*
 * Paths 2 and the coordination cases need the broker to attribute a host's
 * shell to its agent from the process table: Linux and macOS read theirs
 * (W1A-09). Windows' table has not run on Windows yet, so they stay off there.
 */
const posix = process.platform === "linux" || process.platform === "darwin";
const NO_SESSION = "s_000000000000";
const made: string[] = [];
afterAll(() => {
  /*
   * A browser the broker opened for one of these cases can still be writing
   * its profile here as the file ends (seen on Linux, W2-08: `ENOTEMPTY` on
   * `Default`); `rmSync` retries exactly that.
   */
  for (const dir of made) rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});
const scratch = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "yam-refusals-"));
  made.push(dir);
  return dir;
};

type Answer = { status?: string; error?: { code?: string; message?: string } };
const shapeOf = (answer: Answer) => ({ status: answer.status, code: answer.error?.code, message: answer.error?.message });

/** What the oracle says each path must answer. */
function expectAs(answer: Answer, expected: (typeof FIXTURE.cases)[number]["expect"], path: string, name: string): void {
  if (expected === null) {
    expect(answer.error?.code, `${path}: "${name}" was refused`).not.toBe("PERMISSION_REQUIRED");
    return;
  }
  expect(shapeOf(answer), `${path}: "${name}"`).toEqual(expected);
}

/** The arguments a case's operation takes, with a session that does not exist for an act. */
const argsOf = (one: (typeof FIXTURE.cases)[number]): Record<string, unknown> =>
  one.operation === "act" ? { session: NO_SESSION, ...one.args } : one.args;

describe("the launch-refusal fixture (design §18)", () => {
  it("was extracted from the rules at e5cd7c2, and refuses most of what it holds", () => {
    expect(FIXTURE.extractedFrom).toBe("e5cd7c2");
    expect(FIXTURE.cases.filter((one) => one.expect !== null).length).toBeGreaterThanOrEqual(15);
  });
});

describe("1. through MCP", () => {
  it("gives every case its e5cd7c2 answer", async () => {
    for (const one of FIXTURE.cases) {
      const built = await buildMcpServer({ ...one.policy, sessionId: `fixture-${one.name}`, io });
      const client = new Client({ name: "fixture-agent", version: "0" });
      const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
      await Promise.all([built.server.connect(serverSide), client.connect(clientSide)]);
      try {
        const tool = one.operation === "connect" ? "surface_connect" : "surface_act";
        const result = (await client.callTool({ name: tool, arguments: argsOf(one) })) as { content: Array<{ text?: string }> };
        const answer = JSON.parse(result.content[0]?.text ?? "{}") as Answer & Record<string, unknown>;
        expectAs(answer, one.expect, "MCP", one.name);
        const opened = (answer as { result?: { sessionId?: string } }).result?.sessionId;
        if (opened !== undefined) await client.callTool({ name: "surface_close", arguments: { session: opened } });
      } finally {
        await client.close();
        await built.close();
      }
    }
  }, 300_000);
});

describe("3. through a raw broker call with an agent's identity", () => {
  it("gives every case its e5cd7c2 answer", async () => {
    const broker = await connectToBroker(io);
    for (const one of FIXTURE.cases) {
      const address = {
        ...broker,
        instance: `raw-${one.name}`,
        // This test process is the agent and its own host: nothing else it started is the agent's (design §3.4).
        hello: { kind: "agent" as const, transport: "stdio" as const, embedded: true, client: { name: "raw-agent" }, launch: one.policy },
      };
      const answer = (await callBroker(address, one.operation, argsOf(one))) as Answer & { result?: { sessionId?: string } };
      expectAs(answer, one.expect, "raw /op", one.name);
      if (answer.result?.sessionId !== undefined) await callBroker(address, "close", { session: answer.result.sessionId });
      // Leaving, as a server does when its client goes: its host stops lending its name.
      await goodbyeBroker(address);
    }
  }, 300_000);
});

/** The command line, as a host's own shell tool runs it, for every case of one policy. */
function hostRun(policy: LaunchPolicy, script: string): Promise<void> {
  const flags = [
    ...(policy.allowPrograms ?? []).flatMap((one) => ["--allow-program", one]),
    ...(policy.allowApps ?? []).flatMap((one) => ["--allow-app", one]),
    ...(policy.allowFileUrls === true ? ["--allow-file-urls"] : []),
    ...(policy.allowUpload === true ? ["--allow-upload"] : []),
  ];
  return new Promise((done, fail) => {
    const host = spawn(process.execPath, [HOST, MCP, script, ...flags], { env: process.env, stdio: ["ignore", "pipe", "pipe"] });
    let errors = "";
    host.stderr.on("data", (chunk) => (errors += String(chunk)));
    host.on("exit", (code) => (code === 0 ? done() : fail(new Error(`host exited ${code}: ${errors}`))));
  });
}

const q = (text: string): string => `'${text.replace(/'/g, `'\\''`)}'`;

/** One `yam surface …` line for a case, its answer written to `out`. */
function cliLine(one: (typeof FIXTURE.cases)[number], dir: string, out: string): string {
  const yam = `${q(process.execPath)} ${q(CLI)} surface`;
  if (one.operation === "act") {
    const input = join(dir, `${out}.input.json`);
    writeFileSync(input, JSON.stringify((one.args as { args?: unknown }).args ?? {}));
    const action = String((one.args as { action: string }).action);
    return `${yam} act --session ${NO_SESSION} --action ${action} --input ${q(input)} --json > ${q(join(dir, out))} 2>/dev/null`;
  }
  const args = one.args as { url?: string; attach?: string; app?: string; adapter?: string; launch?: unknown };
  const parts = [
    ...(args.url === undefined ? [] : ["--url", q(args.url)]),
    ...(args.attach === undefined ? [] : ["--attach", q(args.attach)]),
    ...(args.app === undefined ? [] : ["--app", q(args.app)]),
    ...(args.adapter === undefined ? [] : ["--adapter", q(args.adapter)]),
    ...(args.launch === undefined ? [] : ["--launch", q(JSON.stringify(args.launch))]),
  ];
  return `${yam} connect ${parts.join(" ")} --json > ${q(join(dir, out))} 2>/dev/null`;
}

describe.skipIf(!posix)("2. through the command line attributed to an agent", () => {
  it("gives every case its e5cd7c2 answer, from beside a server configured with the case's flags", async () => {
    const byPolicy = new Map<string, Array<(typeof FIXTURE.cases)[number]>>();
    for (const one of FIXTURE.cases) {
      const key = JSON.stringify(one.policy);
      byPolicy.set(key, [...(byPolicy.get(key) ?? []), one]);
    }
    const dir = scratch();
    let n = 0;
    const outputs = new Map<string, string>();
    for (const [key, cases] of byPolicy) {
      const lines = cases.map((one) => {
        n += 1;
        const out = `case-${n}.json`;
        outputs.set(one.name, out);
        return cliLine(one, dir, out);
      });
      await hostRun(JSON.parse(key) as LaunchPolicy, lines.join("; "));
    }
    for (const one of FIXTURE.cases) {
      const file = join(dir, outputs.get(one.name)!);
      expect(existsSync(file), `no answer for "${one.name}" in ${readdirSync(dir).join(", ")}`).toBe(true);
      const answer = JSON.parse(readFileSync(file, "utf8")) as Answer & { result?: { sessionId?: string } };
      expectAs(answer, one.expect, "attributed CLI", one.name);
      if (answer.result?.sessionId !== undefined) {
        const broker = await connectToBroker(io);
        await callBroker(broker, "close", { session: answer.result.sessionId });
      }
    }
  }, 600_000);
});

describe.skipIf(!posix)("the two coordination refusals, through every path", () => {
  let broker: Awaited<ReturnType<typeof connectToBroker>>;
  let session: string;
  beforeAll(async () => {
    broker = await connectToBroker(io);
    const opened = (await callBroker(broker, "connect", { app: "bash", adapter: "process" })) as { result: { sessionId: string } };
    session = opened.result.sessionId;
    await callBroker(broker, "control", { session, action: "take", holder: "the person" });
  }, 60_000);
  afterAll(async () => {
    await callBroker(broker, "control", { session, action: "release", holder: "the person" });
    await callBroker(broker, "close", { session });
  });

  const closeHeld = { ...FIXTURE.templates.closeHeld, message: FIXTURE.templates.closeHeld.message.replace("${holder}", "the person") };

  it("an agent may not close a session somebody else holds: MCP, raw, and the attributed command line", async () => {
    const built = await buildMcpServer({ sessionId: "fixture-close", io });
    const client = new Client({ name: "fixture-agent", version: "0" });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await Promise.all([built.server.connect(serverSide), client.connect(clientSide)]);
    try {
      const result = (await client.callTool({ name: "surface_close", arguments: { session } })) as { content: Array<{ text?: string }> };
      expect(shapeOf(JSON.parse(result.content[0]?.text ?? "{}") as Answer)).toEqual(closeHeld);
    } finally {
      await client.close();
      await built.close();
    }

    const raw = { ...broker, instance: "raw-close", hello: { kind: "agent" as const, transport: "stdio" as const, embedded: true, client: { name: "raw-agent" } } };
    expect(shapeOf((await callBroker(raw, "close", { session })) as Answer)).toEqual(closeHeld);
    await goodbyeBroker(raw);

    const dir = scratch();
    await hostRun({}, `${q(process.execPath)} ${q(CLI)} surface close --session ${session} --json > ${q(join(dir, "close.json"))} 2>/dev/null`);
    expect(shapeOf(JSON.parse(readFileSync(join(dir, "close.json"), "utf8")) as Answer)).toEqual(closeHeld);
  }, 120_000);
});

/** A Chromium this machine can start, for a real debugging endpoint to hold. */
function chromium(): string | undefined {
  const roots = [
    process.env["PLAYWRIGHT_BROWSERS_PATH"],
    join(process.env["HOME"] ?? "", ".cache", "ms-playwright"),
    join(process.env["HOME"] ?? "", "Library", "Caches", "ms-playwright"),
    "/opt/pw-browsers",
  ];
  for (const root of roots) {
    if (root === undefined || !existsSync(root)) continue;
    for (const entry of readdirSync(root)) {
      for (const candidate of [
        join(root, entry, "chrome-linux", "headless_shell"),
        join(root, entry, "chrome-headless-shell-linux64", "chrome-headless-shell"),
        join(root, entry, "chrome-linux", "chrome"),
        join(root, entry, "chrome-headless-shell-mac-arm64", "chrome-headless-shell"),
        join(root, entry, "chrome-headless-shell-mac-x64", "chrome-headless-shell"),
      ]) {
        if (existsSync(candidate)) return candidate;
      }
    }
  }
  return undefined;
}

describe.skipIf(!posix || chromium() === undefined)("a second session on a target somebody holds, through every path", () => {
  it("is refused CONTROL_BUSY with e5cd7c2's sentence: MCP, raw, and the attributed command line", async () => {
    const profile = scratch();
    const browser = spawn(chromium()!, ["--headless", "--no-sandbox", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"], {
      stdio: ["ignore", "ignore", "pipe"],
    });
    try {
      const endpoint = await new Promise<string>((done, fail) => {
        let seen = "";
        const timer = setTimeout(() => fail(new Error(`no DevTools endpoint: ${seen}`)), 30_000);
        browser.stderr.on("data", (chunk) => {
          seen += String(chunk);
          const found = /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//.exec(seen);
          if (found !== null) {
            clearTimeout(timer);
            done(`http://127.0.0.1:${found[1]}`);
          }
        });
      });
      const broker = await connectToBroker(io);
      const opened = (await callBroker(broker, "connect", { attach: endpoint })) as { status: string; result?: { sessionId: string } };
      expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
      const session = opened.result!.sessionId;
      await callBroker(broker, "control", { session, action: "take", holder: "the person" });
      const held = { ...FIXTURE.templates.heldTarget, message: FIXTURE.templates.heldTarget.message.replace("${holder}", "the person") };
      try {
        const built = await buildMcpServer({ sessionId: "fixture-held", io });
        const client = new Client({ name: "fixture-agent", version: "0" });
        const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
        await Promise.all([built.server.connect(serverSide), client.connect(clientSide)]);
        try {
          const result = (await client.callTool({ name: "surface_connect", arguments: { attach: endpoint } })) as { content: Array<{ text?: string }> };
          expect(shapeOf(JSON.parse(result.content[0]?.text ?? "{}") as Answer)).toEqual(held);
        } finally {
          await client.close();
          await built.close();
        }

        const raw = { ...broker, instance: "raw-held", hello: { kind: "agent" as const, transport: "stdio" as const, embedded: true, client: { name: "raw-agent" } } };
        expect(shapeOf((await callBroker(raw, "connect", { attach: endpoint })) as Answer)).toEqual(held);
        await goodbyeBroker(raw);

        const dir = scratch();
        await hostRun({}, `${q(process.execPath)} ${q(CLI)} surface connect --attach ${q(endpoint)} --json > ${q(join(dir, "held.json"))} 2>/dev/null`);
        expect(shapeOf(JSON.parse(readFileSync(join(dir, "held.json"), "utf8")) as Answer)).toEqual(held);
      } finally {
        await callBroker(broker, "control", { session, action: "release", holder: "the person" });
        await callBroker(broker, "close", { session });
      }
    } finally {
      browser.kill("SIGKILL");
    }
  }, 120_000);
});

describe("a raw call that skips the introduction is refused, not decided (design §3.2)", () => {
  it("has no anonymous path round the decision point", async () => {
    const broker = await connectToBroker(io);
    const hello = await helloBroker(broker);
    const response = await fetch(`${broker.url}/op`, {
      method: "POST",
      headers: { authorization: `Bearer ${broker.token}`, "content-type": "application/json" },
      body: JSON.stringify({ operation: "connect", args: { url: "file:///etc/passwd" } }),
    });
    expect(response.status).toBe(428);
    expect(hello.connection.length).toBeGreaterThan(10);
    void CONNECTION_HEADER;
  });
});
