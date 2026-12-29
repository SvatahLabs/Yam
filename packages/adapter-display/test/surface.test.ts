/**
 * The display surface (CA-K05): opened by the broker on a named display, a
 * batch planned before anything is sent, run under the guard set the broker
 * hands it, screenshots masked by that set's `view`, and nothing of a window
 * the set does not cover in what comes back. Driven through the fake driver,
 * whose screen is the oracle: what it delivered is in its log, and nothing
 * else reached any window.
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { offeredActions } from "@svatah/yam-schema";
import { adapterProbe, hasAdapter, unregisterAdapter, SessionError, UnsupportedError, type DisplayGuardSet } from "@svatah/yam-surface";
import { DISPLAY_ADAPTER, DISPLAY_CAPABILITIES, HELD_IDLE_MS, ImageLook, MASK_COLOUR, NOT_ON_THIS_COMPUTER, createDisplaySurface, decodePng, displayReadiness, registerDisplayAdapter, type DisplayDriver } from "../src/index.js";
import { FakeDriver, FakeScreen } from "../src/drivers/fake.js";

const EDITOR = { pid: 10, start: "t10", executable: "/usr/bin/gedit", name: "gedit" };
const TERMINAL = { pid: 20, start: "t20", executable: "/usr/bin/xterm", name: "xterm" };

const dirs: string[] = [];
afterEach(() => {
  for (const one of dirs.splice(0)) rmSync(one, { recursive: true, force: true });
});

async function session() {
  const screen = new FakeScreen();
  const editor = screen.open({ owner: EDITOR, bounds: { x: 0, y: 0, width: 640, height: 800 }, colour: [10, 200, 10], title: "Notes — gedit" });
  const terminal = screen.open({ owner: TERMINAL, bounds: { x: 640, y: 0, width: 640, height: 800 }, colour: [200, 10, 10], title: "secret-host: ~" });
  screen.focus = editor;
  const driver = new FakeDriver(screen);
  const surface = createDisplaySurface({ platform: "linux", env: { DISPLAY: ":99" }, driver: () => driver });
  const state = mkdtempSync(join(tmpdir(), "yam-display-"));
  dirs.push(state);
  await surface.openDisplay({ id: "primary", stateDir: state });
  return { screen, editor, terminal, driver, surface, state };
}

const onlyEditor: DisplayGuardSet = { view: { names: ["gedit"] }, pointer: { names: ["gedit"] }, keyboard: { names: ["gedit"] }, excluded: {} };

describe("the display surface (CA-K05)", () => {
  it("is opened only by the broker, on a named display, and says so in a person's words elsewhere", async () => {
    const surface = createDisplaySurface({ platform: "linux", env: { DISPLAY: ":99" }, driver: () => new FakeDriver(new FakeScreen()) });
    expect(surface.kind).toBe("display");
    await expect(surface.open({})).rejects.toBeInstanceOf(UnsupportedError);
    // Windows has its driver (CA-D03): a computer with no driver is one Yam has none for.
    const elsewhere = createDisplaySurface({ platform: "freebsd" });
    await expect(elsewhere.openDisplay({ id: "primary", stateDir: "/nowhere" })).rejects.toThrow(NOT_ON_THIS_COMPUTER);
    // macOS has one window server: its main display is "primary", whatever DISPLAY says (CA-D02).
    const mac = createDisplaySurface({ platform: "darwin", env: {}, driver: (options) => (expect(options.display).toBe("primary"), new FakeDriver(new FakeScreen())) });
    await mac.openDisplay({ id: "primary", stateDir: "/nowhere" });
    expect(mac.displayName()).toBe("primary");
    await mac.close();
    const nowhere = createDisplaySurface({ platform: "linux", env: {} });
    await expect(nowhere.openDisplay({ id: "primary", stateDir: "/nowhere" })).rejects.toBeInstanceOf(SessionError);
    await surface.openDisplay({ id: ":98", stateDir: "/nowhere" });
    expect(surface.displayName()).toBe(":98");
  });

  it("says what a display session offers: pointing, keys, a screenshot, hit-testing and the clipboard (CA-D06)", () => {
    expect(DISPLAY_CAPABILITIES).toMatchObject({ pointer: true, keyboard: true, screenshot: true, hitTest: true, clipboard: true, dialogs: false });
  });

  it("is offered no action form: its operation is input, not act", () => {
    expect(offeredActions("display", DISPLAY_CAPABILITIES)).toEqual([]);
  });

  it("says it cannot control the screen where it has no driver, and on Linux says what this computer lacks", async () => {
    expect(await displayReadiness({ platform: "freebsd" })).toMatchObject({ present: false, reason: NOT_ON_THIS_COMPUTER });
    // No display here: the reason is the row's, never "not in this version".
    const linux = await displayReadiness({ platform: "linux", display: "" });
    expect(linux.present).toBe(false);
    expect(linux.reason).toMatch(/no display/i);
    expect(linux.reason).not.toMatch(/version/i);
  });

  it("registers its probe with the adapter, so the broker's probe asks the adapter", () => {
    if (hasAdapter(DISPLAY_ADAPTER)) unregisterAdapter(DISPLAY_ADAPTER);
    registerDisplayAdapter();
    expect(hasAdapter(DISPLAY_ADAPTER)).toBe(true);
    expect(adapterProbe(DISPLAY_ADAPTER)).toBeTypeOf("function");
    unregisterAdapter(DISPLAY_ADAPTER);
    expect(adapterProbe(DISPLAY_ADAPTER)).toBeUndefined();
  });

  it("names nothing internal in what it says", () => {
    expect(NOT_ON_THIS_COMPUTER).not.toMatch(/XTEST|X Resource|XRes|adapter|display adapter|darwin|win32|linux|helper|python/i);
  });

  /*
   * W4-131 (the wave 4 verification's revert round of W4-41, W4-79 and
   * W4-83): what the words are for, and the generated reference page made
   * from it, said macOS and Windows are a later wave, after macOS had its
   * driver. They are for a computer with no driver: Windows, which waits.
   */
  it("says the words are for a computer with no driver, and not that macOS is one", () => {
    const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
    const said = [join("packages", "adapter-display", "src", "words.ts"), join("docs", "reference", "generated", "packages", "adapter-display.md")].flatMap((file) =>
      readFileSync(join(root, file), "utf8")
        .split("\n")
        .flatMap((line, at) => (/NOT_ON_THIS_COMPUTER|no driver for/.test(line) && /later wave|no driver for:? [^.]*macOS/.test(line) ? [`${file}:${String(at + 1)}: ${line.trim()}`] : [])),
    );
    expect(said).toEqual([]);
  });
});

