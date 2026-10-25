/**
 * The X11 driver's owner side — the watchdog, the queue, what reaches the
 * helper — against a fake helper: a program that speaks the helper's lines
 * and presses nothing, started where the driver starts its python3 (an
 * absolute path of the test's own). No X server: these run with the unit
 * tests, on macOS and Linux. What the real helper does on a real server is
 * `test/x11`'s.
 *
 * The fake writes every line it is sent, and its own start, to
 * `<state>/fake-helper.log`, so a case can say what reached it.
 */
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import type { DriverBatch, DriverOutcome } from "../src/driver.js";
import { X11Driver } from "../src/drivers/x11.js";

/**
 * The fake helper. Its mode comes where the helper's program would (`-c
 * <mode>`), its configuration after it, as the driver passes them:
 *
 * - `silent`: a batch says it began and pressed Shift (keycode 50), and then
 *   nothing more — a helper stopped with SIGSTOP, as far as its owner can tell;
 * - `beat`: a batch is one wait, beating every 250 ms as the helper does, then
 *   answered;
 * - `answer`: a batch is answered at once, every event done.
 *
 * In `beat` and `answer`, a batch with `hold` that leaves a `down` without its
 * `up` answers that button as held, as the helper does (CA-K11).
 *
 * - `silent-after-hold`: a batch says it pressed Shift and is answered, Shift
 *   left down; every request after it is met with nothing.
 * - `silent-button`: as `silent`, with the left button (1) pressed in place of
 *   Shift.
 *
 * Its start is logged with the buttons its owner says were let go of for the
 * helper before it, if any (W4-115).
 *
 * Started with `releaseOnly`, as a replacement is, it notes what it was given
 * and ends — in a mode ending `-unreleased`, failing, as a replacement that
 * could not let go does.
 */
const FAKE_HELPER = String.raw`
const fs = require("node:fs");
const path = require("node:path");
const mode = process.argv[4];
const config = JSON.parse(process.argv[5] || "{}");
const log = (entry) => { if (config.state) fs.appendFileSync(path.join(config.state, "fake-helper.log"), JSON.stringify(entry) + "\n"); };
if (config.releaseOnly) {
  log({ releaseOnly: config.releaseOnly });
  process.exit(mode.endsWith("-unreleased") ? 1 : 0);
}
log({ started: process.pid, display: config.display ?? null, ...(config.letGoBefore ? { letGoBefore: config.letGoBefore } : {}) });
const say = (line) => process.stdout.write(JSON.stringify(line) + "\n");
let carried;
let quiet = false;
const done = (request) => {
  for (const event of request.events) {
    if (event.type === "down") carried = { button: event.button, origin: event.at ?? { x: 0, y: 0 } };
    if (event.type === "up") carried = undefined;
  }
  if (request.hold === undefined) carried = undefined;
  say({ id: request.id, ok: true, outcomes: request.events.map((event, index) => ({ index, type: event.type, status: "succeeded" })), released: { keys: [], buttons: [] }, held: carried === undefined ? [] : [carried] });
};
say({ hello: true, ok: true, pid: process.pid });
let buffer = "";
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  for (let at = buffer.indexOf("\n"); at >= 0; at = buffer.indexOf("\n")) {
    const line = buffer.slice(0, at);
    buffer = buffer.slice(at + 1);
    if (line.trim() !== "") handle(JSON.parse(line));
  }
});
process.stdin.on("end", () => process.exit(0));
function handle(request) {
  log(request);
  if (quiet) return;
  if (request.op === "cancel") return say({ id: request.id, ok: true });
  if (request.op === "release") return say({ id: request.id, ok: true, released: { keys: [], buttons: [] } });
  if (request.op !== "run") return say({ id: request.id, ok: true });
  say({ e: 0 });
  if (mode === "silent" || mode === "silent-unreleased") return say({ p: "k50" });
  if (mode === "silent-button") return say({ p: "b1", n: "button 1" });
  if (mode.startsWith("silent-after-hold")) {
    say({ p: "k50" });
    quiet = true;
    return say({ id: request.id, ok: true, outcomes: request.events.map((event, index) => ({ index, type: event.type, status: "succeeded" })), released: { keys: [], buttons: [] }, held: [] });
  }
  if (mode === "beat") {
    const until = Date.now() + (request.events[0].durationMs ?? 0);
    const timer = setInterval(() => {
      say({ beat: Date.now() / 1000 });
      if (Date.now() >= until) {
        clearInterval(timer);
        done(request);
      }
    }, 250);
    return;
  }
  done(request);
}
`;

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});
afterEach(() => {
  vi.useRealTimers();
});

