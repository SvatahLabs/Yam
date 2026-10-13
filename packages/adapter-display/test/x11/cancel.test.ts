/**
 * A cancellation that arrives before its batch begins (CC-05; W3A-86).
 *
 * The owner writes a batch's run line, and its cancel line when the signal is
 * aborted; the helper answers a cancel at once, between events, and kept it as
 * a flag it cleared when a batch began. A cancel that arrived while the
 * helper was still busy with the line before — a capture — was cleared by the
 * very batch it cancelled, and the batch ran whole: every character typed,
 * five times of five (the fix-faults probe, cancel-race.test.ts, on Xvfb).
 */
import { describe, expect, it } from "vitest";
import { x11Bench, x11Here } from "./bench.js";

const here = x11Here();
const display = here.display ?? ":99";
const ALL = { all: true };

describe.skipIf(!here.ready)(`a cancellation before its batch begins${here.ready ? "" : ` — skipped: ${here.why ?? ""}`}`, () => {
  it("cancels a batch whose cancel arrived while the helper was still busy before it, and types nothing (W3A-86)", async () => {
    const bench = await x11Bench({ display });
    try {
      const window = await bench.open("in", { x: 100, y: 100, width: 400, height: 300 });
      await bench.focus(window);
      for (let round = 0; round < 5; round += 1) {
        await bench.clear();
        const cancel = new AbortController();
        // Two captures keep the helper busy; the run line waits behind them, and the cancel arrives while it waits.
        const busy = Promise.all([bench.x11.capture(), bench.x11.capture()]);
        const running = bench.x11.run({ events: [{ type: "type", text: "sent anyway" }], guard: { view: ALL, pointer: ALL, keyboard: ALL, excluded: {} } }, cancel.signal);
        setTimeout(() => cancel.abort(), 30);
        const outcomes = await running;
        await busy;
        await bench.settle();
        const typed = (await bench.received(window)).filter((one) => one.kind === "key-press").length;
        expect(outcomes[0], `round ${String(round)}`).toMatchObject({ status: "failed", code: "CANCELLED" });
        expect(typed, `round ${String(round)}: key presses at the window`).toBe(0);
        // A later batch, with no cancellation, runs.
        const after = await bench.x11.run({ events: [{ type: "type", text: "ok" }], guard: { view: ALL, pointer: ALL, keyboard: ALL, excluded: {} } });
        expect(after[0], `round ${String(round)}: the next batch`).toMatchObject({ status: "succeeded", typed: 2 });
      }
    } finally {
      await bench.dispose();
    }
  }, 60_000);
});