/*
 * An agent's screenshot of an application's session (W4-146): the broker
 * opens the display only to look — no stop chord taken, no person's hand
 * watched — and hands it a guard set whose `view` is the application's own
 * process. Everything else is masked, a window of another application lying
 * over the application's own among it.
 */
describe("a display opened only to look (W4-146)", () => {
  const TEXTEDIT = { pid: 4242, start: "t4242", executable: "/System/Applications/TextEdit.app/Contents/MacOS/TextEdit", name: "TextEdit" };
  const onlyTextEdit: DisplayGuardSet = { view: { pids: [TEXTEDIT.pid] }, pointer: {}, keyboard: {}, excluded: {} };

  it("takes no stop chord, watches no hand, and shows the application's own windows alone", async () => {
    const screen = new FakeScreen();
    screen.open({ owner: TEXTEDIT, bounds: { x: 0, y: 0, width: 800, height: 600 }, colour: [10, 200, 10], title: "Notes.rtf" });
    // Another application's window, over TextEdit's.
    screen.open({ owner: TERMINAL, bounds: { x: 400, y: 300, width: 400, height: 300 }, colour: [200, 10, 10], title: "secret-host: ~" });
    const driver = new FakeDriver(screen);
    const grabbed = vi.spyOn(driver, "grabStop");
    // A driver that could watch a person's hand, as macOS's can: a display opened to look does not ask it to.
    const watched = vi.fn(async () => ({ watching: true as const }));
    Object.assign(driver, { watchPhysical: watched });
    const surface = createDisplaySurface({ platform: "linux", env: { DISPLAY: ":99" }, driver: () => driver });
    const state = mkdtempSync(join(tmpdir(), "yam-display-look-"));
    dirs.push(state);
    const told: unknown[] = [];
    await surface.openDisplay({ id: "primary", stateDir: state, lookOnly: true, onPresence: (presence) => void told.push(presence) });
    expect(grabbed).not.toHaveBeenCalled();
    expect(watched).not.toHaveBeenCalled();
    expect(told).toEqual([]);
    const path = join(state, "app.png");
    await surface.screenshotFrame(path, {}, { guard: onlyTextEdit });
    const image = decodePng(readFileSync(path));
    const pixel = (x: number, y: number): number[] => [...image.data.subarray((y * image.width + x) * 4, (y * image.width + x) * 4 + 3)];
    expect(pixel(100, 100)).toEqual([10, 200, 10]);
    // The terminal over TextEdit, and the desktop around it, are masked.
    expect(pixel(500, 400)).toEqual([...MASK_COLOUR.slice(0, 3)]);
    expect(pixel(1000, 700)).toEqual([...MASK_COLOUR.slice(0, 3)]);
    await surface.close();
  });
});

