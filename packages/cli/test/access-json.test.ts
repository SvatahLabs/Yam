/**
 * Every access command answers `--json` with its result alone on standard
 * output (PA-11, computer-control design §14.1; CA-F09).
 *
 * A script that reads `yam access status --json` parses standard output, and
 * one stray sentence there — a warning, a "Stopped." — breaks it. So each
 * command the catalogue gives the command line is run twice, and standard
 * output must be exactly one JSON document both times:
 *
 * - as the person, in a terminal of its own, with standard error sent to a
 *   file so the terminal carries standard output alone; and
 * - on pipes, as an agent's tool runs it, where most of them are refused — a
 *   refusal is a result too, and goes the same way.
 *
 * The table names each command; a command the catalogue gains and this table
 * does not is a failure, so the next one is checked too. `yam access watch` is a
 * stream, so it is checked as one: each line it writes is a JSON document.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ACCESS_OPERATIONS } from "@svatah/yam-contract";
import { discoverBroker } from "@svatah/yam-surface-control";
import { connectToBroker } from "../src/commands/surface-control.js";
import { endWithThisProcess } from "./fixtures/ends-with.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const CLI = join(HERE, "..", "dist", "bin.js");
const RUN_IN_PTY = join(HERE, "..", "..", "surface-control", "test", "fixtures", "run-in-pty.py");
const io = { out: () => undefined, err: () => undefined };
const posix = process.platform === "linux" || process.platform === "darwin";

let root: string;
let registry: string;
let before: string | undefined;

beforeAll(async () => {
  if (!posix) return;
  before = process.env["YAM_BROKER_STATE_DIR"];
  root = mkdtempSync(join(tmpdir(), "yam-access-json-"));
  registry = join(root, "registry");
  process.env["YAM_BROKER_STATE_DIR"] = join(root, "state");
  // Ended with this file's process, or with the run, however either ends: killed part-way, the file left it running, re-parented to 1 (W4-80).
  endWithThisProcess({ stateDir: join(root, "state") });
  // A registry of this file's own (PA-21): `yam stop` here stops this broker and no other suite's.
  await connectToBroker(io, { registry });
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

/** Each command the catalogue gives the command line, with arguments that make it do something. */
const COMMANDS: Record<string, readonly string[]> = {
  "access status": ["access", "status"],
  "access requests": ["access", "requests"],
  "access approve": ["access", "approve", "--id", "r_none"],
  "access deny": ["access", "deny", "--id", "r_none"],
  "access grants": ["access", "grants"],
  "access grant": ["access", "grant", "--permission", "program.start", "--scope", "tail", "--agent", "a_none", "--until", "1h"],
  "access revoke": ["access", "revoke", "--id", "g_none"],
  "access share": ["access", "share", "--session", "s_none", "--agent", "a_none"],
  "access shares": ["access", "shares"],
  "access unshare": ["access", "unshare", "--session", "s_none", "--agent", "a_none"],
  "access confirm": ["access", "confirm", "--configuration", "cfg_none"],
  stop: ["stop"],
  "access resume": ["access", "resume"],
  "access log": ["access", "log", "--verify"],
  "access os": ["access", "os"],
  "access agents": ["access", "agents"],
  "access controls": ["access", "controls"],
  "access switch": ["access", "switch", "windows", "ask"],
  "access known": ["access", "known", "deny", "--name", "nobody in particular"],
  // The never-allowed list (0.2.13): switching a default back on changes nothing a later command reads.
  "access never": ["access", "never", "--default", "metadata", "--on"],
  "access adopt-broker": ["access", "adopt-broker"],
};

/** Run the command line; answers what standard output carried and the exit code. */
function run(args: readonly string[], person: boolean, stdin?: (write: (text: string) => void, out: () => string) => void): Promise<{ out: string; err: string; code: number | null }> {
  const errFile = join(root, `err-${String(Math.random()).slice(2)}`);
  const all = [...args, "--json", "--registry", registry];
  return new Promise((done) => {
    // In a terminal, standard error goes to a file: the terminal then carries standard output alone.
    const child = person
      ? spawn("python3", ["-I", RUN_IN_PTY, "/bin/sh", "-c", 'exec "$@" 2>"$YAM_TEST_ERR"', "sh", process.execPath, CLI, ...all], {
          stdio: ["pipe", "pipe", "pipe"],
          env: { ...process.env, YAM_TEST_ERR: errFile },
        })
      : spawn(process.execPath, [CLI, ...all], { stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.on("data", (chunk) => (out += String(chunk)));
    child.stderr.on("data", (chunk) => (err += String(chunk)));
    if (stdin === undefined) child.stdin.end();
    else stdin((text) => child.stdin.write(text), () => out);
    const timer = setTimeout(() => child.kill("SIGKILL"), 30_000);
    child.on("exit", (code) => {
      clearTimeout(timer);
      let written = "";
      try {
        written = readFileSync(errFile, "utf8");
      } catch {
        // Nothing written.
      }
      // A terminal turns each newline into a carriage return and a newline.
      done({ out: out.replace(/\r\n/g, "\n"), err: err + written, code });
    });
  });
}

/** Exactly one JSON document, and nothing else but the newline after it. */
function alone(out: string, what: string): unknown {
  const text = out.trim();
  expect(text, `${what} wrote nothing to standard output`).not.toBe("");
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new Error(`${what} wrote more than its result to standard output:\n${out}`);
  }
}

describe.skipIf(!posix)("--json is the result alone on standard output (PA-11)", () => {
  it("names every command the catalogue gives the command line", () => {
    const catalogued = ACCESS_OPERATIONS.flatMap((one) => (one.cli === undefined ? [] : [one.cli.command])).filter((one) => one !== "access watch");
    expect(Object.keys(COMMANDS).sort()).toEqual([...catalogued].sort());
  });

  it("as the person, in a terminal", async () => {
    // Adopting ends the broker (CA-U06), so it goes last, after the status that counts the brokers.
    const last = "access adopt-broker";
    for (const [name, args] of Object.entries(COMMANDS).filter(([name]) => name !== last)) {
      const answer = await run(args, true);
      const parsed = alone(answer.out, `yam ${name} --json (person)`) as Record<string, unknown>;
      expect(parsed, name).toBeTypeOf("object");
    }
    // And the person was the person: status said so, with every broker.
    const status = alone((await run(COMMANDS["access status"]!, true)).out, "status") as { you: { kind: string }; brokers?: unknown[] };
    expect(status.you.kind).toBe("person");
    expect(status.brokers).toHaveLength(1);
    expect(alone((await run(COMMANDS[last]!, true)).out, `yam ${last} --json (person)`), last).toBeTypeOf("object");
  }, 180_000);

  it("on pipes, refused or not", async () => {
    for (const [name, args] of Object.entries(COMMANDS)) {
      const answer = await run(args, false);
      alone(answer.out, `yam ${name} --json (pipe)`);
    }
    // Resumed, whatever the stop above did, for whatever runs next.
    await run(COMMANDS["access resume"]!, true);
  }, 180_000);

  it("watch writes one JSON document a line, and nothing else", async () => {
    const answer = await run(["access", "watch"], true, (write, out) => {
      const started = Date.now();
      const quit = setInterval(() => {
        if (out().includes("\n") || Date.now() - started > 10_000) {
          clearInterval(quit);
          write("q");
        }
      }, 50);
    });
    const lines = answer.out.split("\n").filter((one) => one.trim() !== "");
    expect(lines.length, answer.out + answer.err).toBeGreaterThan(0);
    for (const line of lines) alone(line, "yam access watch --json");
  }, 60_000);
});
