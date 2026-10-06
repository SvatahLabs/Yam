/**
 * Stop, with the broker busy (PA-08, computer-control design §8; CA-F07).
 *
 * A broker of its own process, as the command line starts one; the person's
 * view, `yam access watch`, in a terminal of its own; and an agent calling the
 * broker in a sequence. The broker's event loop is held by stopping its
 * process (`SIGSTOP`) — a stronger hold than any busy loop: nothing in it
 * runs at all — and the person presses `^x`. The stop is measured from the key
 * reaching the view to the stop being on disk, which is the moment after which
 * the broker admits no agent call: the decision point reads the file on every
 * call, so the calls queued behind the hold are refused when it lifts.
 *
 * Ten times, as the Done says. Then: a `SIGUSR2` to the broker stops it too;
 * the stop survives the broker being replaced; and only a person resumes.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { connectToBroker } from "@svatah/yam";
import { callBroker, discoverBroker, stopPath, type BrokerAddress } from "@svatah/yam-surface-control";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..", "..");
const CLI = join(ROOT, "packages", "cli", "dist", "bin.js");
const RUN_IN_PTY = join(ROOT, "packages", "surface-control", "test", "fixtures", "run-in-pty.py");
const io = { out: () => undefined, err: () => undefined };
const posix = process.platform === "linux" || process.platform === "darwin";
const BUDGET_MS = 200;

let state: string;
let registry: string;
let before: string | undefined;
let view: ChildProcessWithoutNullStreams | undefined;
let output = "";

const seen = async (text: string, from = 0): Promise<void> => {
  const until = Date.now() + 15_000;
  while (!output.slice(from).includes(text)) {
    if (Date.now() > until) throw new Error(`yam access watch never showed "${text}":\n${output}`);
    await new Promise((done) => setTimeout(done, 10));
  }
};

beforeAll(async () => {
  if (!posix) return;
  before = process.env["YAM_BROKER_STATE_DIR"];
  state = mkdtempSync(join(tmpdir(), "yam-stop-journey-"));
  // A registry of this file's own (PA-21): its ^x stops its own broker, not every one on the machine.
  registry = join(state, "registry");
  process.env["YAM_BROKER_STATE_DIR"] = state;
  await connectToBroker(io, { registry });
  view = spawn("python3", ["-I", RUN_IN_PTY, process.execPath, CLI, "access", "watch", "--registry", registry], { stdio: "pipe" });
  view.stdout.on("data", (chunk) => (output += String(chunk)));
  view.stderr.on("data", (chunk) => (output += String(chunk)));
  await seen("Watching for requests");
}, 60_000);

afterAll(async () => {
  if (!posix) return;
  view?.stdin.write("q");
  view?.stdin.end();
  await new Promise((done) => {
    const timer = setTimeout(() => {
      view?.kill("SIGKILL");
      done(undefined);
    }, 3_000);
    view?.on("exit", () => {
      clearTimeout(timer);
      done(undefined);
    });
  });
  const broker = discoverBroker(state);
  if (broker !== undefined) {
    try {
      process.kill(broker.pid, "SIGCONT");
      process.kill(broker.pid, "SIGTERM");
    } catch {
      // Gone already.
    }
  }
  if (before === undefined) delete process.env["YAM_BROKER_STATE_DIR"];
  else process.env["YAM_BROKER_STATE_DIR"] = before;
  rmSync(state, { recursive: true, force: true });
});

let n = 0;
/** An agent whose server allows `bash`, calling the broker as an MCP server does. */
const agent = (): BrokerAddress => {
  const broker = discoverBroker(state)!;
  return {
    url: broker.url,
    token: broker.token,
    instance: `stop-agent-${(n += 1)}`,
    hello: { kind: "agent", transport: "http", client: { name: "busy-agent" }, launch: { allowPrograms: ["bash"] } },
  };
};
type Answer = { status: string; error?: { code: string }; result?: { sessionId?: string } };
const openTerminal = async (address: BrokerAddress): Promise<Answer> => (await callBroker(address, "connect", { app: "bash", adapter: "process" })) as Answer;