describe("a batch planned before anything is sent (design §12.1)", () => {
  it("names the application under each point and the one with the keyboard, and sends nothing", async () => {
    const { surface, screen, state } = await session();
    const frame = await surface.screenshotFrame(join(state, "one.png"), {}, { guard: onlyEditor });
    const plan = await surface.resolveInput({
      frame: frame.id,
      events: [
        { type: "type", text: "hello" },
        { type: "click", at: { x: 900, y: 100 } },
        { type: "key", keys: "ctrl+v" },
      ],
    });
    expect(plan.display).toBe(":99");
    expect(plan.frame).toBe(frame.id);
    expect(plan.refused).toBeUndefined();
    const name = (index: number | null | undefined): string | undefined => (index === null || index === undefined ? undefined : plan.applications[index]?.name);
    // Keys before any click go to the focused application; after a click, to the one it landed on.
    expect(name(plan.events[0]?.keyboard)).toBe("gedit");
    expect(plan.events[0]?.text).toBe("hello");
    expect(name(plan.events[1]?.pointer)).toBe("xterm");
    expect(name(plan.events[2]?.keyboard)).toBe("xterm");
    expect(plan.events[2]?.needs).toEqual(["clipboard.read"]);
    expect(screen.log).toEqual([]);
  });

  it("refuses a point before any screenshot, with the fresh screenshot it needs, before anything is asked", async () => {
    const { surface, screen } = await session();
    const plan = await surface.resolveInput({ events: [{ type: "click", at: { x: 10, y: 10 } }] });
    expect(plan.refused).toMatchObject({ code: "STALE_REFERENCE", next: { kind: "screenshot" } });
    expect(screen.log).toEqual([]);
  });
});

describe("a batch run under the broker's guard set (design §12.4)", () => {
  it("lands where the set allows, and nothing reaches an application it does not cover", async () => {
    const { surface, screen, editor, terminal, state } = await session();
    const frame = await surface.screenshotFrame(join(state, "one.png"), {}, { guard: onlyEditor });
    const ran = await surface.input({ frame: frame.id, events: [{ type: "click", at: { x: 100, y: 100 } }, { type: "type", text: "hi" }] }, { guard: onlyEditor });
    expect(ran.outcomes.map((one) => one.status)).toEqual(["succeeded", "succeeded"]);
    expect(screen.log.some((one) => one.window === editor && one.kind === "button-press")).toBe(true);
    const before = screen.log.length;
    const refused = await surface.input({ frame: frame.id, events: [{ type: "click", at: { x: 900, y: 100 } }] }, { guard: onlyEditor });
    expect(refused.outcomes[0]).toMatchObject({ status: "refused", code: "OUT_OF_SCOPE" });
    expect(screen.log.slice(before).filter((one) => one.window === terminal)).toEqual([]);
  });

  it("with no guard set handed to it, reaches nothing", async () => {
    const { surface, screen, state } = await session();
    const frame = await surface.screenshotFrame(join(state, "one.png"), {}, { guard: onlyEditor });
    const ran = await surface.input({ frame: frame.id, events: [{ type: "click", at: { x: 100, y: 100 } }] });
    expect(ran.outcomes[0]).toMatchObject({ status: "refused" });
    expect(screen.log.filter((one) => one.kind === "button-press")).toEqual([]);
  });

  it("refuses a frame it never handed out, with a fresh screenshot to take", async () => {
    const { surface, screen } = await session();
    const ran = await surface.input({ frame: "f_0000000000000000", events: [{ type: "click", at: { x: 1, y: 1 } }, { type: "type", text: "x" }] }, { guard: onlyEditor });
    expect(ran.outcomes).toMatchObject([{ status: "refused", code: "STALE_REFERENCE", next: { kind: "screenshot" } }, { status: "not-run" }]);
    expect(screen.log).toEqual([]);
  });

  it("answers a fresh frame once the screen settles, when asked (design §12.5)", async () => {
    const { surface, state } = await session();
    const first = await surface.screenshotFrame(join(state, "one.png"), {}, { guard: onlyEditor });
    const ran = await surface.input({ frame: first.id, events: [{ type: "move", at: { x: 50, y: 60 } }], screenshot: true }, { guard: onlyEditor, screenshotPath: join(state, "two.png") });
    expect(ran.frame?.id).toBeDefined();
    expect(ran.frame?.id).not.toBe(first.id);
    expect(ran.cursor).toEqual({ x: 50, y: 60 });
    expect(decodePng(readFileSync(join(state, "two.png"))).width).toBe(ran.frame?.width);
  });

  /*
   * A driver with a look of its own (macOS, 2026-12-28) is asked for looks
   * until two are alike, and the frame is still one whole capture, masked.
   */
  it("settles on the driver's own looks where it has them, waits while they differ, and masks the frame as ever", async () => {
    const { surface, state, driver } = await session();
    const first = await surface.screenshotFrame(join(state, "one.png"), {}, { guard: onlyEditor });
    const capture = vi.spyOn(driver, "capture");
    const colours = [1, 2, 3, 3];
    const looks: string[] = [];
    (driver as DisplayDriver).look = async (monitor) => {
      looks.push(monitor);
      expect(capture).not.toHaveBeenCalled();
      const colour = colours[looks.length - 1]!;
      return new ImageLook(() => ({ width: 20, height: 20, data: new Uint8Array(1600).fill(colour) }));
    };
    const ran = await surface.input({ frame: first.id, events: [{ type: "move", at: { x: 50, y: 60 } }], screenshot: true }, { guard: onlyEditor, screenshotPath: join(state, "two.png") });
    expect(looks).toEqual(["primary", "primary", "primary", "primary"]);
    expect(capture).toHaveBeenCalledTimes(1);
    expect(ran.frame?.masked.length).toBeGreaterThan(0);
  });
});

