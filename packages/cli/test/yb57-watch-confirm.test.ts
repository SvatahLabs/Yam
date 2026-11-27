/**
 * YB-57 (the 0.2.2 guest UAT, T8): no run of ordinary typing gives access in
 * `yam access watch`. A key that allows, hands over or refuses for good opens
 * a line that names what it does and to whom; only Return, not straight
 * after the key, sends it; any other key cancels it and does nothing else.
 * No, this once, stays one key.
 *
 * Run as a person, in a terminal of its own, against a broker and a registry
 * of this file's own; the agent is this process, introduced over HTTP.
 *
 * Shown failing on f168e8aa: `t` allowed at once, and "watch" typed over a
 * request allowed it.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { accessBroker, discoverBroker, type BrokerAddress } from "@svatah/yam-surface-control";
import { connectToBroker } from "../src/commands/surface-control.js";
import { RETURN_CONFIRMS, confirmWatchLine } from "../src/commands/access.js";
import { endWithThisProcess } from "./fixtures/ends-with.js";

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
  root = mkdtempSync(join(tmpdir(), "yam-watch-yb57-"));
  state = join(root, "state");
  registry = join(root, "registry");
  process.env["YAM_BROKER_STATE_DIR"] = state;
  // Ended with this file's process, or with the run, however either ends (W4-80).
  endWithThisProcess({ stateDir: state });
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
    while (!out.replace(/\r\n/g, "\n").slice(after).includes(text)) {
      if (Date.now() > until) throw new Error(`yam access watch never showed "${text}":\n${out}`);
      await new Promise((done) => setTimeout(done, 50));
    }
  };
  await seen("Watching for requests");
  return { output: () => out.replace(/\r\n/g, "\n"), press: (key) => child.stdin.write(key), seen };
}

let introduced = 0;
/** This process, introduced as an agent over HTTP, with no form: its only place is Yam's window and this watch. */
const agent = (name: string): BrokerAddress => ({
  ...broker,
  instance: `watch-yb57-${name}-${String((introduced += 1))}`,
  hello: { kind: "agent", transport: "http", client: { name }, pid: process.pid },
});

async function ask(address: BrokerAddress, body: Record<string, unknown>): Promise<string> {
  const asked = await accessBroker(address, "POST", "/access/requests", body);
  const id = (asked.body as { request?: { id?: string } }).request?.id;
  expect(id, JSON.stringify(asked.body)).toMatch(/^ar_/);
  return id!;
}

const waitingNow = (): string[] => (JSON.parse(asPerson("requests")) as { requests: Array<{ id: string }> }).requests.map((one) => one.id);
const pause = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));
/** Typed as a person types: a key at a time, about a tenth of a second apart. */
async function type(view: { press: (key: string) => void }, text: string): Promise<void> {
  for (const key of text) {
    view.press(key);
    await pause(100);
  }
}

describe("the watch's confirm line (YB-57)", () => {
  it("names what the key does and to whom, and the one key that sends it", () => {
    const request = { preview: ["drive TextEdit"], asks: [{ permission: "app.drive", scope: ["TextEdit"] }] };
    expect(confirmWatchLine("t", "plain", request)).toMatch(/^ {2}Allow plain to .*TextEdit until it disconnects\? Press Return to allow; any other key cancels\.$/);
    expect(confirmWatchLine("h", "plain", request)).toContain("Hand this computer over to plain until it disconnects?");
    expect(confirmWatchLine("N", "plain", request)).toContain("Refuse plain for good");
    expect(confirmWatchLine("n", "plain", request)).toBeUndefined();
    expect(RETURN_CONFIRMS).toContain("Each answer but [n] asks you to press Return");
  });
});

describe("yam access watch takes no answer from typing (YB-57)", () => {
  it.runIf(posix)("answers nothing when a person types a command and Return over a request", async () => {
    const asked = await ask(agent("typed-over"), { asks: [{ permission: "app.drive", scope: ["TextEdit"] }], reason: "edit the notes" });
    const view = await watching();
    await view.seen(`approve ${asked}`);
    await view.seen("Each answer but [n] asks you to press Return");
    await pause(1_000);
    const at = view.output().length;
    await type(view, "yam ui --at\r");
    await pause(800);
    expect(waitingNow(), "typing answered the request").toContain(asked);
    expect(view.output().slice(at)).toContain("Nothing was allowed");
    expect(view.output().slice(at)).not.toContain("Allowed until it disconnects");
    // The `t` and Return of "--at" and Return came in one breath; a deliberate t, a pause and Return allow it.
    const then = view.output().length;
    view.press("t");
    await view.seen("Press Return to allow", then);
    await pause(600);
    view.press("\r");
    await view.seen("Allowed until it disconnects: typed-over may", then);
    expect(waitingNow()).not.toContain(asked);
  }, 120_000);

  it.runIf(posix)("cancels on any key but Return, which does nothing else, and on t then Return in one burst", async () => {
    const asked = await ask(agent("cancelled"), { asks: [{ permission: "app.drive", scope: ["TextEdit"] }], reason: "edit the notes" });
    const view = await watching();
    await view.seen(`approve ${asked}`);
    await pause(1_000);
    const at = view.output().length;
    view.press("t");
    await view.seen("Press Return to allow", at);
    await pause(600);
    view.press("n");
    await view.seen("a key other than Return came after t", at);
    await pause(300);
    expect(waitingNow(), "the n that cancelled also refused").toContain(asked);
    view.press("t\r");
    await view.seen("Return came right after t", at);
    await pause(300);
    expect(waitingNow()).toContain(asked);
    // Out of the next case's way: it is the first that waits until answered.
    asPerson("deny", asked);
  }, 120_000);

  it.runIf(posix)("asks for Return before no for good, and refuses at once with n", async () => {
    const asker = agent("refused");
    const first = await ask(asker, { asks: [{ permission: "app.drive", scope: ["TextEdit"] }], reason: "edit the notes" });
    const view = await watching();
    await view.seen(`approve ${first}`);
    await pause(1_000);
    const at = view.output().length;
    view.press("N");
    await view.seen("Press Return to refuse", at);
    expect(waitingNow()).toContain(first);
    view.press("x");
    await view.seen("Nothing was refused", at);
    view.press("n");
    await view.seen("Refused: refused may not", at);
    expect(waitingNow()).not.toContain(first);
  }, 120_000);
});
