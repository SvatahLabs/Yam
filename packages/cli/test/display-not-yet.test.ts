/**
 * Nothing reaches the display before wave 3b, through the command line and
 * the service (CA-K01; the owner's answer of 2026-10-12).
 *
 * The command line and the service route every catalogue operation without a
 * list of their own, so `input` and `connect --display` reach the broker as
 * soon as they are in the catalogue. The broker refuses them before anything
 * is dispatched; this is that refusal as a person reads it from each client:
 * an unattributed script on pipes, the command line attributed to an agent
 * (`YAM_PRINCIPAL`, as the broker sets it on what it starts for one), and the
 * service. The audit says who asked, so the attribution is checked and not
 * assumed. A broker and a registry of this file's own (PA-21).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DISPLAY_NOT_YET, discoverBroker, helloBroker } from "@svatah/yam-surface-control";
import { connectToBroker } from "../src/commands/surface-control.js";

const CLI = join(dirname(fileURLToPath(import.meta.url)), "..", "dist", "bin.js");
const io = { out: () => undefined, err: () => undefined };

let root: string;
let state: string;
let before: string | undefined;
let batch: string;

beforeAll(async () => {
  before = process.env["YAM_BROKER_STATE_DIR"];
  root = mkdtempSync(join(tmpdir(), "yam-display-not-yet-cli-"));
  state = join(root, "state");
  process.env["YAM_BROKER_STATE_DIR"] = state;
  await connectToBroker(io, { registry: join(root, "registry") });
  batch = join(root, "batch.json");
  writeFileSync(batch, JSON.stringify({ events: [{ type: "click", at: { x: 10, y: 10 } }, { type: "type", text: "hello" }] }));
}, 60_000);

afterAll(() => {
  const broker = discoverBroker(state);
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

function run(args: readonly string[], env: NodeJS.ProcessEnv): { code: number | null; answer: { status?: string; error?: { code?: string; message?: string } } } {
  const ran = spawnSync(process.execPath, [CLI, ...args.map((one) => (one === "BATCH" ? batch : one))], { encoding: "utf8", env, timeout: 60_000 });
  const text = `${ran.stdout}`.trim();
  let answer = {};
  try {
    answer = JSON.parse(text.slice(text.indexOf("{"))) as object;
  } catch {
    throw new Error(`not JSON (exit ${String(ran.status)}): ${ran.stdout}${ran.stderr}`);
  }
  return { code: ran.status, answer };
}

describe("the command line and the service refuse the display (CA-K01)", () => {
  it.each(CASES)("refuses an unattributed script: yam %s %s %s %s", (...args) => {
    const { code, answer } = run(args, process.env);
    expect(answer.status, JSON.stringify(answer)).toBe("refused");
    expect(answer.error?.code).toBe("UNSUPPORTED_OPERATION");
    expect(answer.error?.message).toBe(DISPLAY_NOT_YET);
    expect(code).not.toBe(0);
  });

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
    for (const args of CASES) {
      const { answer } = run(args, { ...process.env, YAM_PRINCIPAL: agent.id });
      expect(answer.status, `${args.join(" ")}: ${JSON.stringify(answer)}`).toBe("refused");
      expect(answer.error?.message).toBe(DISPLAY_NOT_YET);
    }
    const byTheAgent = operations().filter((one) => one.principal.kind === "agent" && ["connect", "input"].includes(one.operation.name));
    expect(byTheAgent.map((one) => one.outcome)).toEqual(Array(CASES.length).fill("refused UNSUPPORTED_OPERATION"));
  });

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
        ["/sessions/s_anything/input", { events: [{ type: "key", keys: "ctrl+a" }] }],
      ] as const) {
        const answer = await post(path, body);
        expect(answer.status, `${path} ${JSON.stringify(body)}: ${JSON.stringify(answer)}`).toBe("refused");
        expect(answer.error?.message).toBe(DISPLAY_NOT_YET);
      }
    } finally {
      service.kill("SIGTERM");
    }
  }, 120_000);
});
