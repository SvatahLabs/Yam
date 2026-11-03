/**
 * Resolved first, then run (design §12.1, §12.2; CC-04, CC-05, CC-08): what
 * is refused before anything is sent, and what reaches the driver. Run through
 * the fake driver, whose screen is the oracle: a refused batch leaves nothing
 * in its log at all.
 */
import { describe, expect, it } from "vitest";
import { CLIPBOARD_CHORDS, OS_RESERVED_CHORDS } from "@svatah/yam-contract";
import type { InputEvent } from "@svatah/yam-schema";
import { FakeDriver, FakeScreen } from "../src/drivers/fake.js";
import { KEY_ALIASES, KEYSYM_NAMES, chordNeeds, keysymOf, parseChord, parseKeys, suggestionsFor, UnknownKey } from "../src/keys.js";
import { EventRate, resolveBatch, runInput, type ResolveContext } from "../src/resolve.js";
import { displayConfiguration, makeFrame, planFrame, type FrameRecord } from "../src/frames.js";
import type { GuardSet } from "../src/scope.js";

const EDITOR = { pid: 10, start: "t10", executable: "/usr/bin/editor" };
const MAIL = { pid: 20, start: "t20", executable: "/usr/bin/mail" };

function setup(guard: Partial<GuardSet> = {}) {
  const screen = new FakeScreen();
  const editor = screen.open({ owner: EDITOR, bounds: { x: 0, y: 0, width: 640, height: 800 } });
  const mail = screen.open({ owner: MAIL, bounds: { x: 640, y: 0, width: 640, height: 800 } });
  screen.focus = editor;
  const driver = new FakeDriver(screen);
  const region = screen.monitor.bounds;
  const plan = planFrame(region, { maxLongEdge: 640, maxPixels: 1_000_000 });
  const record: FrameRecord = { frame: makeFrame({ display: "primary", region, plan, masked: [] }), configuration: displayConfiguration([screen.monitor]), windows: screen.table(), takenAtMs: Date.now() };
  const ctx: ResolveContext = { monitors: [screen.monitor], frame: record, guard: { view: { pids: [10] }, pointer: { pids: [10] }, keyboard: { pids: [10] }, excluded: {}, ...guard } };
  return { screen, driver, record, ctx, editor, mail };
}

describe("key names (design §12.2; CC-04)", () => {
  it("maps every alias in the published table to its key", () => {
    for (const [alias, keysym] of Object.entries(KEY_ALIASES)) {
      expect(keysymOf(alias), alias).toBe(keysym);
      expect(keysymOf(alias.toUpperCase()), alias.toUpperCase()).toBe(keysym);
      expect(KEYSYM_NAMES.includes(keysym) || keysym.length === 1, keysym).toBe(true);
    }
    expect(parseChord("cmd+c")).toEqual(["Super_L", "c"]);
    expect(parseChord("ArrowUp")).toEqual(["Up"]);
    expect(parseChord("ctrl++")).toEqual(["Control_L", "+"]);
    expect(parseKeys("ctrl+a Delete")).toEqual([["Control_L", "a"], ["Delete"]]);
  });

  it("refuses an unknown name with the closest known names", () => {
    expect(() => keysymOf("Retrun")).toThrow(UnknownKey);
    expect(suggestionsFor("Retrun")).toContain("Return");
    expect(suggestionsFor("PageDwn")).toContain("pagedown");
    expect(suggestionsFor("Escpe")).toContain("Escape");
  });

  /*
   * W3A-41. CC-04: "An unknown name is refused before anything is sent, with
   * suggestions." A name far from every known one ("notakey") had none, and
   * no help at all. Now it is told names Yam knows — each of which it does.
   */
  it("helps with every unknown name: the nearest names, or, where none is near, names Yam knows (W3A-41)", () => {
    expect(() => keysymOf("Retrun")).toThrow(/Did you mean "Return"/);
    const named = ["Return", "Tab", "Escape", "BackSpace", "Delete", "Page_Up", "Left", "F1", "Enter", "Esc", "ArrowUp", "PageDown", "ctrl", "alt", "shift", "cmd"];
    for (const one of named) expect(() => keysymOf(one), one).not.toThrow();
    for (const far of ["notakey", "frobnicate", "zzzzzzzzzz", "ctrl+"]) {
      if (far !== "ctrl+") expect(suggestionsFor(far), far).toEqual([]);
      const thrown = (() => {
        try {
          parseKeys(far);
          return undefined;
        } catch (error) {
          return error;
        }
      })();
      expect(thrown, far).toBeInstanceOf(UnknownKey);
      const message = (thrown as Error).message;
      for (const one of named) expect(message, `${far}: ${message}`).toContain(one);
      expect(message).toMatch(/Nothing was sent\.$/);
    }
  });

  it("says which chords need a permission beyond the keyboard", () => {
    for (const chord of OS_RESERVED_CHORDS) expect(chordNeeds(parseChord(chord)), chord).toContain("input.system");
    for (const chord of CLIPBOARD_CHORDS.read) expect(chordNeeds(parseChord(chord)), chord).toContain("clipboard.read");
    for (const chord of CLIPBOARD_CHORDS.write) expect(chordNeeds(parseChord(chord)), chord).toContain("clipboard.write");
    expect(chordNeeds(parseChord("ctrl+a"))).toEqual([]);
    expect(chordNeeds(parseChord("shift+ctrl+V"))).toContain("clipboard.read");
  });
});

