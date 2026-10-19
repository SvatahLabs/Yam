/**
 * Passive grabs on a real X server (design §12.4; CC-06; W3A-37).
 *
 * A program can claim a key or a button combination on a window with a passive
 * grab — a window manager's bindings, another program's global shortcut — and
 * the server then gives that press to the program, not to the window the guard
 * judged. Under openbox, Alt+click, Alt+scroll and Print went to the window
 * manager while the outcome said "succeeded" (found by the wave 3a
 * verification). The guard now asks the server, under its grab and before
 * anything is sent, whether another client holds a passive grab of the
 * press's exact combination on a window the press passes through, by trying
 * the same grab itself (core and XInput 2), and refuses when one does.
 *
 * Not probed, and said in design §12.4: a button press with no modifier held,
 * since window managers implement click-to-focus with exactly such grabs on
 * every window and pass the click on.
 */
import { describe, expect, it } from "vitest";
import { x11Bench, x11Here } from "./bench.js";
import { DndClient } from "./dnd.js";

const here = x11Here();
const display = here.display ?? ":99";
const SHIFT = 1;
const CONTROL = 4;
const ALT = 8;

describe.skipIf(!here.ready)(`passive grabs${here.ready ? "" : ` — skipped: ${here.why ?? ""}`}`, () => {
  it("refuses a key another program has claimed with a passive grab, core or XInput 2, and the program receives nothing", async () => {
    const bench = await x11Bench({ display });
    const holder = await DndClient.start(display);
    try {
      const mine = await bench.open("in", { x: 100, y: 100, width: 400, height: 300 });
      const scope = { pids: [bench.apps.in.pid] };
      const guard = { view: scope, pointer: scope, keyboard: scope, excluded: {} };
      await bench.focus(mine);
      await holder.ask({ op: "grabKey", keysym: "F12", mods: 0 });
      await holder.ask({ op: "grabKey", keysym: "F11", mods: 0, xi2: true });
      await holder.ask({ op: "grabKey", keysym: "q", mods: CONTROL | SHIFT });
      for (const [what, events] of [
        ["F12, core", [{ type: "key", chords: [["F12"]], repeat: 1 }]],
        ["F11, XInput 2", [{ type: "key", chords: [["F11"]], repeat: 1 }]],
        ["ctrl+shift+q", [{ type: "key", chords: [["Control_L", "Shift_L", "q"]], repeat: 1 }]],
        ["keyDown F12", [{ type: "keyDown", keysym: "F12" }]],
        ["hold F11", [{ type: "hold", keysyms: ["F11"], durationMs: 50 }]],
      ] as const) {
        await bench.clear();
        await holder.ask({ op: "clear" });
        const outcomes = await bench.driver.run({ events: events as never, guard });
        await bench.settle();
        expect(outcomes[0], what).toMatchObject({ status: "refused", code: "HELD_BY_ANOTHER_PROGRAM" });
        expect(outcomes[0]!.reason, what).toMatch(/claimed/);
        expect((await holder.log()).filter((one) => one.kind === "grabbed"), what).toEqual([]);
        expect((await bench.received(mine)).filter((one) => one.kind === "key-press"), what).toEqual([]);
        expect(await bench.pressed()).toEqual({ keys: [], buttons: [] });
      }
      // What no one has claimed goes: another key, the same key with other modifiers, and typing.
      await bench.clear();
      const fine = await bench.driver.run({ events: [{ type: "key", chords: [["F10"]], repeat: 1 }, { type: "key", chords: [["Control_L", "q"]], repeat: 1 }, { type: "type", text: "ok" }], guard });
      await bench.settle();
      expect(fine.map((one) => one.status)).toEqual(["succeeded", "succeeded", "succeeded"]);
      expect((await bench.received(mine)).filter((one) => one.kind === "key-press").map((one) => one.keysym)).toEqual(["F10", "Control_L", "q", "o", "k"]);
    } finally {
      holder.end();
      await bench.dispose();
    }
  }, 60_000);

  it("refuses a modified press another program has claimed on a window it passes through, and still sends a plain click", async () => {
    const bench = await x11Bench({ display });
    const holder = await DndClient.start(display);
    try {
      const mine = await bench.open("in", { x: 100, y: 100, width: 400, height: 300 });
      const scope = { pids: [bench.apps.in.pid] };
      const guard = { view: scope, pointer: scope, keyboard: scope, excluded: {} };
      await bench.focus(mine);
      await holder.ask({ op: "grabButton", id: mine.id, button: 1, mods: ALT });
      await holder.ask({ op: "grabButton", button: 3, mods: CONTROL, xi2: true });
      await holder.ask({ op: "grabButton", button: 5, mods: SHIFT });
      const at = { x: mine.box.x + 200, y: mine.box.y + 150 };
      for (const [what, event] of [
        ["alt+click, core on the window", { type: "click", at, button: "left", count: 1, modifiers: ["Alt_L"] }],
        ["ctrl+right click, XInput 2 on the root", { type: "click", at, button: "right", count: 1, modifiers: ["Control_L"] }],
        ["shift+scroll down, core on the root", { type: "scroll", at, direction: "down", amount: 2, modifiers: ["Shift_L"] }],
      ] as const) {
        await bench.clear();
        await holder.ask({ op: "clear" });
        const outcomes = await bench.driver.run({ events: [event as never], guard });
        await bench.settle();
        expect(outcomes[0], what).toMatchObject({ status: "refused", code: "HELD_BY_ANOTHER_PROGRAM" });
        expect(outcomes[0]!.reason, what).toMatch(/claimed/);
        expect((await holder.log()).filter((one) => one.kind === "grabbed"), what).toEqual([]);
        expect((await bench.received(mine)).filter((one) => one.kind !== "motion"), what).toEqual([]);
        expect(await bench.pressed()).toEqual({ keys: [], buttons: [] });
      }
      await bench.clear();
      const plain = await bench.driver.run({ events: [{ type: "click", at, button: "left", count: 1, modifiers: [] }], guard });
      await bench.settle();
      expect(plain[0]).toMatchObject({ status: "succeeded" });
      expect((await bench.received(mine)).filter((one) => one.kind === "button-press")).toHaveLength(1);
    } finally {
      holder.end();
      await bench.dispose();
    }
  }, 60_000);
});
