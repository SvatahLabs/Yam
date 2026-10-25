/**
 * Access, live, through the service (PA-11, computer-control design §14.1,
 * §16.4; CA-F09).
 *
 * The app's Access screen is a subscriber of the service's event stream: the
 * service subscribes to the broker's own stream as the person who started it
 * and passes on what happens. This starts the pieces as the app does — a
 * service whose parent is the app, handed its per-launch secret on a pipe — and
 * an agent, in this process, asks for something. The request arrives on the
 * app's stream because the broker pushed it, not because anything asked.
 *
 * The app here is a copy of `node` arranged into a "Yam Test" bundle with an
 * `app.asar` beside it, which is what the broker checks (W1A-02) and the
 * escape the threat model names (design §17, T1): this test is that escape,
 * used on purpose, so the service is the person's on the app channel exactly
 * as the real app's would be.
 *
 * And the other side: a client with only the service's token — which any
 * program of this user can read — sees none of it; and an agent is refused the
 * broker's stream itself.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, constants, copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { connectToBroker } from "@svatah/yam";
import { discoverBroker, openAccessEvents } from "@svatah/yam-surface-control";
import { buildMcpServer } from "../src/server.js";
import { endWithThisProcess } from "./fixtures/ends-with.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const CLI = join(HERE, "..", "..", "cli", "dist", "bin.js");
const io = { out: () => undefined, err: () => undefined };
const posix = process.platform === "linux" || process.platform === "darwin";
const SECRET = randomBytes(32).toString("hex");
const REASON = "To read the build log for the failing test";

let root: string;
let state: string;
let before: string | undefined;
let app: ChildProcess | undefined;
let service: { url: string; token: string };

/** A copy of node where the app's executable would be, with the file a real build has beside it. */
function fakeApp(dir: string): string {
  const executable =
    process.platform === "darwin" ? join(dir, "Yam Test.app", "Contents", "MacOS", "Yam Test") : join(dir, "yam-test", "yam-test");
  const asar =
    process.platform === "darwin" ? join(dir, "Yam Test.app", "Contents", "Resources", "app.asar") : join(dir, "yam-test", "resources", "app.asar");
  mkdirSync(dirname(executable), { recursive: true });
  mkdirSync(dirname(asar), { recursive: true });
  // A clone where the file system can make one; a copy where it cannot.
  copyFileSync(process.execPath, executable, constants.COPYFILE_FICLONE);
  chmodSync(executable, 0o755);
  writeFileSync(asar, "");
  return executable;
}

/** What the app's main process does (`apps/desktop/src/main/service.ts`): start `yam serve`, and hand it the secret on descriptor 3. */
const LAUNCH = `
import { spawn } from "node:child_process";
const [node, cli, project, secret] = process.argv.slice(2);
const child = spawn(node, [cli, "serve", project, "--port", "0"], {
  stdio: ["ignore", "pipe", "inherit", "pipe"],
  env: { ...process.env, YAM_APP_SECRET_FD: "3" },
});
child.stdio[3].on("error", () => undefined);
child.stdio[3].end(secret);
child.stdout.pipe(process.stdout);
process.on("SIGTERM", () => child.kill("SIGTERM"));
child.on("exit", (code) => process.exit(code ?? 1));
`;

beforeAll(async () => {
  if (!posix) return;
  before = process.env["YAM_BROKER_STATE_DIR"];
  root = mkdtempSync(join(tmpdir(), "yam-access-service-"));
  state = join(root, "state");
  process.env["YAM_BROKER_STATE_DIR"] = state;
  // Ended with this file's process, or with the run, however either ends: killed part-way, the file left it running, re-parented to 1 (W4-80).
  endWithThisProcess({ stateDir: state });
  // A registry of this file's own (PA-21): the service finds this broker by its state, and no other suite's stop reaches it.
  await connectToBroker(io, { registry: join(root, "registry") });

  const project = join(root, "project");
  mkdirSync(project, { recursive: true });
  writeFileSync(
    join(project, "yam.config.yaml"),
    `schemaVersion: "1.0.0"\nproject: "access"\nadapter: playwright\napp: { baseUrl: "http://127.0.0.1:9" }\n` +
      `bindings: { dir: bindings, testIdAttributes: ["data-testid"] }\n`,
  );
  const launch = join(root, "launch.mjs");
  writeFileSync(launch, LAUNCH);
  app = spawn(fakeApp(join(root, "app")), [launch, process.execPath, CLI, project, SECRET], {
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, CI: "true" },
  });
  let out = "";
  service = await new Promise((done, fail) => {
    const timer = setTimeout(() => fail(new Error(`yam serve never said where it was:\n${out}`)), 60_000);
    app!.stdout!.on("data", (chunk) => {
      out += String(chunk);
      const match = /url=(\S+) token=(\S+)/.exec(out);
      if (match !== null) {
        clearTimeout(timer);
        done({ url: match[1]!, token: match[2]! });
      }
    });
  });
}, 120_000);

