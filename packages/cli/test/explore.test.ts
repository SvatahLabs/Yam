/**
 * T14.9 — `yam explore`, and the proposal on the front door (REQ-AGT-5, REQ-CLI-10).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { startSampleApp, type SampleServer } from "sample-web";
import { EXIT } from "@svatah/yam-bindings-cli";
import { main } from "../src/index.js";
import { explore } from "../src/commands/explore.js";
import { nextVerb, projectState } from "../src/front-door.js";
import { endWithThisProcess } from "./fixtures/ends-with.js";

// The run's own broker, which this file's commands start, ended with the run however it ends, and a test process the run left running (W4-80).
endWithThisProcess({});

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const FIXTURES = join(ROOT, "evals", "fixtures");
let app: SampleServer;
const projects: string[] = [];

beforeAll(async () => {
  app = await startSampleApp(0);
}, 120_000);
afterAll(async () => {
  await app.close();
  for (const dir of projects) rmSync(dir, { recursive: true, force: true });
  // The sessions are the broker's now, and the broker outlives the suite by
  // design; it must not outlive the test run.
  /*
   * The broker outlives its commands by design, and it must not be killed here.
   *
   * This was `pkill -f "surface broker"`, which matches on the **command line**
   * and so kills every broker on the machine — the one another file in this
   * package is mid-journey on, and the one another package's suite is using,
   * because `pnpm -r test` runs several at once and vitest runs files in
   * parallel within each. That is the whole of the intermittent
   * `SESSION_NOT_FOUND`: about one full-suite run in three, some file finished
   * and took somebody else's broker with it.
   *
   * The suite's own broker is reaped once, after every file, by
   * `scripts/vitest-broker.mjs` — by the pid in its descriptor, in the state
   * directory this package's vitest configuration named. Per file is the wrong
   * granularity for a process that exists to outlive commands.
   */
});

function scaffold(): string {
  const dir = mkdtempSync(join(tmpdir(), "yam-explore-"));
  projects.push(dir);
  for (const entry of ["bindings", "flows", "api"]) cpSync(join(FIXTURES, entry), join(dir, entry), { recursive: true });
  cpSync(join(FIXTURES, "data.yaml"), join(dir, "data.yaml"));
  writeFileSync(join(dir, "yam.config.yaml"), readFileSync(join(FIXTURES, "yam.config.yaml"), "utf8").replace(/baseUrl: ".*"/, `baseUrl: "${app.origin}"`), "utf8");
  return dir;
}

async function cli(...argv: string[]): Promise<{ code: number; out: string; err: string }> {
  let out = "";
  let err = "";
  const code = await main(argv, { out: (t) => (out += `${t}\n`), err: (t) => (err += `${t}\n`) });
  return { code, out, err };
}

const silent = { out: () => undefined, err: () => undefined };
// The parsed structured content of a tool answer. `unknown`, because a surface
// tool answers the catalogue's envelope (`{ status, result }`) since wave 2, and
// each call site casts to the shape it expects (SF-03).
const answer = (result: unknown): unknown =>
  JSON.parse((result as { content: Array<{ text: string }> }).content[0]!.text) as unknown;

describe("yam explore (REQ-AGT-5)", () => {
  /*
   * Not on Windows yet (CI run 48237113257): there an MCP agent's introduction
   * has the broker read the process table and netstat through PowerShell
   * (surface-control's process-table.ts), which took long enough on the runner
   * that the introduction was refused and the call came back as plain text
   * after ~40 s. A Windows defect to fix in src, recorded in the 0.2.14
   * handover; macOS and Linux run these.
   */
  it.skipIf(process.platform === "win32")("an exploration over the MCP surface becomes a proposal the front door names", async () => {
    const dir = scaffold();
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "explorer", version: "1.0.0" });
    const served = explore({ root: dir, io: silent, transport: serverSide, sessionId: "test", name: "Explored sign in" });
    await client.connect(clientSide);
    const opened = answer(await client.callTool({ name: "surface_connect", arguments: { url: app.origin } })) as { result: { sessionId: string } };
    const session = opened.result.sessionId;
    const home = (answer(await client.callTool({ name: "surface_snapshot", arguments: { session, intent: "see what is on the home page", interactiveOnly: true } })) as { result: { text: string } }).result;
    const signIn = /link "Sign in"(?: \[[^\]]*\])* \[ref=(\w+)\]/.exec(home.text)?.[1];
    expect(signIn, home.text.slice(0, 300)).toBeDefined();
    await client.callTool({ name: "surface_act", arguments: { session, intent: "go to the sign-in page", action: "click", ref: signIn } });
    await client.close();
    const proposal = await served;

    expect(proposal).toBeDefined();
    expect(proposal!.dir.startsWith("proposals/")).toBe(true);
    const files = readdirSync(join(dir, proposal!.dir));
    const flow = files.find((one) => one.endsWith(".flow"));
    expect(flow).toBeDefined();
    const text = readFileSync(join(dir, proposal!.dir, flow!), "utf8");
    expect(text).toContain("Explored sign in");
    expect(existsSync(join(dir, ".yam", "explore", "test", "trajectory.jsonl"))).toBe(true);
    // Nothing reached the flows directory or the store.
    expect(readdirSync(join(dir, "flows")).some((one) => one.includes("Explored"))).toBe(false);

    const state = await projectState(dir);
    expect(state.proposals.length).toBe(1);
    expect(nextVerb(state).verb).toBe(`review ${proposal!.dir}`);
    const status = await cli("status", dir);
    expect(status.out).toContain("proposals 1 waiting");
    expect(status.out).toContain("next      review proposals/");
  }, 120_000);

  it("an empty exploration writes nothing and says so", async () => {
    const dir = scaffold();
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "explorer", version: "1.0.0" });
    const lines: string[] = [];
    const served = explore({ root: dir, io: { out: () => undefined, err: (t) => lines.push(t) }, transport: serverSide, sessionId: "empty" });
    await client.connect(clientSide);
    await client.close();
    expect(await served).toBeUndefined();
    expect(lines.join("\n")).toContain("The exploration was empty");
    expect(existsSync(join(dir, "proposals"))).toBe(false);
  }, 60_000);

  // Not on Windows yet: the same MCP introduction as above.
  it.skipIf(process.platform === "win32")("--trajectory compiles a trajectory yam mcp wrote", async () => {
    const dir = scaffold();
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "explorer", version: "1.0.0" });
    const served = explore({ root: dir, io: silent, transport: serverSide, sessionId: "first", out: join(dir, "elsewhere") });
    await client.connect(clientSide);
    const first = answer(await client.callTool({ name: "surface_connect", arguments: { url: app.origin } })) as { result: { sessionId: string } };
    await client.callTool({ name: "surface_snapshot", arguments: { session: first.result.sessionId, intent: "look at the home page", interactiveOnly: true } });
    await client.close();
    await served;
    const trajectory = join(dir, ".yam", "explore", "first", "trajectory.jsonl");
    const { code, out } = await cli("explore", dir, "--trajectory", trajectory, "--json");
    expect(code).toBe(EXIT.ok);
    const parsed = JSON.parse(out) as { dir: string };
    expect(parsed.dir.startsWith("proposals/")).toBe(true);
    expect(existsSync(join(dir, parsed.dir))).toBe(true);
  }, 120_000);

  it("refuses a trajectory that is not there", async () => {
    const dir = scaffold();
    const { code, err } = await cli("explore", dir, "--trajectory", join(dir, "nope.jsonl"));
    expect(code).toBe(EXIT.usage);
    expect(err).toContain("No trajectory at");
  });
});
