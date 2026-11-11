/**
 * A stop ends an agent's run that is already going (W1B-27, PA-08, design §8
 * step 3).
 *
 * A project run happens in the MCP server's own process. The broker cancels
 * the calls it is running when a person stops, and a `yam_run` it never saw:
 * the run went on to its end, every step after the stop included. Here an
 * agent's run is held up on a step that waits, with a step after it that opens
 * the page again; a person stops agents the way `yam stop` does — the stop
 * file written, then every registered helper signalled — and the agent must be
 * told at once, with the outcome unknown, and the steps after the one under
 * way must not run.
 *
 * So must a `yam_record` and a `yam_heal` (W2-05), which are in the MCP
 * server's process too and took no stop at all: each is held up on a step that
 * waits, stopped, and must answer within PA-08's 200 ms — a recording doing
 * nothing after the step under way, a heal writing no repair.
 *
 * And so must a paired agent's job when the stop names its record (W2U-37),
 * which is how a person stops a paired agent under any name it connects by.
 *
 * On a broker and a registry of this file's own, so a stop here reaches no
 * other suite's broker, and a stop of everyone is safe to make.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { startSampleApp, type SampleServer } from "sample-web";
import { connectToBroker } from "@svatah/yam";
import { discoverBroker, forgetPaired, pairAgent, signalHelpers, writeResume, writeStop } from "@svatah/yam-surface-control";
import { buildMcpServer } from "../src/server.js";
import { endWithThisProcess } from "./fixtures/ends-with.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const FIXTURES = join(ROOT, "evals", "fixtures");
const io = { out: () => undefined, err: () => undefined };
const posix = process.platform !== "win32";

let app: SampleServer;
let state: string;
let project: string;
let before: string | undefined;
/** Every request the sample application had, and when: what a job did to it. */
const requests: Array<{ path: string; at: number }> = [];

beforeAll(async () => {
  app = await startSampleApp(0);
  app.server.on("request", (request: { url?: string }) => requests.push({ path: request.url ?? "", at: Date.now() }));
  before = process.env["YAM_BROKER_STATE_DIR"];
  state = mkdtempSync(join(tmpdir(), "yam-run-stop-"));
  process.env["YAM_BROKER_STATE_DIR"] = state;
  // Ended with this file's process, or with the run, however either ends: killed part-way, the file left it running, re-parented to 1 (W4-80).
  endWithThisProcess({ stateDir: state });
  await connectToBroker(io, { registry: join(state, "registry") });
  project = mkdtempSync(join(tmpdir(), "yam-run-stop-project-"));
  for (const entry of ["bindings", "flows", "api"]) cpSync(join(FIXTURES, entry), join(project, entry), { recursive: true });
  // The data's base URL is the sample application's too: a recording below calls its API.
  writeFileSync(join(project, "data.yaml"), readFileSync(join(FIXTURES, "data.yaml"), "utf8").replace(/baseUrl: ".*"/, `baseUrl: "${app.origin}"`));
  writeFileSync(
    join(project, "yam.config.yaml"),
    readFileSync(join(FIXTURES, "yam.config.yaml"), "utf8").replace(/baseUrl: ".*"/, `baseUrl: "${app.origin}"`),
  );
  // W1B-27: a run whose second step waits six seconds and passes, and whose third opens the page again (W2U-39).
  writeFileSync(
    join(project, "flows", "run-slow.flow"),
    'story: Wait and open again\n  Click the sign in button\n  Wait 6 seconds\n  Open "/?again"\n  Click the sign in button\n\n' +
      "test: Run the waiting story\n  Wait and open again\n",
  );
  // W2-05: a recording that waits eight seconds and then calls the application.
  writeFileSync(
    join(project, "flows", "record-slow.flow"),
    'story: Wait and count\n  Wait 8 seconds\n  Call the "active count" API and remember the response as count\n\ntest: Record the slow story\n  Wait and count\n',
  );
  // W2-05: a run that waits six seconds, opens the page again and fails the step after, so healing that step replays both.
  writeFileSync(
    join(project, "flows", "heal-slow.flow"),
    'story: Wait and sign in\n  Wait 6 seconds\n  Open "/?again"\n  Click the sign in button\n\ntest: Heal the slow story\n  Wait and sign in\n',
  );
}, 180_000);

