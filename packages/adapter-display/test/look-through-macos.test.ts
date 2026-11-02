/**
 * Another program's window that ignores the mouse, over a granted
 * application, on macOS (W5-20; W4-35's macOS half; design §11.4, §12.4).
 *
 * macOS's window server lists no input shape, so the frame's table had such
 * an overlay — a window with `ignoresMouseEvents`, a key-cast — as the window
 * at every point it covers: a click on the granted application under it was
 * planned at the overlay's owner and refused PERMISSION_REQUIRED (p2 showed
 * it in the guest: P2Glass). The owner, 2026-11-01: "Look through such
 * windows". Built safely: a point whose topmost window belongs to another
 * program resolves to the granted window under it only when macOS's own hit
 * test names that window's process, and that window, at that point — when the
 * click is planned, and again where it is sent; the helper's guard checks the
 * hit there as it always has. A hit test that cannot answer, fails, or names
 * anything else leaves the point on the overlay, refused as before. The
 * overlay's pixels stay masked in every screenshot (D4).
 *
 * The fake models macOS here (`noInputShapes`): its table has no input shape,
 * and its hit test looks through the overlay, as the window server routes
 * the point. The live case is the macOS guest's (p2b).
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { DisplayGuardSet } from "@svatah/yam-surface";
import { MASK_COLOUR, createDisplaySurface, decodePng } from "../src/index.js";
import { FakeDriver, FakeScreen } from "../src/drivers/fake.js";
import type { HitTest } from "../src/driver.js";
import type { DisplayPoint } from "../src/types.js";

const EDITOR = { pid: 10, start: "t10", executable: "/Applications/TextEdit.app/Contents/MacOS/TextEdit", name: "TextEdit" };
const GLASS = { pid: 30, start: "t30", executable: "/Users/lume/P2Glass.app/Contents/MacOS/P2Glass", name: "P2Glass" };
const OTHER = { pid: 40, start: "t40", executable: "/System/Applications/Notes.app/Contents/MacOS/Notes", name: "Notes" };

const dirs: string[] = [];
afterEach(() => {
  for (const one of dirs.splice(0)) rmSync(one, { recursive: true, force: true });
});

const onlyEditor: DisplayGuardSet = { view: { names: ["textedit"] }, pointer: { names: ["textedit"] }, keyboard: { names: ["textedit"] }, excluded: {} };

/** A hit test that answers as told: macOS's own, or one that fails, or names something else. */
class Answering extends FakeDriver {
  answer: ((point: DisplayPoint) => Promise<HitTest>) | undefined;
  asked = 0;
  override async hitTest(point: DisplayPoint): Promise<HitTest> {
    this.asked += 1;
    return this.answer === undefined ? await super.hitTest(point) : await this.answer(point);
  }
}

/** TextEdit, with P2Glass's overlay over its middle: one that ignores the mouse (an empty input shape), or one that takes it. */
async function session(ignoresMouse: boolean) {
  const screen = new FakeScreen();
  const editor = screen.open({ owner: EDITOR, bounds: { x: 0, y: 0, width: 640, height: 800 }, colour: [10, 200, 10], title: "Notes — TextEdit" });
  const glass = screen.open({ owner: GLASS, bounds: { x: 200, y: 300, width: 200, height: 100 }, colour: [200, 10, 200], title: "P2Glass", ...(ignoresMouse ? { inputShape: [] } : {}) });
  screen.focus = editor;
  const driver = new Answering(screen, { noInputShapes: true });
  // The fake stands in for the macOS driver whatever the platform's name: the surface asks the driver, not the platform.
  const surface = createDisplaySurface({ platform: "linux", env: { DISPLAY: ":99" }, driver: () => driver });
  const state = mkdtempSync(join(tmpdir(), "yam-display-look-through-"));
  dirs.push(state);
  await surface.openDisplay({ id: "primary", stateDir: state });
  const frame = await surface.screenshotFrame(join(state, "one.png"), {}, { guard: onlyEditor });
  return { screen, editor, glass, driver, surface, state, frame };
}

const pressesOn = (screen: FakeScreen, window: string) => screen.log.filter((one) => one.window === window && one.kind === "button-press");

