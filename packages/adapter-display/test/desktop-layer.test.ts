/**
 * A notification over the point on GNOME (W5-866).
 *
 * GNOME Shell draws a notification's banner, its menus and its top bar on the
 * compositor's own layer over every window (X11's Composite overlay window,
 * the stage inside it). A window table read with XQueryTree never lists it —
 * the protocol leaves the overlay out of QueryTree's reply — so no frame
 * records it, the old one or a new one. The server's hit test, which the
 * helper checks each pointer event by, reaches it. The helper compared that
 * with the frame and said "Something else is at that point … Take a new
 * screenshot", and every new screenshot was refused the same way: the agent
 * looped. Now nothing is sent while the layer is over the point, and the
 * refusal says what is there and what can help.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { DisplayGuardSet } from "@svatah/yam-surface";
import { createDisplaySurface } from "../src/index.js";
import { FakeDriver, FakeScreen, OVER_THE_WINDOWS } from "../src/drivers/fake.js";
import { X11_HELPER } from "../src/drivers/x11-helper.js";

const EDITOR = { pid: 10, start: "t10", executable: "/usr/bin/gedit", name: "gedit" };
const onlyEditor: DisplayGuardSet = { view: { names: ["gedit"] }, pointer: { names: ["gedit"] }, keyboard: { names: ["gedit"] }, excluded: {} };

const dirs: string[] = [];
afterEach(() => {
  for (const one of dirs.splice(0)) rmSync(one, { recursive: true, force: true });
});

async function session() {
  const screen = new FakeScreen();
  const editor = screen.open({ owner: EDITOR, bounds: { x: 0, y: 0, width: 1280, height: 800 }, colour: [10, 200, 10], title: "first-page.txt - gedit" });
  screen.focus = editor;
  // The banner: drawn, and what a click there reaches, but in no window table.
  const banner = screen.open({ bounds: { x: 400, y: 30, width: 480, height: 100 }, colour: [250, 250, 250], overrideRedirect: true, unlisted: true });
  const driver = new FakeDriver(screen);
  const surface = createDisplaySurface({ platform: "linux", env: { DISPLAY: ":99" }, driver: () => driver });
  const state = mkdtempSync(join(tmpdir(), "yam-layer-"));
  dirs.push(state);
  await surface.openDisplay({ id: "primary", stateDir: state });
  return { screen, editor, banner, surface, state };
}

const presses = (screen: FakeScreen) => screen.log.filter((one) => one.kind === "button-press");

describe("the desktop's own layer over the point (W5-866)", () => {
  it("sends nothing, in the frame and in a new one, and says what is there and what helps — never to look again", async () => {
    const { screen, editor, banner, surface, state } = await session();
    const first = await surface.screenshotFrame(join(state, "one.png"), {}, { guard: onlyEditor });
    const once = await surface.input({ frame: first.id, events: [{ type: "click", at: { x: 640, y: 80 } }] }, { guard: onlyEditor });
    const again = await surface.screenshotFrame(join(state, "two.png"), {}, { guard: onlyEditor });
    const twice = await surface.input({ frame: again.id, events: [{ type: "click", at: { x: 640, y: 80 } }] }, { guard: onlyEditor });
    for (const ran of [once, twice]) {
      expect(ran.outcomes[0]).toMatchObject({ status: "refused", code: "CONTROL_BUSY", details: { kind: "notification" } });
      expect(ran.outcomes[0]!.next).toBeUndefined();
      expect(ran.outcomes[0]!.reason).toMatch(/notification/);
      expect(ran.outcomes[0]!.reason).toMatch(/Wait for it to go, or ask the person to close it\./);
      expect(ran.outcomes[0]!.reason).toMatch(/Nothing was sent\./);
      expect(ran.outcomes[0]!.reason).not.toMatch(/screenshot/i);
    }
    expect(presses(screen)).toEqual([]);
    // Once it has gone, the same point in a new frame is the editor's, and the click is sent there.
    screen.close(banner);
    const third = await surface.screenshotFrame(join(state, "three.png"), {}, { guard: onlyEditor });
    const sent = await surface.input({ frame: third.id, events: [{ type: "click", at: { x: 640, y: 80 } }] }, { guard: onlyEditor });
    expect(sent.outcomes[0]).toMatchObject({ status: "succeeded" });
    expect(presses(screen).map((one) => one.window)).toEqual([editor]);
  });

  it("is said in the same words by the X11 helper, which finds the overlay where its table lists no window", () => {
    expect(X11_HELPER).toContain(OVER_THE_WINDOWS);
    // The helper's check: the root's child the server's hit test reaches, looked for among the root's listed children.
    expect(X11_HELPER).toMatch(/chain\[0\] not in children\(root\)\[0\]/);
  });
});
