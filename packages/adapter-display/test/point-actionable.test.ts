/**
 * What a point answers on a label inside a button (W4-71; CC-12, CA-D06),
 * through the fake driver.
 *
 * AT-SPI's deepest accessible at a point on Chromium's button is the text
 * inside it ("static"), not the button; CC-12 accepts "that button's role and
 * name". The owner's decision of 2026-10-25 (Q15, option b): a point answers
 * both — the element there, and the nearest element at or above it that can
 * be acted on. A label with no actionable ancestor answers the label alone;
 * an element that is itself actionable is its own. On X11 through AT-SPI and
 * on macOS through AX: their halves are in `test/x11/clipboard-window.test.ts`
 * ("reading AT-SPI's answers") and `macos-clipboard-window.test.ts`.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { DisplayGuardSet } from "@svatah/yam-surface";
import { createDisplaySurface } from "../src/index.js";
import { FakeDriver, FakeScreen } from "../src/drivers/fake.js";

const BROWSER = { pid: 10, start: "t10", executable: "/usr/lib/chromium/chromium", name: "chromium" };
const view: DisplayGuardSet = { view: { names: ["chromium"] }, pointer: { names: ["chromium"] }, keyboard: { names: ["chromium"] }, excluded: {} };

const dirs: string[] = [];
const resultOf = (answer: Awaited<ReturnType<ReturnType<typeof createDisplaySurface>["point"]>>) => ("result" in answer ? answer.result : answer);
afterEach(() => {
  for (const one of dirs.splice(0)) rmSync(one, { recursive: true, force: true });
});

async function session() {
  const screen = new FakeScreen();
  const window = screen.open({
    owner: BROWSER,
    bounds: { x: 0, y: 0, width: 800, height: 600 },
    title: "Report — Chromium",
    elements: [
      // The page, its button, the button's label; a heading with no action; a link that is its own label.
      { box: { x: 0, y: 0, width: 800, height: 600 }, role: "document web" },
      { box: { x: 100, y: 100, width: 200, height: 40 }, role: "push button", name: "Send report", actionable: true },
      { box: { x: 140, y: 110, width: 120, height: 20 }, role: "static", name: "Send report" },
      { box: { x: 100, y: 300, width: 300, height: 30 }, role: "heading", name: "Monthly figures" },
      { box: { x: 100, y: 400, width: 100, height: 20 }, role: "link", name: "Details", actionable: true },
    ],
  });
  const driver = new FakeDriver(screen);
  const surface = createDisplaySurface({ platform: "linux", env: { DISPLAY: ":99" }, driver: () => driver });
  const state = mkdtempSync(join(tmpdir(), "yam-display-"));
  dirs.push(state);
  await surface.openDisplay({ id: "primary", stateDir: state });
  await surface.screenshotFrame(join(state, "one.png"), {}, { guard: view });
  return { surface, window };
}

describe("a point answers the element there and its nearest actionable ancestor (W4-71)", () => {
  it("on a button's label: the label, and the button", async () => {
    const { surface, window } = await session();
    expect(await surface.point({ at: { x: 150, y: 115 } }, { guard: view })).toEqual({
      result: {
        shared: true,
        application: "chromium",
        window: { id: window, title: "Report — Chromium" },
        element: { role: "static", name: "Send report" },
        actionable: { role: "push button", name: "Send report" },
      },
    });
  });

  it("on the button's own part: the button, which is itself what a click acts on", async () => {
    const { surface } = await session();
    const got = await surface.point({ at: { x: 105, y: 135 } }, { guard: view });
    expect(resultOf(got)).toMatchObject({ element: { role: "push button", name: "Send report" }, actionable: { role: "push button", name: "Send report" } });
  });

  it("on a link that is its own label: the link, as both", async () => {
    const { surface } = await session();
    const got = await surface.point({ at: { x: 110, y: 405 } }, { guard: view });
    expect(resultOf(got)).toMatchObject({ element: { role: "link", name: "Details" }, actionable: { role: "link", name: "Details" } });
  });

  it("on a label with no actionable ancestor: the label alone", async () => {
    const { surface } = await session();
    const got = await surface.point({ at: { x: 110, y: 310 } }, { guard: view });
    expect(resultOf(got)).toMatchObject({ element: { role: "heading", name: "Monthly figures" } });
    expect(resultOf(got)).not.toHaveProperty("actionable");
  });
});
