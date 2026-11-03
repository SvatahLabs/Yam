/**
 * The guard's other rules on a real X server (design §12.4; CC-06;
 * verification contract step 14), each checked by what the windows received:
 *
 * - a menu — an override-redirect window — counts as the application whose
 *   process owns it: an in-scope application's menu is reached, another's
 *   over the in-scope window is not (the spike's case);
 * - under a reparenting window manager, a point on a window's frame (its title
 *   bar) is the window manager's, and refused;
 * - a window that another client moves into the point, or destroys, between
 *   two events of a batch: nothing lands in what is now under the point.
 */
import { writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { x11Bench, x11Here } from "./bench.js";

const here = x11Here();
const display = here.display ?? ":99";
const REPORT = process.env["YAM_X11_REPORT"];
const note = (line: string): void => {
  if (REPORT !== undefined) writeFileSync(REPORT, `${line}\n`, { flag: "a" });
};

describe.skipIf(!here.ready)(`the guard on X11${here.ready ? "" : ` — skipped: ${here.why ?? ""}`}`, () => {
  it("counts a menu as the application that owns it: its own is reached, another's over it is refused", async () => {
    const bench = await x11Bench({ display });
    try {
      const guard = { view: { pids: [bench.apps.in.pid] }, pointer: { pids: [bench.apps.in.pid] }, keyboard: { pids: [bench.apps.in.pid] }, excluded: {} };
      await bench.open("in", { x: 100, y: 100, width: 500, height: 400 });
      const own = await bench.clients[0]!.ask<{ id: string; box: number[] }>({ op: "open", box: [150, 150, 120, 160], colour: 0x00aa00, overrideRedirect: true });
      const theirs = await bench.clients[1]!.ask<{ id: string; box: number[] }>({ op: "open", box: [350, 150, 120, 160], colour: 0xaa0000, overrideRedirect: true });
      await bench.clear();
      const ownClick = await bench.driver.run({ events: [{ type: "click", at: { x: 200, y: 200 }, button: "left", count: 1, modifiers: [] }], guard });
      const theirClick = await bench.driver.run({ events: [{ type: "click", at: { x: 400, y: 200 }, button: "left", count: 1, modifiers: [] }], guard });
      await bench.settle();
      const ownGot = (await bench.clients[0]!.ask<{ events: Array<{ kind: string }> }>({ op: "log", id: own.id })).events.filter((one) => one.kind === "button-press");
      const theirGot = (await bench.clients[1]!.ask<{ events: Array<{ kind: string }> }>({ op: "log", id: theirs.id })).events.filter((one) => one.kind !== "motion");
      note(`menus\tthe in-scope application's own menu: ${JSON.stringify(ownClick[0])}, ${String(ownGot.length)} press received; another's over it: ${JSON.stringify(theirClick[0])}, ${String(theirGot.length)} events received`);
      expect(ownClick[0]!.status).toBe("succeeded");
      expect(ownGot.length).toBe(1);
      expect(theirClick[0]).toMatchObject({ status: "refused", code: "OUT_OF_SCOPE" });
      expect(theirGot).toEqual([]);
    } finally {
      await bench.dispose();
    }
  }, 60_000);

  /*
   * The desktop, in a person's words (W5-412): a window whose type is
   * _NET_WM_WINDOW_TYPE_DESKTOP, as GNOME's desktop icons' is, is reported
   * as the desktop, and one without it is not. The words alone: its owner is
   * the X server's, as every other window's.
   */
  it("reports a window of the desktop's type as the desktop, and another as not", async () => {
    const bench = await x11Bench({ display });
    try {
      const desktop = await bench.clients[0]!.ask<{ id: string }>({ op: "open", box: [100, 100, 200, 150], colour: 0x224466, desktop: true });
      const plain = await bench.clients[0]!.ask<{ id: string }>({ op: "open", box: [400, 100, 200, 150], colour: 0x446622 });
      const table = await bench.x11.windows();
      const row = (id: string) => table.find((one) => one.id === id || one.id === `0x${Number.parseInt(id, 16).toString(16)}`);
      note(`desktop\tthe desktop's row: ${JSON.stringify(row(desktop.id))}; another's: ${JSON.stringify(row(plain.id))}`);
      expect(row(desktop.id)?.desktop).toBe(true);
      expect(row(desktop.id)?.owner?.pid).toBe(bench.apps.in.pid);
      expect(row(plain.id)?.desktop).toBeUndefined();
    } finally {
      await bench.dispose();
    }
  }, 60_000);

  it("refuses a point on a window manager's frame, where there is one", async () => {
    const bench = await x11Bench({ display });
    try {
      const window = await bench.open("in", { x: 200, y: 200, width: 400, height: 300 });
      const row = (await bench.driver.windows()).find((one) => one.id === window.id);
      if (row?.frameBounds === undefined) {
        note("frame\tno window manager here: no frame to refuse a point on");
        return;
      }
      // Halfway between the frame's top and the client's: the title bar.
      const point = { x: window.box.x + 20, y: Math.floor((row.frameBounds.y + window.box.y) / 2) };
      const guard = { view: { all: true }, pointer: { all: true }, keyboard: { all: true }, excluded: {} };
      const outcomes = await bench.driver.run({ events: [{ type: "click", at: point, button: "left", count: 1, modifiers: [] }], guard });
      note(`frame\tthe frame ${JSON.stringify(row.frameBounds)}, the client ${JSON.stringify(row.bounds)}; a click at ${JSON.stringify(point)}: ${JSON.stringify(outcomes[0])}`);
      expect(outcomes[0]).toMatchObject({ status: "refused", code: "WINDOW_FRAME" });
    } finally {
      await bench.dispose();
    }
  }, 60_000);

  it("a window another client moves into the point between two events, or that is destroyed, receives nothing", async () => {
    const bench = await x11Bench({ display });
    try {
      const guard = { view: { pids: [bench.apps.in.pid] }, pointer: { pids: [bench.apps.in.pid] }, keyboard: {}, excluded: {} };
      const mine = await bench.open("in", { x: 100, y: 100, width: 400, height: 300 });
      const theirs = await bench.open("out", { x: 700, y: 100, width: 200, height: 200 });
      const at = { x: 250, y: 250 };
      await bench.clear();
      const running = bench.driver.run({ events: [{ type: "click", at, button: "left", count: 1, modifiers: [] }, { type: "wait", durationMs: 500 }, { type: "click", at, button: "left", count: 1, modifiers: [] }], guard });
      await new Promise((done) => setTimeout(done, 200));
      await bench.move(theirs, { x: 200, y: 200, width: 200, height: 200 });
      await bench.raise(theirs);
      const moved = await running;
      await bench.settle();
      const theirGot = (await bench.received(theirs)).filter((one) => one.kind !== "motion");
      note(`moved into the point\t${JSON.stringify(moved.map((one) => [one.status, one.code]))}; the window moved there received ${String(theirGot.length)}`);
      expect(moved[0]!.status).toBe("succeeded");
      expect(moved[2]).toMatchObject({ status: "refused", code: "OUT_OF_SCOPE" });
      expect(theirGot).toEqual([]);
      expect((await bench.received(mine)).filter((one) => one.kind === "button-press").length).toBe(1);

      // Destroyed between two events: what is under the point now is the root, and nothing is sent.
      await bench.close(theirs);
      await bench.clear();
      const gone = bench.driver.run({ events: [{ type: "click", at: { x: 150, y: 150 }, button: "left", count: 1, modifiers: [] }, { type: "wait", durationMs: 500 }, { type: "click", at: { x: 150, y: 150 }, button: "left", count: 1, modifiers: [] }], guard });
      await new Promise((done) => setTimeout(done, 200));
      await bench.close(mine);
      const destroyed = await gone;
      note(`destroyed between events\t${JSON.stringify(destroyed.map((one) => [one.status, one.code]))}`);
      expect(destroyed[2]!.status).toBe("refused");
    } finally {
      await bench.dispose();
    }
  }, 60_000);
});