describe("a click under another program's window that ignores the mouse, on macOS (W5-20)", () => {
  it("is planned at the granted window the hit test names under it, and lands there", async () => {
    const { surface, screen, editor, glass, frame } = await session(true);
    const plan = await surface.resolveInput({ frame: frame.id, events: [{ type: "click", at: { x: 300, y: 350 } }] });
    expect(plan.refused).toBeUndefined();
    expect(plan.applications[plan.events[0]?.pointer ?? -1]?.name).toBe("TextEdit");
    expect(plan.applications.map((one) => one.name)).not.toContain("P2Glass");
    const ran = await surface.input({ frame: frame.id, events: [{ type: "click", at: { x: 300, y: 350 } }] }, { guard: onlyEditor });
    expect(ran.outcomes).toMatchObject([{ status: "succeeded" }]);
    expect(pressesOn(screen, editor)).toHaveLength(1);
    expect(screen.log.filter((one) => one.window === glass)).toEqual([]);
    await surface.close();
  });

  it("keeps the overlay masked in the agent's screenshot", async () => {
    const { surface, state } = await session(true);
    const path = join(state, "masked.png");
    await surface.screenshotFrame(path, {}, { guard: onlyEditor });
    const image = decodePng(readFileSync(path));
    const pixel = (x: number, y: number): number[] => [...image.data.subarray((y * image.width + x) * 4, (y * image.width + x) * 4 + 3)];
    expect(pixel(300, 350)).toEqual([...MASK_COLOUR.slice(0, 3)]);
    expect(pixel(100, 100)).toEqual([10, 200, 10]);
    await surface.close();
  });

  it("asks the hit test again where it is sent: an overlay that takes the mouse by then is the window there, refused", async () => {
    const { surface, screen, editor, glass, frame } = await session(true);
    const plan = await surface.resolveInput({ frame: frame.id, events: [{ type: "click", at: { x: 300, y: 350 } }] });
    expect(plan.applications[plan.events[0]?.pointer ?? -1]?.name).toBe("TextEdit");
    // Between the plan and the click, P2Glass starts taking the mouse.
    const window = screen.find(glass)!;
    delete (window as { inputShape?: unknown }).inputShape;
    const ran = await surface.input({ frame: frame.id, events: [{ type: "click", at: { x: 300, y: 350 } }] }, { guard: onlyEditor });
    expect(ran.outcomes[0]?.status).toBe("refused");
    expect(pressesOn(screen, editor)).toEqual([]);
    expect(pressesOn(screen, glass)).toEqual([]);
    await surface.close();
  });

  it("is planned at the overlay, as before, when the hit test names the overlay: it takes the mouse", async () => {
    const { surface, screen, editor, frame } = await session(false);
    const plan = await surface.resolveInput({ frame: frame.id, events: [{ type: "click", at: { x: 300, y: 350 } }] });
    expect(plan.applications[plan.events[0]?.pointer ?? -1]?.name).toBe("P2Glass");
    const ran = await surface.input({ frame: frame.id, events: [{ type: "click", at: { x: 300, y: 350 } }] }, { guard: onlyEditor });
    expect(ran.outcomes).toMatchObject([{ status: "refused", code: "OUT_OF_SCOPE" }]);
    expect(pressesOn(screen, editor)).toEqual([]);
    await surface.close();
  });

  it("is planned at the overlay when the hit test fails, cannot answer, or names another program or another window", async () => {
    const { surface, screen, editor, driver, frame } = await session(true);
    const named = async (): Promise<string | undefined> => {
      const plan = await surface.resolveInput({ frame: frame.id, events: [{ type: "click", at: { x: 300, y: 350 } }] });
      return plan.applications[plan.events[0]?.pointer ?? -1]?.name;
    };
    const editorRow = (await driver.windows()).find((one) => one.id === editor)!;
    const answers: Array<(point: DisplayPoint) => Promise<HitTest>> = [
      async () => await Promise.reject(new Error("the helper did not answer")),
      async () => ({}),
      async () => ({ window: { id: "77", owner: OTHER, bounds: { x: 0, y: 0, width: 1280, height: 800 }, overrideRedirect: false, opaque: true, visible: true } }),
      // TextEdit's process, but a window the frame does not have under the overlay there.
      async () => ({ window: { ...editorRow, id: "pid:10" } }),
      // TextEdit's window, but another process than the one the frame recorded.
      async () => ({ window: { ...editorRow, owner: { ...EDITOR, start: "t11" } } }),
    ];
    for (const answer of answers) {
      driver.answer = answer;
      expect(await named()).toBe("P2Glass");
      const ran = await surface.input({ frame: frame.id, events: [{ type: "click", at: { x: 300, y: 350 } }] }, { guard: onlyEditor });
      expect(ran.outcomes[0]?.status).toBe("refused");
    }
    expect(pressesOn(screen, editor)).toEqual([]);
    await surface.close();
  });

  it("asks no hit test where the frame's table can say it: a driver whose table has input shapes", async () => {
    const screen = new FakeScreen();
    screen.focus = screen.open({ owner: EDITOR, bounds: { x: 0, y: 0, width: 640, height: 800 }, colour: [10, 200, 10] });
    screen.open({ owner: GLASS, bounds: { x: 200, y: 300, width: 200, height: 100 }, colour: [200, 10, 200] });
    const driver = new Answering(screen);
    const surface = createDisplaySurface({ platform: "linux", env: { DISPLAY: ":99" }, driver: () => driver });
    const state = mkdtempSync(join(tmpdir(), "yam-display-look-through-"));
    dirs.push(state);
    await surface.openDisplay({ id: "primary", stateDir: state });
    const frame = await surface.screenshotFrame(join(state, "one.png"), {}, { guard: onlyEditor });
    driver.asked = 0;
    driver.answer = async () => ({ window: (await driver.windows())[0]! });
    const plan = await surface.resolveInput({ frame: frame.id, events: [{ type: "click", at: { x: 300, y: 350 } }] });
    expect(plan.applications[plan.events[0]?.pointer ?? -1]?.name).toBe("P2Glass");
    await surface.close();
  });
});