/*
 * W3A-43: neither the helper nor `X11Driver.run` checks `clipboard.read` or a
 * chord's permission; only `resolveBatch` does. So the broker reaches a driver
 * only through the surface, whose `input` resolves every batch first, and the
 * surface offers no way to run one past it. Shown failing by having `input`
 * call the driver's `run` directly: the middle click and the paste reach the
 * window.
 */
/*
 * CA-K11: a button a batch's `down` pressed stays down into the next calls,
 * bounded. The result and the surface say it is down; the broker keeps a clock
 * of its own a second behind the driver's, so a driver that stopped keeping
 * its bound is let go of too.
 */
describe("a button held across calls (CA-K11; design §12.1)", () => {
  /** A driver that never lets go by its own clock: what is left is the broker's. */
  class NoClock extends FakeDriver {
    protected override armIdle(_ms: number): void {}
  }
  async function holding(make: (screen: FakeScreen) => FakeDriver = (screen) => new FakeDriver(screen)) {
    const screen = new FakeScreen();
    screen.focus = screen.open({ owner: EDITOR, bounds: { x: 0, y: 0, width: 640, height: 800 }, colour: [10, 200, 10], title: "Notes — gedit" });
    const driver = make(screen);
    const surface = createDisplaySurface({ platform: "linux", env: { DISPLAY: ":99" }, driver: () => driver });
    const state = mkdtempSync(join(tmpdir(), "yam-display-"));
    dirs.push(state);
    await surface.openDisplay({ id: "primary", stateDir: state });
    const frame = await surface.screenshotFrame(join(state, "one.png"), {}, { guard: onlyEditor });
    return { screen, surface, frame };
  }

  it("says the button is down and for how long with no call, keeps it through a move, and lets go where the up says", async () => {
    const { screen, surface, frame } = await holding();
    const down = await surface.input({ frame: frame.id, events: [{ type: "down", at: { x: 100, y: 100 } }] }, { guard: onlyEditor });
    expect(down.held).toEqual({ button: "left", letGoAfterMs: HELD_IDLE_MS });
    expect(surface.heldButton()).toEqual({ button: "left" });
    expect(screen.pressed().buttons).toEqual([1]);
    const moved = await surface.input({ frame: frame.id, events: [{ type: "move", at: { x: 300, y: 300 } }] }, { guard: onlyEditor });
    expect(moved.held?.button).toBe("left");
    const up = await surface.input({ frame: frame.id, events: [{ type: "up", at: { x: 400, y: 320 } }] }, { guard: onlyEditor });
    expect(up.outcomes[0]?.status).toBe("succeeded");
    expect(up.held).toBeUndefined();
    expect(surface.heldButton()).toBeUndefined();
    expect(screen.pressed().buttons).toEqual([]);
    expect(screen.log.filter((one) => one.kind === "button-release").map((one) => [one.x, one.y])).toEqual([[400, 320]]);
  });

  it("lets go where it went down when the broker says to: Escape first, then the release at the origin", async () => {
    const { screen, surface, frame } = await holding();
    await surface.input({ frame: frame.id, events: [{ type: "down", at: { x: 100, y: 100 } }] }, { guard: onlyEditor });
    await surface.input({ frame: frame.id, events: [{ type: "move", at: { x: 300, y: 300 } }] }, { guard: onlyEditor });
    await surface.letGo("refused");
    expect(surface.heldButton()).toBeUndefined();
    expect(screen.pressed()).toEqual({ keys: [], buttons: [] });
    expect(screen.log.some((one) => one.kind === "key-press" && one.keysym === "Escape")).toBe(true);
    expect(screen.log.filter((one) => one.kind === "button-release").map((one) => [one.x, one.y])).toEqual([[100, 100]]);
  });

  it("is let go by the broker's own clock when the driver keeps none, and the holder's call on the session starts it again", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const { screen, surface, frame } = await holding((one) => new NoClock(one));
      await surface.input({ frame: frame.id, events: [{ type: "down", at: { x: 100, y: 100 } }] }, { guard: onlyEditor });
      await vi.advanceTimersByTimeAsync(HELD_IDLE_MS - 1_000);
      surface.touchHeld();
      await vi.advanceTimersByTimeAsync(HELD_IDLE_MS - 1_000);
      expect(screen.pressed().buttons).toEqual([1]);
      await vi.advanceTimersByTimeAsync(3_000);
      expect(screen.pressed().buttons).toEqual([]);
      expect(surface.heldButton()).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  /*
   * W4-06. Any call on the session started the idle time again, and a
   * session has readers besides its holder: a person's screenshot, or an
   * agent with a share or `session.observe`. Read less than ten seconds
   * apart, the button stayed down for good while its holder sat idle. Only
   * the holder's own calls count, and the surface cannot tell callers apart:
   * the broker says so with `touchHeld`.
   */
  for (const [clock, make] of [
    ["the driver's own clock", undefined],
    ["the broker's clock, the driver keeping none", (one: FakeScreen) => new NoClock(one)],
  ] as const) {
    it(`is let go by ${clock} though another reads the session meanwhile, and the holder's own call starts it again (W4-06)`, async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      try {
        const { screen, surface, frame } = await holding(make);
        await surface.input({ frame: frame.id, events: [{ type: "down", at: { x: 100, y: 100 } }] }, { guard: onlyEditor });
        for (let read = 0; read < 4; read++) {
          await vi.advanceTimersByTimeAsync(4_000);
          await surface.cursor();
        }
        expect(screen.pressed().buttons).toEqual([]);
        expect(surface.heldButton()).toBeUndefined();
        await surface.input({ frame: frame.id, events: [{ type: "down", at: { x: 100, y: 100 } }] }, { guard: onlyEditor });
        await vi.advanceTimersByTimeAsync(HELD_IDLE_MS - 1_000);
        surface.touchHeld();
        await vi.advanceTimersByTimeAsync(HELD_IDLE_MS - 1_000);
        expect(screen.pressed().buttons).toEqual([1]);
        await vi.advanceTimersByTimeAsync(3_000);
        expect(screen.pressed().buttons).toEqual([]);
      } finally {
        vi.useRealTimers();
      }
    });
  }

  /*
   * W4-02. A refusal before the driver ran — a stale frame, the rate, a point
   * off the display — left the button down in the driver, started the idle
   * clock again, and the refused result still said `held`, so the agent was
   * told the button was still down. Any refusal lets go, at the origin, before
   * the surface answers, and a refused result says nothing is held.
   */
  it.each([
    ["a point off the display", (frame: string) => ({ frame, events: [{ type: "move" as const, at: { x: 99_999, y: 99_999 } }] })],
    ["a frame no longer known", (_frame: string) => ({ frame: "f-gone", events: [{ type: "move" as const, at: { x: 300, y: 300 } }] })],
  ])("lets go at the origin on a refusal the driver never saw (%s), and the refusal does not say it is held (W4-02)", async (_name, make) => {
    const { screen, surface, frame } = await holding();
    await surface.input({ frame: frame.id, events: [{ type: "down", at: { x: 100, y: 100 } }] }, { guard: onlyEditor });
    const refused = await surface.input(make(frame.id), { guard: onlyEditor });
    expect(refused.outcomes[0]?.status).toBe("refused");
    expect(refused.held).toBeUndefined();
    expect(surface.heldButton()).toBeUndefined();
    expect(screen.pressed().buttons).toEqual([]);
    expect(screen.log.filter((one) => one.kind === "button-release").map((one) => [one.x, one.y])).toEqual([[100, 100]]);
  });

  /*
   * W4-05. With two buttons down at the end of a batch that asked to hold, the
   * X11 helper kept both, its driver and the broker named one, and this fake
   * kept the first and let the other go where the pointer was. One rule for
   * all: only a single button is held across calls; with more than one down,
   * none is kept, and each is let go of at its own origin.
   */
  it("keeps no button when a batch leaves two down, and lets go of each at its origin (W4-05)", async () => {
    const { screen, surface, frame } = await holding();
    const two = await surface.input({ frame: frame.id, events: [{ type: "down", at: { x: 100, y: 100 } }, { type: "down", at: { x: 200, y: 200 }, button: "right" }] }, { guard: onlyEditor });
    expect(two.outcomes.map((one) => one.status)).toEqual(["succeeded", "succeeded"]);
    expect(two.held).toBeUndefined();
    expect(surface.heldButton()).toBeUndefined();
    expect(screen.pressed().buttons).toEqual([]);
    expect(screen.log.filter((one) => one.kind === "button-release").map((one) => [one.x, one.y])).toEqual([
      [100, 100],
      [200, 200],
    ]);
  });

  it("refuses a lone up with nothing down, and sends nothing", async () => {
    const { screen, surface, frame } = await holding();
    const before = screen.log.length;
    const up = await surface.input({ frame: frame.id, events: [{ type: "up" }] }, { guard: onlyEditor });
    expect(up.outcomes[0]).toMatchObject({ status: "refused", code: "NOT_HELD" });
    expect(screen.log.slice(before).filter((one) => one.kind !== "motion")).toEqual([]);
  });
});

