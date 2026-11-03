/**
 * A notification on macOS, out of `*`'s reach (W5-571; the owner, 2026-11-03:
 * "B and C"). Every banner and alert is a window of Notification Center's
 * process, listed over the whole display at layer 21 while one shows, with no
 * shape: a capture reads where it paints (§11.4; W5-570). Notification Center
 * is in the sensitive set as an operating system shell, beside the Dock, so
 * the guard set `*` makes neither shows it nor lets a click into it, and a
 * grant that names it does both.
 *
 * And the plan says what is over each point now, by the platform's hit test
 * (`over`): a banner come since the screenshot, and the application under it
 * (W5-565's "over G1Oracle"), for the decision point's wait and its words.
 * The fake driver is given macOS's listing, as c54's plan-point-macos test
 * gives it.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { MACOS_SENSITIVE_NAMES } from "@svatah/yam-contract";
import type { DisplayGuardSet } from "@svatah/yam-surface";
import { createDisplaySurface } from "../src/index.js";
import { FakeDriver, FakeScreen } from "../src/drivers/fake.js";
import type { WindowInfo } from "../src/types.js";

const ORACLE = { pid: 10, start: "t10", executable: "/Applications/G1Oracle.app/Contents/MacOS/G1Oracle", name: "G1Oracle" };
const DOCK = { pid: 20, start: "t20", executable: "/System/Library/CoreServices/Dock.app/Contents/MacOS/Dock", name: "Dock" };
const NOTIFICATIONS = { pid: 30, start: "t30", executable: "/System/Library/CoreServices/NotificationCenter.app/Contents/MacOS/NotificationCenter", name: "NotificationCenter" };
const WHOLE = { x: 0, y: 0, width: 1280, height: 800 };
const BANNER = { x: 920, y: 10, width: 350, height: 80 };
const DOCK_SHAPE = { x: 300, y: 740, width: 680, height: 60 };
/** What `*` makes on macOS: every application, but the sensitive set, which Notification Center is in now. */
const everything: DisplayGuardSet = { view: { all: true }, pointer: { all: true }, keyboard: { all: true }, excluded: {}, sensitive: { names: [...MACOS_SENSITIVE_NAMES] } };
/** And `*` with a grant that names Notification Center, by the names the decision point puts it into. */
const named = ["notificationcenter", "com.apple.notificationcenterui", "notification center"];
const withNotifications: DisplayGuardSet = { ...everything, view: { all: true, names: named }, pointer: { all: true, names: named }, keyboard: { all: true, names: named } };

/** macOS's window server, as the helper reads it: a listing with no shapes, and a capture that reads each one's from its pixels. */
class MacLikeDriver extends FakeDriver {
  readonly shapesFromCapture = true;
  constructor(screen: FakeScreen) {
    super(screen, { noInputShapes: true });
  }
  override async windows(): Promise<WindowInfo[]> {
    return (await super.windows()).map(({ shape: _shape, ...row }) => row);
  }
}

const dirs: string[] = [];
afterEach(() => {
  for (const one of dirs.splice(0)) rmSync(one, { recursive: true, force: true });
});

async function oracleUnderTheDock(banner: "before" | "since" | "none" = "none", guard: DisplayGuardSet = everything) {
  const driver = new MacLikeDriver(new FakeScreen());
  driver.screen.focus = driver.screen.open({ owner: ORACLE, bounds: { x: 0, y: 0, width: 1280, height: 740 }, colour: [10, 200, 10], title: "G1Oracle" });
  driver.screen.open({ owner: DOCK, bounds: WHOLE, overrideRedirect: true, shape: [DOCK_SHAPE], colour: [60, 60, 60], title: "Dock" });
  const show = () => driver.screen.open({ owner: NOTIFICATIONS, bounds: WHOLE, overrideRedirect: true, shape: [BANNER], colour: [230, 230, 230], title: "Notification Center" });
  let window = banner === "before" ? show() : undefined;
  const surface = createDisplaySurface({ platform: "darwin", env: {}, driver: () => driver });
  const state = mkdtempSync(join(tmpdir(), "yam-display-notification-macos-"));
  dirs.push(state);
  await surface.openDisplay({ id: "primary", stateDir: state });
  const frame = await surface.screenshotFrame(join(state, "one.png"), {}, { guard });
  if (banner === "since") window = show();
  return { driver, surface, frame, banner: window };
}

/** A masked region, as a frame says it: [x, y, width, height] in the frame's pixels (here the display's, at scale 1). */
type Box = readonly number[];
const area = (box: Box | { width: number; height: number }): number => ("width" in box ? box.width * box.height : box[2]! * box[3]!);
const inside = (box: Box, x: number, y: number): boolean => x >= box[0]! && y >= box[1]! && x < box[0]! + box[2]! && y < box[1]! + box[3]!;

