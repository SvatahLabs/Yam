/**
 * The display, through the command line and the service (CA-K05; wave 3a's
 * CA-K01 held the same clients to a wall).
 *
 * The command line and the service route every catalogue operation without a
 * list of their own, so `input` and `connect --display` reach the broker. Wave
 * 3a refused them for everyone before anything was dispatched; wave 3b decides
 * them: without a grant each is refused by the decision point, with its
 * sentence and a next step, from each client — an unattributed script on
 * pipes, the command line attributed to an agent (`YAM_PRINCIPAL`, as the
 * broker sets it on what it starts for one), and the service. The audit says
 * who asked, so the attribution is checked and not assumed. With a grant that
 * names scripts, a script's display connect reaches the display adapter, which
 * on a computer it has no driver for says so in a person's words. And "not
 * available in this version" is said nowhere. A broker and a registry of this
 * file's own (PA-21).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { discoverBroker, helloBroker, writePolicy } from "@svatah/yam-surface-control";
import { HELPER_START_MS } from "@svatah/yam-adapter-display";
import { connectToBroker } from "../src/commands/surface-control.js";
import { endWithThisProcess } from "./fixtures/ends-with.js";
import { endBroker, removeTree } from "./fixtures/end-broker.js";

const CLI = join(dirname(fileURLToPath(import.meta.url)), "..", "dist", "bin.js");
const io = { out: () => undefined, err: () => undefined };

let root: string;
let state: string;
let before: string | undefined;
let batch: string;

beforeAll(async () => {
  before = process.env["YAM_BROKER_STATE_DIR"];
  root = mkdtempSync(join(tmpdir(), "yam-display-decided-cli-"));
  state = join(root, "state");
  process.env["YAM_BROKER_STATE_DIR"] = state;
  // Ended with this file's process, or with the run, however either ends: killed part-way, the file left it running, re-parented to 1 (W4-80).
  endWithThisProcess({ stateDir: state });
  await connectToBroker(io, { registry: join(root, "registry") });
  batch = join(root, "batch.json");
  writeFileSync(batch, JSON.stringify({ events: [{ type: "click", at: { x: 10, y: 10 } }, { type: "type", text: "hello" }] }));
}, 60_000);

afterAll(() => {
  const broker = discoverBroker(state);
  endBroker(broker?.pid);
  if (before === undefined) delete process.env["YAM_BROKER_STATE_DIR"];
  else process.env["YAM_BROKER_STATE_DIR"] = before;
  removeTree(root);
});

/** Every operation entry the audit holds, as written. */
function operations(): Array<{ principal: { kind: string; id: string }; operation: { name: string }; outcome: string }> {
  const dir = join(state, "audit");
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((one) => one.endsWith(".jsonl"))
    .flatMap((one) => readFileSync(join(dir, one), "utf8").split("\n"))
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as { kind?: string })
    .filter((entry) => entry.kind === "operation") as never;
}

const CASES: ReadonlyArray<readonly string[]> = [
  ["surface", "connect", "--display", "primary", "--json"],
  ["surface", "connect", "--adapter", "display", "--json"],
  ["surface", "input", "--session", "s_anything", "--input", "BATCH", "--json"],
];

type CliAnswer = { status?: string; error?: { code?: string; message?: string; next?: { kind?: string } } };

function run(args: readonly string[], env: NodeJS.ProcessEnv, limitMs = 60_000): { code: number | null; answer: CliAnswer } {
  const began = Date.now();
  const ran = spawnSync(process.execPath, [CLI, ...args.map((one) => (one === "BATCH" ? batch : one))], { encoding: "utf8", env, timeout: limitMs });
  const text = `${ran.stdout}`.trim();
  let answer = {};
  try {
    answer = JSON.parse(text.slice(text.indexOf("{"))) as object;
  } catch {
    const ended = ran.signal === null ? `exit ${String(ran.status)}` : `ended by ${ran.signal} at the ${String(limitMs)} ms limit`;
    throw new Error(`not JSON (${ended}, after ${String(Date.now() - began)} ms): ${ran.stdout}${ran.stderr}`);
  }
  return { code: ran.status, answer };
}