describe("the only way to the driver is through the resolver (W3A-43)", () => {
  it("refuses a middle click and a paste chord without clipboard.read, and a reserved chord without input.system, before anything is sent", async () => {
    const { surface, screen, state } = await session();
    const frame = await surface.screenshotFrame(join(state, "one.png"), {}, { guard: onlyEditor });
    for (const event of [{ type: "click", at: { x: 100, y: 100 }, button: "middle" }, { type: "key", keys: "ctrl+v" }, { type: "key", keys: "super" }] as const) {
      const ran = await surface.input({ frame: frame.id, events: [event] }, { guard: onlyEditor });
      expect(ran.outcomes[0], JSON.stringify(event)).toMatchObject({ status: "refused", code: "PERMISSION_REQUIRED" });
    }
    expect(screen.log).toEqual([]);
  });

  it("offers no other method that runs a batch", () => {
    const methods = Object.getOwnPropertyNames(Object.getPrototypeOf(createDisplaySurface()));
    expect(methods.filter((name) => /run|inject|batch|driver/i.test(name))).toEqual([]);
  });
});

describe("what a screenshot and a snapshot give away (design §10.1, §11.4)", () => {
  it("masks every window the set's view does not cover, and the frame names none of them", async () => {
    const { surface, state } = await session();
    const frame = await surface.screenshotFrame(join(state, "one.png"), {}, { guard: onlyEditor });
    const image = decodePng(readFileSync(join(state, "one.png")));
    const at = (x: number, y: number): number[] => {
      const offset = (y * image.width + x) * 4;
      return [image.data[offset]!, image.data[offset + 1]!, image.data[offset + 2]!];
    };
    const scale = image.width / 1280;
    expect(at(Math.floor(900 * scale), Math.floor(100 * scale))).not.toEqual([200, 10, 10]);
    expect(at(Math.floor(100 * scale), Math.floor(100 * scale))).toEqual([10, 200, 10]);
    expect(frame.masked.every((one) => one.reason === "not shared")).toBe(true);
    expect(JSON.stringify(frame)).not.toMatch(/xterm|secret-host|"pid"|executable/);
  });

  it("lists a window it may not show as not shared, with no application, title or box", async () => {
    const { surface } = await session();
    const snapshot = await surface.displaySnapshot(onlyEditor);
    expect(snapshot.text).toMatch(/window "Notes — gedit" app=gedit box=0,0,640,800/);
    expect(snapshot.text).toMatch(/window \(not shared\)/);
    expect(snapshot.text).not.toMatch(/xterm|secret-host|640,0/);
  });
});