describe("refused before anything is sent (design §12.1)", () => {
  const refuse = async (events: InputEvent[], guard: Partial<GuardSet> = {}, frameless = false) => {
    const { screen, driver, ctx } = setup(guard);
    const { frame: _frame, ...noFrame } = ctx;
    const result = await runInput(driver, events, frameless ? noFrame : ctx);
    return { result, log: screen.log };
  };

  it("refuses an unknown key, with suggestions, and sends nothing — not even the events before it", async () => {
    const { result, log } = await refuse([{ type: "type", text: "ok" }, { type: "key", keys: "ctrl+Retrun" }]);
    expect(result.outcomes.map((one) => one.status)).toEqual(["not-run", "refused"]);
    expect(result.outcomes[1]!.reason).toMatch(/Did you mean "Return"/);
    expect(result.outcomes[1]!.details).toMatchObject({ key: "Retrun", suggestions: expect.arrayContaining(["Return"]) as unknown });
    expect(log).toEqual([]);
    // A name near nothing: no suggestion, and the names Yam knows instead (W3A-41).
    const far = await refuse([{ type: "key", keys: "notakey" }]);
    expect(far.result.outcomes[0]).toMatchObject({ status: "refused", code: "INVALID_ARGUMENT", details: { key: "notakey", suggestions: [] } });
    expect(far.result.outcomes[0]!.reason).toMatch(/names such as Return/);
    expect(far.log).toEqual([]);
  });

  it("refuses a middle click without clipboard.read, and a paste chord, and a reserved chord without input.system", async () => {
    for (const [events, needs] of [
      [[{ type: "click", at: { x: 10, y: 10 }, button: "middle" }], "read the clipboard"],
      [[{ type: "key", keys: "ctrl+v" }], "read the clipboard"],
      [[{ type: "key", keys: "ctrl+c" }], "change the clipboard"],
      [[{ type: "key", keys: "super+r" }], "uses for itself"],
      [[{ type: "hold", keys: "alt+F2", durationMs: 10 }], "uses for itself"],
    ] as Array<[InputEvent[], string]>) {
      const { result, log } = await refuse(events);
      expect(result.outcomes[0]!.status, JSON.stringify(events)).toBe("refused");
      expect(result.outcomes[0]!.code).toBe("PERMISSION_REQUIRED");
      expect(result.outcomes[0]!.reason).toContain(needs);
      expect(log).toEqual([]);
    }
    const allowed = await refuse([{ type: "key", keys: "ctrl+v" }], { clipboardRead: true });
    expect(allowed.result.outcomes[0]!.status).toBe("succeeded");
  });

  it("refuses a reserved or clipboard chord built from keyDown, whichever event presses its last key", async () => {
    // Each chord below is refused when it is one `key` or `hold` event; spelt as keys held down, it reached the
    // application without the permission (found by the wave 3a verification's X client and the oracle page).
    for (const [events, needs] of [
      [[{ type: "keyDown", key: "ctrl" }, { type: "keyDown", key: "alt" }, { type: "key", keys: "t" }, { type: "keyUp", key: "alt" }, { type: "keyUp", key: "ctrl" }], "uses for itself"],
      [[{ type: "keyDown", key: "super" }, { type: "keyUp", key: "super" }], "uses for itself"],
      [[{ type: "keyDown", key: "alt" }, { type: "hold", keys: "F2", durationMs: 10 }, { type: "keyUp", key: "alt" }], "uses for itself"],
      [[{ type: "keyDown", key: "ctrl" }, { type: "key", keys: "v" }, { type: "keyUp", key: "ctrl" }], "read the clipboard"],
      [[{ type: "keyDown", key: "ctrl" }, { type: "type", text: "v" }, { type: "keyUp", key: "ctrl" }], "read the clipboard"],
      [[{ type: "keyDown", key: "shift" }, { type: "key", keys: "Insert" }], "read the clipboard"],
      [[{ type: "keyDown", key: "ctrl" }, { type: "keyDown", key: "c" }], "change the clipboard"],
    ] as Array<[InputEvent[], string]>) {
      const { result, log } = await refuse(events);
      const refused = result.outcomes.find((one) => one.status === "refused");
      expect(refused, JSON.stringify(events)).toMatchObject({ code: "PERMISSION_REQUIRED" });
      expect(refused!.reason).toContain(needs);
      expect(result.outcomes.every((one) => one.status === "refused" || one.status === "not-run")).toBe(true);
      expect(log).toEqual([]);
    }
    // A modifier let go of before the key no longer counts; with the permission, the chord goes.
    const released = await refuse([{ type: "keyDown", key: "ctrl" }, { type: "keyUp", key: "ctrl" }, { type: "key", keys: "v" }]);
    expect(released.result.outcomes.map((one) => one.status)).toEqual(["succeeded", "succeeded", "succeeded"]);
    const allowed = await refuse([{ type: "keyDown", key: "ctrl" }, { type: "key", keys: "v" }, { type: "keyUp", key: "ctrl" }], { clipboardRead: true });
    expect(allowed.result.outcomes.map((one) => one.status)).toEqual(["succeeded", "succeeded", "succeeded"]);
  });

  it("refuses a point given before any screenshot, with next: screenshot", async () => {
    const { result, log } = await refuse([{ type: "click", at: { x: 10, y: 10 } }], {}, true);
    // The outcome itself offers the screenshot (W3A-39), as the refusal does.
    expect(result.outcomes[0]).toMatchObject({ status: "refused", code: "STALE_REFERENCE", next: { kind: "screenshot" }, details: { kind: "frame" } });
    expect(log).toEqual([]);
    const { ctx } = setup();
    const { frame: _frame, ...noFrame } = ctx;
    const resolved = resolveBatch([{ type: "click", at: { x: 10, y: 10 } }], noFrame);
    expect("refused" in resolved && resolved.refused.next).toEqual({ kind: "screenshot" });
  });

  it("refuses a point outside the frame or the display, in either space", async () => {
    for (const at of [{ x: 640, y: 0 }, { x: 0, y: 400 }, { x: 99999, y: 0 }, { x: 1280, y: 0, space: "display" as const, display: "primary" }, { x: 0, y: 0, space: "display" as const, display: "second" }]) {
      const { result, log } = await refuse([{ type: "move", at }]);
      expect(result.outcomes[0]!.status, JSON.stringify(at)).toBe("refused");
      expect(log).toEqual([]);
    }
  });

  it("refuses a sequence held as one chord, and a chord pressed as one key", async () => {
    expect((await refuse([{ type: "hold", keys: "ctrl+a Delete", durationMs: 10 }])).result.outcomes[0]!.status).toBe("refused");
    expect((await refuse([{ type: "keyDown", key: "ctrl+a" }])).result.outcomes[0]!.status).toBe("refused");
  });

  it("refuses more than fifty events in a second, across calls", () => {
    let now = 0;
    const rate = new EventRate(() => now);
    expect(rate.take(50)).toBe(true);
    expect(rate.take(1)).toBe(false);
    now = 1_000;
    expect(rate.take(1)).toBe(true);
  });
});

