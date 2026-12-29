/**
 * The speed study's step bench (2026-12-18): one computer-use step, end to
 * end, over MCP stdio on an X server of its own, with every stage's clock.
 *
 * Runs only with YAM_BENCH=1 on a suite display (YAM_X11_SUITE=1, as
 * `scripts/display-conformance.mjs` sets it): it clicks on the whole server.
 * YAM_CLOCKS names the file the broker's and the MCP server's stage clocks
 * go to; this file adds the client's own round trip of each tool call to it.
 *
 * YAM_BENCH_BACKDROP names a 1920×1080 PNG of a real desktop: ImageMagick's
 * `display` shows it full screen under the oracle's window and is granted
 * `screen.view`, so the frame's encoder sees real content rather than one
 * flat colour.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn, type ChildProcess } from "node:child_process";
import { appendFileSync, readlinkSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { performance } from "node:perf_hooks";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { writePolicy, type Grant } from "@svatah/yam-surface-control";
import { OracleClient, x11Here } from "./fixtures/x11-oracle.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const here = x11Here();
const RUNS = Number(process.env["YAM_BENCH_RUNS"] ?? 12);
const CLOCKS = process.env["YAM_CLOCKS"];
const LABEL = process.env["YAM_BENCH_LABEL"] ?? "baseline";

type ToolAnswer = { content: Array<{ type: string; text?: string; data?: string }>; isError?: boolean };

let oracle: OracleClient;
let window: { id: string; box: number[] };
let client: Client;
let backdrop: ChildProcess | undefined;

beforeAll(async () => {
  if (!here.ready || process.env["YAM_BENCH"] !== "1") return;
  const shown = process.env["YAM_BENCH_BACKDROP"];
  if (shown !== undefined) {
    backdrop = spawn("display", ["-geometry", "+0+0", "-immutable", shown], { env: { ...process.env, DISPLAY: here.display! }, stdio: "ignore" });
    await new Promise((done) => setTimeout(done, 1500));
  }
  oracle = await OracleClient.start(here.display!);
  window = await oracle.ask<{ id: string; box: number[] }>({ op: "open", box: [100, 100, 400, 300], colour: 0x2266aa, title: "the oracle" });
  const until = new Date(Date.now() + 3_600_000).toISOString();
  const grant = (permission: Grant["permission"]): Grant => ({
    id: `g_bench_${permission.replace(/\./g, "_")}`,
    principal: "agent:*",
    permission,
    scope: [basename(readlinkSync(`/proc/${String(oracle.pid)}/exe`))],
    effect: "allow",
    lifetime: { kind: "until", until },
    attendance: { unattended: { display: here.display!, until } },
    origin: "policy",
    createdBy: "the speed bench",
    createdAt: new Date().toISOString(),
  });
  const seen: Grant[] = backdrop?.pid === undefined ? [] : [{ ...grant("screen.view"), id: "g_bench_backdrop", scope: [basename(readlinkSync(`/proc/${String(backdrop.pid)}/exe`))] }];
  writePolicy(String(process.env["YAM_BROKER_STATE_DIR"]), [grant("screen.view"), grant("input.pointer"), grant("input.keyboard"), ...seen]);
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [join(ROOT, "packages", "mcp", "dist", "bin.js"), "--profile", "computer"],
    cwd: ROOT,
    stderr: "ignore",
    env: process.env as Record<string, string>,
  });
  client = new Client({ name: "speed-bench", version: "0" });
  await client.connect(transport);
}, 60_000);

afterAll(async () => {
  if (!here.ready || process.env["YAM_BENCH"] !== "1") return;
  await client?.close().catch(() => undefined);
  await oracle?.end();
  backdrop?.kill();
  writePolicy(String(process.env["YAM_BROKER_STATE_DIR"]), []);
});

const note = (stage: string, ms: number, detail: Record<string, unknown> = {}): void => {
  if (CLOCKS !== undefined) appendFileSync(CLOCKS, `${JSON.stringify({ t: Date.now(), pid: process.pid, stage, ms: Math.round(ms * 100) / 100, label: LABEL, ...detail })}\n`);
};

async function timed(name: string, args: Record<string, unknown>): Promise<ToolAnswer> {
  note(`mark.${name}`, 0, { phase: "begin" });
  const at = performance.now();
  const answer = (await client.callTool({ name, arguments: args })) as ToolAnswer;
  const image = answer.content.find((one) => one.type === "image");
  note(`client.${name}${args["screenshot"] === false ? ".noshot" : ""}`, performance.now() - at, { imageChars: image?.data?.length ?? 0 });
  return answer;
}

describe.skipIf(!here.ready || process.env["YAM_BENCH"] !== "1")("one step's clocks over MCP (speed study)", () => {
  it("screenshot, click with its settled screenshot, click without one", async () => {
    await timed("computer_screenshot", {});
    await timed("computer_screenshot", {});
    for (let run = 0; run < RUNS; run += 1) {
      const shot = await timed("computer_screenshot", {});
      expect(shot.isError, JSON.stringify(shot.content[0])).toBeFalsy();
      const envelope = JSON.parse(shot.content.find((one) => one.type === "text")?.text ?? "{}") as { result?: { frame?: { origin: { x: number; y: number }; scale: number } } };
      const frame = envelope.result!.frame!;
      const point = (x: number, y: number): [number, number] => [Math.round((x - frame.origin.x) / frame.scale), Math.round((y - frame.origin.y) / frame.scale)];
      const clicked = await timed("computer_left_click", { coordinate: point(200 + run, 180) });
      expect(clicked.content.some((one) => one.type === "image")).toBe(true);
      await timed("computer_left_click", { coordinate: point(210 + run, 190), screenshot: false });
    }
    expect(window.id).toBeTruthy();
  }, 600_000);
});
