/**
 * `yam access agents --rename` and `--forget` change the agent (design §14.1;
 * CA-U02).
 *
 * Both were flags of the listing, sent to `GET /access/agents` as a query the
 * broker never read: a rename or a forget answered with the list, exit 0, and
 * changed nothing. Each is its own route now, and the command takes it. Run as
 * a person, in a terminal of its own, against a broker and a registry of this
 * file's own; the agent is this process, introduced as one.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { discoverBroker, helloBroker } from "@svatah/yam-surface-control";
import { connectToBroker } from "../src/commands/surface-control.js";
import { endWithThisProcess } from "./fixtures/ends-with.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const CLI = join(HERE, "..", "dist", "bin.js");
const RUN_IN_PTY = join(HERE, "..", "..", "surface-control", "test", "fixtures", "run-in-pty.py");
const io = { out: () => undefined, err: () => undefined };
const posix = process.platform !== "win32";

let root: string;
let registry: string;
let before: string | undefined;
let agentId = "";

beforeAll(async () => {
  if (!posix) return;
  before = process.env["YAM_BROKER_STATE_DIR"];
  root = mkdtempSync(join(tmpdir(), "yam-access-agents-"));
  registry = join(root, "registry");
  process.env["YAM_BROKER_STATE_DIR"] = join(root, "state");
  // Ended with this file's process, or with the run, however either ends: killed part-way, the file left its broker running, re-parented to 1 (W5-31).
  endWithThisProcess({ stateDir: join(root, "state") });
  const broker = await connectToBroker(io, { registry });
  const hello = await helloBroker({ ...broker, instance: "agent-to-rename", hello: { kind: "agent", transport: "http", client: { name: "renamable" }, pid: process.pid } });
  agentId = (hello.principal as { id: string }).id;
}, 60_000);

afterAll(() => {
  if (!posix) return;
  const broker = discoverBroker(join(root, "state"));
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

/** The command line as a person: in a terminal of its own, standard error dropped. */
function asPerson(...args: string[]): string {
  const ran = spawnSync("python3", ["-I", RUN_IN_PTY, "/bin/sh", "-c", 'exec "$@" 2>/dev/null', "sh", process.execPath, CLI, "access", ...args, "--json", "--registry", registry], {
    encoding: "utf8",
    env: process.env,
    timeout: 60_000,
  });
  return (ran.stdout ?? "").replace(/\r\n/g, "\n");
}

const labels = (): string[] => ((JSON.parse(asPerson("agents")) as { agents: Array<{ label: string }> }).agents ?? []).map((one) => one.label);

/*
 * W5-1616 (the wave 5 verify, fourth run, um/run/d/d10-pairfile.txt): `yam
 * access agents --pair umC > c.json` exited 10 with standard error empty and
 * the reason inside c.json, so a person who typed it saw only the exit code.
 * A refusal's sentence goes to standard error; standard output stays empty.
 */
describe("a refused yam access command says why on standard error (W5-1616)", () => {
  it.runIf(posix)("--pair with its output in a file: exit 10, the reason on standard error, nothing in the file", () => {
    const ran = spawnSync(process.execPath, [CLI, "access", "agents", "--pair", "into a file", "--registry", registry], { encoding: "utf8", env: process.env, timeout: 60_000 });
    expect(ran.status).toBe(10);
    expect(ran.stdout).toBe("");
    expect(ran.stderr).toMatch(/not a terminal, so nothing was shown or changed\./);
  }, 120_000);
});

describe("yam access agents --rename, --forget (CA-U02)", () => {
  it.runIf(posix)("renames an agent, then forgets it", () => {
    expect(labels().some((one) => one.startsWith("renamable"))).toBe(true);
    asPerson("agents", "--rename", agentId, "--name", "the build agent");
    expect(labels()).toContain("the build agent");
    asPerson("agents", "--forget", agentId);
    expect(labels()).not.toContain("the build agent");
  }, 120_000);

  it.runIf(posix)("pairs an agent and prints the configuration that carries its credential (PA-16, CA-U07)", () => {
    const made = JSON.parse(asPerson("agents", "--pair", "the paired one", "--profile", "computer")) as {
      agent: { id: string; name: string };
      credential: string;
      configuration: { mcpServers: { yam: { command: string; args: string[]; env: Record<string, string> } } };
    };
    expect(made.agent).toMatchObject({ name: "the paired one" });
    expect(made.agent.id).toMatch(/^a_/);
    expect(made.configuration.mcpServers.yam).toEqual({
      command: "npx",
      args: ["-y", "@svatah/yam-mcp", "--profile", "computer"],
      // This suite's broker keeps its state where the test put it, so the configuration says where (W3B-26).
      env: {
        YAM_AGENT_KEY: made.credential,
        YAM_BROKER_STATE_DIR: join(root, "state"),
        ...((process.env["YAM_TEST_REGISTRY"] ?? "") === "" ? {} : { YAM_TEST_REGISTRY: process.env["YAM_TEST_REGISTRY"] }),
      },
    });
    expect(labels()).toContain("the paired one (MCP)");
    asPerson("agents", "--forget", made.agent.id);
    expect(labels()).not.toContain("the paired one (MCP)");
  }, 120_000);
});
