/**
 * `yam ui --screen access --json`: what it prints, and how it exits (CA-U02;
 * W2-26, W2-29).
 *
 * It prints the model's state. So a view that reached neither the service nor
 * the broker says so, and exits failed — rather than printing the state of a
 * broker that had nothing to say, "0 agents · 0 requests · 0 grants", and
 * exiting 0. And run by a person in a terminal of their own, it prints the
 * person's view, as the cockpit draws it: what waits for them, not the view of
 * a script.
 */
import { afterAll, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { accessBroker, discoverBroker, helloBroker } from "@svatah/yam-surface-control";
import { connectToBroker } from "../src/commands/surface-control.js";
import { endWithThisProcess } from "./fixtures/ends-with.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const CLI = join(HERE, "..", "dist", "bin.js");
const RUN_IN_PTY = join(HERE, "..", "..", "surface-control", "test", "fixtures", "run-in-pty.py");
const FIXTURES = join(HERE, "..", "..", "..", "evals", "fixtures");
const posix = process.platform !== "win32";
const io = { out: () => undefined, err: () => undefined };

describe("yam ui --screen access --json (W2-26)", () => {
  it("says the broker or its service could not be reached, and exits failed, when nothing answered", () => {
    const root = mkdtempSync(join(tmpdir(), "yam-ui-access-json-"));
    try {
      // A port nothing listens on: no service there, and so no broker behind it.
      const ran = spawnSync(process.execPath, [CLI, "ui", FIXTURES, "--screen", "access", "--json", "--url", "http://127.0.0.1:9", "--token", "x"], {
        encoding: "utf8",
        env: { ...process.env, YAM_BROKER_STATE_DIR: join(root, "state"), YAM_STOP_REGISTRY: join(root, "registry") },
        timeout: 60_000,
      });
      const printed = JSON.parse(ran.stdout) as { state: { error?: string; subtitle: string } };
      expect(printed.state.error).toMatch(/could not check who may use your computer/);
      expect(printed.state.subtitle).not.toMatch(/0 agents/);
      expect(ran.status, ran.stderr).toBe(1);
    } finally {
      // None should have started; one that did is this case's to stop.
      const started = discoverBroker(join(root, "state"));
      if (started !== undefined) process.kill(started.pid, "SIGTERM");
      rmSync(root, { recursive: true, force: true });
    }
  }, 120_000);
});

/*
 * W2-29: `--json` always asked through the service, which is never the person,
 * so a person running it in a terminal of their own was told to "run yam ui in
 * a terminal of your own" — which they had — and shown none of the requests
 * waiting for them. A broker and a registry of this case's own; the agent is
 * this process, introduced as an HTTP MCP session is, whose sessions lend no
 * one their tree.
 */
describe("yam ui --screen access --json in a person's own terminal (W2-29)", () => {
  const root = mkdtempSync(join(tmpdir(), "yam-ui-access-person-"));
  const state = join(root, "state");
  const registry = join(root, "registry");
  afterAll(() => {
    const broker = discoverBroker(state);
    if (broker !== undefined) {
      try {
        process.kill(broker.pid, "SIGTERM");
      } catch {
        // Gone already.
      }
    }
    rmSync(root, { recursive: true, force: true });
  });

  it.runIf(posix)("prints the person's view: the requests waiting for them, and that they decide", async () => {
    const before = process.env["YAM_BROKER_STATE_DIR"];
    process.env["YAM_BROKER_STATE_DIR"] = state;
    // Ended with this file's process, or with the run, however either ends: killed part-way, the file left its broker running, re-parented to 1 (W5-31).
    endWithThisProcess({ stateDir: state });
    let asked: string;
    try {
      const broker = await connectToBroker(io, { registry });
      const agent = { ...broker, instance: "agent-asking", hello: { kind: "agent" as const, transport: "http" as const, client: { name: "asking-agent" }, pid: process.pid } };
      await helloBroker(agent);
      const made = await accessBroker(agent, "POST", "/access/requests", { asks: [{ permission: "program.start", scope: ["uptime"] }], reason: "see how loaded it is" });
      asked = (made.body as { request: { id: string } }).request.id;
    } finally {
      if (before === undefined) delete process.env["YAM_BROKER_STATE_DIR"];
      else process.env["YAM_BROKER_STATE_DIR"] = before;
    }
    // A person's terminal: a pseudo-terminal of its own, standard error dropped so standard output is the JSON alone.
    const ran = spawnSync("python3", ["-I", RUN_IN_PTY, "/bin/sh", "-c", 'exec "$@" 2>/dev/null', "sh", process.execPath, CLI, "ui", FIXTURES, "--screen", "access", "--json"], {
      encoding: "utf8",
      env: { ...process.env, YAM_BROKER_STATE_DIR: state, YAM_STOP_REGISTRY: registry },
      timeout: 90_000,
    });
    const out = (ran.stdout ?? "").replace(/\r\n/g, "\n");
    const printed = JSON.parse(out.slice(out.indexOf("{"))) as { state: { you: { channel: string; decides: boolean }; requests: Array<{ id: string; agent: string }> } };
    expect(printed.state.you).toMatchObject({ channel: "terminal", decides: true });
    expect(printed.state.requests.map((one) => one.id)).toContain(asked);
    expect(ran.status).toBe(0);
  }, 150_000);

  it("asks a script on pipes through the service, and starts no broker to be told it is not a person", () => {
    const elsewhere = mkdtempSync(join(tmpdir(), "yam-ui-access-pipes-"));
    try {
      const ran = spawnSync(process.execPath, [CLI, "ui", FIXTURES, "--screen", "access", "--json", "--url", "http://127.0.0.1:9", "--token", "x"], {
        encoding: "utf8",
        env: { ...process.env, YAM_BROKER_STATE_DIR: join(elsewhere, "state"), YAM_STOP_REGISTRY: join(elsewhere, "registry") },
        timeout: 60_000,
      });
      expect((JSON.parse(ran.stdout) as { state: { you: { channel: string } } }).state.you.channel).toBe("none");
      expect(discoverBroker(join(elsewhere, "state")), "a broker was started for a script").toBeUndefined();
    } finally {
      const started = discoverBroker(join(elsewhere, "state"));
      if (started !== undefined) process.kill(started.pid, "SIGTERM");
      rmSync(elsewhere, { recursive: true, force: true });
    }
  }, 120_000);
});