/*
 * CC-18 (CA-D07): two displays on one screen, as RandR lists them. Each is
 * listed with its bounds and scale, a frame names the one it shows, a frame
 * point lands on that display, and a point off it is refused rather than
 * carried into the other one.
 */
describe("two displays (CC-18; CA-D07)", () => {
  async function twoDisplays() {
    const screen = new FakeScreen([
      { id: "primary", name: "left", bounds: { x: 0, y: 0, width: 1280, height: 800 }, scaleFactor: 1, depth: 24 },
      { id: "right", name: "right", bounds: { x: 1280, y: 0, width: 1024, height: 768 }, scaleFactor: 1, depth: 24 },
    ]);
    screen.focus = screen.open({ owner: EDITOR, bounds: { x: 0, y: 0, width: 2304, height: 800 }, colour: [10, 200, 10], title: "Notes — gedit" });
    screen.open({ owner: EDITOR, bounds: { x: 1280, y: 0, width: 1024, height: 768 }, colour: [200, 200, 10], title: "Other — gedit" });
    const surface = createDisplaySurface({ platform: "linux", env: { DISPLAY: ":99" }, driver: () => new FakeDriver(screen) });
    const state = mkdtempSync(join(tmpdir(), "yam-display-"));
    dirs.push(state);
    await surface.openDisplay({ id: "primary", stateDir: state });
    return { screen, surface, state };
  }
  const presses = (screen: FakeScreen): number[][] => screen.log.filter((one) => one.kind === "button-press").map((one) => [one.x, one.y]);

  it("lists both, and a frame of each names its display, at its own origin and size", async () => {
    const { surface, state } = await twoDisplays();
    const listed = await surface.displaySnapshot!(onlyEditor);
    expect(listed.text).toContain(`monitor "left" 1280x800 origin 0,0`);
    expect(listed.text).toContain(`monitor "right" 1024x768 origin 1280,0`);
    const right = await surface.screenshotFrame(join(state, "right.png"), { display: "right" }, { guard: onlyEditor });
    expect(right).toMatchObject({ display: "right", origin: { x: 1280, y: 0 }, width: 1024, height: 768 });
    const left = await surface.screenshotFrame(join(state, "left.png"), {}, { guard: onlyEditor });
    expect(left).toMatchObject({ display: "primary", origin: { x: 0, y: 0 }, width: 1280, height: 800 });
    // What each shows is its own display's: the right one's window on the right, the left one's on the left.
    const pixel = (path: string): number[] => [...decodePng(readFileSync(path)).data.slice(0, 3)];
    expect(pixel(join(state, "right.png"))).toEqual([200, 200, 10]);
    expect(pixel(join(state, "left.png"))).toEqual([10, 200, 10]);
  });

  it("lands a frame point on the display the frame shows, and refuses one off it rather than carry it into the other", async () => {
    const { screen, surface, state } = await twoDisplays();
    const right = await surface.screenshotFrame(join(state, "right.png"), { display: "right" }, { guard: onlyEditor });
    const ran = await surface.input({ frame: right.id, events: [{ type: "click", at: { x: 40, y: 30 } }] }, { guard: onlyEditor });
    expect(ran.outcomes.map((one) => one.status), JSON.stringify(ran)).toEqual(["succeeded"]);
    expect(presses(screen)).toEqual([[1320, 30]]);
    // Past the right display's bottom edge, though the left one is taller there.
    const off = await surface.input({ frame: right.id, events: [{ type: "click", at: { x: 40, y: 790 } }] }, { guard: onlyEditor });
    expect(off.outcomes[0]?.status, JSON.stringify(off)).toBe("refused");
    // A display point named for one display and lying on the other.
    const crossed = await surface.input({ events: [{ type: "click", at: { x: 100, y: 100, space: "display", display: "right" } }] }, { guard: onlyEditor });
    expect(crossed.outcomes[0]?.status, JSON.stringify(crossed)).toBe("refused");
    expect(presses(screen), "nothing more was sent").toEqual([[1320, 30]]);
  });

  /*
   * W5-62: with no RandR primary flag, the driver calls the up-left monitor
   * "primary", and its own name was refused everywhere a display is named
   * ("There is no display called p1upleft here."). The list now says what
   * each display is called, and "primary" and the first one's own name both
   * name it.
   */
  it("names the first display by \"primary\" and by its own name, in the list, a screenshot, a display point and `point` (W5-62)", async () => {
    const screen = new FakeScreen([
      { id: "primary", alias: "p1upleft", name: "p1upleft", bounds: { x: 0, y: 0, width: 1280, height: 800 }, scaleFactor: 1, depth: 24 },
      { id: "p1primary", name: "p1primary", bounds: { x: 1280, y: 0, width: 1024, height: 768 }, scaleFactor: 1, depth: 24 },
    ]);
    screen.focus = screen.open({ owner: EDITOR, bounds: { x: 0, y: 0, width: 2304, height: 800 }, colour: [10, 200, 10], title: "Notes — gedit" });
    const surface = createDisplaySurface({ platform: "linux", env: { DISPLAY: ":99" }, driver: () => new FakeDriver(screen) });
    const state = mkdtempSync(join(tmpdir(), "yam-display-"));
    dirs.push(state);
    await surface.openDisplay({ id: "primary", stateDir: state });
    const listed = await surface.displaySnapshot!(onlyEditor);
    expect(listed.text).toContain(`monitor "p1upleft" 1280x800 origin 0,0 display=primary (or p1upleft) [ref=`);
    expect(listed.text).toContain(`monitor "p1primary" 1024x768 origin 1280,0 display=p1primary [ref=`);
    const own = await surface.screenshotFrame(join(state, "own.png"), { display: "p1upleft" }, { guard: onlyEditor });
    expect(own).toMatchObject({ display: "primary", origin: { x: 0, y: 0 }, width: 1280, height: 800 });
    const ran = await surface.input({ events: [{ type: "click", at: { x: 100, y: 100, space: "display", display: "p1upleft" } }] }, { guard: onlyEditor });
    expect(ran.outcomes.map((one) => one.status), JSON.stringify(ran)).toEqual(["succeeded"]);
    expect(presses(screen)).toEqual([[100, 100]]);
    const pointed = await surface.point({ at: { x: 100, y: 100, space: "display", display: "p1upleft" } }, { guard: onlyEditor });
    expect(pointed, JSON.stringify(pointed)).toMatchObject({ result: { shared: true } });
    // Another display keeps its own id, and a name no display has is still refused.
    const other = await surface.screenshotFrame(join(state, "other.png"), { display: "p1primary" }, { guard: onlyEditor });
    expect(other).toMatchObject({ display: "p1primary", origin: { x: 1280, y: 0 } });
    await expect(surface.screenshotFrame(join(state, "none.png"), { display: "p1elsewhere" }, { guard: onlyEditor })).rejects.toThrow("There is no display called p1elsewhere here.");
    await surface.close();
  });
});

