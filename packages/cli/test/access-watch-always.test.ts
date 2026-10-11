/**
 * `yam access watch` offers *always* to a paired agent, and to nobody else
 * (D7, PA-16, design §7.2; W2-30).
 *
 * The broker takes *always* for a paired asker and refuses it for every other;
 * the watch offered it to no one, the paired agent included, so a person who
 * lives in a terminal could not give the answer D7 made the paired agent's.
 * It is offered by the record a request was made by, never by the name a
 * person reads: a client that gives a paired agent's name is labelled as
 * that agent is, and gets none of what was decided for it.
 *
 * Run as a person, in a terminal of its own, against a broker and a registry
 * of this file's own. The agents are this process, introduced as two: the
 * paired agent, with its credential, and a client that gives the same name
 * without one. Each asks; what reached the broker is read from its policy.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { accessBroker, discoverBroker, policyPath, type BrokerAddress } from "@svatah/yam-surface-control";
import { connectToBroker } from "../src/commands/surface-control.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const CLI = join(HERE, "..", "dist", "bin.js");
const RUN_IN_PTY = join(HERE, "..", "..", "surface-control", "test", "fixtures", "run-in-pty.py");
const io = { out: () => undefined, err: () => undefined };
const posix = process.platform !== "win32";

let root = "";
let state = "";
let registry = "";
let before: string | undefined;
let broker: BrokerAddress;
const views: ChildProcessWithoutNullStreams[] = [];

beforeAll(async () => {
  if (!posix) return;
  before = process.env["YAM_BROKER_STATE_DIR"];
  root = mkdtempSync(join(tmpdir(), "yam-watch-always-"));
  state = join(root, "state");
  registry = join(root, "registry");
  process.env["YAM_BROKER_STATE_DIR"] = state;
  broker = await connectToBroker(io, { registry });
}, 60_000);

afterAll(() => {
  if (!posix) return;
  for (const one of views) one.kill("SIGKILL");
  const running = discoverBroker(state);
  if (running !== undefined) {
    try {
      process.kill(running.pid, "SIGTERM");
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

/** `yam access watch`, as a person, kept open, with keys to press. */
async function watching(): Promise<{ output: () => string; press: (key: string) => void; seen: (text: string, after?: number) => Promise<void> }> {
  const child = spawn("python3", ["-I", RUN_IN_PTY, process.execPath, CLI, "access", "watch", "--registry", registry], { env: process.env, stdio: "pipe" });
  views.push(child);
  let out = "";
  child.stdout.on("data", (chunk) => (out += String(chunk)));
  child.stderr.on("data", (chunk) => (out += String(chunk)));
  const seen = async (text: string, after = 0): Promise<void> => {
    const until = Date.now() + 20_000;
    while (!out.slice(after).includes(text)) {
      if (Date.now() > until) throw new Error(`yam access watch never showed "${text}":\n${out}`);
      await new Promise((done) => setTimeout(done, 50));
    }
  };
  await seen("Watching for requests");
  return { output: () => out.replace(/\r\n/g, "\n"), press: (key) => child.stdin.write(key), seen };
}

let introduced = 0;
/** This process, introduced as an agent over HTTP — which lends no host, so the person's terminal stays theirs. */
const agent = (name: string, credential?: string): BrokerAddress => ({
  ...broker,
  instance: `watch-always-${name}-${String((introduced += 1))}`,
  hello: { kind: "agent", transport: "http", client: { name }, pid: process.pid, ...(credential === undefined ? {} : { credential }) },
});

async function ask(address: BrokerAddress): Promise<string> {
  const asked = await accessBroker(address, "POST", "/access/requests", { asks: [{ permission: "app.drive", scope: ["TextEdit"] }], reason: "edit the notes" });
  const id = (asked.body as { request?: { id?: string } }).request?.id;
  expect(id, JSON.stringify(asked.body)).toMatch(/^ar_/);
  return id!;
}

/** The keys the watch offered with this request: the line after it was shown, the last time it was. */
function offeredWith(output: string, id: string): string {
  const shown = output.lastIndexOf(`${id}  `);
  return output.slice(shown).split("\n").find((line) => line.includes("[o] allow once")) ?? "";
}

const always = (): Array<{ principal: string; permission: string }> =>
  ((JSON.parse(readFileSync(policyPath(state), "utf8")) as { grants?: Array<{ principal: string; permission: string; lifetime?: { kind?: string } }> }).grants ?? []).filter(
    (one) => one.lifetime?.kind === "always",
  );

/*
 * W2-44: the watch showed a request's id, its asks, its risk and the agent's
 * words, and not who asked — design §7.1 puts who asks first, and says when
 * the name is only what a client calls itself. A client giving a paired
 * agent's name is labelled exactly as that agent is, so the mark is what
 * tells them apart.
 */
describe("yam access watch names who asks (W2-44)", () => {
  it.runIf(posix)("names the asker, and marks a client that gives a paired agent's name as not paired", async () => {
    const made = JSON.parse(asPerson("agents", "--pair", "lister")) as { agent: { id: string }; credential: string };
    const paired = await ask(agent("anything at all", made.credential));
    await new Promise((done) => setTimeout(done, 50));
    const impostor = await ask(agent("lister"));
    const view = await watching();
    const line = (id: string): string => view.output().slice(view.output().lastIndexOf(`${id}  `)).split("\n")[0] ?? "";
    await view.seen(paired);
    expect(line(paired)).toContain("lister (MCP)");
    expect(line(paired)).not.toContain("not paired");
    // No to the first, and the second is on screen: the same name, and the mark.
    await new Promise((done) => setTimeout(done, 1_000));
    const before = view.output().length;
    view.press("n");
    await view.seen(impostor, before);
    expect(line(impostor)).toContain("lister (MCP)");
    expect(line(impostor)).toContain("not paired — this is the name it gives itself");
    asPerson("deny", impostor);
  }, 120_000);
});

describe("yam access watch and always (W2-30)", () => {
  it.runIf(posix)("offers [A] for a paired agent's request and allows it always; offers nothing of it to a client giving its name", async () => {
    const made = JSON.parse(asPerson("agents", "--pair", "reviewer")) as { agent: { id: string }; credential: string };
    expect(made.agent.id).toMatch(/^a_/);
    const paired = await ask(agent("claude-code", made.credential));
    await new Promise((done) => setTimeout(done, 50));
    const impostor = await ask(agent("reviewer"));

    const view = await watching();
    await view.seen(paired);
    await view.seen("[o] allow once");
    expect(offeredWith(view.output(), paired)).toContain("[A] allow always");

    const before = view.output().length;
    view.press("A");
    await view.seen(`Allowed ${paired}`, before);
    expect(always()).toEqual([expect.objectContaining({ principal: made.agent.id, permission: "app.drive" })]);

    // The next on screen is the client that gave the paired agent's name.
    await view.seen(impostor, before);
    await view.seen("[o] allow once", view.output().lastIndexOf(impostor));
    expect(offeredWith(view.output(), impostor)).not.toContain("[A]");
    await new Promise((done) => setTimeout(done, 1_000));
    const pressed = view.output().length;
    view.press("A");
    await view.seen("Always is only for", pressed);
    expect(always()).toEqual([expect.objectContaining({ principal: made.agent.id })]);
    const waiting = JSON.parse(asPerson("requests")) as { requests: Array<{ id: string }> };
    expect(waiting.requests.map((one) => one.id)).toEqual([impostor]);
    expect(existsSync(policyPath(state))).toBe(true);
  }, 120_000);
});
