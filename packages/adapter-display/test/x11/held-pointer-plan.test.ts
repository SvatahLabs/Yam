/**
 * The X11 helper says, as a batch is planned, that another program holds the
 * pointer, in the words it refuses a pointer event with as it sends it
 * (W5-1418): the plan refuses such a batch before anyone is asked. While
 * gnome-shell held the pointer grab, a plain click was refused, but a
 * shift-click raised a request for GNOME Shell about an act that could not
 * run. Live on the X server: an active grab another client takes, and lets go.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { X11Driver } from "../../src/drivers/x11.js";
import { serverPressed, x11Bench, x11Here } from "./bench.js";

const here = x11Here();
const display = here.display ?? ":99";

describe.skipIf(!here.ready)(`a held pointer, said as a batch is planned (W5-1418)${here.ready ? "" : ` — skipped: ${here.why ?? ""}`}`, () => {
  it("says another program holds the pointer while it does, in the send's words, and nothing once it lets go", async () => {
    const bench = await x11Bench({ display });
    try {
      const mine = await bench.open("in", { x: 100, y: 100, width: 400, height: 300 });
      const holder = await bench.open("out", { x: 700, y: 100, width: 200, height: 200 });
      const scope = { pids: [bench.apps.in.pid] };
      const guard = { view: scope, pointer: scope, keyboard: scope, excluded: {} };
      expect(bench.driver.pointerHeld, "the X11 driver says whether the pointer is held").toBeTypeOf("function");
      expect(await bench.driver.pointerHeld?.()).toBeUndefined();
      const letGo = await bench.grab("pointer", holder);
      try {
        const held = await bench.driver.pointerHeld?.();
        expect(held).toMatch(/taken the pointer for itself/);
        const sent = await bench.driver.run({ events: [{ type: "click", button: "left", count: 1, modifiers: ["Shift_L"], at: { x: 200, y: 200 } }] as never, guard });
        expect(sent[0]).toMatchObject({ status: "refused", code: "HELD_BY_ANOTHER_PROGRAM", reason: held });
        expect((await bench.received(mine)).filter((one) => one.kind === "button-press")).toEqual([]);
      } finally {
        await letGo();
      }
      expect(await bench.driver.pointerHeld?.()).toBeUndefined();
    } finally {
      await bench.dispose();
    }
  }, 60_000);

  /*
   * A button another agent's helper holds down across calls (W5-1484): the
   * press's own implicit grab, which the probe's grab is refused by, is not a
   * menu's. Said as held, the plan refused another agent's click
   * HELD_BY_ANOTHER_PROGRAM before the broker could refuse it CONTROL_BUSY
   * naming the agent that holds the button (CA-K11), in CI's X11 job.
   */
  it("says nothing of a button another agent holds down, whose holder the broker names", async () => {
    const bench = await x11Bench({ display });
    const other = new X11Driver({ display, stateDir: mkdtempSync(join(tmpdir(), "yam-x11-other-")) });
    try {
      await other.start();
      const mine = await bench.open("in", { x: 100, y: 100, width: 400, height: 300 });
      const scope = { pids: [bench.apps.in.pid] };
      const guard = { view: scope, pointer: scope, keyboard: scope, excluded: {} };
      expect(await other.run({ events: [{ type: "down", button: "left", at: { x: mine.box.x + 50, y: mine.box.y + 50 } }] as never, guard, hold: { idleMs: 30_000 } } as never)).toMatchObject([{ status: "succeeded" }]);
      try {
        expect(serverPressed(display).buttons).toEqual([1]);
        expect(await bench.driver.pointerHeld?.()).toBeUndefined();
      } finally {
        expect(await other.run({ events: [{ type: "up", button: "left" }] as never, guard } as never)).toMatchObject([{ status: "succeeded" }]);
      }
      // Let go, by the server's word.
      expect(serverPressed(display).buttons).toEqual([]);
      expect(await bench.driver.pointerHeld?.()).toBeUndefined();
    } finally {
      await other.close();
      await bench.dispose();
    }
  }, 60_000);
});
