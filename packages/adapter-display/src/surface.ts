/**
 * The `display` surface (computer-control design §10–§12; CA-K05).
 *
 * A session on the whole screen: points and keys rather than elements, frames
 * rather than files, and every window shared only as far as a person's grant
 * says. The broker opens it (`openDisplay`), with its own state and the agent
 * it acts for; it never decides anything here. What a batch would touch is
 * planned first (`resolveInput`), so the decision point can decide on it and
 * ask once; the batch then runs with the guard set the broker made from the
 * grants, which the driver checks every event against where it injects it
 * (§12.4). A screenshot is masked by the same set's `view`, on raw pixels,
 * before anything is written (§11.4).
 *
 * On Linux the driver is X11's (CA-K04). macOS and Windows have none yet
 * (wave 4): a session there is refused in a person's words.
 *
 * Nothing here hands an agent another window's process, executable, title or
 * box (§10.1, §11.4): the window table stays in the frame store, and the
 * snapshot lists a window the grants do not cover only as not shared.
 */
import { writeFileSync } from "node:fs";
import { platform as hostPlatform } from "node:os";
import type { Capabilities, Frame, FrameRequest, InputRequest, SessionInit, SessionState, Snapshot, SurfaceAction } from "@svatah/yam-schema";
import {
  NO_CAPABILITIES,
  SessionError,
  TimeoutError,
  UnsupportedError,
  type AgentSurface,
  type DisplayGuardSet,
  type DisplayOpen,
  type InputPlan,
  type InputRun,
} from "@svatah/yam-surface";
import { FrameRefused, takeFrame } from "./capture.js";
import type { DisplayDriver } from "./driver.js";
import { MacDriver, holderOf } from "./drivers/macos.js";
import { X11Driver } from "./drivers/x11.js";
import { DEFAULT_MAX_LONG_EDGE, DEFAULT_MAX_PIXELS, FrameStore, displayConfiguration, toFrame, type FrameRecord } from "./frames.js";
import { EventRate, planBatch, runInput } from "./resolve.js";
import { NOTHING, revealable } from "./scope.js";
import type { Monitor, WindowInfo } from "./types.js";
import { NOT_ON_THIS_COMPUTER } from "./words.js";

/**
 * What a display session offers: pointing and keys, a screenshot, and which
 * window and application are under a point. Clipboard is P1 (CA-D06).
 */
export const DISPLAY_CAPABILITIES: Capabilities = {
  ...NO_CAPABILITIES,
  screenshot: true,
  pointer: true,
  keyboard: true,
  hitTest: true,
};

/** What a display session does instead of an element's action. */
const POINT_AND_TYPE = "A session on the whole screen has no elements to act on: point, click and type with input, and look with a screenshot.";

/** How a session's driver is made: the X11 driver on Linux; a test hands in a fake. */
export type DriverFactory = (options: DisplayOpen & { readonly display: string }) => DisplayDriver;

export interface DisplaySurfaceOptions {
  readonly platform?: NodeJS.Platform;
  readonly driver?: DriverFactory;
  /** The process's environment, for `DISPLAY`; a test hands in its own. */
  readonly env?: NodeJS.ProcessEnv;
}

/** How long a screen may take to settle after a batch (design §12.5), and how far apart its two looks are. */
/** A button held across calls is let go after this long with no call (CA-K11; the owner, 2026-10-17). */
export const HELD_IDLE_MS = 10_000;
/** The broker's own clock for it runs this much later than the helper's, which is the one that normally lets go. */
const HELD_BROKER_MARGIN_MS = 1_000;

export const SETTLE_MAX_MS = 1_000;
export const SETTLE_GAP_MS = 100;

const x11Driver: DriverFactory = (options) =>
  new X11Driver({
    display: options.display,
    stateDir: options.stateDir,
    ...(options.principals === undefined ? {} : { principals: options.principals }),
    ...(options.onStillHeld === undefined ? {} : { onStillHeld: options.onStillHeld }),
  });

const macDriver: DriverFactory = (options) =>
  new MacDriver({
    stateDir: options.stateDir,
    ...(options.principals === undefined ? {} : { principals: options.principals }),
    ...(options.onStillHeld === undefined ? {} : { onStillHeld: options.onStillHeld }),
  });

type Stale = { readonly code: string; readonly message: string; readonly next: { readonly kind: "screenshot" }; readonly details: Record<string, unknown> };

