/**
 * Drags on a real X server (design §12.1, "Drags are checked at both ends";
 * CC-05, CC-06), judged by where the drop goes: dnd-client.py's windows are
 * three applications, a drag source that draws its own override-redirect drag
 * image under the pointer as toolkits do, and two drop targets that log every
 * XdndDrop they receive.
 *
 * W3A-33: the end check judged the topmost window under the end point, which
 * during a drag is the source's own drag image, so a drag onto another
 * application was not refused and dropped there (two Chromium processes: 10 of
 * 10 with openbox, 9 of 10 without, in the verification's dnd-bypass harness),
 * and a drag between two in-scope applications addressed in a frame was always
 * refused as stale. X clients stand in for the browsers here: two headed
 * browsers per case are heavy for the suite, and without a window manager
 * Chromium offers a drop only to a managed window. The clients speak just
 * enough XDND to show where the drop goes.
 */
import type { InputEvent } from "@svatah/yam-schema";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { takeFrame } from "../../src/capture.js";
import { toFrame } from "../../src/frames.js";
import { runInput } from "../../src/resolve.js";
import { X11Driver } from "../../src/drivers/x11.js";
import { OracleClient, serverPressed, x11Here } from "./bench.js";
import { DndClient, type Logged } from "./dnd.js";

