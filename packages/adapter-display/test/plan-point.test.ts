/**
 * The mark is on the display being driven (PA-19; W4-69). The app drew its
 * mark on the primary display whatever the agent drove, because nothing it
 * heard said where a batch lands. The plan the access point decides on now
 * carries each pointer event's point placed on the display — the frame's
 * point through the frame's origin and scale, the point the helper sends —
 * which the broker passes on as the batch starts and once it has run.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { DisplayGuardSet } from "@svatah/yam-surface";
import { createDisplaySurface } from "../src/index.js";
import { FakeDriver, FakeScreen } from "../src/drivers/fake.js";
import { toDisplay } from "../src/frames.js";

const EDITOR = { pid: 10, start: "t10", executable: "/usr/bin/gedit", name: "gedit" };
const onlyEditor: DisplayGuardSet = { view: { names: ["gedit"] }, pointer: { names: ["gedit"] }, keyboard: { names: ["gedit"] }, excluded: {} };

const dirs: string[] = [];
afterEach(() => {
  for (const one of dirs.splice(0)) rmSync(one, { recursive: true, force: true });
});

describe("a batch's plan places its pointer events on the display (W4-69)", () => {
  it("gives each pointer event the display point it lands on, a drag both ends, and a key none", async () => {
    const driver = new FakeDriver(new FakeScreen());
    driver.screen.focus = driver.screen.open({ owner: EDITOR, bounds: { x: 0, y: 0, width: 640, height: 800 }, colour: [10, 200, 10], title: "Notes — gedit" });
    const surface = createDisplaySurface({ platform: "linux", env: { DISPLAY: ":99" }, driver: () => driver });
    const state = mkdtempSync(join(tmpdir(), "yam-display-plan-point-"));
    dirs.push(state);
    await surface.openDisplay({ id: "primary", stateDir: state });
    const frame = await surface.screenshotFrame(join(state, "one.png"), {}, { guard: onlyEditor });
    const plan = await surface.resolveInput({
      frame: frame.id,
      events: [
        { type: "click", at: { x: 100, y: 120 } },
        { type: "type", text: "hi" },
        { type: "drag", from: { x: 10, y: 20 }, to: { x: 300, y: 400 } },
        { type: "move", at: { x: 50, y: 60 } },
      ],
    });
    const placed = (point: { x: number; y: number }) => toDisplay(frame, point);
    expect(plan.refused).toBeUndefined();
    expect(plan.events.map((one) => [one.index, one.type, one.at])).toEqual([
      [0, "click", placed({ x: 100, y: 120 })],
      [1, "type", undefined],
      [2, "drag", placed({ x: 10, y: 20 })],
      [2, "drag", placed({ x: 300, y: 400 })],
      [3, "move", placed({ x: 50, y: 60 })],
    ]);
  });
});