export class DisplaySurface implements AgentSurface {
  readonly kind = "display" as const;
  private driver: DisplayDriver | undefined;
  private display: string | undefined;
  private readonly frames = new FrameStore();
  private readonly rate = new EventRate();
  /** The broker's bound on a held button, kept as well as the helper's so a helper that stopped answering is let go too (CA-K11). */
  private heldClock: NodeJS.Timeout | undefined;

  constructor(private readonly options: DisplaySurfaceOptions = {}) {}

  capabilities(): Capabilities {
    return { ...DISPLAY_CAPABILITIES };
  }

  /** Opened only through the broker, which names the display (`openDisplay`). */
  async open(_session: SessionInit): Promise<void> {
    throw new UnsupportedError("Name a display to connect to the whole screen.");
  }

  async openDisplay(options: DisplayOpen): Promise<void> {
    const platform = this.options.platform ?? hostPlatform();
    if (platform !== "linux" && platform !== "darwin") throw new UnsupportedError(NOT_ON_THIS_COMPUTER);
    let display: string | undefined;
    if (platform === "darwin") {
      // One window server, its displays named by the driver: the main one is "primary".
      display = "primary";
    } else {
      const env = this.options.env ?? process.env;
      display = options.id === "primary" ? env["DISPLAY"] : options.id;
      if (display === undefined || display === "") throw new SessionError("There is no screen to reach here: no display is set for Yam.");
    }
    const driver = (this.options.driver ?? (platform === "darwin" ? macDriver : x11Driver))({ ...options, display });
    try {
      // Started now, so a screen that cannot be reached is said as the session opens, not at its first call.
      await driver.monitors();
      // The stop chord, where the driver can register it (§8): it writes the stop itself, with the broker busy or gone.
      await driver.grabStop?.(() => undefined);
    } catch (error) {
      await driver.close().catch(() => undefined);
      throw new SessionError(error instanceof Error ? error.message : String(error));
    }
    this.driver = driver;
    this.display = display;
  }

  private ready(): DisplayDriver {
    if (this.driver === undefined) throw new SessionError("This screen session is not open.");
    return this.driver;
  }

  /**
   * The holder called: a held button's idle time starts again, here and in
   * the driver (CA-K11). The broker says so for the holder's calls only; a
   * person or another agent reading the session does not keep it down (W4-06).
   */
  touchHeld(): void {
    if (this.heldClock !== undefined) this.armHeld();
    if (this.driver?.held() !== undefined) this.driver.touchHeld?.();
  }

  osHolder(): { readonly program: string; readonly isYam: boolean } | undefined {
    return this.driver instanceof MacDriver ? holderOf(this.driver.hello) : undefined;
  }

  heldButton(): { readonly button: "left" | "middle" | "right" } | undefined {
    const held = this.driver?.held();
    return held === undefined ? undefined : { button: held.button };
  }

  async letGo(_why: string): Promise<void> {
    clearTimeout(this.heldClock);
    this.heldClock = undefined;
    const driver = this.driver;
    // The driver lets go where the button went down, Escape first where keys reach the application (design §12.1).
    if (driver?.held() !== undefined) await driver.release().catch(() => undefined);
  }

  private armHeld(): void {
    clearTimeout(this.heldClock);
    this.heldClock = setTimeout(() => void this.letGo("idle"), HELD_IDLE_MS + HELD_BROKER_MARGIN_MS);
    this.heldClock.unref?.();
  }

  displayName(): string | undefined {
    return this.display;
  }

  async close(): Promise<void> {
    const driver = this.driver;
    this.driver = undefined;
    clearTimeout(this.heldClock);
    // Its helper's standard input closes: it lets go of everything it holds, and ends (§8).
    await driver?.close();
  }

