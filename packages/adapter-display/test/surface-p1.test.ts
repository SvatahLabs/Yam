/**
 * The clipboard, windows and what is at a point on the display surface
 * (CA-D06; computer-control design §14.1, §15), over the fake driver.
 *
 * Each change is read back from what the driver reports, never from what
 * the request said: a window that ignores a resize, or asks before it
 * closes, is refused in words; a clipboard another program took at the same
 * moment fails its check. The guard set decides whose windows change and
 * what a point names: never a window out of scope, Yam's own, or a sensitive
 * one a wildcard reached.
 *
 * Shown failing (see the CA-D06 report): with `manageWindow`'s read-back
 * answering `took` as true, "refuses a resize the window ignores" succeeds;
 * with the guard check taken out of the surface and the fake driver,
 * "changes no window out of scope" moves the terminal.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { DisplayGuardSet } from "@svatah/yam-surface";
import { createDisplaySurface } from "../src/index.js";
import { FakeDriver, FakeScreen } from "../src/drivers/fake.js";
import type { ClipboardOp, ClipboardState, WindowChange, WindowChanged, WindowStatus } from "../src/driver.js";
import type { GuardSet } from "../src/scope.js";

const EDITOR = { pid: 10, start: "t10", executable: "/usr/bin/gedit", name: "gedit" };
const TERMINAL = { pid: 20, start: "t20", executable: "/usr/bin/xterm", name: "xterm" };
const YAM = { pid: 30, start: "t30", executable: "/opt/Yam/yam", name: "yam" };

const dirs: string[] = [];
afterEach(() => {
  for (const one of dirs.splice(0)) rmSync(one, { recursive: true, force: true });
});

async function session(make: (screen: FakeScreen) => FakeDriver = (screen) => new FakeDriver(screen)) {
  const screen = new FakeScreen();
  const editor = screen.open({
    owner: EDITOR,
    bounds: { x: 0, y: 0, width: 640, height: 800 },
    title: "Notes — gedit",
    elements: [{ box: { x: 10, y: 10, width: 100, height: 30 }, role: "push button", name: "Save" }],
  });
  const terminal = screen.open({ owner: TERMINAL, bounds: { x: 640, y: 0, width: 640, height: 400 }, title: "secret-host: ~" });
  const yam = screen.open({ owner: YAM, bounds: { x: 640, y: 400, width: 640, height: 400 }, title: "Yam" });
  screen.focus = terminal;
  const driver = make(screen);
  const surface = createDisplaySurface({ platform: "linux", env: { DISPLAY: ":99" }, driver: () => driver });
  const state = mkdtempSync(join(tmpdir(), "yam-display-p1-"));
  dirs.push(state);
  await surface.openDisplay({ id: "primary", stateDir: state });
  return { screen, editor, terminal, yam, driver, surface, state };
}

const base: DisplayGuardSet = { view: { names: ["gedit"] }, pointer: {}, keyboard: {}, excluded: { names: ["yam"] }, sensitive: { names: ["xterm"] } };
const editorWindows: DisplayGuardSet = { ...base, windows: { names: ["gedit"] } };

describe("the clipboard (CA-D06)", () => {
  it("writes only with clipboard.write, and reads the text back", async () => {
    const { screen, surface } = await session();
    const refused = await surface.clipboard({ action: "write", text: "hello" }, { guard: { ...base, clipboardRead: true } });
    expect(refused).toMatchObject({ refused: { code: "PERMISSION_REQUIRED" } });
    expect(screen.clipboard.text).toBeUndefined();
    const wrote = await surface.clipboard({ action: "write", text: "héllo ✓" }, { guard: { ...base, clipboardWrite: true } });
    expect(wrote).toEqual({ result: { action: "write", length: 7, verified: true, kept: "Until something else is copied." } });
    expect(screen.clipboard.text).toBe("héllo ✓");
  });

  it("reads only with clipboard.read: a write grant does not let it read", async () => {
    const { screen, surface } = await session();
    screen.clipboard = { text: "what the person copied" };
    const refused = await surface.clipboard({ action: "read" }, { guard: { ...base, clipboardWrite: true } });
    expect(refused).toMatchObject({ refused: { code: "PERMISSION_REQUIRED" } });
    expect(JSON.stringify(refused)).not.toContain("what the person copied");
    expect(await surface.clipboard({ action: "read" }, { guard: { ...base, clipboardRead: true } })).toEqual({ result: { action: "read", text: "what the person copied", length: 22, verified: true } });
    screen.clipboard = {};
    expect(await surface.clipboard({ action: "read" }, { guard: { ...base, clipboardRead: true } })).toEqual({ result: { action: "read", empty: true, length: 0, verified: true } });
  });

  it("does not read out what a password manager concealed, or what Yam itself put there", async () => {
    const { screen, surface } = await session();
    for (const held of [{ text: "hunter2", concealed: true }, { text: "hunter2", owner: YAM }]) {
      screen.clipboard = held;
      const answer = await surface.clipboard({ action: "read" }, { guard: { ...base, clipboardRead: true } });
      expect(answer).toMatchObject({ refused: { code: "PERMISSION_REQUIRED" } });
      expect(JSON.stringify(answer)).not.toContain("hunter2");
    }
  });

  it("fails a write another program overwrote before it was read back", async () => {
    class Raced extends FakeDriver {
      override async clipboard(op: ClipboardOp): Promise<ClipboardState> {
        const answer = await super.clipboard(op);
        if (op.action === "write") this.screen.clipboard = { text: "someone else's" };
        return answer;
      }
    }
    const { surface } = await session((screen) => new Raced(screen));
    const answer = await surface.clipboard({ action: "write", text: "mine" }, { guard: { ...base, clipboardWrite: true } });
    expect(answer).toMatchObject({ refused: { status: "failed", code: "NOT_TAKEN" } });
  });

  /*
   * W4-75: the read-back after a write asked whoever held the clipboard for
   * its text — on X11 a SelectionRequest to a program that took CLIPBOARD back
   * mid-write — for an agent allowed only to write. It reads back Yam's own
   * selection only, and a clipboard another program holds is NOT_TAKEN
   * without asking that program anything.
   */
  it("reads back only what Yam holds after a write: a program that took the clipboard back is not asked for its text (W4-75)", async () => {
    class Retaken extends FakeDriver {
      override async clipboard(op: ClipboardOp): Promise<ClipboardState> {
        const answer = await super.clipboard(op);
        // Another program takes the clipboard back the moment it loses it, with text of its own.
        if (op.action === "write") this.screen.clipboard = { text: "the other program's own", owner: TERMINAL };
        return answer;
      }
    }
    const { screen, surface } = await session((made) => new Retaken(made));
    const answer = await surface.clipboard({ action: "write", text: "mine" }, { guard: { ...base, clipboardWrite: true } });
    expect(screen.clipboardAsked, "times the program holding the clipboard was asked for its text").toBe(0);
    expect(answer).toMatchObject({ refused: { status: "failed", code: "NOT_TAKEN" } });
    expect(JSON.stringify(answer)).not.toContain("the other program's own");
  });
});