/** `yam access …` in a terminal of its own, as a person types it. */
function asPerson(args: readonly string[], terminal = true): Promise<{ out: string; code: number | null }> {
  return new Promise((done) => {
    const child = terminal
      ? spawn("python3", ["-I", RUN_IN_PTY, process.execPath, CLI, "access", ...args, "--registry", registry], { stdio: ["ignore", "pipe", "pipe"] })
      : spawn(process.execPath, [CLI, "access", ...args, "--registry", registry], { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", (chunk) => (out += String(chunk)));
    child.stderr.on("data", (chunk) => (out += String(chunk)));
    child.on("exit", (code) => done({ out, code }));
  });
}

describe.skipIf(!posix)("stop, with the broker's event loop held (PA-08)", () => {
  it("refuses every agent call after the person's ^x, ten times, with the stop on disk within budget", async () => {
    const address = agent();
    const latencies: number[] = [];
    for (let round = 0; round < 10; round += 1) {
      // The sequence is running: the agent's calls go through.
      const opened = await openTerminal(address);
      expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
      await callBroker(address, "close", { session: opened.result!.sessionId });

      // The broker is held; the agent's next call is queued behind it.
      const broker = discoverBroker(state)!;
      process.kill(broker.pid, "SIGSTOP");
      const queued = openTerminal(address);
      await new Promise((done) => setTimeout(done, 50));

      // The person presses ^x in their view. Nothing is stopped before it.
      expect(existsSync(stopPath(state)), "a stop left over from the last round").toBe(false);
      const from = output.length;
      const pressed = performance.now();
      view!.stdin.write("\u0018");
      while (!existsSync(stopPath(state)) && performance.now() - pressed < 5_000) await new Promise((done) => setImmediate(done));
      latencies.push(performance.now() - pressed);
      expect(existsSync(stopPath(state)), "the stop never reached the disk").toBe(true);

      // The hold lifts; what was queued, and anything after, is refused.
      await new Promise((done) => setTimeout(done, 200));
      process.kill(broker.pid, "SIGCONT");
      expect((await queued).error?.code).toBe("ACCESS_STOPPED");
      expect((await openTerminal(address)).error?.code).toBe("ACCESS_STOPPED");
      await seen("Stopped every agent", from);

      // The person resumes from their view.
      const resumedFrom = output.length;
      view!.stdin.write("R");
      await seen("Agents may act again", resumedFrom);
    }
    // Where it ran is in progress/wave-1b.md; the numbers are printed for it.
    console.log(`stop latencies (ms): ${latencies.map((one) => one.toFixed(1)).join(", ")}`);
    for (const one of latencies) expect(one).toBeLessThanOrEqual(BUDGET_MS);
  }, 180_000);

  it("stops on SIGUSR2 to the broker, survives the broker being replaced, and is resumed only by a person", async () => {
    const broker = discoverBroker(state)!;
    process.kill(broker.pid, "SIGUSR2");
    const until = Date.now() + 5_000;
    while (!existsSync(stopPath(state)) && Date.now() < until) await new Promise((done) => setTimeout(done, 10));
    expect((await openTerminal(agent())).error?.code).toBe("ACCESS_STOPPED");

    // Replaced: the next client starts another broker on the same state, which reads the same stop.
    process.kill(broker.pid, "SIGTERM");
    while (discoverBroker(state)?.pid === broker.pid) await new Promise((done) => setTimeout(done, 50));
    await connectToBroker(io, { registry });
    expect(discoverBroker(state)!.pid).not.toBe(broker.pid);
    expect((await openTerminal(agent())).error?.code).toBe("ACCESS_STOPPED");

    // The command line says a stop with its own exit code (design §14.1).
    const exited = await new Promise<number | null>((done) => {
      const child = spawn(process.execPath, [CLI, "surface", "connect", "--app", "bash", "--adapter", "process", "--json"], {
        env: { ...process.env, YAM_PRINCIPAL: "" },
        stdio: "ignore",
      });
      child.on("exit", done);
    });
    expect(exited).toBe(24);

    // Not from a pipe, as an agent's shell runs it; from a terminal of the person's own, yes.
    const piped = await asPerson(["resume"], false);
    expect(piped.code).toBe(10);
    expect((await openTerminal(agent())).error?.code).toBe("ACCESS_STOPPED");
    const typed = await asPerson(["resume"]);
    expect(typed.code, typed.out).toBe(0);
    const opened = await openTerminal(agent());
    expect(opened.status).toBe("succeeded");
    await callBroker(agent(), "close", { session: opened.result!.sessionId });
  }, 120_000);
});