/** A fake helper on disk, run by this node through its first line, and a state folder for its log. */
function fake(): { python: string; state: string; log: () => Array<Record<string, unknown>> } {
  const dir = mkdtempSync(join(tmpdir(), "yam-x11-fake-"));
  dirs.push(dir);
  const python = join(dir, "python3");
  writeFileSync(python, `#!${process.execPath}\n${FAKE_HELPER}`);
  chmodSync(python, 0o755);
  const state = mkdtempSync(join(tmpdir(), "yam-x11-fake-state-"));
  dirs.push(state);
  const file = join(state, "fake-helper.log");
  return {
    python,
    state,
    log: () => (existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").filter((line) => line !== "").map((line) => JSON.parse(line) as Record<string, unknown>) : []),
  };
}

const ALL = { all: true };
const GUARD = { view: ALL, pointer: ALL, keyboard: ALL, excluded: {} };
const realSleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));
const note = (line: string): void => void process.stdout.write(`${line}\n`);

describe.skipIf(process.platform === "win32")("the X11 driver's owner, against a fake helper", () => {
  /*
   * W3A-31. The watchdog forgave whatever time its owner was away: any tick
   * more than 500 ms after the last reset the helper's silence. An owner that
   * stalled 600 ms every second — a broker making synchronous calls — reset it
   * every second, and a stopped helper's Shift stayed down for good. Here the
   * owner's clock is the test's: four ticks of running, then 600 ms away, every
   * second.
   */
  it("ends a silent helper within two seconds and a stall, though its owner stalls 600 ms every second (W3A-31)", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    const helper = fake();
    const driver = new X11Driver({ display: ":99", python: [helper.python], script: "silent", stateDir: helper.state });
    try {
      await driver.start();
      let outcomes: DriverOutcome[] | undefined;
      const batch: DriverBatch = { events: [{ type: "keyDown", keysym: "Shift_L" }, { type: "wait", durationMs: 10_000 }], guard: GUARD };
      const running = driver.run(batch).then((answer) => (outcomes = answer));
      // The run on the helper's standard input, and its press back in the mirror.
      for (let i = 0; i < 100 && !helper.log().some((one) => one["op"] === "run"); i += 1) await realSleep(10);
      await realSleep(50);
      const silentFrom = Date.now();
      let endedAt: number | undefined;
      for (let second = 0; second < 10 && endedAt === undefined; second += 1) {
        for (let tick = 0; tick < 4 && endedAt === undefined; tick += 1) {
          // Each second: away for 600 ms, then four ticks of running.
          if (tick === 0 && second > 0) vi.setSystemTime(Date.now() + 600);
          vi.advanceTimersByTime(100);
          // A judgment put off until the pipe has been read runs on the real loop.
          await realSleep(1);
          if (driver.pid === undefined) endedAt = Date.now();
        }
      }
      note(`W3A-31, the owner's clock: the silent helper ${endedAt === undefined ? "was still running after ten seconds" : `was ended ${String(endedAt - silentFrom)} ms into its silence`}`);
      vi.useRealTimers();
      if (endedAt === undefined) driver.kill();
      await running;
      expect(endedAt, "the helper was still running after ten seconds of its owner's clock").toBeDefined();
      expect(endedAt! - silentFrom).toBeLessThanOrEqual(2_000 + 600 + 100);
      expect(outcomes![0]).toMatchObject({ status: "failed", code: "DRIVER_FAILED" });
      expect(outcomes![0]!.reason).toMatch(/said nothing for 2000 ms/);
      expect(outcomes![1]).toMatchObject({ status: "not-run" });
      // A replacement was started to let go of what the silent helper had said it pressed.
      expect(driver.releasedForTheDead).toHaveLength(1);
      expect(driver.releasedForTheDead[0]).toMatchObject({ keys: [50], buttons: [] });
    } finally {
      vi.useRealTimers();
      await driver.close();
    }
  }, 30_000);

  /*
   * W3B-55, L12 (the look and stop checkers, wave 3b's verification): a batch
   * whose helper went silent was answered "…was ended; what it held was let go
   * of." The words were fixed as the watchdog fired, before the replacement
   * that lets go had run, and stayed when it could not let go: Shift stayed
   * down, and the person was told it may be. The batch now says what became
   * of it, once that is known.
   */
  it.each([
    ["silent", /What it held was let go of\.$/, 0],
    ["silent-unreleased", /What it held may still be down; the person has been told\.$/, 1],
  ] as const)("says what became of what a silent helper held only once the replacement has tried, in %s (W3B-55, L12)", async (script, said, told) => {
    const helper = fake();
    const stillHeld: unknown[] = [];
    const driver = new X11Driver({ display: ":99", python: [helper.python], script, stateDir: helper.state, watchdogMs: 300, onStillHeld: (held) => void stillHeld.push(held) });
    try {
      await driver.start();
      const outcomes = await driver.run({ events: [{ type: "keyDown", keysym: "Shift_L" }], guard: GUARD });
      expect(outcomes[0]).toMatchObject({ status: "failed", code: "DRIVER_FAILED" });
      expect(outcomes[0]!.reason).toMatch(/said nothing for 300 ms and was ended/);
      expect(outcomes[0]!.reason).toMatch(said);
      expect(stillHeld).toHaveLength(told);
    } finally {
      await driver.close();
    }
  }, 30_000);

  /*
   * W4-105. A helper that went silent at a look between batches was ended
   * with that look's words only, not what became of what an earlier batch
   * left down. Whatever call finds the helper gone now says it.
   */
  it.each([
    ["a look", "silent-after-hold", /What it held was let go of\.$/, 0],
    ["a look", "silent-after-hold-unreleased", /What it held may still be down; the person has been told\.$/, 1],
    // The clipboard asked the helper itself, not as the other calls ask, so it said only the silence (W4-120).
    ["the clipboard", "silent-after-hold", /What it held was let go of\.$/, 0],
    ["the clipboard", "silent-after-hold-unreleased", /What it held may still be down; the person has been told\.$/, 1],
  ] as const)("says what became of what a helper held when it goes silent at %s after the batch, in %s (W4-105)", async (call, script, said, told) => {
    const helper = fake();
    const stillHeld: unknown[] = [];
    const driver = new X11Driver({ display: ":99", python: [helper.python], script, stateDir: helper.state, watchdogMs: 300, onStillHeld: (held) => void stillHeld.push(held) });
    try {
      await driver.start();
      await driver.run({ events: [{ type: "keyDown", keysym: "Shift_L" }], guard: GUARD });
      const answer = await (call === "the clipboard" ? driver.clipboard({ action: "read" }) : driver.monitors()).then(
        () => "answered",
        (error: unknown) => (error instanceof Error ? error.message : String(error)),
      );
      expect(answer).toMatch(/said nothing for 300 ms and was ended\./);
      expect(answer).toMatch(said);
      expect(stillHeld).toHaveLength(told);
    } finally {
      await driver.close();
    }
  }, 30_000);

  /*
   * W4-115. A replacement that let go of the button a silent helper held also
   * removed that helper's note of it, so the next helper found nothing let go
   * of as it started, and the agent's up of that button was told it "is not
   * down, so there was nothing to let go of" (W4-49's words for a button
   * nobody pressed). The next helper is told which buttons were let go of for
   * the one before it, once.
   */
  it("tells the next helper which buttons a replacement let go of for the helper before it, once (W4-115)", async () => {
    const helper = fake();
    const driver = new X11Driver({ display: ":99", python: [helper.python], script: "silent-button", stateDir: helper.state, watchdogMs: 300 });
    try {
      await driver.start();
      const outcomes = await driver.run({ events: [{ type: "down", button: "left" }, { type: "wait", durationMs: 10_000 }], guard: GUARD });
      expect(outcomes[0]).toMatchObject({ status: "failed", code: "DRIVER_FAILED" });
      expect(driver.releasedForTheDead.map((one) => one.buttons)).toEqual([[1]]);
      await driver.start();
      await driver.close();
      await driver.start();
      const starts = helper.log().filter((one) => one["started"] !== undefined);
      expect(starts.map((one) => one["letGoBefore"] ?? null)).toEqual([null, [1], null]);
    } finally {
      await driver.close();
    }
  }, 30_000);

  /*
   * W3A-32. A batch whose AbortSignal was aborted before run(), or in the
   * same tick, ran whole: the cancellation went to the helper ahead of the
   * batch, and a helper clears its cancellation when a batch starts. The
   * verification's checker typed "sent anyway", 27 presses. Such a batch is
   * refused before anything is sent, with what a cancellation answers.
   */
  const SENT_ANYWAY: DriverBatch = { events: [{ type: "type", text: "sent anyway" }, { type: "key", chords: [["Return"]], repeat: 1 }], guard: GUARD };
  const CANCELLED: DriverOutcome[] = [
    { index: 0, type: "type", status: "failed", code: "CANCELLED", reason: "Cancelled. Nothing more was sent." },
    { index: 1, type: "key", status: "not-run" },
  ];

  it("refuses a batch whose signal was aborted before run(), and starts and sends nothing (W3A-32)", async () => {
    const helper = fake();
    const driver = new X11Driver({ display: ":99", python: [helper.python], script: "answer", stateDir: helper.state });
    try {
      const cancel = new AbortController();
      cancel.abort();
      expect(await driver.run(SENT_ANYWAY, cancel.signal)).toEqual(CANCELLED);
      expect(helper.log(), "what a helper was started for and sent").toEqual([]);
    } finally {
      await driver.close();
    }
  }, 30_000);

  it("refuses a batch whose signal is aborted in the same tick as run(), and sends its helper nothing; the next batch runs (W3A-32)", async () => {
    const helper = fake();
    const driver = new X11Driver({ display: ":99", python: [helper.python], script: "answer", stateDir: helper.state });
    try {
      await driver.start();
      const cancel = new AbortController();
      const running = driver.run(SENT_ANYWAY, cancel.signal);
      cancel.abort();
      expect(await running).toEqual(CANCELLED);
      expect(helper.log().filter((one) => one["op"] !== undefined), "what reached the helper").toEqual([]);
      expect(await driver.run({ events: [{ type: "key", chords: [["Return"]], repeat: 1 }], guard: GUARD })).toEqual([{ index: 0, type: "key", status: "succeeded" }]);
    } finally {
      await driver.close();
    }
  }, 30_000);

  /*
   * W3A-42. Contract step 10: with DISPLAY unset or empty, "the row says so
   * and nothing starts". The readiness did not start a helper; run(), and
   * every other call, started one all the same, which found no display and
   * ended at once. Now they refuse before starting one, with the row's
   * sentence. The fake helper counts its own starts.
   */
  it("starts no helper when DISPLAY is unset or empty, and says why (W3A-42)", async () => {
    const saved = process.env["DISPLAY"];
    try {
      delete process.env["DISPLAY"];
      for (const display of [undefined, ""]) {
        const helper = fake();
        const driver = new X11Driver({ ...(display === undefined ? {} : { display }), python: [helper.python], script: "answer", stateDir: helper.state });
        const why = "There is no display to reach here: DISPLAY is not set.";
        expect(await driver.run(SENT_ANYWAY), String(display)).toEqual([
          { index: 0, type: "type", status: "failed", code: "DRIVER_FAILED", reason: why },
          { index: 1, type: "key", status: "not-run" },
        ]);
        await expect(driver.start()).rejects.toThrow(why);
        await expect(driver.windows()).rejects.toThrow(why);
        expect(helper.log().filter((one) => one["started"] !== undefined), `helpers started with DISPLAY ${JSON.stringify(display)}`).toEqual([]);
        await driver.close();
      }
    } finally {
      if (saved === undefined) delete process.env["DISPLAY"];
      else process.env["DISPLAY"] = saved;
    }
  }, 30_000);

  /*
   * The case the forgiving was for: an owner blocked in a synchronous call for
   * three seconds, its helper beating all the while into the pipe. On the
   * loop's next turn its timers run before the pipe is read; judged then, a
   * healthy helper was killed the moment its owner came back (found by the
   * stop chord's blocked-owner case). Real time, a real block — in a
   * callback of the loop's check phase, so that the next turn starts with
   * the watchdog's tick and a fresh clock.
   */
  /*
   * W4-01. A batch that ran cleared what was held as it began, and set it
   * again only from the answer: while the holder's next call ran — a move and
   * a wait, mid-drag — `held()` said nothing was down, and another
   * principal's click got past CONTROL_BUSY into the drag. What is held now
   * stays until the helper's answer, or an event of its own, says otherwise.
   */
  it("still says a button is held while the holder's next batch runs, and not once it answers without one (W4-01)", async () => {
    const helper = fake();
    const driver = new X11Driver({ display: ":99", python: [helper.python], script: "beat", stateDir: helper.state });
    try {
      await driver.start();
      const hold = { idleMs: 10_000 };
      await driver.run({ events: [{ type: "down", at: { x: 10, y: 20 }, button: "left" }], guard: GUARD, hold });
      expect(driver.held()).toEqual({ button: "left", origin: { x: 10, y: 20 } });
      const running = driver.run({ events: [{ type: "wait", durationMs: 1_000 }], guard: GUARD, hold });
      await realSleep(300);
      expect(driver.held(), "while the holder's next batch runs").toEqual({ button: "left", origin: { x: 10, y: 20 } });
      await running;
      expect(driver.held()).toEqual({ button: "left", origin: { x: 10, y: 20 } });
      await driver.run({ events: [{ type: "up", button: "left" }], guard: GUARD, hold });
      expect(driver.held()).toBeUndefined();
    } finally {
      await driver.close();
    }
  }, 30_000);

  it("does not end a beating helper whose owner was blocked for three seconds", async () => {
    const helper = fake();
    const driver = new X11Driver({ display: ":99", python: [helper.python], script: "beat", stateDir: helper.state });
    try {
      await driver.start();
      const running = driver.run({ events: [{ type: "wait", durationMs: 4_500 }], guard: GUARD });
      await realSleep(300);
      await new Promise<void>((done) =>
        setImmediate(() => {
          const until = Date.now() + 3_000;
          while (Date.now() < until) {
            // Busy, synchronously: nothing on this event loop runs, as in a broker's synchronous call.
          }
          done();
        }),
      );
      const outcomes = await running;
      expect(outcomes, JSON.stringify(outcomes)).toEqual([{ index: 0, type: "wait", status: "succeeded" }]);
      expect(driver.releasedForTheDead).toEqual([]);
    } finally {
      await driver.close();
    }
  }, 30_000);
});
