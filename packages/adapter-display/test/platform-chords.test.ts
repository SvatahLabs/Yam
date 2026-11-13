/**
 * A key is the system's only on the platform whose system acts on it (YB-29's
 * follow-up, 0.2.1).
 *
 * YB-29 posted every chord of `OS_RESERVED_CHORDS` where the system acts on
 * it, judged by no window — one list for every platform. On macOS that list
 * held Command-R (`super+r`), Command alone (`super`), Control-Option-T and
 * Option-F2, which macOS keeps nothing of: they are an application's keys.
 * Posted through the HID tap they landed in the application in front, and
 * with a terminal there they reached it without the terminal's ask (YB-25's
 * case again). The chords are now the platform's (`OS_RESERVED_CHORDS_BY_PLATFORM`),
 * by the session's own platform: the plan (what the decision point judges)
 * and the resolved batch (what the driver posts) say the same. Shown failing
 * on the code before: `cmd+r` and `ctrl+alt+t` on macOS needed `input.system`
 * and were marked `system`, as `cmd+space` was on Linux and `alt+F2` on
 * Windows.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { DisplayGuardSet } from "@svatah/yam-surface";
import { createDisplaySurface } from "../src/index.js";
import { FakeDriver, FakeScreen } from "../src/drivers/fake.js";
import { resolveBatch } from "../src/resolve.js";
import type { DriverBatch, DriverEvent } from "../src/driver.js";
import type { GuardSet } from "../src/scope.js";

const EVERYTHING: GuardSet = { view: { all: true }, pointer: { all: true }, keyboard: { all: true }, excluded: {}, system: true, clipboardRead: true, clipboardWrite: true };
const MONITORS = [{ id: "primary", bounds: { x: 0, y: 0, width: 1280, height: 800 }, scaleFactor: 1 }];

/** Each chord alone, as the resolver marks it on one platform: `true` when it is posted to the system. */
function marked(platform: "darwin" | "linux" | "win32", keys: string): boolean {
  const answer = resolveBatch([{ type: "key", keys }], { monitors: MONITORS, guard: EVERYTHING, platform } as never);
  if (!("batch" in answer)) throw new Error(JSON.stringify(answer));
  const event = answer.batch.events[0] as Extract<DriverEvent, { type: "key" }>;
  return event.system?.[0] === true;
}

describe("the chords each platform's system keeps for itself (YB-29, 0.2.1)", () => {
  it("on macOS, Command-Space only", () => {
    expect(marked("darwin", "cmd+space")).toBe(true);
    for (const keys of ["cmd+r", "cmd", "super", "ctrl+alt+t", "alt+F2"]) expect(marked("darwin", keys), keys).toBe(false);
  });

  it("on Linux, super, ctrl+alt+t and alt+F2, and not cmd+space", () => {
    for (const keys of ["super", "ctrl+alt+t", "alt+F2"]) expect(marked("linux", keys), keys).toBe(true);
    expect(marked("linux", "cmd+space")).toBe(false);
  });

  it("on Windows, super and super+r, and not alt+F2 or ctrl+alt+t", () => {
    for (const keys of ["super", "super+r"]) expect(marked("win32", keys), keys).toBe(true);
    for (const keys of ["alt+F2", "ctrl+alt+t", "cmd+space"]) expect(marked("win32", keys), keys).toBe(false);
  });

  it("refuses a chord without input.system only where it is the system's", () => {
    const guard: GuardSet = { ...EVERYTHING, system: false };
    const refused = (platform: "darwin" | "linux" | "win32", keys: string): boolean => "refused" in resolveBatch([{ type: "key", keys }], { monitors: MONITORS, guard, platform } as never);
    expect(refused("darwin", "cmd+space")).toBe(true);
    expect(refused("darwin", "cmd+r")).toBe(false);
    expect(refused("linux", "alt+F2")).toBe(true);
    expect(refused("win32", "alt+F2")).toBe(false);
  });
});

