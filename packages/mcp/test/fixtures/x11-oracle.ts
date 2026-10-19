/**
 * The X11 display suite's oracle, as this package's end-to-end reaches it
 * (CA-K06): `packages/adapter-display/test/x11/oracle-client.py`, an X client
 * that imports nothing of Yam's and logs what the X server delivered to its
 * windows; and what is down, by the server's own word (`xinput query-state`).
 * The adapter's bench (`test/x11/bench.ts`) has the full set; this package
 * cannot import across its root, so these are the three it needs.
 */
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const ORACLE_CLIENT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "adapter-display", "test", "x11", "oracle-client.py");
/** The suite's drag and drop client (W3A-33): a source that drags as a toolkit does, and targets that log each drop. */
export const DND_CLIENT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "adapter-display", "test", "x11", "dnd-client.py");
const PYTHON = ["/usr/bin/python3", "/usr/local/bin/python3", "/bin/python3"].find((one) => existsSync(one));

/** Whether this run is the X11 suite's, on a server of its own, and if not, why. */
export function x11Here(): { ready: boolean; why?: string; display?: string } {
  if (process.platform !== "linux") return { ready: false, why: `the X11 driver is Linux's; this host is ${process.platform}` };
  if (process.env["YAM_X11_SUITE"] !== "1") return { ready: false, why: "it moves the pointer and presses keys on the whole server: node scripts/display-conformance.mjs runs it on one of its own" };
  const display = process.env["YAM_X11_DISPLAY"] ?? process.env["DISPLAY"];
  if (display === undefined || display === "") return { ready: false, why: "DISPLAY is not set: there is no X server to drive" };
  if (PYTHON === undefined) return { ready: false, why: "there is no python3 in a system location" };
  return { ready: true, display };
}

export type OracleEvent = { kind: string; x?: number; y?: number; button?: number; char?: string; keysym?: string };

/** One oracle client: one process, one application. */
export class OracleClient {
  private readonly lines: string[] = [];
  private readonly waiting: Array<(line: string) => void> = [];
  private seq = 0;
  pid = 0;

  private constructor(private readonly child: ChildProcessWithoutNullStreams) {
    createInterface({ input: child.stdout }).on("line", (line) => {
      const next = this.waiting.shift();
      if (next !== undefined) next(line);
      else this.lines.push(line);
    });
    child.stderr.on("data", (chunk) => process.stderr.write(`[oracle ${String(child.pid)}] ${String(chunk)}`));
  }

  /** The oracle client, or another of the suite's clients that speaks the same lines (`DND_CLIENT`). */
  static async start(display: string, script = ORACLE_CLIENT): Promise<OracleClient> {
    const env = { DISPLAY: display, PATH: "/usr/bin:/bin", ...(process.env["XAUTHORITY"] === undefined ? {} : { XAUTHORITY: process.env["XAUTHORITY"] }) };
    const client = new OracleClient(spawn(PYTHON ?? "python3", ["-I", script], { env, stdio: ["pipe", "pipe", "pipe"] }));
    const ready = JSON.parse(await client.next()) as { ready: boolean; pid: number; error?: string };
    if (!ready.ready) throw new Error(`the oracle client could not reach ${display}: ${ready.error ?? ""}`);
    client.pid = ready.pid;
    return client;
  }

  private next(): Promise<string> {
    const line = this.lines.shift();
    if (line !== undefined) return Promise.resolve(line);
    return new Promise((done, fail) => {
      const timer = setTimeout(() => fail(new Error(`oracle ${String(this.child.pid)} did not answer`)), 15_000);
      this.waiting.push((one) => {
        clearTimeout(timer);
        done(one);
      });
    });
  }

  async ask<T = Record<string, unknown>>(command: Record<string, unknown>): Promise<T> {
    const seq = (this.seq += 1);
    this.child.stdin.write(`${JSON.stringify({ ...command, seq })}\n`);
    for (;;) {
      const answer = JSON.parse(await this.next()) as Record<string, unknown>;
      if (answer["seq"] !== seq) continue;
      if (typeof answer["error"] === "string") throw new Error(`oracle ${command["op"] as string}: ${answer["error"]}`);
      return answer as T;
    }
  }

  async end(): Promise<void> {
    this.child.stdin.end();
    await new Promise<void>((done) => {
      const timer = setTimeout(() => {
        this.child.kill("SIGKILL");
        done();
      }, 2_000);
      this.child.once("exit", () => {
        clearTimeout(timer);
        done();
      });
    });
  }
}

/** What is down on the server, on every slave device, by `xinput query-state`; a device it cannot read throws. */
export function serverPressed(display: string): { keys: string[]; buttons: number[] } {
  const env = { ...process.env, DISPLAY: display };
  const listed = spawnSync("xinput", ["list", "--short"], { encoding: "utf8", env }).stdout ?? "";
  const slaves = [...listed.matchAll(/id=(\d+)\s+\[slave\s+(keyboard|pointer)/g)].map((m) => m[1]!);
  if (slaves.length === 0) throw new Error(`xinput listed no devices on ${display}`);
  const keys = new Set<string>();
  const buttons = new Set<number>();
  for (const id of slaves) {
    const read = spawnSync("xinput", ["query-state", id], { encoding: "utf8", env });
    if (read.status !== 0) throw new Error(`xinput query-state ${id}: ${(read.stderr ?? "").trim()}`);
    for (const m of read.stdout.matchAll(/key\[(\d+)\]=down/g)) keys.add(m[1]!);
    for (const m of read.stdout.matchAll(/button\[(\d+)\]=down/g)) buttons.add(Number(m[1]));
  }
  return { keys: [...keys].sort(), buttons: [...buttons].sort() };
}