describe("a window (CA-D06)", () => {
  it("moves, resizes and focuses a window in scope, each read back from the window system", async () => {
    const { screen, editor, surface } = await session();
    expect(await surface.manageWindow({ action: "move", window: editor, to: { x: 30, y: 40 } }, { guard: editorWindows })).toEqual({
      result: { action: "move", window: editor, application: "gedit", bounds: { x: 30, y: 40, width: 640, height: 800 }, state: "normal", verified: true },
    });
    expect(await surface.manageWindow({ action: "resize", window: editor, size: { width: 500, height: 300 } }, { guard: editorWindows })).toMatchObject({ result: { bounds: { x: 30, y: 40, width: 500, height: 300 } } });
    expect(await surface.manageWindow({ action: "focus", window: editor }, { guard: editorWindows })).toMatchObject({ result: { state: "normal" } });
    expect(screen.focus).toBe(editor);
  });

  it("names a window by a point of the latest screenshot, and refuses a point before any", async () => {
    const { editor, surface, state } = await session();
    expect(await surface.manageWindow({ action: "minimize", at: { x: 100, y: 100 } }, { guard: editorWindows })).toMatchObject({ refused: { code: "STALE_REFERENCE", next: { kind: "screenshot" } } });
    await surface.screenshotFrame(join(state, "one.png"), {}, { guard: editorWindows });
    expect(await surface.manageWindow({ action: "minimize", at: { x: 100, y: 100 } }, { guard: editorWindows })).toEqual({ result: { action: "minimize", window: editor, application: "gedit", state: "minimized", verified: true } });
    expect(await surface.manageWindow({ action: "restore", window: editor }, { guard: editorWindows })).toMatchObject({ result: { state: "normal" } });
  });

  it("answers a restore with the box the window settles at, not the first reading that shows it restored (W4-73)", async () => {
    // As openbox brings a window back from its icon: the state reads normal at once, the box only once the frame has moved.
    const path = [
      { x: 358, y: 1300 },
      { x: 254, y: 710 },
    ];
    class Animated extends FakeDriver {
      private sliding: Array<{ x: number; y: number }> = [];
      override async changeWindow(id: string, change: WindowChange, guard: GuardSet): Promise<WindowChanged> {
        const sent = await super.changeWindow(id, change, guard);
        if (change.action === "restore" || change.action === "maximize") this.sliding = [...path];
        return sent;
      }
      override async windowStatus(id: string): Promise<WindowStatus> {
        const status = await super.windowStatus(id);
        const at = this.sliding.shift();
        return at === undefined || status.window === undefined ? status : { ...status, window: { ...status.window, bounds: { ...status.window.bounds, ...at } } };
      }
    }
    const { editor, surface } = await session((screen) => new Animated(screen));
    expect(await surface.manageWindow({ action: "minimize", window: editor }, { guard: editorWindows })).toMatchObject({ result: { state: "minimized" } });
    expect(await surface.manageWindow({ action: "restore", window: editor }, { guard: editorWindows })).toEqual({
      result: { action: "restore", window: editor, application: "gedit", bounds: { x: 0, y: 0, width: 640, height: 800 }, state: "normal", verified: true },
    });
    expect(await surface.manageWindow({ action: "maximize", window: editor }, { guard: editorWindows })).toMatchObject({ result: { bounds: { x: 0, y: 0 }, state: "maximized" } });
  });

  /*
   * W5-170: macOS takes a window out of full screen through a slide between
   * Spaces. It reads restored at once, then off every screen — read as gone —
   * for half a second or so, then on screen at its own box. p2b's guest
   * answered "it is gone" in 3 of 6 restores, whenever the read-back settled
   * inside that gap (answers at 738 to 828 ms; the window was back at 940 to
   * 1,160 ms, same id). A reading that no longer shows the change taken is not
   * a quiet one.
   */
  it("waits out a moment the window reads gone while it slides back, and answers where it lands (W5-170)", async () => {
    class Sliding extends FakeDriver {
      private sentAt: number | undefined;
      override async changeWindow(id: string, change: WindowChange, guard: GuardSet): Promise<WindowChanged> {
        const sent = await super.changeWindow(id, change, guard);
        if (change.action === "restore") this.sentAt = Date.now();
        return sent;
      }
      override async windowStatus(id: string): Promise<WindowStatus> {
        const status = await super.windowStatus(id);
        const since = this.sentAt === undefined ? Infinity : Date.now() - this.sentAt;
        return since >= 100 && since < 600 ? { state: "closed", focused: false } : status;
      }
    }
    const { editor, surface } = await session((screen) => new Sliding(screen));
    expect(await surface.manageWindow({ action: "minimize", window: editor }, { guard: editorWindows })).toMatchObject({ result: { state: "minimized" } });
    expect(await surface.manageWindow({ action: "restore", window: editor }, { guard: editorWindows })).toEqual({
      result: { action: "restore", window: editor, application: "gedit", bounds: { x: 0, y: 0, width: 640, height: 800 }, state: "normal", verified: true },
    });
  });

  it("changes no window out of scope, Yam's own, or a sensitive one a wildcard reached", async () => {
    const { screen, terminal, yam, surface } = await session();
    const before = JSON.stringify(screen.table());
    expect(await surface.manageWindow({ action: "move", window: terminal, to: { x: 0, y: 0 } }, { guard: editorWindows })).toMatchObject({ refused: { code: "OUT_OF_SCOPE" } });
    expect(await surface.manageWindow({ action: "move", window: terminal, to: { x: 0, y: 0 } }, { guard: { ...base, windows: { all: true } } })).toMatchObject({ refused: { code: "OUT_OF_SCOPE" } });
    expect(await surface.manageWindow({ action: "close", window: yam }, { guard: { ...base, windows: { all: true, names: ["yam"] } } })).toMatchObject({ refused: { code: "EXCLUDED" } });
    expect(await surface.manageWindow({ action: "close", window: terminal }, { guard: base })).toMatchObject({ refused: { code: "OUT_OF_SCOPE" } });
    expect(JSON.stringify(screen.table())).toBe(before);
  });

  it("fails a resize the window ignores, and a close the window does not do, with what it read back (W4-76)", async () => {
    const screen = new FakeScreen();
    const dialog = screen.open({ owner: EDITOR, bounds: { x: 0, y: 0, width: 300, height: 200 }, title: "Save changes?", ignores: ["resize", "close"] });
    const surface = createDisplaySurface({ platform: "linux", env: { DISPLAY: ":99" }, driver: () => new FakeDriver(screen) });
    await surface.openDisplay({ id: "primary", stateDir: "/nowhere" });
    const resized = await surface.manageWindow({ action: "resize", window: dialog, size: { width: 800, height: 600 } }, { guard: editorWindows });
    // W4-76 (the owner's Q16 (a)): a change sent and read back as not taken failed its check, as the clipboard's does.
    expect(resized).toMatchObject({ refused: { status: "failed", code: "NOT_TAKEN", details: { state: "normal", bounds: { width: 300, height: 200 } } } });
    expect("refused" in resized && resized.refused.message).toMatch(/did not change size: it reads back at 0,0, 300×200/);
    const closed = await surface.manageWindow({ action: "close", window: dialog }, { guard: editorWindows });
    expect("refused" in closed && closed.refused.message).toMatch(/did not close.*asking something first/);
    expect(closed).toMatchObject({ refused: { status: "failed", code: "NOT_TAKEN" } });
    expect(screen.find(dialog)).toBeDefined();
  }, 10_000);

  /*
   * W4-76 (the owner's Q16 (a), 2026-10-25): a change the platform would not
   * make (macOS: a window that does not let itself be moved, or has no close
   * button) did not take, as one the window ignored; it failed its check.
   * A change nothing on this screen can make (no window manager) is refused,
   * as before: nothing was tried.
   */
  it("fails a change the platform would not make, and refuses one no window manager can make (W4-76)", async () => {
    const screen = new FakeScreen();
    const dialog = screen.open({ owner: EDITOR, bounds: { x: 0, y: 0, width: 300, height: 200 }, title: "Save changes?" });
    class Unmovable extends FakeDriver {
      override async changeWindow(): Promise<WindowChanged> {
        return { sent: false, code: "NOT_TAKEN", reason: "That window does not let itself be moved. Nothing was changed." };
      }
    }
    const surface = createDisplaySurface({ platform: "linux", env: { DISPLAY: ":99" }, driver: () => new Unmovable(screen) });
    await surface.openDisplay({ id: "primary", stateDir: "/nowhere" });
    expect(await surface.manageWindow({ action: "move", window: dialog, to: { x: 10, y: 10 } }, { guard: editorWindows })).toEqual({
      refused: { status: "failed", code: "NOT_TAKEN", message: "That window does not let itself be moved. Nothing was changed." },
    });
    const bare = new FakeScreen();
    bare.windowManager = false;
    const lone = bare.open({ owner: EDITOR, bounds: { x: 0, y: 0, width: 300, height: 200 }, title: "Untitled" });
    const plain = createDisplaySurface({ platform: "linux", env: { DISPLAY: ":99" }, driver: () => new FakeDriver(bare) });
    await plain.openDisplay({ id: "primary", stateDir: "/nowhere" });
    const maximized = await plain.manageWindow({ action: "maximize", window: lone }, { guard: editorWindows });
    expect(maximized).toMatchObject({ refused: { code: "NO_WINDOW_MANAGER" } });
    expect("refused" in maximized && maximized.refused.status).toBeUndefined();
  });

  it("says minimising needs a window manager where none runs, and changes nothing", async () => {
    const { screen, editor, surface } = await session();
    screen.windowManager = false;
    for (const action of ["minimize", "maximize", "restore"] as const) {
      expect(await surface.manageWindow({ action, window: editor }, { guard: editorWindows })).toMatchObject({ refused: { code: "NO_WINDOW_MANAGER" } });
    }
    expect(screen.states.size).toBe(0);
    // What X does without one is still done: a move.
    expect(await surface.manageWindow({ action: "move", window: editor, to: { x: 5, y: 5 } }, { guard: editorWindows })).toMatchObject({ result: { verified: true } });
  });

  it("closes a window and reads it back gone; a window that is gone is a stale id", async () => {
    const { editor, surface } = await session();
    expect(await surface.manageWindow({ action: "close", window: editor }, { guard: editorWindows })).toEqual({ result: { action: "close", window: editor, application: "gedit", state: "closed", verified: true } });
    expect(await surface.manageWindow({ action: "focus", window: editor }, { guard: editorWindows })).toMatchObject({ refused: { code: "STALE_REFERENCE" } });
  });

  it("gives the window's id in the display snapshot, for a window the grants show and no other", async () => {
    const { editor, terminal, surface } = await session();
    const snapshot = await surface.displaySnapshot(base);
    expect(snapshot.text).toContain(`id=${editor}`);
    expect(snapshot.text).not.toContain(`id=${terminal}`);
  });
});