const ITERM = { pid: 300, start: "t300", executable: "/Applications/iTerm.app/Contents/MacOS/iTerm2", name: "iTerm2" };
const TEXTEDIT = { pid: 200, start: "t200", executable: "/System/Applications/TextEdit.app/Contents/MacOS/TextEdit", name: "TextEdit" };

const dirs: string[] = [];
afterEach(() => {
  for (const one of dirs.splice(0)) rmSync(one, { recursive: true, force: true });
});

/** A session on one platform's fake screen, with a terminal holding the keyboard, and every batch the driver was handed. */
async function session(platform: "darwin" | "linux" | "win32") {
  const screen = new FakeScreen();
  screen.open({ owner: TEXTEDIT, bounds: { x: 0, y: 0, width: 640, height: 800 }, colour: [10, 200, 10], title: "Notes" });
  const terminal = screen.open({ owner: ITERM, bounds: { x: 640, y: 0, width: 640, height: 800 }, colour: [200, 10, 10], title: "~" });
  screen.focus = terminal;
  const driver = new FakeDriver(screen);
  const sent: DriverBatch[] = [];
  const run = driver.run.bind(driver);
  driver.run = async (batch, signal) => (sent.push(batch), await run(batch, signal));
  const surface = createDisplaySurface({ platform, env: { DISPLAY: ":99" }, driver: () => driver });
  const state = mkdtempSync(join(tmpdir(), "yam-display-"));
  dirs.push(state);
  await surface.openDisplay({ id: "primary", stateDir: state });
  return { surface, sent, state };
}

describe("a session's plan and its send say the same, by the session's platform (YB-29, 0.2.1)", () => {
  it("on macOS, plans cmd+r and ctrl+alt+t into the terminal with the keyboard, and posts them there; cmd+space to the system", async () => {
    const { surface, sent } = await session("darwin");
    const plan = await surface.resolveInput({ events: [{ type: "key", keys: "cmd+r" }, { type: "key", keys: "ctrl+alt+t" }, { type: "key", keys: "cmd+space" }] });
    expect(plan.refused).toBeUndefined();
    const terminal = plan.applications.findIndex((one) => one.name === "iTerm2");
    expect(plan.events.map((one) => [one.keyboard, one.needs])).toEqual([
      [terminal, []],
      [terminal, []],
      [terminal, ["input.system"]],
    ]);
    // Sent with the keyboard and the system allowed, but the terminal not: an ordinary key is judged by the window it goes to.
    const guard: DisplayGuardSet = { view: { all: true }, pointer: { all: true }, keyboard: { names: ["TextEdit"] }, excluded: {}, system: true };
    const ran = await surface.input({ events: [{ type: "key", keys: "cmd+r" }] }, { guard });
    expect(ran.outcomes[0]).toMatchObject({ status: "refused" });
    const system = await surface.input({ events: [{ type: "key", keys: "cmd+space" }] }, { guard });
    expect(system.outcomes[0]).toMatchObject({ status: "succeeded" });
    // cmd+r went to the driver unmarked, which judged it by the terminal and sent nothing; cmd+space marked, for the system.
    expect(sent.flatMap((one) => one.events)).toEqual([
      { type: "key", chords: [["Super_L", "r"]], repeat: 1 },
      { type: "key", chords: [["Super_L", "space"]], repeat: 1, system: [true] },
    ]);
  });

  it("on Linux, plans super and alt+F2 as the system's, and cmd+space into the window", async () => {
    const { surface } = await session("linux");
    const plan = await surface.resolveInput({ events: [{ type: "key", keys: "super" }, { type: "key", keys: "alt+F2" }, { type: "key", keys: "cmd+space" }] });
    expect(plan.events.map((one) => one.needs)).toEqual([["input.system"], ["input.system"], []]);
  });

  it("on Windows, plans super+r as the system's, and alt+F2 into the window", async () => {
    const { surface } = await session("win32");
    const plan = await surface.resolveInput({ events: [{ type: "key", keys: "super+r" }, { type: "key", keys: "alt+F2" }] });
    expect(plan.events.map((one) => one.needs)).toEqual([["input.system"], []]);
  });
});
