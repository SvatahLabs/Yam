/**
 * Step clocks: where the time of one computer-use step goes (the speed study,
 * 2026-12-18). Off unless `YAM_CLOCKS` names a file, or a test or bench sets a
 * sink; then each stage appends one JSON line — `{ t, pid, stage, ms, ... }` —
 * so the broker's and the MCP server's processes write to the same file.
 *
 * Off, a clocked stage costs one comparison: nothing is timed or written.
 * Nothing of the screen is ever written here, only names, sizes and times.
 */
import { appendFileSync } from "node:fs";
import { performance } from "node:perf_hooks";

export type ClockSink = (stage: string, ms: number, detail?: Readonly<Record<string, unknown>>) => void;

const fromEnv = (): ClockSink | undefined => {
  const path = process.env["YAM_CLOCKS"];
  if (path === undefined || path === "") return undefined;
  return (stage, ms, detail) => {
    try {
      appendFileSync(path, `${JSON.stringify({ t: Date.now(), pid: process.pid, stage, ms: Math.round(ms * 100) / 100, ...detail })}\n`);
    } catch {
      // A clock never fails a step.
    }
  };
};

let sink: ClockSink | undefined = fromEnv();

/** Sets where clocks go (undefined: off), and gives back what was set before. */
export function setClockSink(next: ClockSink | undefined): ClockSink | undefined {
  const before = sink;
  sink = next;
  return before;
}

export function clocking(): boolean {
  return sink !== undefined;
}

/** A stage measured elsewhere (a helper's own clocks), said as it is. */
export function tick(stage: string, ms: number, detail?: Readonly<Record<string, unknown>>): void {
  sink?.(stage, ms, detail);
}

export function clocked<T>(stage: string, run: () => T, detail?: (value: T) => Readonly<Record<string, unknown>>): T {
  if (sink === undefined) return run();
  const started = performance.now();
  const value = run();
  sink(stage, performance.now() - started, detail?.(value));
  return value;
}

export async function clockedAsync<T>(stage: string, run: () => Promise<T>, detail?: (value: T) => Readonly<Record<string, unknown>>): Promise<T> {
  if (sink === undefined) return await run();
  const started = performance.now();
  const value = await run();
  sink(stage, performance.now() - started, detail?.(value));
  return value;
}

/** A helper's own clocks, in milliseconds by stage, passed on with a prefix. */
export function helperClocks(prefix: string, clocks: unknown): void {
  if (sink === undefined || clocks === null || typeof clocks !== "object") return;
  for (const [stage, ms] of Object.entries(clocks as Record<string, unknown>)) if (typeof ms === "number") sink(`${prefix}.${stage}`, ms);
}
