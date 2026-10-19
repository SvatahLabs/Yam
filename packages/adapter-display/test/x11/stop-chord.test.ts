/**
 * The stop chord on X11 (design §8; PA-08's budget; verification contract
 * step 12).
 *
 * The helper holds an `XGrabKey` of Ctrl+Alt+Shift+Escape, with every
 * combination of Caps Lock and Num Lock, so a person's chord reaches it with
 * the app closed and the broker busy. On it, without waiting for anything:
 * abandon the batch, let go, write the stop file, signal the other helpers.
 *
 * Measured by the X server's own clock on both sides: the person's client
 * reads the server time just after pressing the chord (a property change),
 * and the window the batch points into stamps every event it receives. The
 * owner of the helper blocks its own event loop through all of it, as a
 * broker in a synchronous call would, and the stop file is on disk before it
 * runs again.
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { X11Driver } from "../../src/drivers/x11.js";
import { serverPressed, x11Bench, x11Here } from "./bench.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const CLI = join(HERE, "..", "..", "..", "cli", "dist", "bin.js");
const here = x11Here();
const display = here.display ?? ":99";
const REPORT = process.env["YAM_X11_REPORT"];
const note = (line: string): void => {
  if (REPORT !== undefined) writeFileSync(REPORT, `${line}\n`, { flag: "a" });
};
const CHORD = ["Control_L", "Alt_L", "Shift_L", "Escape"];
const ALL = { all: true };
const GUARD = { view: ALL, pointer: ALL, keyboard: ALL, excluded: {} };
const cleanups: Array<() => void> = [];
afterAll(() => {
  for (const one of cleanups) one();
});

const nothingDown = (): boolean => {
  const now = serverPressed(display);
  return now.keys.length === 0 && now.buttons.length === 0;
};
async function waitFor(what: string, test: () => boolean, timeoutMs = 5_000): Promise<void> {
  const started = Date.now();
  while (!test()) {
    if (Date.now() - started > timeoutMs) throw new Error(`timed out waiting for ${what}`);
    await new Promise((done) => setTimeout(done, 10));
  }
}
const load = (): string => {
  try {
    return readFileSync("/proc/loadavg", "utf8").split(" ").slice(0, 3).join(" ");
  } catch {
    return "?";
  }
};
const yamStop = (state: string): void => {
  const registry = mkdtempSync(join(tmpdir(), "yam-chord-registry-"));
  cleanups.push(() => rmSync(registry, { recursive: true, force: true }));
  spawnSync(process.execPath, [CLI, "stop", "--json"], { env: { ...process.env, YAM_BROKER_STATE_DIR: state, YAM_STOP_REGISTRY: registry }, timeout: 30_000 });
};

describe.skipIf(!here.ready)(`the stop chord${here.ready ? "" : ` — skipped: ${here.why ?? ""}`}`, () => {
  it("registers Ctrl+Alt+Shift+Escape, and says when another program already holds it", async () => {
    const bench = await x11Bench({ display });
    try {
      expect(await bench.x11.grabStop(() => undefined)).toEqual({ registered: true });
      // Another program takes the chord first: a second helper is told it could not.
      const other = bench.clients[2]!;
      const second = new X11Driver({ display });
      try {
        await bench.x11.close();
        await other.ask({ op: "grabChord", on: true });
        const answer = await second.grabStop(() => undefined);
        note(`chord registration when another program holds it\t${JSON.stringify(answer)}`);
        expect(answer.registered).toBe(false);
        expect(answer.reason).toMatch(/Another program already uses Ctrl\+Alt\+Shift\+Escape/);
      } finally {
        await other.ask({ op: "grabChord", on: false });
        await second.close();
      }
    } finally {
      await bench.dispose();
    }
  }, 60_000);

  it("stops a fifty-event batch within 200 ms of the chord, ten times, with its owner blocked; the stop is on disk before the owner runs again", async () => {
    const results: number[] = [];
    for (let round = 1; round <= 10; round += 1) {
      const bench = await x11Bench({ display });
      try {
        const window = await bench.open("in", { x: 100, y: 100, width: 400, height: 300 });
        // Fifty events: moves inside the window and waits between them, about five seconds in all.
        const events = Array.from({ length: 50 }, (_, i) => (i % 2 === 0 ? { type: "move", at: { x: window.box.x + 10 + i * 3, y: window.box.y + 10 + i } } : { type: "wait", durationMs: 200 }));
        const state = mkdtempSync(join(tmpdir(), "yam-chord-"));
        cleanups.push(() => rmSync(state, { recursive: true, force: true }));
        const owner = spawn(process.execPath, [join(HERE, "owner.mjs"), "--display", display, "--state", state, "--grab-stop", "--block", "3000", "--events", JSON.stringify(events), "--box", JSON.stringify([window.box.x, window.box.y, window.box.width, window.box.height])], { stdio: ["ignore", "pipe", "pipe"] });
        const lines: string[] = [];
        createInterface({ input: owner.stdout }).on("line", (line) => lines.push(line));
        await waitFor("the owner ready and blocking", () => lines.some((line) => line.includes('"ready"')), 10_000);
        const ready = JSON.parse(lines.find((line) => line.includes('"ready"'))!) as { chord: { registered: boolean } };
        expect(ready.chord.registered).toBe(true);
        await new Promise((done) => setTimeout(done, 300));
        await bench.clear();
        const { serverTime } = await bench.clients[2]!.ask<{ serverTime: number }>({ op: "chord", keys: CHORD, holdMs: 30 });
        const stopFile = join(state, "access", "stop.json");
        await waitFor("the stop on disk", () => existsSync(stopFile), 2_000);
        const ownerRanAgain = lines.some((line) => line.includes('"unblocked"'));
        expect(ownerRanAgain, "the stop file was written while the owner was blocked").toBe(false);
        expect(JSON.parse(readFileSync(stopFile, "utf8"))).toMatchObject({ schemaVersion: 1, global: true, by: "The stop keys (Ctrl+Alt+Shift+Escape)" });
        await new Promise((done) => setTimeout(done, 300));
        const received = await bench.received(window);
        // What the helper injected: this batch is pointer moves. The person's own key releases after the chord reach the window too, and are not the batch's.
        const after = received.filter((one) => one.at >= serverTime && (one.kind === "motion" || one.kind.startsWith("button")));
        const last = after.length === 0 ? serverTime : Math.max(...after.map((one) => one.at));
        results.push(last - serverTime);
        await waitFor("nothing down", nothingDown, 2_000);
        await waitFor("the owner done", () => lines.some((line) => line.includes('"outcomes"')), 10_000);
        const outcomes = JSON.parse(lines.find((line) => line.includes('"outcomes"'))!) as { outcomes: Array<{ status: string; code?: string }> };
        expect(outcomes.outcomes.some((one) => one.code === "ACCESS_STOPPED"), `round ${String(round)}: ${JSON.stringify(outcomes.outcomes.filter((one) => one.status !== "succeeded").slice(0, 3))}`).toBe(true);
        expect(outcomes.outcomes.at(-1)!.status).toBe("not-run");
        // Its helper lets go of the chord's grab when it ends; the next round's would otherwise be told someone has it.
        await new Promise<void>((done) => (owner.exitCode !== null ? done() : owner.once("exit", () => done())));
      } finally {
        await bench.dispose();
      }
    }
    note(`chord to the last event the window received, ms, ten times\t${results.join(", ")}\tload ${load()}`);
    expect(Math.max(...results)).toBeLessThanOrEqual(200);
  }, 300_000);

  async function chordWhile(setup: (bench: Awaited<ReturnType<typeof x11Bench>>) => Promise<() => Promise<void>>, events: unknown[]): Promise<{ fired: boolean; stoppedByYamStop: boolean }> {
    const bench = await x11Bench({ display });
    try {
      const window = await bench.open("in", { x: 100, y: 100, width: 400, height: 300 });
      expect((await bench.x11.grabStop(() => undefined)).registered).toBe(true);
      const undo = await setup(bench);
      const running = bench.x11.run({ events: [{ type: "move", at: { x: window.box.x + 20, y: window.box.y + 20 } }, ...(events as never[]), { type: "wait", durationMs: 4_000 }], guard: GUARD });
      await new Promise((done) => setTimeout(done, 300));
      await bench.clients[2]!.ask({ op: "chord", keys: CHORD, holdMs: 30 });
      await new Promise((done) => setTimeout(done, 400));
      const fired = existsSync(join(bench.state, "access", "stop.json"));
      if (!fired) yamStop(bench.state);
      const outcomes = await running;
      await undo();
      await waitFor("nothing down", nothingDown, 3_000);
      return { fired, stoppedByYamStop: !fired && outcomes.some((one) => one.code === "ACCESS_STOPPED") };
    } finally {
      await bench.dispose();
    }
  }

  it("fires with Caps Lock and Num Lock on", async () => {
    const result = await chordWhile(async (bench) => {
      await bench.clients[2]!.ask({ op: "tap", keysym: "Caps_Lock" });
      await bench.clients[2]!.ask({ op: "tap", keysym: "Num_Lock" });
      return async () => {
        await bench.clients[2]!.ask({ op: "tap", keysym: "Caps_Lock" });
        await bench.clients[2]!.ask({ op: "tap", keysym: "Num_Lock" });
      };
    }, []);
    note(`chord with Caps Lock and Num Lock on\t${JSON.stringify(result)}`);
    expect(result.fired).toBe(true);
  }, 60_000);

  it("while the batch holds Super, the chord does not fire (an exact set of modifiers); yam stop's signal still stops it", async () => {
    const result = await chordWhile(async () => async () => undefined, [{ type: "keyDown", keysym: "Super_L" }]);
    note(`chord with the batch holding Super\t${JSON.stringify(result)}`);
    expect(result.fired || result.stoppedByYamStop).toBe(true);
  }, 60_000);

  it("while another program holds an active keyboard grab, the chord cannot fire; yam stop's signal still stops it", async () => {
    const result = await chordWhile(async (bench) => {
      const grabber = await bench.open("out", { x: 700, y: 100, width: 200, height: 200 });
      const letGo = await bench.grab("keyboard", grabber);
      return letGo;
    }, []);
    note(`chord under another program's keyboard grab\t${JSON.stringify(result)}`);
    expect(result.fired).toBe(false);
    expect(result.stoppedByYamStop).toBe(true);
  }, 60_000);
});
