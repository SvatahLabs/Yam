/**
 * Another program's click-through window over a granted application (W4-35;
 * design §11.3, §11.4, §12.4), through the fake driver.
 *
 * An on-screen display, a key-cast or a desktop widget is often a window
 * whose input shape is empty: the X server hands a point on it to what is
 * below. The frame's table recorded it as the window at that point, the
 * guard found the application below it, and every click there answered
 * STALE_REFERENCE, "take a new screenshot", for good — an agent obeying it
 * looped (wave 4's verification, rx11). The owner's decision of 2026-10-25:
 * the frame's table and the hit-test look through an input-transparent
 * window, and its pixels stay masked.
 *
 * The helper's half — reading the input shape on a real server — is in
 * `x11-input-shape.test.ts`; on Xvfb, with a compositor and without, it is
 * the conformance case "click-through".
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { DisplayGuardSet } from "@svatah/yam-surface";
import { MASK_COLOUR, createDisplaySurface, decodePng } from "../src/index.js";
import { FakeDriver, FakeScreen } from "../src/drivers/fake.js";
import { windowAt } from "../src/frames.js";

const EDITOR = { pid: 10, start: "t10", executable: "/usr/bin/gedit", name: "gedit" };
const OSD = { pid: 30, start: "t30", executable: "/usr/bin/python3", name: "python3" };

const dirs: string[] = [];
afterEach(() => {
  for (const one of dirs.splice(0)) rmSync(one, { recursive: true, force: true });
});

const onlyEditor: DisplayGuardSet = { view: { names: ["gedit"] }, pointer: { names: ["gedit"] }, keyboard: { names: ["gedit"] }, excluded: {} };

/** gedit, with another program's window over its middle: click-through (an empty input shape), or not. */
async function session(clickThrough: boolean) {
  const screen = new FakeScreen();
  const editor = screen.open({ owner: EDITOR, bounds: { x: 0, y: 0, width: 640, height: 800 }, colour: [10, 200, 10], title: "Notes — gedit" });
  const osd = screen.open({ owner: OSD, bounds: { x: 200, y: 300, width: 200, height: 100 }, colour: [200, 10, 200], overrideRedirect: true, ...(clickThrough ? { inputShape: [] } : {}) });
  screen.focus = editor;
  const driver = new FakeDriver(screen);
  const surface = createDisplaySurface({ platform: "linux", env: { DISPLAY: ":99" }, driver: () => driver });
  const state = mkdtempSync(join(tmpdir(), "yam-display-"));
  dirs.push(state);
  await surface.openDisplay({ id: "primary", stateDir: state });
  return { screen, editor, osd, surface, state };
}

describe("another program's click-through window over a granted application (W4-35)", () => {
  it("is looked through by the frame's table: a click there on a fresh frame reaches the application below", async () => {
    const { surface, screen, editor, osd, state } = await session(true);
    const frame = await surface.screenshotFrame(join(state, "one.png"), {}, { guard: onlyEditor });
    const plan = await surface.resolveInput({ frame: frame.id, events: [{ type: "click", at: { x: 300, y: 350 } }] });
    expect(plan.refused).toBeUndefined();
    expect(plan.applications[plan.events[0]?.pointer ?? -1]?.name).toBe("gedit");
    const ran = await surface.input({ frame: frame.id, events: [{ type: "click", at: { x: 300, y: 350 } }] }, { guard: onlyEditor });
    expect(ran.outcomes).toMatchObject([{ status: "succeeded" }]);
    expect(screen.log.filter((one) => one.window === editor && one.kind === "button-press")).toHaveLength(1);
    expect(screen.log.filter((one) => one.window === osd)).toEqual([]);
    await surface.close();
  });

  it("stays masked in the screenshot: its pixels are its own, and another program's", async () => {
    const { surface, state } = await session(true);
    const path = join(state, "masked.png");
    await surface.screenshotFrame(path, {}, { guard: onlyEditor });
    const image = decodePng(readFileSync(path));
    const pixel = (x: number, y: number): number[] => [...image.data.subarray((y * image.width + x) * 4, (y * image.width + x) * 4 + 3)];
    expect(pixel(300, 350)).toEqual([...MASK_COLOUR.slice(0, 3)]);
    expect(pixel(100, 100)).toEqual([10, 200, 10]);
    await surface.close();
  });

  it("answers the application below it at a point, as the server's own hit-test does", async () => {
    const { surface, state } = await session(true);
    const frame = await surface.screenshotFrame(join(state, "one.png"), {}, { guard: onlyEditor });
    const there = await surface.point({ frame: frame.id, at: { x: 300, y: 350 } }, { guard: onlyEditor });
    expect(there).toMatchObject({ result: { shared: true, application: "gedit" } });
    await surface.close();
  });

  it("a window of another program that takes input is still the window at that point, refused", async () => {
    const { surface, screen, editor, state } = await session(false);
    const frame = await surface.screenshotFrame(join(state, "one.png"), {}, { guard: onlyEditor });
    const ran = await surface.input({ frame: frame.id, events: [{ type: "click", at: { x: 300, y: 350 } }] }, { guard: onlyEditor });
    expect(ran.outcomes).toMatchObject([{ status: "refused", code: "OUT_OF_SCOPE" }]);
    expect(screen.log.filter((one) => one.window === editor && one.kind === "button-press")).toEqual([]);
    await surface.close();
  });

  it("is looked through only where its input shape is not: a part that takes input is the window there", () => {
    const below = { id: "0x1", bounds: { x: 0, y: 0, width: 100, height: 100 }, overrideRedirect: false, opaque: true, visible: true };
    const over = { id: "0x2", bounds: { x: 0, y: 0, width: 100, height: 100 }, inputShape: [{ x: 0, y: 0, width: 10, height: 10 }], overrideRedirect: true, opaque: true, visible: true };
    expect(windowAt([below, over], { x: 5, y: 5 })?.id).toBe("0x2");
    expect(windowAt([below, over], { x: 50, y: 50 })?.id).toBe("0x1");
    expect(windowAt([below, { ...over, inputShape: [] }], { x: 5, y: 5 })?.id).toBe("0x1");
  });
});
