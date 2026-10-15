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
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { offeredActions } from "@svatah/yam-schema";
import { adapterProbe, hasAdapter, unregisterAdapter, SessionError, UnsupportedError, type DisplayGuardSet } from "@svatah/yam-surface";
import { DISPLAY_ADAPTER, DISPLAY_CAPABILITIES, NOT_ON_THIS_COMPUTER, createDisplaySurface, decodePng, displayReadiness, registerDisplayAdapter } from "../src/index.js";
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
    for (const platform of ["darwin", "win32"] as const) {
      const elsewhere = createDisplaySurface({ platform });
      await expect(elsewhere.openDisplay({ id: "primary", stateDir: "/nowhere" })).rejects.toThrow(NOT_ON_THIS_COMPUTER);
    }
    const nowhere = createDisplaySurface({ platform: "linux", env: {} });
    await expect(nowhere.openDisplay({ id: "primary", stateDir: "/nowhere" })).rejects.toBeInstanceOf(SessionError);
    await surface.openDisplay({ id: ":98", stateDir: "/nowhere" });
    expect(surface.displayName()).toBe(":98");
  });

  it("says what a display session offers: pointing, keys, a screenshot and hit-testing, and no clipboard yet", () => {
    expect(DISPLAY_CAPABILITIES).toMatchObject({ pointer: true, keyboard: true, screenshot: true, hitTest: true, clipboard: false, dialogs: false });
  });

  it("is offered no action form: its operation is input, not act", () => {
    expect(offeredActions("display", DISPLAY_CAPABILITIES)).toEqual([]);
  });

  it("says it cannot control the screen on macOS and Windows, and on Linux says what this computer lacks", async () => {
    for (const platform of ["darwin", "win32"] as const) {
      expect(await displayReadiness({ platform })).toMatchObject({ present: false, reason: NOT_ON_THIS_COMPUTER });
    }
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
});

/*
 * W3A-43: neither the helper nor `X11Driver.run` checks `clipboard.read` or a
 * chord's permission; only `resolveBatch` does. So the broker reaches a driver
 * only through the surface, whose `input` resolves every batch first, and the
 * surface offers no way to run one past it. Shown failing by having `input`
 * call the driver's `run` directly: the middle click and the paste reach the
 * window.
 */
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