/**
 * How long a connect that reaches the display adapter may take. On Windows it
 * starts the screen helper, whose PowerShell compiles its C# with `Add-Type`
 * at every start, to ask what this computer can do, and may start it again
 * for the session: each start is bounded by the helper's own
 * `HELPER_START_MS`, not by its 2 s watchdog. 60 s was enough only while that
 * watchdog killed a helper before it had started; on a busy runner two cold
 * starts and a node start took longer (CI run 50451627697).
 */
const REACHES_THE_ADAPTER_MS = 2 * HELPER_START_MS + 60_000;

/** The two display calls a script can make without a session: both need `screen.view` on the display. */
const CONNECTS = CASES.slice(0, 2);
const NOT_YET = /not available in this version/;

describe("the command line and the service, through the decision point (CA-K05)", () => {
  it.each(CONNECTS)("refuses an unattributed script without a grant: yam %s %s %s %s", (...args) => {
    const { code, answer } = run(args, process.env);
    expect(answer.status, JSON.stringify(answer)).toBe("refused");
    expect(answer.error?.code).toBe("PERMISSION_REQUIRED");
    expect(answer.error?.message).not.toMatch(NOT_YET);
    expect(answer.error?.next?.kind).toBeDefined();
    expect(code).not.toBe(0);
  });

  it("answers input on a session nobody opened as no such session, and never as not available", () => {
    const { code, answer } = run(CASES[2]!, process.env);
    expect(answer.status, JSON.stringify(answer)).toBe("failed");
    expect(answer.error?.code).toBe("SESSION_NOT_FOUND");
    expect(answer.error?.message).not.toMatch(NOT_YET);
    expect(code).not.toBe(0);
  });

  /*
   * CA-D06: the clipboard, a window and what is at a point reach the broker
   * from the command line, each on the session it names; on a session nobody
   * opened that is "no such session", never "not available". A pair the
   * person mistyped is refused before anything is sent.
   */
  it.each([
    ["surface", "clipboard", "--session", "s_anything", "--action", "read", "--json"],
    ["surface", "clipboard", "--session", "s_anything", "--action", "write", "--text", "hello", "--json"],
    ["surface", "window", "--session", "s_anything", "--action", "move", "--window", "0x1", "--to", "10,20", "--json"],
    ["surface", "window", "--session", "s_anything", "--action", "resize", "--at", "5,5", "--size", "800x600", "--json"],
    ["surface", "point", "--session", "s_anything", "--at", "10,20", "--json"],
  ])("reaches the broker: yam %s %s %s %s %s %s", (...args) => {
    const { code, answer } = run(args, process.env);
    expect(answer.status, JSON.stringify(answer)).toBe("failed");
    expect(answer.error?.code).toBe("SESSION_NOT_FOUND");
    expect(answer.error?.message).not.toMatch(NOT_YET);
    expect(code).not.toBe(0);
  });

  it("refuses a size or a point that is not two whole numbers before asking the broker", () => {
    const before = operations().length;
    for (const args of [
      ["surface", "window", "--session", "s_anything", "--action", "resize", "--window", "0x1", "--size", "800,600", "--json"],
      ["surface", "point", "--session", "s_anything", "--at", "ten,20", "--json"],
    ]) {
      const ran = spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", env: process.env, timeout: 60_000 });
      expect(ran.status).not.toBe(0);
      expect(`${ran.stdout}${ran.stderr}`).toMatch(/is two whole numbers/);
    }
    expect(operations().length).toBe(before);
  });

  /*
   * A grant that names scripts (design §3.5: an unattributed script reaches
   * the display only where one does), unattended for the display this broker
   * reaches and an hour, so no person view is needed: the connect is decided
   * and reaches the adapter. Linux, macOS and Windows each have a driver now,
   * so what comes back is the adapter's own answer, never a refusal.
   */
  it("with a grant naming scripts, reaches the display adapter, which says in a person's words what this computer can do", () => {
    const display = process.env["DISPLAY"] ?? "";
    const id = display === "" ? "primary" : display;
    const until = new Date(Date.now() + 3_600_000).toISOString();
    writePolicy(state, [
      {
        id: "g_scripts_see_the_screen",
        principal: "unattributed",
        permission: "screen.view",
        scope: ["*"],
        effect: "allow",
        lifetime: { kind: "until", until },
        attendance: { unattended: { display: id, until } },
        origin: "policy",
        createdBy: "You (terminal)",
        createdAt: new Date().toISOString(),
      },
    ]);
    try {
      const { answer } = run(CONNECTS[0]!.map((one) => (one === "primary" ? id : one)), process.env, REACHES_THE_ADAPTER_MS);
      expect(answer.error?.message ?? "").not.toMatch(NOT_YET);
      // On Linux, macOS and Windows (which has a driver now) the decision point lets it through to the adapter; whether a screen answers is this computer's.
      expect(answer.error?.code ?? "", JSON.stringify(answer)).not.toBe("PERMISSION_REQUIRED");
    } finally {
      writePolicy(state, []);
    }
  });

  // Each command line is a node start, about a second apiece on a Windows runner: more than the default 5 s in all.
  it("refuses the command line attributed to an agent, and the audit says it was the agent", async () => {
    const broker = discoverBroker(state)!;
    const { principal } = await helloBroker({
      url: broker.url,
      token: broker.token,
      instance: "display-not-yet-agent",
      hello: { kind: "agent", transport: "stdio", client: { name: "an agent with a shell" }, pid: process.pid },
    });
    const agent = (principal as { id: string; kind: string });
    expect(agent.kind).toBe("agent");
    for (const args of CONNECTS) {
      const { answer } = run(args, { ...process.env, YAM_PRINCIPAL: agent.id });
      expect(answer.status, `${args.join(" ")}: ${JSON.stringify(answer)}`).toBe("refused");
      expect(answer.error?.code).toBe("PERMISSION_REQUIRED");
      expect(answer.error?.message).not.toMatch(NOT_YET);
    }
    const byTheAgent = operations().filter((one) => one.principal.kind === "agent" && ["connect", "input"].includes(one.operation.name));
    expect(byTheAgent.map((one) => one.outcome)).toEqual(Array(CONNECTS.length).fill("refused PERMISSION_REQUIRED"));
  }, 30_000);

  it("refuses the service's routes, POST /sessions with a display and POST /sessions/:session/input", async () => {
    const project = join(root, "project");
    mkdirSync(join(project, "flows"), { recursive: true });
    writeFileSync(join(project, "yam.config.yaml"), `schemaVersion: "1.0.0"\nproject: "display"\nadapter: playwright\napp: { baseUrl: "http://127.0.0.1:9" }\n`, "utf8");
    const service: ChildProcess = spawn(process.execPath, [CLI, "serve", project, "--port", "0"], { env: { ...process.env, CI: "true" } });
    try {
      let buffer = "";
      const connection = await new Promise<{ url: string; token: string }>((done, fail) => {
        const timer = setTimeout(() => fail(new Error(`the service never said where it is: ${buffer}`)), 60_000);
        service.stdout?.on("data", (chunk) => {
          buffer += String(chunk);
          const match = /url=(\S+) token=(\S+)/.exec(buffer);
          if (match !== null) {
            clearTimeout(timer);
            done({ url: match[1]!, token: match[2]! });
          }
        });
      });
      const post = async (path: string, body: unknown) =>
        (await (
          await fetch(`${connection.url}${path}`, {
            method: "POST",
            headers: { authorization: `Bearer ${connection.token}`, "content-type": "application/json" },
            body: JSON.stringify(body),
          })
        ).json()) as { status?: string; error?: { code?: string; message?: string } };
      for (const [path, body] of [
        ["/sessions", { display: "primary" }],
        ["/sessions", { adapter: "display" }],
      ] as const) {
        const answer = await post(path, body);
        expect(answer.status, `${path} ${JSON.stringify(body)}: ${JSON.stringify(answer)}`).toBe("refused");
        expect(answer.error?.code).toBe("PERMISSION_REQUIRED");
        expect(answer.error?.message).not.toMatch(NOT_YET);
      }
      const input = await post("/sessions/s_anything/input", { events: [{ type: "key", keys: "ctrl+a" }] });
      expect(input.error?.message ?? "").not.toMatch(NOT_YET);
    } finally {
      service.kill("SIGTERM");
    }
  }, 120_000);
});
