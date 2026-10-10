/**
 * A stop ends an agent's run that is already going (W1B-27, PA-08, design §8
 * step 3).
 *
 * A project run happens in the MCP server's own process. The broker cancels
 * the calls it is running when a person stops, and a `yam_run` it never saw:
 * the run went on to its end, every step after the stop included. Here an
 * agent's run is held up on a step that waits for something that never comes;
 * a person stops agents the way `yam stop` does — the stop file written, then
 * every registered helper signalled — and the agent must be told at once, with
 * the outcome unknown, and the steps after the one under way must not run.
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
import { discoverBroker, signalHelpers, writeResume, writeStop } from "@svatah/yam-surface-control";
import { buildMcpServer } from "../src/server.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const FIXTURES = join(ROOT, "evals", "fixtures");
const io = { out: () => undefined, err: () => undefined };
const posix = process.platform !== "win32";

let app: SampleServer;
let state: string;
let project: string;
let before: string | undefined;

beforeAll(async () => {
  app = await startSampleApp(0);
  before = process.env["YAM_BROKER_STATE_DIR"];
  state = mkdtempSync(join(tmpdir(), "yam-run-stop-"));
  process.env["YAM_BROKER_STATE_DIR"] = state;
  await connectToBroker(io, { registry: join(state, "registry") });
  project = mkdtempSync(join(tmpdir(), "yam-run-stop-project-"));
  for (const entry of ["bindings", "flows", "api"]) cpSync(join(FIXTURES, entry), join(project, entry), { recursive: true });
  cpSync(join(FIXTURES, "data.yaml"), join(project, "data.yaml"));
  writeFileSync(
    join(project, "yam.config.yaml"),
    readFileSync(join(FIXTURES, "yam.config.yaml"), "utf8").replace(/baseUrl: ".*"/, `baseUrl: "${app.origin}"`),
  );
  // The second step waits its whole timeout for a heading that is not there before signing in.
  writeFileSync(
    join(project, "flows", "slow.flow"),
    "story: Wait for what never comes\n  Click the sign in button\n  The schedule heading should be visible\n  Click the login button\n  Click the logout link\n\n" +
      "test: Run the slow story\n  Wait for what never comes\n",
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
  rmSync(state, { recursive: true, force: true });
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
      const call = client.callTool({ name: "yam_run", arguments: { flows: ["flows/slow.flow"] } }).then((result) => {
        answeredAt = Date.now();
        return result as { content: Array<{ type: string; text?: string }> };
      });
      // The run is going once it has a directory; then it is on the step that waits.
      const runs = join(project, "runs");
      for (let waited = 0; !(existsSync(runs) && readdirSync(runs).length > 0) && answeredAt === 0 && waited < 60_000; waited += 50) {
        await new Promise((done) => setTimeout(done, 50));
      }
      await new Promise((done) => setTimeout(done, 1_500));
      expect(answeredAt, "the run ended before it could be stopped").toBe(0);

      // `yam stop`: the file first, then every helper, directly.
      const stoppedAt = Date.now();
      writeStop(state, { by: "a person" });
      signalHelpers(state);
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
      expect(statuses.slice(2), JSON.stringify(statuses)).toEqual(["skipped", "skipped"]);
      expect(existsSync(join(state, "helpers", `${String(process.pid)}.json`)), "the run left itself registered").toBe(false);
    } finally {
      writeResume(state, {});
      await client.close().catch(() => undefined);
      await built.close();
    }
  }, 180_000);
});