const here = x11Here();
const display = here.display ?? ":99";
describe.skipIf(!here.ready)(`drags on X11, judged by where the drop goes${here.ready ? "" : ` — skipped: ${here.why ?? ""}`}`, () => {
  let driver: X11Driver;
  let source: DndClient;
  let mine: DndClient;
  let theirs: DndClient;
  let from: { x: number; y: number };
  let toMine: { x: number; y: number };
  let toTheirs: { x: number; y: number };
  let ids: { mine: string; theirs: string };
  let guard: { view: { pids: number[] }; pointer: { pids: number[] }; keyboard: { pids: number[] }; excluded: Record<string, never> };

  beforeAll(async () => {
    [source, mine, theirs] = await Promise.all([DndClient.start(display), DndClient.start(display), DndClient.start(display)]);
    const s = await source.open([100, 100, 400, 300], "source");
    const m = await mine.open([600, 80, 400, 250], "target");
    const t = await theirs.open([600, 420, 400, 250], "target");
    from = { x: s.x + 200, y: s.y + 150 };
    toMine = { x: m.x + 200, y: m.y + 125 };
    toTheirs = { x: t.x + 200, y: t.y + 125 };
    ids = { mine: m.id, theirs: t.id };
    const scope = { pids: [source.pid, mine.pid] };
    guard = { view: scope, pointer: scope, keyboard: scope, excluded: {} };
    driver = new X11Driver({ display });
    await driver.start();
  }, 60_000);

  afterAll(async () => {
    await driver?.close();
    for (const one of [source, mine, theirs]) one?.end();
  });

  const clear = async (): Promise<void> => {
    for (const one of [source, mine, theirs]) await one.ask({ op: "clear" });
  };
  const drops = async (client: DndClient): Promise<Logged[]> => {
    await new Promise((done) => setTimeout(done, 200));
    return (await client.log()).filter((one) => one.kind === "drop");
  };

  it("refuses a drag onto another application, though the source's drag image is under the pointer, and nothing drops there (W3A-33)", async () => {
    for (const framed of [false, true]) {
      await clear();
      const monitors = await driver.monitors();
      const frame = framed ? (await takeFrame(driver, {}, guard)).record : undefined;
      const at = (p: { x: number; y: number }): { x: number; y: number; space?: "display"; display?: string } => (frame === undefined ? { ...p, space: "display", display: "primary" } : toFrame(frame.frame, p));
      const result = await runInput(driver, [{ type: "drag", from: at(from), to: at(toTheirs) } as InputEvent], { monitors, guard, ...(frame === undefined ? {} : { frame }) });
      const started = (await source.log()).filter((one) => one.kind === "drag-start");
      expect(started.length, "the source started a drag and drew its image").toBe(1);
      expect(result.outcomes[0], framed ? "frame points" : "display points").toMatchObject({ status: "refused" });
      expect(await drops(theirs), framed ? "frame points" : "display points").toEqual([]);
      expect(serverPressed(display)).toEqual({ keys: [], buttons: [] });
    }
  }, 60_000);

  it("lets a drag between two in-scope applications drop, in display points and in a frame's (W3A-33)", async () => {
    for (const framed of [false, true]) {
      await clear();
      const monitors = await driver.monitors();
      const frame = framed ? (await takeFrame(driver, {}, guard)).record : undefined;
      const at = (p: { x: number; y: number }): { x: number; y: number; space?: "display"; display?: string } => (frame === undefined ? { ...p, space: "display", display: "primary" } : toFrame(frame.frame, p));
      const result = await runInput(driver, [{ type: "drag", from: at(from), to: at(toMine) } as InputEvent], { monitors, guard, ...(frame === undefined ? {} : { frame }) });
      expect(result.outcomes[0], framed ? "frame points" : "display points").toMatchObject({ status: "succeeded" });
      expect(await drops(mine), framed ? "frame points" : "display points").toMatchObject([{ window: ids.mine }]);
      expect(await drops(theirs)).toEqual([]);
      expect(serverPressed(display)).toEqual({ keys: [], buttons: [] });
    }
  }, 60_000);

  it("lets a drag drop on the target under a click-through window of another application's (W5-860)", async () => {
    // Yam's own mark lies over the screen while an agent acts, and an on-screen display may: neither takes input (Electron
    // leaves the mark an input shape of a pixel; SHAPE gives this one none). The server's hit-test and the source's own
    // look past both, so the drop goes to the window under it, and the end point is the target's.
    const osd = await OracleClient.start(display);
    try {
      await osd.ask({ op: "open", box: [toMine.x - 100, toMine.y - 60, 200, 120], colour: 0x444444, title: "osd", inputShapeEmpty: true, overrideRedirect: true });
      for (const framed of [false, true]) {
        await clear();
        const monitors = await driver.monitors();
        const frame = framed ? (await takeFrame(driver, {}, guard)).record : undefined;
        const at = (p: { x: number; y: number }): { x: number; y: number; space?: "display"; display?: string } => (frame === undefined ? { ...p, space: "display", display: "primary" } : toFrame(frame.frame, p));
        const result = await runInput(driver, [{ type: "drag", from: at(from), to: at(toMine) } as InputEvent], { monitors, guard, ...(frame === undefined ? {} : { frame }) });
        expect(result.outcomes[0], framed ? "frame points" : "display points").toMatchObject({ status: "succeeded" });
        expect(await drops(mine), framed ? "frame points" : "display points").toMatchObject([{ window: ids.mine }]);
        expect(serverPressed(display)).toEqual({ keys: [], buttons: [] });
      }
    } finally {
      await osd.end();
    }
  }, 60_000);

  it("lets go of a refused drag at its origin, and its Escape never reaches the window it was refused for (W3A-36)", async () => {
    // A drag of no toolkit's (the target's window starts none), refused at its end over the other application, with the
    // keyboard following the pointer (no window manager's focus), and then with the focus on that application.
    for (const focus of ["pointer-root", "theirs"] as const) {
      await clear();
      await mine.ask({ op: "focus", id: focus === "pointer-root" ? "pointer-root" : ids.theirs });
      const monitors = await driver.monitors();
      const fromMine = { x: toMine.x - 100, y: toMine.y };
      const result = await runInput(driver, [{ type: "drag", from: { ...fromMine, space: "display", display: "primary" }, to: { ...toTheirs, space: "display", display: "primary" } }], { monitors, guard });
      await new Promise((done) => setTimeout(done, 200));
      expect(result.outcomes[0], focus).toMatchObject({ status: "refused", code: "OUT_OF_SCOPE" });
      expect((await theirs.log()).filter((one) => one.kind === "key-press"), focus).toEqual([]);
      expect(await driver.pointer(), focus).toEqual(fromMine);
      expect(serverPressed(display)).toEqual({ keys: [], buttons: [] });
    }
    await mine.ask({ op: "focus", id: "pointer-root" });
  }, 60_000);
});
