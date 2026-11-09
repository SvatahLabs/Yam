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
 * every window and pass the click on. Nor a grab of the button with any
 * modifier, of one kind (core or XInput 2), on a window below the root, which
 * is how mutter does the same: it holds button 1 with any modifier on every
 * window it frames and gives each press back (W5-410). The other kind is still
 * tried there, so another program's core Alt+click on such a window is refused.
 */
import { describe, expect, it } from "vitest";
import { x11Bench, x11Here } from "./bench.js";
import { DndClient } from "./dnd.js";

const here = x11Here();
const display = here.display ?? ":99";
const SHIFT = 1;
const CONTROL = 4;
const ALT = 8;
const ANY_MODIFIER = 0x80000000; // XIAnyModifier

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

  it("sends a modified click through a window manager's click-to-focus grab, which holds the button with any modifier and gives the press back, and still refuses one held with any modifier on the root (W5-410)", async () => {
    const bench = await x11Bench({ display });
    const holder = await DndClient.start(display);
    try {
      const mine = await bench.open("in", { x: 100, y: 100, width: 400, height: 300 });
      const scope = { pids: [bench.apps.in.pid] };
      const guard = { view: scope, pointer: scope, keyboard: scope, excluded: {} };
      await bench.focus(mine);
      // mutter's grab, on every window it frames: button 1, any modifier, synchronous, each press replayed. Under
      // mutter itself the window manager already holds it, and that grab is the one under test.
      const taken = await holder.ask({ op: "grabButton", id: mine.id, button: 1, mods: ANY_MODIFIER, xi2: true, replay: true });
      const ours = !taken.status;
      await holder.ask({ op: "grabButton", button: 3, mods: ANY_MODIFIER, xi2: true });
      const at = { x: mine.box.x + 200, y: mine.box.y + 150 };
      for (const modifiers of [["Shift_L"], ["Control_L"]]) {
        await bench.clear();
        await holder.ask({ op: "clear" });
        const outcomes = await bench.driver.run({ events: [{ type: "click", at, button: "left", count: 1, modifiers }], guard });
        await bench.settle();
        expect(outcomes[0], modifiers[0]).toMatchObject({ status: "succeeded" });
        expect((await holder.log()).filter((one) => one.kind === "replayed"), modifiers[0]).toHaveLength(ours ? 1 : 0);
        // Under mutter the press reaches the window once the window manager has given it back, which can come after
        // the bench's settle (1 run in 5 on GNOME 46, idle).
        await expect.poll(async () => (await bench.received(mine)).filter((one) => one.kind === "button-press").length, { timeout: 2_000 }).toBe(1);
        expect(await bench.pressed()).toEqual({ keys: [], buttons: [] });
      }
      await bench.clear();
      await holder.ask({ op: "clear" });
      const right = await bench.driver.run({ events: [{ type: "click", at, button: "right", count: 1, modifiers: ["Control_L"] }], guard });
      await bench.settle();
      expect(right[0]).toMatchObject({ status: "refused", code: "HELD_BY_ANOTHER_PROGRAM" });
      expect((await holder.log()).filter((one) => one.kind === "grabbed")).toEqual([]);
      expect((await bench.received(mine)).filter((one) => one.kind !== "motion")).toEqual([]);
    } finally {
      holder.end();
      await bench.dispose();
    }
  }, 60_000);

  it("double-clicks and drags through a click-to-focus grab that gives each press back late, as mutter can: the next event waits for the last to be processed (W5-1413)", async () => {
    const bench = await x11Bench({ display });
    const holder = await DndClient.start(display);
    try {
      const mine = await bench.open("in", { x: 100, y: 100, width: 400, height: 300 });
      const scope = { pids: [bench.apps.in.pid] };
      const guard = { view: scope, pointer: scope, keyboard: scope, excluded: {} };
      await bench.focus(mine);
      // Synchronous, any modifier, each press given back 120 ms after it came: until then the server holds the pointer
      // frozen, the release is not processed and moves pile up. On GNOME, mutter's own grab is the one under test.
      await holder.ask({ op: "grabButton", id: mine.id, button: 1, mods: ANY_MODIFIER, xi2: true, replay: true, replayAfterMs: 120 });
      const at = { x: mine.box.x + 200, y: mine.box.y + 150 };
      await bench.clear();
      const double = await bench.driver.run({ events: [{ type: "click", at, button: "left", count: 2, modifiers: [] }], guard });
      // Before the fix: the second press met the frozen grab and was refused HELD_BY_ANOTHER_PROGRAM.
      expect(double[0]).toMatchObject({ status: "succeeded" });
      // The outcome comes once the click is processed: the window has both presses when it is read.
      const presses = (await bench.received(mine)).filter((one) => one.kind === "button-press");
      expect(presses).toHaveLength(2);
      expect(presses[1]!.at - presses[0]!.at).toBeLessThanOrEqual(400); // within a desktop's double-click time (GNOME's 400 ms)
      expect(await bench.pressed()).toEqual({ keys: [], buttons: [] });
      await bench.clear();
      const from = { x: mine.box.x + 60, y: mine.box.y + 60 };
      const to = { x: mine.box.x + 340, y: mine.box.y + 240 };
      const dragged = await bench.driver.run({ events: [{ type: "drag", from, to, button: "left", modifiers: [] }], guard });
      expect(dragged[0]).toMatchObject({ status: "succeeded" });
      const got = await bench.received(mine);
      const press = got.findIndex((one) => one.kind === "button-press");
      const release = got.findIndex((one) => one.kind === "button-release");
      expect(press).toBeGreaterThanOrEqual(0);
      expect(release).toBeGreaterThan(press);
      // Before the fix: the moves made while the pointer was frozen reached the window as one, at the end.
      const between = got.slice(press, release).filter((one) => one.kind === "motion" && one.x !== from.x && one.x !== to.x);
      expect(between.length).toBeGreaterThanOrEqual(2);
      expect(await bench.pressed()).toEqual({ keys: [], buttons: [] });
    } finally {
      holder.end();
      await bench.dispose();
    }
  }, 60_000);
});