  /**
   * The windows, as §10.1 lists them: a window the guard set's `view` covers
   * with its application, title and box; every other one as not shared, with
   * nothing that says what it is or where.
   */
  async displaySnapshot(guard: DisplayGuardSet): Promise<Snapshot> {
    const driver = this.ready();
    const monitors = await driver.monitors();
    const windows = driver instanceof X11Driver || driver instanceof MacDriver ? await driver.windowsWithTitles() : await driver.windows();
    let ref = 0;
    const next = (): string => `s${String(ref++)}`;
    const lines = [`display "Primary display" [ref=${next()}]`];
    for (const monitor of monitors) {
      const { x, y, width, height } = monitor.bounds;
      lines.push(`  monitor "${monitor.name}" ${String(width)}x${String(height)} origin ${String(x)},${String(y)} [ref=${next()}]`);
    }
    for (const window of [...windows].reverse()) {
      if (!window.visible) continue;
      if (revealable(window, guard) === undefined) {
        const b = window.bounds;
        const title = (window.title ?? "").replace(/[\p{Cc}\p{Cf}"]/gu, "").slice(0, 200);
        const app = window.owner?.name ?? "an application";
        lines.push(`    window "${title}" app=${app} box=${String(b.x)},${String(b.y)},${String(b.width)},${String(b.height)}${window.focused === true ? " focused" : ""} [ref=${next()}]`);
      } else {
        lines.push(`    window (not shared) [ref=${next()}]`);
      }
    }
    const text = lines.join("\n");
    return { ref: "s0", nodes: [], text, tokensEstimate: Math.ceil(text.length / 4), hash: displayConfiguration(monitors) };
  }

  /** Without a guard set, nothing is shared: the broker hands one to `displaySnapshot`. */
  async snapshot(): Promise<Snapshot> {
    return await this.displaySnapshot(NOTHING);
  }

  /**
   * What a batch would do (design §12.1): the application under each point,
   * the one with the keyboard, what each event needs, and the text it types —
   * for the decision point to decide on and ask about. Nothing is sent.
   */
  async resolveInput(request: InputRequest): Promise<InputPlan> {
    const driver = this.ready();
    const monitors = await driver.monitors();
    const frame = this.frameFor(request.frame, monitors);
    if ("stale" in frame) return { display: this.display!, applications: [], events: [], refused: { index: 0, ...frame.stale } };
    const plan = await planBatch(request.events, {
      monitors,
      ...(frame.record === undefined ? {} : { frame: frame.record }),
      ...(await driver.focused().then(
        (focused) => (focused === undefined ? {} : { focused }),
        () => ({}),
      )),
      under: async (point) => (await driver.hitTest(point).catch(() => ({ window: undefined as WindowInfo | undefined }))).window,
      pointer: async () => await driver.pointer(),
    });
    return { ...plan, display: this.display! };
  }

  /**
   * The frame a batch's points are in: the one it named — refused when it is
   * gone, or when the display's arrangement changed since (§11.3) — or the
   * latest, or none, which only display-space points can do without.
   */
  private frameFor(id: string | undefined, monitors: readonly Monitor[]): { readonly record?: FrameRecord } | { readonly stale: Stale } {
    const display = monitors[0]?.id ?? "primary";
    this.frames.configurationIs(display, displayConfiguration(monitors));
    const record = id === undefined ? this.frames.latest(display) : this.frames.get(id);
    if (id !== undefined && record === undefined) {
      return {
        stale: {
          code: "STALE_REFERENCE",
          message:
            "That screenshot is no longer known here: it is more than ten minutes old, the display changed, or it was taken in another session. Take a new screenshot and point into it. Nothing was sent.",
          next: { kind: "screenshot" },
          details: { kind: "frame" },
        },
      };
    }
    return record === undefined ? {} : { record };
  }

  /**
   * Run a batch (design §12.1): resolved against its frame and the guard set
   * the broker made, then run in order, each event checked again where it is
   * injected. With `screenshot`, the screen is let settle and a fresh frame
   * comes back with the result (§12.5).
   */
  async input(request: InputRequest, options: { signal?: AbortSignal; guard?: DisplayGuardSet; screenshotPath?: string } = {}): Promise<InputRun> {
    const driver = this.ready();
    const guard = options.guard ?? NOTHING;
    const monitors = await driver.monitors();
    const frame = this.frameFor(request.frame, monitors);
    if ("stale" in frame) {
      const { code, message, next, details } = frame.stale;
      // Any refusal lets go of a held button, at its origin, before it is answered (CA-K11; W4-02).
      await this.letGo("refused");
      return {
        outcomes: request.events.map((event, index) =>
          index === 0 ? { index, type: event.type, status: "refused" as const, code, reason: message, next, details } : { index, type: event.type, status: "not-run" as const },
        ),
        verified: false,
      };
    }
    const ran = await runInput(driver, request.events, { monitors, ...(frame.record === undefined ? {} : { frame: frame.record }), guard, rate: this.rate, holdMs: HELD_IDLE_MS }, options.signal);
    /*
     * A refusal or a failure lets go of a held button at its origin before
     * the surface answers, the driver's own or one it never saw — the rate,
     * a point off the display (CA-K11; W4-02) — and the answer then says
     * nothing is held.
     */
    if (ran.outcomes.some((one) => one.status === "refused" || one.status === "failed")) await this.letGo("refused");
    const held = driver.held();
    clearTimeout(this.heldClock);
    this.heldClock = undefined;
    if (held !== undefined) this.armHeld();
    const result: InputRun = held === undefined ? ran : { ...ran, held: { button: held.button, letGoAfterMs: HELD_IDLE_MS } };
    if (request.screenshot !== true || options.screenshotPath === undefined) return result;
    await this.settle(driver);
    const taken = await this.frame(options.screenshotPath, { maxLongEdge: DEFAULT_MAX_LONG_EDGE, maxPixels: DEFAULT_MAX_PIXELS }, guard);
    // The cursor in the new frame's space, as the batch's own frame no longer is the latest.
    const pointer = await driver.pointer().catch(() => undefined);
    return { ...result, frame: taken, ...(pointer === undefined ? {} : { cursor: toFrame(taken, pointer) }) };
  }

  /** The screen settles (design §12.5): two looks 100 ms apart that are the same, for at most a second. */
  private async settle(driver: DisplayDriver): Promise<void> {
    const look = async (): Promise<string> => {
      const { image } = await driver.capture("primary");
      let sum = 0;
      for (let at = 0; at < image.data.length; at += 97) sum = (sum * 31 + image.data[at]!) >>> 0;
      return `${String(image.width)}x${String(image.height)}:${String(sum)}`;
    };
    const until = Date.now() + SETTLE_MAX_MS;
    let before = await look();
    while (Date.now() < until) {
      await new Promise((done) => setTimeout(done, SETTLE_GAP_MS));
      const now = await look();
      if (now === before) return;
      before = now;
    }
  }

  private async frame(path: string, request: FrameRequest, guard: DisplayGuardSet): Promise<Frame> {
    try {
      const taken = await takeFrame(this.ready(), request, guard);
      writeFileSync(path, taken.png, { mode: 0o600 });
      this.frames.add(taken.record);
      return taken.record.frame;
    } catch (error) {
      // A screen that kept changing is said so, with how many tries, and nothing was kept (§11.4).
      if (error instanceof FrameRefused) {
        if (error.reason === "changed during capture") throw new TimeoutError(error.message);
        throw new UnsupportedError(error.message);
      }
      throw error;
    }
  }

  /**
   * A masked, scaled screenshot and its frame (design §11): masked on raw
   * pixels by the guard set's `view` before anything is written to `path`,
   * which the broker chose in its own store. It becomes the latest frame.
   */
  async screenshotFrame(path: string, request: FrameRequest, options: { signal?: AbortSignal; guard?: DisplayGuardSet } = {}): Promise<Frame> {
    return await this.frame(path, request, options.guard ?? NOTHING);
  }

  async cursor(): Promise<{ x: number; y: number } | undefined> {
    return await this.ready().pointer();
  }

  /** Every screenshot of the whole screen carries its frame: the broker asks for one with `screenshotFrame`. */
  async screenshot(_path: string): Promise<void> {
    throw new UnsupportedError(POINT_AND_TYPE);
  }

  async act(_action: SurfaceAction): Promise<never> {
    throw new UnsupportedError(POINT_AND_TYPE);
  }

  async read(): Promise<unknown> {
    throw new UnsupportedError(POINT_AND_TYPE);
  }

  async check(): Promise<never> {
    throw new UnsupportedError(POINT_AND_TYPE);
  }

  async locate(): Promise<never> {
    throw new UnsupportedError(POINT_AND_TYPE);
  }

  async describe(): Promise<never> {
    throw new UnsupportedError(POINT_AND_TYPE);
  }

  async state(): Promise<SessionState> {
    return { kind: "display" };
  }

  async restore(): Promise<void> {
    throw new UnsupportedError(POINT_AND_TYPE);
  }
}

export function createDisplaySurface(options: DisplaySurfaceOptions = {}): DisplaySurface {
  return new DisplaySurface(options);
}
