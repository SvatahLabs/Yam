/**
 * What a drag's outcome claims (W5-710): that the press, the moves and the
 * release were sent, and that whether anything took the drop is not known.
 *
 * Every driver says `succeeded` for a drag once the button went down, the
 * pointer moved and the button came up. Whether the window under the end
 * point took a drop is the application's to decide, and it tells Yam nothing:
 * on GNOME (W5-417, round 0) Chromium ended a drag with no drop, and the
 * outcome still said succeeded with nothing beside it. The surface, above
 * every driver, now says `drop: "unknown"` on each event that let go after the
 * pointer moved with the button down: a `drag`, and an `up` that ends a drag
 * made in steps, in one batch or across calls. Driven through the fake driver.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { DisplayGuardSet } from "@svatah/yam-surface";
import { createDisplaySurface } from "../src/index.js";
import { FakeDriver, FakeScreen } from "../src/drivers/fake.js";

const EDITOR = { pid: 10, start: "t10", executable: "/usr/bin/gedit", name: "gedit" };
const onlyEditor: DisplayGuardSet = { view: { names: ["gedit"] }, pointer: { names: ["gedit"] }, keyboard: { names: ["gedit"] }, excluded: {} };

const dirs: string[] = [];
afterEach(() => {
  for (const one of dirs.splice(0)) rmSync(one, { recursive: true, force: true });
});

async function opened() {
  const screen = new FakeScreen();
  screen.focus = screen.open({ owner: EDITOR, bounds: { x: 0, y: 0, width: 640, height: 800 }, colour: [10, 200, 10], title: "Notes — gedit" });
  const surface = createDisplaySurface({ platform: "linux", env: { DISPLAY: ":99" }, driver: () => new FakeDriver(screen) });
  const state = mkdtempSync(join(tmpdir(), "yam-display-drop-"));
  dirs.push(state);
  await surface.openDisplay({ id: "primary", stateDir: state });
  const frame = await surface.screenshotFrame(join(state, "one.png"), {}, { guard: onlyEditor });
  const run = async (events: Parameters<typeof surface.input>[0]["events"]) => (await surface.input({ frame: frame.id, events }, { guard: onlyEditor })).outcomes;
  return { run };
}

describe("a drag's outcome claims what was sent, and no drop (W5-710)", () => {
  it("a drag that was sent says so, and says whether it dropped is not known", async () => {
    const { run } = await opened();
    expect(await run([{ type: "drag", from: { x: 100, y: 100 }, to: { x: 400, y: 300 } }])).toEqual([
      { index: 0, type: "drag", status: "succeeded", drop: "unknown" },
    ]);
  });

  it("a drag made in steps in one batch: its up is the drop, and the press and the move are not", async () => {
    const { run } = await opened();
    const outcomes = await run([
      { type: "down", at: { x: 100, y: 100 } },
      { type: "move", at: { x: 300, y: 300 } },
      { type: "up" },
    ]);
    expect(outcomes.map((one) => one.status)).toEqual(["succeeded", "succeeded", "succeeded"]);
    expect(outcomes.map((one) => one.drop)).toEqual([undefined, undefined, "unknown"]);
  });

  it("a drag made in steps across calls: the call that lets go says whether it dropped is not known", async () => {
    const { run } = await opened();
    expect((await run([{ type: "down", at: { x: 100, y: 100 } }]))[0]?.drop).toBeUndefined();
    expect((await run([{ type: "move", at: { x: 300, y: 300 } }]))[0]?.drop).toBeUndefined();
    expect(await run([{ type: "up" }])).toMatchObject([{ type: "up", status: "succeeded", drop: "unknown" }]);
  });

  it("a press let go where it went down is no drag, and claims no drop", async () => {
    const { run } = await opened();
    const outcomes = await run([{ type: "down", at: { x: 100, y: 100 } }, { type: "up" }, { type: "click", at: { x: 120, y: 120 } }]);
    expect(outcomes.map((one) => one.status)).toEqual(["succeeded", "succeeded", "succeeded"]);
    expect(outcomes.some((one) => "drop" in one)).toBe(false);
  });

  it("a drag that was refused dropped nothing, and its outcome says no more than the refusal", async () => {
    const { run } = await opened();
    // The end point is off the editor, which is all the guard set covers.
    const [refused] = await run([{ type: "drag", from: { x: 100, y: 100 }, to: { x: 900, y: 300 } }]);
    expect(refused?.status).toBe("refused");
    expect(refused !== undefined && "drop" in refused).toBe(false);
  });
});