describe("a notification on macOS, out of *'s reach (W5-571, B)", () => {
  it("masks a banner, and only the banner, in a screenshot under *", async () => {
    const { frame } = await oracleUnderTheDock("before");
    const masked = frame.masked.map((one) => one.box as unknown as Box);
    // The banner is masked, not shown, and G1Oracle under the rest of Notification Center's window is.
    expect(masked.some((box) => inside(box, 1000, 40)), JSON.stringify(masked)).toBe(true);
    expect(masked.some((box) => inside(box, 100, 120))).toBe(false);
    // The banner and the strip below G1Oracle that the Dock is in, nothing more: not the whole display under the layer-21 window (L54-5).
    expect(masked).toContainEqual([BANNER.x, BANNER.y, BANNER.width, BANNER.height]);
    expect(masked.reduce((sum, box) => sum + area(box), 0)).toBeLessThanOrEqual(area(BANNER) + 1280 * 60);
  });

  it("sends nothing into a banner under *, at a point of the display or of a screenshot that showed it", async () => {
    const { driver, surface, frame, banner } = await oracleUnderTheDock("before");
    const onDisplay = await surface.input({ events: [{ type: "click", at: { space: "display", display: "primary", x: 1000, y: 40 } }] }, { guard: everything });
    expect(onDisplay.outcomes[0]?.status, JSON.stringify(onDisplay)).toBe("refused");
    const inFrame = await surface.input({ frame: frame.id, events: [{ type: "click", at: { x: 1000, y: 40 } }] }, { guard: everything });
    expect(inFrame.outcomes[0]?.status, JSON.stringify(inFrame)).toBe("refused");
    expect(driver.screen.log.filter((one) => one.window === banner && one.kind === "button-press")).toEqual([]);
    // G1Oracle beside it is reached as before.
    const away = await surface.input({ frame: frame.id, events: [{ type: "click", at: { x: 100, y: 120 } }] }, { guard: everything });
    expect(away.outcomes[0]?.status, JSON.stringify(away)).toBe("succeeded");
  });

  it("shows a banner and reaches it with a grant that names Notification Center", async () => {
    const { driver, surface, frame, banner } = await oracleUnderTheDock("before", withNotifications);
    expect(frame.masked.map((one) => one.box as unknown as Box).some((box) => inside(box, 1000, 40)), JSON.stringify(frame.masked)).toBe(false);
    const ran = await surface.input({ frame: frame.id, events: [{ type: "click", at: { x: 1000, y: 40 } }] }, { guard: withNotifications });
    expect(ran.outcomes[0]?.status, JSON.stringify(ran)).toBe("succeeded");
    expect(driver.screen.log.filter((one) => one.window === banner && one.kind === "button-press")).toHaveLength(1);
  });
});

describe("what is over a point now, in the plan (W5-571, C; W5-565)", () => {
  it("says a banner come since the screenshot is over a point, and the application under it there", async () => {
    const { surface, frame } = await oracleUnderTheDock("since");
    const plan = await surface.resolveInput({ frame: frame.id, events: [{ type: "move", at: { x: 100, y: 120 } }, { type: "click", at: { x: 1000, y: 40 } }] });
    expect(plan.refused, JSON.stringify(plan.refused)).toBeUndefined();
    const [away, under] = plan.events;
    expect(away?.over).toBeUndefined();
    expect(under?.over, JSON.stringify(plan)).toBeDefined();
    expect(plan.applications[under!.over!.application]?.executable).toBe(NOTIFICATIONS.executable);
    expect(plan.applications[under!.over!.beneath!]?.pid).toBe(ORACLE.pid);
    // What the frame showed there is still what the request names: the banner is the plan's word for the wait, not its target.
    expect(plan.applications[under!.pointer!]?.pid).toBe(ORACLE.pid);
  });

  it("says it of a banner the screenshot showed, at a later point of a batch, and of no point once it has gone", async () => {
    const { driver, surface, frame, banner } = await oracleUnderTheDock("before");
    const events = [{ type: "click" as const, at: { x: 100, y: 120 } }, { type: "click" as const, at: { x: 1000, y: 40 } }];
    const plan = await surface.resolveInput({ frame: frame.id, events });
    expect(plan.events[0]?.over).toBeUndefined();
    expect(plan.applications[plan.events[1]!.over!.application]?.pid).toBe(NOTIFICATIONS.pid);
    expect(plan.applications[plan.events[1]!.over!.beneath!]?.pid).toBe(ORACLE.pid);
    driver.screen.close(banner!);
    const after = await surface.resolveInput({ frame: frame.id, events });
    expect(after.events.map((one) => one.over)).toEqual([undefined, undefined]);
  });
});