afterAll(async () => {
  await app.close();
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
  rmSync(state, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  rmSync(project, { recursive: true, force: true });
});

describe("a stop ends a run already going (W1B-27)", () => {
  it.runIf(posix)("tells the agent at once, its outcome unknown, and runs no step after the one under way", async () => {
    const built = await buildMcpServer({ root: project, sessionId: "run-stop", io, brokerRegistry: join(state, "registry") });
    const client = new Client({ name: "runner", version: "0" });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await Promise.all([built.server.connect(serverSide), client.connect(clientSide)]);
    try {
      let answeredAt = 0;
      const since = Date.now();
      const call = client.callTool({ name: "yam_run", arguments: { flows: ["flows/run-slow.flow"] } }).then((result) => {
        answeredAt = Date.now();
        return result as { content: Array<{ type: string; text?: string }> };
      });
      /*
       * The run is going once its browser has opened the application, and then
       * it is on the step that waits (W2-46). This waited for the run's
       * directory, which the trajectory writer makes before any browser starts:
       * under load the stop came before the first step, and the test passed
       * without a run going to stop.
       */
      const runs = join(project, "runs");
      await opened(since);
      await new Promise((done) => setTimeout(done, 1_500));
      expect(answeredAt, "the run ended before it could be stopped").toBe(0);

      // `yam stop`: the file first, then every helper, directly.
      const stoppedAt = Date.now();
      writeStop(state, { by: "a person" });
      // This process is the run's helper and is signalled as one: its record names it, start and all (W2U-64).
      expect(await signalHelpers(state), "the run's process was not signalled as its helper").toContain(process.pid);
      const answer = JSON.parse((await call).content.find((one) => one.type === "text")?.text ?? "{}") as {
        error?: { code: string; message: string };
      };
      const latency = answeredAt - stoppedAt;
      process.stderr.write(`W1B-27: the agent was told ${String(latency)} ms after the stop\n`);
      expect(answer.error?.code, JSON.stringify(answer)).toBe("OUTCOME_UNKNOWN");
      expect(latency, "the agent was told only when the run had finished").toBeLessThan(2_000);

      // The run itself ended with the step under way: the steps after it were not run.
      let results = "";
      for (let waited = 0; waited < 30_000; waited += 250) {
        const dirs = existsSync(runs) ? readdirSync(runs).filter((one) => existsSync(join(runs, one, "results.jsonl"))) : [];
        results = dirs.length === 0 ? "" : readFileSync(join(runs, dirs[0]!, "results.jsonl"), "utf8");
        if (results.split("\n").filter((one) => one.trim() !== "").length >= 4) break;
        await new Promise((done) => setTimeout(done, 250));
      }
      const statuses = results.split("\n").filter((one) => one.trim() !== "").map((line) => (JSON.parse(line) as { status: string }).status);
      // A run that was going: its first step done before the stop came (W2-46), and none after the one under way.
      expect(statuses[0], `the stop came before the run had done anything: ${JSON.stringify(statuses)}`).toBe("passed");
      /*
       * Nothing after the stop reached the application (W2U-39). The step this
       * stopped in waited for a heading that never came, and failed — and a
       * failed step skips the rest whether a stop came or not, so with
       * `yam_run` given no stop at all, the run going on, the case still
       * passed (the wave 2U re-check of W2-46). The wait here passes: only
       * the stop keeps the run from opening the page again.
       */
      expect(requests.filter((one) => one.at >= stoppedAt).map((one) => one.path), "the run went on after the stop").not.toContain("/?again");
      expect(statuses.slice(2), JSON.stringify(statuses)).toEqual(["skipped", "skipped"]);
      expect(existsSync(join(state, "helpers", `${String(process.pid)}.json`)), "the run left itself registered").toBe(false);
    } finally {
      writeResume(state, {});
      await client.close().catch(() => undefined);
      await built.close();
    }
  }, 180_000);
});

/** PA-08: a stop is in force within 200 ms. */
const BUDGET_MS = 200;
const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

/** When a job's browser first opened the sample application after `since`: from then it is on its first step. */
async function opened(since: number): Promise<number> {
  for (let waited = 0; waited < 90_000; waited += 50) {
    const first = requests.find((one) => one.at >= since && one.path === "/");
    if (first !== undefined) return first.at;
    await sleep(50);
  }
  throw new Error("the job never opened the application");
}

/** An MCP client of this file's own, on a server started on the project — a paired agent's, given its credential. */
async function agent(name: string, agentKey?: string): Promise<{ client: Client; close: () => Promise<void> }> {
  const built = await buildMcpServer({ root: project, sessionId: name, io, brokerRegistry: join(state, "registry"), ...(agentKey === undefined ? {} : { agentKey }) });
  const client = new Client({ name, version: "0" });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([built.server.connect(serverSide), client.connect(clientSide)]);
  return {
    client,
    close: async () => {
      await client.close().catch(() => undefined);
      await built.close();
    },
  };
}

/**
 * A person's stop, the way `yam stop` makes it — the file first, then every
 * helper, directly: of every agent, or of the one it names, as `yam stop
 * --agent <id>` names it.
 */
async function stopAgents(agent?: string): Promise<void> {
  writeStop(state, { ...(agent === undefined ? {} : { agent }), by: "a person" });
  // This process is the job's helper and is signalled as one: its record names it, start and all (W2U-64).
  expect(await signalHelpers(state), "the job's process was not signalled as its helper").toContain(process.pid);
}

/**
 * Call a tool, stop agents — every one, unless the case names one — once its
 * job has been on its first step for a moment, and say how long the agent
 * waited for its answer after the stop.
 */
async function stopDuring(
  client: Client,
  tool: string,
  args: Record<string, unknown>,
  agent?: string,
): Promise<{ answer: Record<string, unknown>; latency: number; openedAt: number; stoppedAt: number }> {
  let answeredAt = 0;
  const since = Date.now();
  const call = client.callTool({ name: tool, arguments: args }).then((result) => {
    answeredAt = Date.now();
    return result as { content: Array<{ type: string; text?: string }> };
  });
  const openedAt = await opened(since);
  await sleep(1_500);
  expect(answeredAt, `the ${tool} job ended before it could be stopped`).toBe(0);
  const stoppedAt = Date.now();
  await stopAgents(agent);
  const answer = JSON.parse((await call).content.find((one) => one.type === "text")?.text ?? "{}") as Record<string, unknown>;
  const latency = answeredAt - stoppedAt;
  process.stderr.write(`${tool}${agent === undefined ? "" : `, stopped by ${agent}`}: the agent was told ${String(latency)} ms after the stop\n`);
  return { answer, latency, openedAt, stoppedAt };
}

describe("a stop ends a recording or a heal already going (W2-05)", () => {
  it.runIf(posix)("tells the agent at once that a recording was ended, and does nothing after the step under way", async () => {
    const { client, close } = await agent("record-stop");
    try {
      const { answer, latency, openedAt } = await stopDuring(client, "yam_record", { flows: ["flows/record-slow.flow"], gateway: "fake" });
      expect((answer["error"] as { code?: string } | undefined)?.code, JSON.stringify(answer)).toBe("OUTCOME_UNKNOWN");
      expect(latency, "the agent was not told within PA-08's budget").toBeLessThanOrEqual(BUDGET_MS);
      // The recording ended with the step under way: once that wait is over, the call after it never reaches the application.
      await sleep(Math.max(0, openedAt + 8_000 + 4_000 - Date.now()));
      expect(requests.filter((one) => one.at >= openedAt).map((one) => one.path), "the recording went on after the stop").not.toContain("/api/active-count");
      expect(existsSync(join(state, "helpers", `${String(process.pid)}.json`)), "the recording left itself registered").toBe(false);
    } finally {
      writeResume(state, {});
      await close();
    }
  }, 180_000);

  it.runIf(posix)("tells the agent at once that a heal was ended, and writes no repair", async () => {
    const { client, close } = await agent("heal-stop");
    const binding = join(project, "bindings", "home", "sign-in-button.yaml");
    const intact = readFileSync(binding, "utf8");
    try {
      // Every candidate broken, the fingerprint kept: what relocalization repairs (heal-cycle.test.ts).
      const end = intact.indexOf("    context:");
      writeFileSync(binding, intact.slice(0, end).replace(/^(\s+(?:value|name): )"(.*)"$/gm, '$1"$2-GONE"') + intact.slice(end));
      const broken = readFileSync(binding, "utf8");
      const ran = (await client.callTool({ name: "yam_run", arguments: { flows: ["flows/heal-slow.flow"] } })) as { content: Array<{ type: string; text?: string }> };
      const run = JSON.parse(ran.content.find((one) => one.type === "text")?.text ?? "{}") as { runId?: string; steps?: Array<{ failure?: string }> };
      expect(run.steps?.map((one) => one.failure), JSON.stringify(run)).toContain("locator");

      // Healing it replays the wait and the page opened again before the failing step, and applies what it repairs.
      const { answer, latency, openedAt, stoppedAt } = await stopDuring(client, "yam_heal", { runId: run.runId, apply: true });
      expect((answer["error"] as { code?: string } | undefined)?.code, JSON.stringify(answer)).toBe("OUTCOME_UNKNOWN");
      expect(latency, "the agent was not told within PA-08's budget").toBeLessThanOrEqual(BUDGET_MS);
      // Once the replay would be over and its repair written: the replay opened nothing after the stop, and the binding is as broken as it was.
      await sleep(Math.max(0, openedAt + 6_000 + 8_000 - Date.now()));
      expect(requests.filter((one) => one.at >= stoppedAt).map((one) => one.path), "the replay went on after the stop").not.toContain("/?again");
      expect(readFileSync(binding, "utf8"), "the heal wrote its repair after the stop").toBe(broken);
      expect(existsSync(join(state, "helpers", `${String(process.pid)}.json`)), "the heal left itself registered").toBe(false);
    } finally {
      writeFileSync(binding, intact);
      writeResume(state, {});
      await close();
    }
  }, 240_000);
});

/*
 * W2U-37, from the wave 2U re-check of W2-05: a person stops a paired agent
 * under any name it connects by with a stop that names its record, `a_…`
 * (PA-16; W2-19, W2-37). The broker counted the record — the agent's every
 * later call refused, its own status saying it was stopped — but the MCP
 * server's watch over its own jobs asked about the connection and the
 * configuration only. Through `yam stop --agent a_… --registry <own>`, the
 * paired agent's `yam_record` ran to its end, the application's API called
 * after the stop, and the agent was told 6.3 s after the command exited; its
 * `yam_run` likewise.
 */
describe("a stop that names a paired agent's record ends its job (W2U-37)", () => {
  it.runIf(posix)("tells a paired agent at once that its recording was ended, and does nothing after the step under way", async () => {
    // The record and the credential `yam access agents --pair` makes, in the person's policy.
    const { agent: paired, credential } = pairAgent(state, { name: "the paired recorder", by: "run-stop.test.ts" });
    const { client, close } = await agent("paired-record-stop", credential);
    try {
      const { answer, latency, openedAt } = await stopDuring(client, "yam_record", { flows: ["flows/record-slow.flow"], gateway: "fake" }, paired.id);
      expect((answer["error"] as { code?: string } | undefined)?.code, JSON.stringify(answer)).toBe("OUTCOME_UNKNOWN");
      expect(latency, "the paired agent was not told within PA-08's budget").toBeLessThanOrEqual(BUDGET_MS);
      // Once the step under way is over: the call after it never reaches the application.
      await sleep(Math.max(0, openedAt + 8_000 + 4_000 - Date.now()));
      expect(requests.filter((one) => one.at >= openedAt).map((one) => one.path), "the paired agent's recording went on after the stop").not.toContain("/api/active-count");
      expect(existsSync(join(state, "helpers", `${String(process.pid)}.json`)), "the recording left itself registered").toBe(false);
    } finally {
      writeResume(state, {});
      forgetPaired(state, paired.id);
      await close();
    }
  }, 180_000);
});

/*
 * W2U-64: a stop looks a helper up before it signals it — the process table
 * must still say the pid is the helper its record names — so a stop that read
 * this process's record while its last job was going can signal it after the
 * job has ended. The server took `SIGUSR2` only while a job went, and
 * `SIGUSR2` that nothing takes ends a process: the server, and the agent's
 * every tool with it.
 */
describe("a stop's signal that lands after the last job ended (W2U-64)", () => {
  it.runIf(posix)("does not end the server", async () => {
    const { client, close } = await agent("late-signal");
    try {
      // A job that registers this process as its helper and ends at once: a heal of a run that is not there.
      await client.callTool({ name: "yam_heal", arguments: { runId: "no-such-run" } });
      expect(existsSync(join(state, "helpers", `${String(process.pid)}.json`)), "the job left itself registered").toBe(false);
      expect(process.listenerCount("SIGUSR2"), "nothing takes SIGUSR2 once the job has ended").toBeGreaterThan(0);
      process.kill(process.pid, "SIGUSR2");
      await sleep(250);
      const status = (await client.callTool({ name: "access_status", arguments: {} })) as { isError?: boolean };
      expect(status.isError, "the server did not answer after the signal").toBeUndefined();
    } finally {
      await close();
    }
  }, 60_000);
});
