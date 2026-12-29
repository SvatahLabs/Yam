/**
 * `yam access controls`, `yam access switch` and `yam access known` (D12,
 * W2U-90; computer-control design §5.4).
 *
 * A broker and a registry of this file's own. The person, in a terminal of
 * their own, turns Programs off; a script on pipes is then refused a program
 * the decision point allowed it a moment before, and is told which switch.
 * The person cannot set a name an agent gives itself to Allow from the command
 * line, and is told why; Ask and Deny they can. Only a person changes either:
 * the same commands on pipes are refused.
 *
 * Shown failing (the W2U-90 commit says how): with the name refusal taken out
 * of the broker's `known` route, "cannot set a name to Allow" exits 0. And
 * (W3B-41) before a shell or an interpreter was refused Allow, `yam access
 * known allow --program <this node>` exited 0 and stored it.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { NAME_NOT_ALLOWED, RUNS_CODE_NOT_ALLOWED } from "@svatah/yam-contract";
import { discoverBroker, readPolicy } from "@svatah/yam-surface-control";
import { connectToBroker } from "../src/commands/surface-control.js";
import { endWithThisProcess } from "./fixtures/ends-with.js";
import { endBroker, removeTree } from "./fixtures/end-broker.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const CLI = join(HERE, "..", "dist", "bin.js");
const RUN_IN_PTY = join(HERE, "..", "..", "surface-control", "test", "fixtures", "run-in-pty.py");
const io = { out: () => undefined, err: () => undefined };
const posix = process.platform === "linux" || process.platform === "darwin";

let root: string;
let state: string;
let registry: string;
let before: string | undefined;

beforeAll(async () => {
  if (!posix) return;
  before = process.env["YAM_BROKER_STATE_DIR"];
  root = mkdtempSync(join(tmpdir(), "yam-access-controls-"));
  state = join(root, "state");
  registry = join(root, "registry");
  process.env["YAM_BROKER_STATE_DIR"] = state;
  // Ended with this file's process, or with the run, however either ends: killed part-way, the file left its broker running, re-parented to 1 (W5-31).
  endWithThisProcess({ stateDir: state });
  await connectToBroker(io, { registry });
}, 60_000);

afterAll(() => {
  if (!posix) return;
  const broker = discoverBroker(state);
  endBroker(broker?.pid);
  if (before === undefined) delete process.env["YAM_BROKER_STATE_DIR"];
  else process.env["YAM_BROKER_STATE_DIR"] = before;
  removeTree(root);
});

/** The command line as the person types it, in a terminal of its own; standard error to a file, so the terminal carries standard output alone. */
function asPerson(args: readonly string[]): Promise<{ out: string; err: string; code: number | null }> {
  const errFile = join(root, `err-${String(Math.random()).slice(2)}`);
  return new Promise((done) => {
    const child = spawn("python3", ["-I", RUN_IN_PTY, "/bin/sh", "-c", 'exec "$@" 2>"$YAM_TEST_ERR"', "sh", process.execPath, CLI, ...args, "--registry", registry], {
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, YAM_TEST_ERR: errFile },
    });
    let out = "";
    child.stdout.on("data", (chunk) => (out += String(chunk)));
    child.stderr.on("data", (chunk) => (out += String(chunk)));
    const timer = setTimeout(() => child.kill("SIGKILL"), 30_000);
    child.on("exit", (code) => {
      clearTimeout(timer);
      let err = "";
      try {
        err = readFileSync(errFile, "utf8");
      } catch {
        // Nothing written.
      }
      done({ out: out.replace(/\r\n/g, "\n"), err, code });
    });
  });
}

/** A script's command line, on pipes. */
function onPipes(args: readonly string[]): { out: string; err: string; code: number | null } {
  // `yam access` takes the registry of this file's own; `yam surface` finds this file's broker by its state.
  const ran = spawnSync(process.execPath, [CLI, ...args, ...(args[0] === "access" ? ["--registry", registry] : [])], { encoding: "utf8", timeout: 60_000 });
  return { out: ran.stdout, err: ran.stderr, code: ran.status };
}