describe("what reaches the driver", () => {
  it("maps a frame point to the display, scale included, and the click lands there", async () => {
    const { screen, driver, ctx, editor } = setup();
    expect(ctx.frame!.frame.scale).toBe(2);
    const result = await runInput(driver, [{ type: "click", at: { x: 100, y: 150 } }], ctx);
    expect(result.outcomes[0]!.status).toBe("succeeded");
    const press = screen.log.find((one) => one.kind === "button-press");
    expect(press).toMatchObject({ window: editor, x: 200, y: 300 });
    expect(result.cursor).toEqual({ x: 100, y: 150 });
    expect(result.verified).toBe(false);
  });

  /*
   * Hit-test evidence (design §15; CA-K10): what was under each event, kept
   * beside the result for the broker and never in the outcome. An event that
   * reached an application has its application, window and element; one that
   * was refused keeps the frame and the point the agent sent, and nothing of
   * the window it may not touch — shown failing with `hitsOf`'s status test
   * taken out, when the mail window's id and its "Send" button appear.
   */
  it("keeps the frame, the point, the application, the window and the element for each event, and nothing of a window refused", async () => {
    const screen = new FakeScreen();
    const editor = screen.open({ owner: { ...EDITOR, name: "editor" }, bounds: { x: 0, y: 0, width: 640, height: 800 }, elements: [{ box: { x: 10, y: 10, width: 100, height: 30 }, role: "button", name: "Save" }] });
    const mail = screen.open({ owner: { ...MAIL, name: "mail" }, bounds: { x: 640, y: 0, width: 640, height: 800 }, elements: [{ box: { x: 650, y: 10, width: 100, height: 30 }, role: "button", name: "Send" }] });
    const driver = new FakeDriver(screen);
    const region = screen.monitor.bounds;
    const plan = planFrame(region, { maxLongEdge: 1280, maxPixels: 2_000_000 });
    const record: FrameRecord = { frame: makeFrame({ display: "primary", region, plan, masked: [] }), configuration: displayConfiguration([screen.monitor]), windows: screen.table(), takenAtMs: Date.now() };
    const ctx: ResolveContext = { monitors: [screen.monitor], frame: record, guard: { view: { pids: [10] }, pointer: { pids: [10] }, keyboard: { pids: [10] }, excluded: {} } };

    const ran = await runInput(driver, [{ type: "click", at: { x: 20, y: 20 } }, { type: "click", at: { x: 400, y: 400 } }, { type: "key", keys: "ctrl+s" }], ctx);
    expect(ran.outcomes.map((one) => one.status)).toEqual(["succeeded", "succeeded", "succeeded"]);
    expect(ran.hits).toEqual([
      { index: 0, frame: record.frame.id, point: { x: 20, y: 20 }, application: "editor", window: editor, element: { role: "button", name: "Save" } },
      { index: 1, frame: record.frame.id, point: { x: 400, y: 400 }, application: "editor", window: editor },
      { index: 2, frame: record.frame.id, application: "editor", window: editor },
    ]);
    // The outcomes themselves carry nothing new.
    for (const one of ran.outcomes) expect(Object.keys(one).filter((key) => !["index", "type", "status", "application", "typed"].includes(key))).toEqual([]);

    const refused = await runInput(driver, [{ type: "click", at: { x: 700, y: 20 } }], ctx);
    expect(refused.outcomes[0]!.status).toBe("refused");
    expect(refused.hits).toEqual([{ index: 0, frame: record.frame.id, point: { x: 700, y: 20 } }]);
    expect(JSON.stringify(refused.hits)).not.toContain(mail);
    expect(JSON.stringify(refused.hits)).not.toContain("Send");
  });

  /*
   * W3B-63's X11 half: the X11 driver's hit test answers the window only (its
   * helper speaks to the X server), so a click by point on GNOME recorded
   * gedit's window and no element, where the macOS driver's records AX's
   * (g3+2 on the desktop: three clicks on gedit, `hits` with no `element`).
   * A press is now looked up through the driver's accessibility (AT-SPI on
   * X11) before the batch, outside any server grab; a move is not.
   */
  it("records the element the driver's accessibility names under a press when its hit test names only the window (W3B-63)", async () => {
    class WindowOnly extends FakeDriver {
      readonly asked: Array<{ x: number; y: number }> = [];
      override async hitTest(point: { x: number; y: number }) {
        const { element: _element, actionable: _actionable, ...window } = await super.hitTest(point);
        return window;
      }
      override async elementAt(point: { x: number; y: number }, info: Parameters<FakeDriver["elementAt"]>[1]) {
        this.asked.push({ x: point.x, y: point.y });
        return await super.elementAt(point, info);
      }
    }
    const screen = new FakeScreen();
    const editor = screen.open({ owner: { ...EDITOR, name: "editor" }, bounds: { x: 0, y: 0, width: 640, height: 800 }, elements: [{ box: { x: 10, y: 10, width: 100, height: 30 }, role: "push button", name: "Save" }] });
    const driver = new WindowOnly(screen);
    const region = screen.monitor.bounds;
    const plan = planFrame(region, { maxLongEdge: 1280, maxPixels: 2_000_000 });
    const record: FrameRecord = { frame: makeFrame({ display: "primary", region, plan, masked: [] }), configuration: displayConfiguration([screen.monitor]), windows: screen.table(), takenAtMs: Date.now() };
    const ctx: ResolveContext = { monitors: [screen.monitor], frame: record, guard: { view: { pids: [10] }, pointer: { pids: [10] }, keyboard: { pids: [10] }, excluded: {} } };

    const ran = await runInput(driver, [{ type: "move", at: { x: 30, y: 30 } }, { type: "click", at: { x: 20, y: 20 } }], ctx);
    expect(ran.outcomes.map((one) => one.status)).toEqual(["succeeded", "succeeded"]);
    expect(ran.hits?.[1]).toEqual({ index: 1, frame: record.frame.id, point: { x: 20, y: 20 }, application: "editor", window: editor, element: { role: "push button", name: "Save" } });
    expect(ran.hits?.[0], "a move is not looked up").not.toHaveProperty("element");
    expect(driver.asked).toEqual([{ x: 20, y: 20 }]);
  });

  it("carries what the frame recorded under the point, so a window moved in is refused stale", async () => {
    const { screen, driver, ctx, mail } = setup({ pointer: { all: true } });
    screen.move(mail, { x: 100, y: 100, width: 300, height: 300 });
    const result = await runInput(driver, [{ type: "click", at: { x: 100, y: 100 } }], ctx);
    // A refusal that offers a fresh screenshot (CC-08; W3A-39).
    expect(result.outcomes[0]).toMatchObject({ status: "refused", code: "STALE_REFERENCE", next: { kind: "screenshot" }, details: { kind: "frame" } });
    expect(screen.log.filter((one) => one.window === mail && one.kind !== "motion")).toEqual([]);
  });

  /*
   * A text refused part-way says how many of its characters were typed
   * first; one refused at its first character says nothing of characters
   * typed, as the macOS helper's does (W4-121).
   */
  it("a text refused at its first character says nothing of characters typed, and the count once some were", async () => {
    const { screen, driver, ctx, editor, mail } = setup();
    screen.focus = mail;
    const theirs = await driver.run({ events: [{ type: "type", text: "hello" }], guard: ctx.guard });
    expect(theirs[0]).toMatchObject({ status: "refused", typed: 0, reason: "That window belongs to an application you were not allowed to use." });

    screen.focus = editor;
    let pressed = 0;
    screen.onDeliver = (event) => {
      if (event.window === editor && event.kind === "key-press" && (pressed += 1) === 3) screen.focus = mail;
    };
    const partWay = await driver.run({ events: [{ type: "type", text: "hello" }], guard: ctx.guard });
    expect(partWay[0]).toMatchObject({ status: "refused", typed: 3, reason: "That window belongs to an application you were not allowed to use. Typed 3 characters first." });
    screen.onDeliver = undefined;

    // The window with the keyboard closes, and none under the pointer takes it.
    screen.focus = editor;
    screen.close(editor);
    const nobody = await driver.run({ events: [{ type: "type", text: "hello" }], guard: ctx.guard });
    expect(nobody[0]).toMatchObject({ status: "refused", typed: 0, reason: "No application window has the keyboard." });
  });

  // One character typed is said as one (W4-140).
  it("a text refused after its first character says it typed 1 character", async () => {
    const { screen, driver, ctx, editor, mail } = setup();
    screen.focus = editor;
    screen.onDeliver = (event) => {
      if (event.window === editor && event.kind === "key-press") screen.focus = mail;
    };
    const one = await driver.run({ events: [{ type: "type", text: "hello" }], guard: ctx.guard });
    expect(one[0]).toMatchObject({ status: "refused", typed: 1, reason: "That window belongs to an application you were not allowed to use. Typed 1 character first." });
    screen.focus = editor;
    screen.onDeliver = (event) => {
      if (event.window === editor && event.kind === "key-press") screen.secureInput = true;
    };
    const kept = await driver.run({ events: [{ type: "type", text: "hello" }], guard: ctx.guard });
    expect(kept[0]).toMatchObject({ status: "refused", typed: 1 });
    expect((kept[0] as { reason?: string }).reason).toMatch(/so Yam typed no more\. Typed 1 character first\.$/);
    screen.onDeliver = undefined;
  });
});
