/**
 * W5-1305 (vg/lin runL3 c-vgb-1.txt, GNOME on Xorg under mutter): an approved
 * computer_type answered failed, OUTCOME_UNKNOWN, "Yam's mark on the screen
 * could not be hidden from this screenshot in time, so it took none. Try
 * again.", retryable false. The screenshot was the one an input call returns
 * once the screen settles, taken after the keys were sent: its failure threw
 * out of the surface's input, and the batch that had run was answered as a
 * failure, with "Try again" — which would type the keys twice. A batch that
 * ran is answered with its outcomes; only its screenshot is left out.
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

describe("a batch that ran keeps its outcomes when the screenshot after it fails (W5-1305)", () => {
  it("answers the keys typed, with no frame, rather than throwing the capture's sentence", async () => {
    const screen = new FakeScreen();
    const editor = screen.open({ owner: EDITOR, bounds: { x: 0, y: 0, width: 1280, height: 800 }, colour: [10, 200, 10], title: "Notes — gedit" });
    screen.focus = editor;
    const driver = new FakeDriver(screen);
    const surface = createDisplaySurface({ platform: "linux", env: { DISPLAY: ":99" }, driver: () => driver });
    const state = mkdtempSync(join(tmpdir(), "yam-display-"));
    dirs.push(state);
    await surface.openDisplay({ id: "primary", stateDir: state });
    const first = await surface.screenshotFrame(join(state, "one.png"), {}, { guard: onlyEditor });
    const capture = driver.capture.bind(driver);
    let fail = false;
    driver.capture = async (monitor?: string) => {
      if (fail) throw new Error("Yam's mark on the screen could not be hidden from this screenshot in time, so it took none. Try again.");
      return await capture(monitor);
    };
    fail = true;
    const ran = await surface.input({ frame: first.id, events: [{ type: "type", text: "vgb1" }], screenshot: true }, { guard: onlyEditor, screenshotPath: join(state, "two.png") });
    expect(ran.outcomes).toMatchObject([{ status: "succeeded" }]);
    expect(ran.frame).toBeUndefined();
    expect(screen.log.filter((one) => one.kind === "key-press").length).toBeGreaterThan(0);
  });
});