/*
 * A middle click needs clipboard.read on every platform: it pastes in X11's
 * applications, and in some of a Mac's (iTerm2's among them). Its refusal
 * said "A middle click, which pastes on Linux," on a Mac too (W4-94, wave 4's
 * verification on the guest).
 */
describe("a middle click's refusal is true on every platform (W4-94)", () => {
  for (const platform of ["darwin", "linux"] as const) {
    it(`on ${platform}: a middle click, down or up without clipboard.read is refused, in words true there`, async () => {
      const screen = new FakeScreen();
      screen.focus = screen.open({ owner: EDITOR, bounds: { x: 0, y: 0, width: 640, height: 800 }, colour: [10, 200, 10], title: "Notes — gedit" });
      const surface = createDisplaySurface({ platform, env: platform === "linux" ? { DISPLAY: ":99" } : {}, driver: () => new FakeDriver(screen) });
      const state = mkdtempSync(join(tmpdir(), "yam-display-"));
      dirs.push(state);
      await surface.openDisplay({ id: "primary", stateDir: state });
      const frame = await surface.screenshotFrame(join(state, "one.png"), {}, { guard: onlyEditor });
      const before = screen.log.length;
      for (const type of ["click", "down", "up"] as const) {
        const ran = await surface.input({ frame: frame.id, events: [{ type, at: { x: 100, y: 100 }, button: "middle" }] }, { guard: onlyEditor });
        expect(ran.outcomes[0], type).toMatchObject({ status: "refused", code: "PERMISSION_REQUIRED" });
        expect(ran.outcomes[0]!.reason, type).toBe("A middle click, which pastes in some applications, needs permission to read the clipboard. Nothing was sent.");
      }
      expect(screen.log.slice(before)).toEqual([]);
      await surface.close();
    });
  }
});