describe("what is at a point (CA-D06)", () => {
  it("names the application, the window and the element where the view shows that window", async () => {
    const { editor, surface, state } = await session();
    await surface.screenshotFrame(join(state, "one.png"), {}, { guard: base });
    expect(await surface.point({ at: { x: 20, y: 20 } }, { guard: base })).toEqual({
      result: { shared: true, application: "gedit", window: { id: editor, title: "Notes — gedit" }, element: { role: "push button", name: "Save" } },
    });
    expect(await surface.point({ at: { x: 300, y: 300 } }, { guard: base })).toEqual({
      result: { shared: true, application: "gedit", window: { id: editor, title: "Notes — gedit" }, noElement: "That window names no element at that point." },
    });
  });

  it("names nothing of a window the view does not show", async () => {
    const { surface, state } = await session();
    await surface.screenshotFrame(join(state, "one.png"), {}, { guard: base });
    for (const at of [{ x: 700, y: 100 }, { x: 700, y: 500 }]) expect(await surface.point({ at }, { guard: base })).toEqual({ result: { shared: false } });
    // Not even with `*`: a terminal is in the sensitive set, and Yam is excluded.
    for (const at of [{ x: 700, y: 100 }, { x: 700, y: 500 }]) expect(await surface.point({ at }, { guard: { ...base, view: { all: true } } })).toEqual({ result: { shared: false } });
  });

  it("refuses a point before any screenshot, or outside it", async () => {
    const { surface, state } = await session();
    expect(await surface.point({ at: { x: 1, y: 1 } }, { guard: base })).toMatchObject({ refused: { code: "STALE_REFERENCE", next: { kind: "screenshot" } } });
    await surface.screenshotFrame(join(state, "one.png"), {}, { guard: base });
    expect(await surface.point({ at: { x: 5000, y: 1 } }, { guard: base })).toMatchObject({ refused: { code: "INVALID_ARGUMENT" } });
  });
});
