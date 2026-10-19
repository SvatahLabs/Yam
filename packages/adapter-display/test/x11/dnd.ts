/**
 * dnd-client.py's other side: one process, one application (W3A-33, W3A-37).
 */
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { findPython } from "../../src/drivers/x11.js";
import { xEnv } from "./bench.js";

const CLIENT = join(dirname(fileURLToPath(import.meta.url)), "dnd-client.py");

export interface Logged {
  readonly kind: string;
  readonly window: string;
  readonly keysym?: string;
  readonly to?: string;
  readonly from?: string;
}

export class DndClient {
  private readonly lines: string[] = [];
  private readonly waiting: Array<(line: string) => void> = [];
  private seq = 0;
  pid = 0;
  private constructor(readonly child: ChildProcessWithoutNullStreams) {
    createInterface({ input: child.stdout }).on("line", (line) => {
      const next = this.waiting.shift();
      if (next !== undefined) next(line);
      else this.lines.push(line);
    });
  }
  static async start(display: string): Promise<DndClient> {
    const child = spawn(findPython() ?? "python3", ["-I", CLIENT], { env: xEnv(display), stdio: ["pipe", "pipe", "pipe"] });
    const client = new DndClient(child);
    const ready = JSON.parse(await client.next()) as { ready: boolean; pid: number };
    client.pid = ready.pid;
    return client;
  }
  private next(): Promise<string> {
    const line = this.lines.shift();
    if (line !== undefined) return Promise.resolve(line);
    return new Promise((done) => this.waiting.push(done));
  }
  async ask<T = Record<string, unknown>>(command: Record<string, unknown>): Promise<T> {
    const seq = (this.seq += 1);
    this.child.stdin.write(`${JSON.stringify({ ...command, seq })}\n`);
    for (;;) {
      const answer = JSON.parse(await this.next()) as Record<string, unknown>;
      if (answer["seq"] === seq) return answer as T;
    }
  }
  async open(box: [number, number, number, number], role: "source" | "target"): Promise<{ id: string; x: number; y: number }> {
    const opened = await this.ask<{ id: string }>({ op: "open", box, role });
    await new Promise((done) => setTimeout(done, 300));
    const where = await this.ask<{ x: number; y: number }>({ op: "where", id: opened.id });
    return { id: opened.id, x: where.x, y: where.y };
  }
  async log(): Promise<Logged[]> {
    return (await this.ask<{ events: Logged[] }>({ op: "log" })).events;
  }
  end(): void {
    this.child.stdin.end();
    this.child.kill("SIGKILL");
  }
}