describe.skipIf(!posix)("what Yam may control, from the command line (D12)", () => {
  it("lists every switch at Ask and no known program, in a person's words", async () => {
    const listed = await asPerson(["access", "controls"]);
    expect(listed.code, listed.out + listed.err).toBe(0);
    expect(listed.out).toContain("What Yam may control:");
    for (const name of ["The screen", "The pointer", "The keyboard", "The clipboard", "Windows", "Programs", "Apps"]) expect(listed.out).toMatch(new RegExp(`${name} +Ask`));
    expect(listed.out).toContain("Anything not listed: Ask.");
  }, 60_000);

  it("turns Programs off, and a script is then refused a program it was allowed, told which switch", async () => {
    // Allowed by default to a script (D4), and decided: the program is only named, never started, when refused.
    const turned = await asPerson(["access", "switch", "programs", "off"]);
    expect(turned.code, turned.out + turned.err).toBe(0);
    expect(turned.out).toContain("Programs: Off. No agent may, whatever it was allowed.");
    expect(readPolicy(state).switches).toEqual({ programs: "off" });
    const refused = onPipes(["surface", "connect", "--adapter", "process", "--app", "/bin/echo", "--json"]);
    const answer = JSON.parse(refused.out.slice(refused.out.indexOf("{"))) as { status: string; error?: { message?: string; details?: { kind?: string } } };
    expect(answer.status, refused.out + refused.err).toBe("refused");
    expect(answer.error?.details?.kind).toBe("off");
    expect(answer.error?.message).toMatch(/^Programs is turned off on Access/);
    expect(refused.code).not.toBe(0);
    const back = await asPerson(["access", "switch", "programs", "ask"]);
    expect(back.code).toBe(0);
    expect(readPolicy(state).switches).toEqual({});
  }, 60_000);

  it("does not offer live view where there is no Yam app to take a clip, and never sets it to Allowed", async () => {
    expect((await asPerson(["access", "controls"])).out).not.toContain("Live view");
    const on = await asPerson(["access", "switch", "live-view", "ask"]);
    expect(on.code, on.out + on.err).not.toBe(0);
    expect(on.out + on.err).toContain("Nothing was changed.");
    const allowed = await asPerson(["access", "switch", "live-view", "allowed"]);
    expect(allowed.code).not.toBe(0);
    expect((allowed.out + allowed.err).replace(/\s+/g, " ")).toContain("Live view is Off or Ask");
    expect(readPolicy(state).liveView).toBeUndefined();
  }, 60_000);

  it("cannot set a name an agent gives itself to Allow, and says why; Ask and Deny it can", async () => {
    const allow = await asPerson(["access", "known", "allow", "--name", "Claude Code"]);
    expect(allow.code, allow.out + allow.err).not.toBe(0);
    // A refusal says why on standard error (W5-1616).
    expect(allow.err.replace(/\s+/g, " ")).toContain(NAME_NOT_ALLOWED);
    expect(readPolicy(state).known).toEqual([]);
    const deny = await asPerson(["access", "known", "deny", "--name", "Claude Code"]);
    expect(deny.code, deny.out + deny.err).toBe(0);
    expect(deny.out).toContain("Claude Code: Deny");
    const kept = readPolicy(state).known;
    expect(kept.map((one) => [one.identity.kind, one.effect])).toEqual([["name", "deny"]]);
    const forgot = await asPerson(["access", "known", "--forget", kept[0]!.id]);
    expect(forgot.code, forgot.out + forgot.err).toBe(0);
    expect(readPolicy(state).known).toEqual([]);
  }, 60_000);

  it("cannot set a shell or an interpreter to Allow by its path, and says why; Ask it can, and an Allow a policy holds for one reads as Ask", async () => {
    // This node, and the system's shell: each runs whatever it is handed (macOS checks their signatures, which verify).
    for (const program of [process.execPath, "/bin/sh"]) {
      const allow = await asPerson(["access", "known", "allow", "--program", program]);
      expect(allow.code, `${program}: ${allow.out}${allow.err}`).not.toBe(0);
      expect(allow.err.replace(/\s+/g, " ")).toContain(RUNS_CODE_NOT_ALLOWED);
    }
    expect(readPolicy(state).known).toEqual([]);
    const ask = await asPerson(["access", "known", "ask", "--program", process.execPath]);
    expect(ask.code, ask.out + ask.err).toBe(0);
    expect(ask.out).toContain("node: Ask");
    const kept = readPolicy(state).known;
    expect(kept.map((one) => [one.identity.kind, one.effect])).toEqual([["executable", "ask"]]);
    // A policy written before Yam refused it says Allow: the person reads that it is Ask, and why.
    const policyPath = join(state, "access", "policy.json");
    const policy = JSON.parse(readFileSync(policyPath, "utf8")) as { known: Array<Record<string, unknown>> };
    writeFileSync(policyPath, JSON.stringify({ ...policy, known: policy.known.map((one) => ({ ...one, effect: "allow" })) }), { mode: 0o600 });
    expect(readPolicy(state).known[0]?.identity).toEqual({ kind: "executable", path: realpathSync(process.execPath), ...(kept[0]!.identity.kind === "executable" && kept[0]!.identity.signer !== undefined ? { signer: kept[0]!.identity.signer } : {}) });
    const listed = await asPerson(["access", "controls"]);
    expect(listed.code, listed.out + listed.err).toBe(0);
    const said = listed.out.replace(/\s+/g, " ");
    expect(said).toMatch(/ node Ask /);
    expect(said).toContain(`Your settings say Allow for it, and Yam reads it as Ask: ${RUNS_CODE_NOT_ALLOWED}`);
    const forgot = await asPerson(["access", "known", "--forget", kept[0]!.id]);
    expect(forgot.code, forgot.out + forgot.err).toBe(0);
    expect(readPolicy(state).known).toEqual([]);
  }, 90_000);

  it("refuses a script that tries to change either", () => {
    for (const args of [["access", "switch", "screen", "allowed", "--json"], ["access", "known", "ask", "--name", "a script", "--json"]]) {
      const tried = onPipes(args);
      expect(tried.code, tried.out + tried.err).not.toBe(0);
    }
    expect(readPolicy(state).switches).toEqual({});
    expect(readPolicy(state).known).toEqual([]);
  });
});