afterAll(async () => {
  if (!posix) return;
  if (app !== undefined && app.exitCode === null) {
    const gone = new Promise((done) => app!.on("exit", done));
    app.kill("SIGTERM");
    await gone;
  }
  const broker = discoverBroker(state);
  if (broker !== undefined) {
    try {
      process.kill(broker.pid, "SIGTERM");
    } catch {
      // Gone already.
    }
  }
  if (before === undefined) delete process.env["YAM_BROKER_STATE_DIR"];
  else process.env["YAM_BROKER_STATE_DIR"] = before;
  rmSync(root, { recursive: true, force: true });
});

/** The service's event stream, as a client reads it: everything it has been sent so far. */
async function subscribe(headers: Record<string, string>): Promise<{ text: () => string; close: () => void }> {
  const abort = new AbortController();
  const response = await fetch(`${service.url}/events/sse`, {
    headers: { authorization: `Bearer ${service.token}`, accept: "text/event-stream", ...headers },
    signal: abort.signal,
  });
  expect(response.status).toBe(200);
  let text = "";
  void (async () => {
    const decoder = new TextDecoder();
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) text += decoder.decode(chunk, { stream: true });
  })().catch(() => undefined);
  return { text: () => text, close: () => abort.abort() };
}

async function until(what: string, condition: () => boolean | Promise<boolean>, ms = 15_000): Promise<void> {
  const by = Date.now() + ms;
  while (!(await condition())) {
    if (Date.now() > by) throw new Error(`never: ${what}`);
    await new Promise((done) => setTimeout(done, 25));
  }
}

describe.skipIf(!posix)("access, live, through the service (PA-11)", () => {
  it("pushes an agent's request to the app's subscriber, and to no one else", async () => {
    const theApp = await subscribe({ "x-yam-app": SECRET });
    const anyone = await subscribe({});
    const built = await buildMcpServer({ sessionId: "access-service", transport: "http", io, brokerRegistry: join(root, "registry") });
    const client = new Client({ name: "asker", version: "0" });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await Promise.all([built.server.connect(serverSide), client.connect(clientSide)]);
    const tool = async (name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> => {
      const result = (await client.callTool({ name, arguments: args })) as { content: Array<{ type: string; text?: string }> };
      return JSON.parse(result.content.find((one) => one.type === "text")?.text ?? "{}") as Record<string, unknown>;
    };
    try {
      /*
       * The service subscribes to the broker when the app's stream opens; the
       * broker says a person is watching once it has. This waits for that —
       * the agent's own view of it — and not for the request.
       */
      await until("the broker saw the service's person view", async () => (await tool("access_status", {}))["watched"] === true);

      const asked = Date.now();
      const raised = await tool("access_request", { asks: [{ permission: "program.start", scope: ["tail"] }], reason: REASON });
      expect(raised["request"], JSON.stringify(raised)).toBeDefined();
      await until("the app's stream carried the request", () => theApp.text().includes("event: access.requested"), 10_000);
      const latency = Date.now() - asked;
      const line = theApp.text().split("\n").find((one) => one.startsWith("data: ") && one.includes('"access.requested"'))!;
      const event = JSON.parse(line.slice(6)) as { kind: string; request: { reason?: { text: string; by: string }; asks: Array<{ permission: string }> } };
      // Labelled as the agent's own words (design §7.1).
      expect(event.request.reason).toEqual({ text: REASON, by: "agent" });
      expect(event.request.asks[0]!.permission).toBe("program.start");
      console.log(`access.requested reached the app's stream ${String(latency)} ms after the agent asked`);

      // A client with only the token: the stream is open, and carries none of it.
      await new Promise((done) => setTimeout(done, 500));
      expect(anyone.text()).toContain(": open");
      expect(anyone.text()).not.toContain("access.");
    } finally {
      theApp.close();
      anyone.close();
      await client.close().catch(() => undefined);
      await built.close();
    }
  }, 120_000);

  it("refuses the broker's own stream to an agent, and to a process it cannot call the person", async () => {
    const broker = discoverBroker(state)!;
    const asAgent = await openAccessEvents({ ...broker, instance: "an-agent", hello: { kind: "agent", transport: "stdio", client: { name: "watcher" } } });
    expect(asAgent.status).toBe(403);
    await asAgent.body?.cancel();
    // This process claims to be the person; its output is not a terminal and its parent is not the app.
    const claiming = await openAccessEvents({ ...broker, instance: "a-claim", hello: { kind: "person", channel: "app", transport: "service" } });
    expect(claiming.status).toBe(403);
    await claiming.body?.cancel();
  }, 30_000);
});
