/**
 * Refusals on a real X server that are about what is in the way rather than
 * where the pointer goes: each is made before anything is sent, and says in a
 * person's words what stopped it.
 *
 * W3A-44: a click with modifiers presses its modifier keys into the window
 * that has the keyboard. With that window another application's, the click
 * was refused only after the pointer had moved to it, as "That window belongs
 * to an application you were not allowed to use." — about the window the
 * click was aimed at, which was in scope (found by the wave 3a verification
 * under openbox, after its Alt+Middle binding had taken the focus away).
 *
 * W3A-81: the helper's refusals printed Python's repr — "cannot type
 * '\u200b'", "No event called 'teleport'" — where a person reads a
 * character by its code point and name, and an event by its name.
 */
import { describe, expect, it } from "vitest";
import { x11Bench, x11Here } from "./bench.js";

const here = x11Here();
const display = here.display ?? ":99";

describe.skipIf(!here.ready)(`refusals that say what is in the way${here.ready ? "" : ` — skipped: ${here.why ?? ""}`}`, () => {
  it("refuses a click whose modifier keys would go to another application's window before moving, and says so (W3A-44)", async () => {
    const bench = await x11Bench({ display });
    try {
      const mine = await bench.open("in", { x: 100, y: 100, width: 400, height: 300 });
      const theirs = await bench.open("out", { x: 600, y: 100, width: 400, height: 300 });
      const scope = { pids: [bench.apps.in.pid] };
      const guard = { view: scope, pointer: scope, keyboard: scope, excluded: {} };
      await bench.focus(theirs);
      for (const event of [
        { type: "click" as const, at: { x: mine.box.x + 200, y: mine.box.y + 150 }, button: "left" as const, count: 1 as const, modifiers: ["Shift_L"] },
        { type: "scroll" as const, at: { x: mine.box.x + 210, y: mine.box.y + 140 }, direction: "down" as const, amount: 2, modifiers: ["Control_L"] },
        { type: "drag" as const, from: { x: mine.box.x + 50, y: mine.box.y + 50 }, to: { x: mine.box.x + 300, y: mine.box.y + 200 }, button: "left" as const, modifiers: ["Shift_L"] },
      ]) {
        await bench.clear();
        const before = await bench.driver.pointer();
        const outcomes = await bench.driver.run({ events: [event], guard });
        await bench.settle();
        expect(outcomes[0], event.type).toMatchObject({ status: "refused", code: "OUT_OF_SCOPE" });
        expect(outcomes[0]!.reason, event.type).toMatch(/keyboard/);
        expect(await bench.driver.pointer(), `${event.type}: the pointer did not move`).toEqual(before);
        expect(await bench.received(mine), event.type).toEqual([]);
        expect((await bench.received(theirs)).filter((one) => one.kind !== "motion"), event.type).toEqual([]);
        expect(await bench.pressed()).toEqual({ keys: [], buttons: [] });
      }
    } finally {
      await bench.dispose();
    }
  }, 60_000);

  it("names a character by its code point and name, and an event plainly, never by Python's repr (W3A-81)", async () => {
    const bench = await x11Bench({ display });
    try {
      const mine = await bench.open("in", { x: 100, y: 100, width: 400, height: 300 });
      const scope = { pids: [bench.apps.in.pid] };
      const guard = { view: scope, pointer: scope, keyboard: scope, excluded: {} };
      await bench.focus(mine);
      await bench.unproducible!();
      const reasons: string[] = [];
      for (const events of [
        [{ type: "type", text: "a\u200bb" }],
        [{ type: "type", text: "a\u0007b" }],
        [{ type: "key", chords: [["\u00e9"]], repeat: 1 }],
        [{ type: "teleport" }],
      ]) {
        const outcomes = await bench.driver.run({ events: events as never, guard });
        expect(outcomes[0]!.status, JSON.stringify(events)).toBe("refused");
        reasons.push(outcomes[0]!.reason ?? "");
      }
      expect(reasons[0]).toContain("U+200B ZERO WIDTH SPACE");
      expect(reasons[1]).toContain("U+0007 (a control character)");
      expect(reasons[2]).toContain('"é" (U+00E9 LATIN SMALL LETTER E WITH ACUTE)');
      expect(reasons[3]).toContain('"teleport"');
      for (const reason of reasons) expect(reason).not.toMatch(/'|\\u|\\x/);
      expect((await bench.received(mine)).filter((one) => one.kind === "key-press")).toEqual([]);
    } finally {
      await bench.dispose();
    }
  }, 60_000);
});
