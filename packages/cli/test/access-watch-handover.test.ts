/**
 * `yam access watch` hands the computer over, as Yam's window does (D2), and
 * says where a request asked in the agent's harness is asked (D1).
 *
 * Yam's window offered "Hand over until it disconnects" first under More
 * answers, and in the first row for a request that asks for a handover; the
 * watch offered neither, so a person who lives in a terminal could give a
 * handover only by typing `yam access approve <id> --handover` in another.
 * `[h]` sends the window's approve, with its handover, and the broker records
 * it as given in Yam. A request asked in the harness's prompt was listed with
 * nothing to say the person is asked there too.
 *
 * Run as a person, in a terminal of its own, against a broker and a registry
 * of this file's own; the agent is this process, introduced over HTTP.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { HANDOVER_PERMISSIONS } from "@svatah/yam-contract";
import { accessBroker, discoverBroker, type BrokerAddress } from "@svatah/yam-surface-control";
import { connectToBroker } from "../src/commands/surface-control.js";
import { answerKeys, answeredLine, approveLine, watchLines } from "../src/commands/access.js";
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
  root = mkdtempSync(join(tmpdir(), "yam-watch-handover-"));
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
  instance: `watch-handover-${name}-${String((introduced += 1))}`,
  hello: { kind: "agent", transport: "http", client: { name }, pid: process.pid },
});

async function ask(address: BrokerAddress, body: Record<string, unknown>): Promise<string> {
  const asked = await accessBroker(address, "POST", "/access/requests", body);
  const id = (asked.body as { request?: { id?: string } }).request?.id;
  expect(id, JSON.stringify(asked.body)).toMatch(/^ar_/);
  return id!;
}

const grantsOf = (): Array<{ principal: string; permission: string; scope: string[]; handover?: { via: string } }> =>
  (JSON.parse(asPerson("grants")) as { grants: Array<{ principal: string; permission: string; scope: string[]; handover?: { via: string } }> }).grants;

const REQUEST = { id: "ar_1", principal: "p", preview: ["drive TextEdit"], risk: "medium", status: "pending", asks: [{ permission: "app.drive", scope: ["TextEdit"] }] };

describe("the watch's keys for a handover (D2)", () => {
  it("offers [h] first after allow and no, as Yam's window offers it first under More answers", () => {
    const keys = answerKeys({}, true);
    expect(keys).toContain("[h] hand over until it disconnects");
    expect(keys.indexOf("[n] no")).toBeLessThan(keys.indexOf("[h]"));
    expect(keys.indexOf("[h]")).toBeLessThan(keys.indexOf("[A] allow always"));
    expect(keys.indexOf("[h]")).toBeLessThan(keys.indexOf("[N] no, for good"));
  });

  it("puts [h] in the place of [t] for a request that asks for a handover, with no other allow", () => {
    const keys = answerKeys({ handover: true, batch: "sha256:5f1c" }, true);
    expect(keys.trim().startsWith("[h] hand over until it disconnects")).toBe(true);
    for (const allow of ["[t]", "[o]", "[A]"]) expect(keys).not.toContain(allow);
    expect(keys).toContain("[n] no");
    expect(approveLine("ar_1", undefined, true).join(" ")).toContain("yam access approve ar_1 --handover");
    expect(approveLine("ar_1", undefined).join(" ")).not.toContain("--handover");
  });

  it("offers no handover for live view, which a handover never gives", () => {
    const keys = answerKeys({ batch: "sha256:5f1c", asks: [{ permission: "screen.live", scope: ["Safari"] }] }, true);
    expect(keys).not.toContain("[h]");
    for (const kept of ["[o] allow once", "[t] allow until it disconnects", "[n] no", "[A] allow always"]) expect(keys).toContain(kept);
  });

  it("says, once handed over, everything it gives and what it leaves as it was", () => {
    const said = answeredLine("h", "claude-code", REQUEST);
    expect(said).toMatch(/^Handed over until it disconnects: claude-code may see everything on your screen; .*start programs as you/);
    expect(said).toContain("Stop ends the handover");
  });
});

describe("the watch and a request asked in the harness (D1)", () => {
  it("says it is being asked in the harness's prompt, under the request", () => {
    const lines = watchLines({ ...REQUEST, askedIn: { harness: "claude-code" } }, { who: "claude-code", paired: false }, { columns: 80 });
    expect(lines.join(" ").replace(/\s+/g, " ")).toContain("Being asked in claude-code's prompt. You can answer it there, or here.");
    expect(watchLines(REQUEST, { who: "claude-code", paired: false }, {}).join(" ")).not.toContain("Being asked in");
  });
});

describe("yam access watch hands the computer over (D2)", () => {
  it.runIf(posix)("answers a request with [h]: the window's approve with its handover, recorded as given in Yam", async () => {
    const asker = agent("plain");
    const asked = await ask(asker, { asks: [{ permission: "app.drive", scope: ["TextEdit"] }], reason: "edit the notes" });
    const view = await watching();
    await view.seen(`approve ${asked}`);
    await view.seen("[h] hand over until it disconnects");
    // Past the guard on a request just shown (W1B-09).
    await new Promise((done) => setTimeout(done, 1_000));
    const at = view.output().length;
    const confirmFrom = view.output().length;
    view.press("h");
    // Confirmed with Return, a moment after the key (YB-57).
    await view.seen("Press Return to", confirmFrom);
    await new Promise((done) => setTimeout(done, 600));
    view.press("\r");
    await view.seen("Handed over until it disconnects: plain may see everything on your screen", at);
    const handed = grantsOf().filter((one) => one.handover?.via === "yam");
    expect(handed.map((one) => one.permission).sort()).toEqual([...HANDOVER_PERMISSIONS].sort());
    expect(handed.every((one) => one.scope.join() === "*")).toBe(true);
  }, 120_000);

  it.runIf(posix)("offers only [h] and no for a request that asks for a handover, and sends nothing on t", async () => {
    const asker = agent("asks-handover");
    const asked = await ask(asker, { handover: true, reason: "work on this computer" });
    const view = await watching();
    await view.seen(`approve ${asked} --handover`);
    const shown = view.output().slice(view.output().lastIndexOf("wants to:"));
    expect(shown).toContain("[h] hand over until it disconnects");
    expect(shown).not.toContain("[t] allow until it disconnects");
    await new Promise((done) => setTimeout(done, 1_000));
    const at = view.output().length;
    view.press("t");
    await view.seen("It asks for a handover", at);
    const waiting = JSON.parse(asPerson("requests")) as { requests: Array<{ id: string }> };
    expect(waiting.requests.map((one) => one.id), "t sent nothing").toContain(asked);
    const confirmFrom = view.output().length;
    view.press("h");
    // Confirmed with Return, a moment after the key (YB-57).
    await view.seen("Press Return to", confirmFrom);
    await new Promise((done) => setTimeout(done, 600));
    view.press("\r");
    await view.seen("Handed over until it disconnects: asks-handover may", at);
    // Its grants beside the first case's: the whole set again, for this agent, given in Yam.
    const handed = grantsOf().filter((one) => one.handover?.via === "yam");
    expect(new Set(handed.map((one) => one.principal)).size).toBe(2);
    expect(handed).toHaveLength(2 * HANDOVER_PERMISSIONS.length);
    const after = JSON.parse(asPerson("requests")) as { requests: Array<{ id: string }> };
    expect(after.requests.map((one) => one.id)).not.toContain(asked);
  }, 120_000);
});
