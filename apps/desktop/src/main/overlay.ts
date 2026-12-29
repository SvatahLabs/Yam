/**
 * The mark on the screen while an agent drives it (PA-19, design §16.2;
 * CA-D05), without Electron.
 *
 * While an agent sends input to the screen, a click-through window over the
 * display names the agent and the stop chord. It is never in the agent's
 * screenshots: macOS and Windows keep a window out of capture when it asks
 * (`setContentProtection`); an X server cannot, and the window would be in
 * every frame the agent takes, over the application it reads. Where a
 * compositor runs, the display helper hides it for the length of each
 * screenshot (packages/adapter-display, x11-helper.ts, "Yam's mark"), by its
 * title, its owner and its empty input shape; without one Yam shows no mark
 * and says so, in Access, rather than one the agent sees.
 *
 * `index.ts` draws the window; what is here is when, with what words, and
 * where it is possible.
 */
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";

/** How long the mark stays after the last batch of input: as long as the chip says "controlling" (design §16.2). */
export const OVERLAY_SHOWN_MS = 10_000;

export type OverlayHow = { readonly shown: true } | { readonly shown: false; readonly why: string };

/**
 * The mark's title, which the X11 helper looks for beside its owner and its
 * input shape, never alone (CA-D05). The page has it too, so loading it does
 * not change it.
 */
export const OVERLAY_TITLE = "Yam mark";

/** Whether this desktop can show the mark and keep it out of screenshots: on X11, only where a compositor runs. */
export function overlayHow(platform: NodeJS.Platform, compositing = false): OverlayHow {
  if (platform === "darwin" || platform === "win32") return { shown: true };
  if (platform === "linux" && compositing) return { shown: true };
  return {
    shown: false,
    why: "On this desktop Yam cannot keep a mark on the screen out of an agent's screenshots, so it shows none while an agent works; Access and the tray say who is using the screen.",
  };
}

/*
 * Whether a compositor runs on the X display: an owner of the
 * `_NET_WM_CM_S<screen>` selection (EWMH). Electron does not say, so the
 * system's python3 asks libX11, as the display helper does, without a native
 * module; no python3, no display or no answer within a second is no.
 */
const COMPOSITOR_PROBE = [
  "import ctypes, sys",
  "x = ctypes.CDLL('libX11.so.6')",
  "x.XOpenDisplay.restype = ctypes.c_void_p",
  "x.XDefaultScreen.argtypes = [ctypes.c_void_p]",
  "x.XInternAtom.restype, x.XInternAtom.argtypes = ctypes.c_ulong, [ctypes.c_void_p, ctypes.c_char_p, ctypes.c_int]",
  "x.XGetSelectionOwner.restype, x.XGetSelectionOwner.argtypes = ctypes.c_ulong, [ctypes.c_void_p, ctypes.c_ulong]",
  "d = x.XOpenDisplay(None)",
  "if not d: sys.exit(2)",
  "print(1 if x.XGetSelectionOwner(d, x.XInternAtom(d, b'_NET_WM_CM_S%d' % x.XDefaultScreen(d), 0)) else 0)",
].join("\n");

export type CompositorAsk = (python: string, program: string, env: NodeJS.ProcessEnv) => Promise<string>;

const askPython: CompositorAsk = (python, program, env) =>
  new Promise((done, failed) => {
    execFile(python, ["-I", "-c", program], { env, timeout: 1000 }, (error, stdout) => (error === null ? done(stdout) : failed(error)));
  });

/** Whether a compositor runs on this X display; false when it cannot be told. */
export async function compositorRuns(env: NodeJS.ProcessEnv = process.env, ask: CompositorAsk = askPython, pythons: readonly string[] = ["/usr/bin/python3", "/usr/local/bin/python3", "/bin/python3"]): Promise<boolean> {
  const python = pythons.find((one) => existsSync(one));
  if (python === undefined || env["DISPLAY"] === undefined || env["DISPLAY"] === "") return false;
  const reach = { DISPLAY: env["DISPLAY"], PATH: "/usr/bin:/bin", ...(env["XAUTHORITY"] === undefined ? {} : { XAUTHORITY: env["XAUTHORITY"] }) };
  try {
    return (await ask(python, COMPOSITOR_PROBE, reach)).trim() === "1";
  } catch {
    return false;
  }
}

/**
 * The agent a batch of input comes from, by the name it is shown by: from the
 * event the broker sends before it runs, so the mark is up as it starts, and
 * the one after it, which keeps it up. An agent nobody paired is marked so, as
 * on the chip, in Access and in `yam access watch`: the name is the one it
 * gave itself, which may be any name (W4-21). A person's own input, "You
 * (terminal)" or "You (Yam)", is "You".
 */
export function overlayAgent(event: { readonly kind: string; readonly [key: string]: unknown }): string | undefined {
  if (event.kind !== "input.starting" && event.kind !== "input.dispatched") return undefined;
  const label = typeof event["by"] === "string" && event["by"] !== "" ? event["by"] : "An agent";
  const name = (label.split(" · ")[0] ?? label).replace(/\s*\((MCP|mcp)\)$/, "").trim();
  if (event["agent"] === undefined && /^You \(/.test(name)) return "You";
  const shown = name === "" || name === "an agent" ? "An agent" : name;
  return event["agent"] !== undefined && event["paired"] !== true ? `${shown} (not paired)` : shown;
}

/**
 * The point an input event from the broker drives, placed on the display
 * (PA-19; W4-69): the first pointer event's as a batch starts, the last one
 * that ran once it has. Undefined for a batch of keys alone, and for anything
 * that is not two finite numbers.
 */
export function overlayPoint(event: { readonly kind: string; readonly [key: string]: unknown }): { x: number; y: number } | undefined {
  if (event.kind !== "input.starting" && event.kind !== "input.dispatched") return undefined;
  const point = event["point"] as { x?: unknown; y?: unknown } | undefined;
  if (point === null || typeof point !== "object") return undefined;
  const { x, y } = point;
  return typeof x === "number" && typeof y === "number" && Number.isFinite(x) && Number.isFinite(y) ? { x, y } : undefined;
}

/**
 * The monitor an input event's point is on, by the driver's bounds in the
 * window system's units (W5-60): on X11 a RandR 1.5 monitor, which may be
 * half of one output that Electron counts as one display. Undefined where the
 * broker gave none, and for anything that is not four finite numbers with a
 * width and a height.
 */
export function overlayMonitor(event: { readonly kind: string; readonly [key: string]: unknown }): MarkBounds | undefined {
  if (event.kind !== "input.starting" && event.kind !== "input.dispatched") return undefined;
  return boundsOf(event["monitor"]);
}

/**
 * Every monitor the driver knows, by its bounds in the window system's units
 * (W5-67): the mark's corner is chosen so its input pixel and its border are
 * on none of them, and on X11 two of them can share one of Electron's
 * displays. What is not a monitor is left out; undefined where none is left.
 */
export function overlayMonitors(event: { readonly kind: string; readonly [key: string]: unknown }): MarkBounds[] | undefined {
  if (event.kind !== "input.starting" && event.kind !== "input.dispatched") return undefined;
  const monitors = event["monitors"];
  if (!Array.isArray(monitors)) return undefined;
  const kept = monitors.flatMap((one: unknown) => boundsOf(one) ?? []);
  return kept.length === 0 ? undefined : kept;
}

/** Four finite numbers with a width and a height, or undefined. */
function boundsOf(value: unknown): MarkBounds | undefined {
  if (value === null || typeof value !== "object") return undefined;
  const { x, y, width, height } = value as { x?: unknown; y?: unknown; width?: unknown; height?: unknown };
  const finite = (one: unknown): one is number => typeof one === "number" && Number.isFinite(one);
  return finite(x) && finite(y) && finite(width) && finite(height) && width > 0 && height > 0 ? { x, y, width, height } : undefined;
}

/**
 * A monitor's bounds in Electron's units (W5-60). macOS's driver speaks
 * points, which are Electron's; elsewhere its corner is converted as Electron
 * converts a point, and its size is over the scale of the display there.
 */
export function monitorInDips(monitor: MarkBounds, platform: NodeJS.Platform, toDip: (point: { x: number; y: number }) => { x: number; y: number }, scaleAt: (point: { x: number; y: number }) => number): MarkBounds {
  if (platform === "darwin") return monitor;
  const corner = toDip({ x: monitor.x, y: monitor.y });
  const scale = scaleAt(corner);
  const by = Number.isFinite(scale) && scale > 0 ? scale : 1;
  return { x: Math.round(corner.x), y: Math.round(corner.y), width: Math.round(monitor.width / by), height: Math.round(monitor.height / by) };
}

/**
 * The display the mark goes on (PA-19; W4-69): the driver's monitor that
 * holds the point being driven, where the broker named one and it is on the
 * screen (W5-60); else Electron's display that holds the point, or the
 * nearest where it is on none; for keys alone, the one it is on now, while
 * that is still on the screen; else the first, which the caller makes the
 * primary. Electron's displays are the screen's outputs, and on X11 one
 * output can hold two monitors, which the driver tells apart.
 */
export function markDisplayFor(point: { readonly x: number; readonly y: number } | undefined, displays: readonly MarkBounds[], last?: MarkBounds, monitor?: MarkBounds): MarkBounds | undefined {
  const onOne = (x: number, y: number): boolean => displays.some((one) => x >= one.x && y >= one.y && x < one.x + one.width && y < one.y + one.height);
  // On the screen: each of its corners on one of Electron's displays, as two monitors on one output are, and one monitor over two outputs.
  const onScreen = (box: MarkBounds): boolean => [[box.x, box.y], [box.x + box.width - 1, box.y], [box.x, box.y + box.height - 1], [box.x + box.width - 1, box.y + box.height - 1]].every(([x, y]) => onOne(x!, y!));
  if (point !== undefined && monitor !== undefined && onScreen(monitor)) return monitor;
  if (point === undefined) return (last === undefined || !onScreen(last) ? undefined : last) ?? displays[0];
  const away = (one: MarkBounds): number => {
    const dx = point.x < one.x ? one.x - point.x : point.x >= one.x + one.width ? point.x - (one.x + one.width - 1) : 0;
    const dy = point.y < one.y ? one.y - point.y : point.y >= one.y + one.height ? point.y - (one.y + one.height - 1) : 0;
    return dx * dx + dy * dy;
  };
  return [...displays].sort((a, b) => away(a) - away(b))[0];
}

/**
 * The stop chord as the mark says it: in the words the app's Access, the
 * cockpit and the watch say it, screens' stopKeysShown (W5-272). At the mark's
 * 14 px, ⎋ read as a circular arrow (W4-108), and the modifiers' glyphs as
 * "^⌥⇧⊘" (W5-152). Written here rather than imported: the main process does
 * not bundle screens, and importing it for one string drew in all of it
 * (600 KB); overlay.test.ts holds the two the same.
 */
export function markChord(platform: NodeJS.Platform): string {
  return platform === "darwin" ? "Control-Option-Shift-Escape" : "Ctrl+Alt+Shift+Esc";
}

/**
 * What a promise of a stop says while the stop keys are not Yam's: screens'
 * `stopKeysWords(chord).stops`, which overlay.test.ts holds the same (W5-1071).
 */
export const STOP_ON_THE_CHIP = "Stop on the chip stops it.";

/**
 * What the mark promises while the stop keys are not Yam's and no chip is on
 * the screen: Yam's window minimised, or hidden on a desktop with no tray
 * (W5-1416). It said "Stop on the chip stops it." with no chip anywhere.
 */
export const STOP_WITH_NO_CHIP = "Open Yam and press Stop to stop it.";

/** A window the chip is drawn in: Yam's own, or the small one. */
export interface ChipWindow {
  isDestroyed(): boolean;
  isVisible(): boolean;
  isMinimized(): boolean;
}

/** Whether a chip is on the screen: one of Yam's windows that draw it is shown and not minimised (W5-1416). */
export function chipOnScreen(windows: readonly (ChipWindow | undefined)[]): boolean {
  return windows.some((one) => one !== undefined && !one.isDestroyed() && one.isVisible() && !one.isMinimized());
}

/**
 * What the mark says. `chipShown` false while no chip is on the screen (W5-1416). `keysYams` false while the stop keys are not Yam's — not
 * registered, or GNOME's own shortcut on them (W5-1061): the mark said
 * "Ctrl+Alt+Shift+Esc stops it." while those keys stopped nothing (W5-1071).
 */
export function overlayWords(agent: string, waits?: MarkWaits, keysYams = true, chipShown = true): string {
  return `${inputLine(agent, waits)} ${stopLine(keysYams, chipShown)}`;
}

const stopLine = (keysYams: boolean, chipShown: boolean): string => (keysYams ? `${markChord(process.platform)} stops it.` : chipShown ? STOP_ON_THE_CHIP : STOP_WITH_NO_CHIP);

function inputLine(agent: string, waits?: MarkWaits): string {
  // An act that waits is not using the screen yet (W5-1046): it says what it waits for, in the chip's words.
  if (waits === "hands") return `${agent} waits for your hands.`;
  if (waits === "program") return `${agent} waits until the keyboard and mouse are left alone.`;
  return `${agent} ${agent === "You" ? "are" : "is"} using this screen.`;
}

/* ── the sign while an agent watches (live view) ─────────────────────────── */

/** How long the words stay after a clip, in the past tense: a clip can be over before anyone has read them. */
export const LIVE_SAID_AFTER_MS = 5_000;
/** How long after a clip's own seconds its words go, when nothing said that it ended: the broker is gone. */
export const LIVE_OVERDUE_MS = 20_000;
/** The most clips named on the sign, a line each; the rest are counted. */
export const LIVE_LINES = 3;

/** One clip, as the sign shows it. */
interface LiveShown {
  readonly clip: string;
  readonly agent: string;
  readonly applications: string;
  readonly display: number;
  readonly until: number;
}

/** What the sign says now of clips: its lines, and, while one runs, the display it has to be on. */
export interface LiveSays {
  readonly lines: readonly string[];
  /** The display being watched, by the system's id; undefined once every clip is over and only the past is said. */
  readonly display: number | undefined;
  /** When the words change with no event to say so. */
  readonly recheckAt: number;
}

/** A name on the sign, short enough that its words stay in the strip the capture helper looks at. */
const shortName = (name: string): string => (name.length > 40 ? `${name.slice(0, 39)}…` : name);
const listed = (names: readonly string[]): string => (names.length < 2 ? (names[0] ?? "this screen") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]!}`);

/**
 * The clips the broker tells of, for the sign. An agent the person paired is
 * named as they named it; any other is "An agent (not paired)", whatever it
 * calls itself, since the sign is the one thing that says who is watching.
 */
export function liveTracker(now: () => number = Date.now): {
  /** True when the event changed what the sign says. */
  see(event: { readonly kind: string; readonly [key: string]: unknown }): boolean;
  says(): LiveSays | undefined;
  /** The clips running now, and the display each is of. */
  running(): ReadonlyArray<{ readonly clip: string; readonly display: number }>;
} {
  const running = new Map<string, LiveShown>();
  let over: LiveShown[] = [];
  const tidy = (): void => {
    for (const [clip, one] of running) if (one.until <= now()) running.delete(clip);
    over = over.filter((one) => one.until > now());
  };
  return {
    see(event) {
      if (event.kind === "access.stopped") {
        if (running.size === 0) return false;
        running.clear();
        return true;
      }
      if (event.kind !== "live.starting" && event.kind !== "live.ended") return false;
      const { clip, display, seconds } = event;
      if (typeof clip !== "string" || typeof display !== "number") return false;
      const by = typeof event["by"] === "string" ? event["by"] : "";
      const name = (by.split(" · ")[0] ?? by).replace(/\s*\((MCP|mcp)\)$/, "").trim();
      const applications = Array.isArray(event["applications"]) ? event["applications"].filter((one): one is string => typeof one === "string") : [];
      const shown = { clip, display, agent: event["paired"] === true && name !== "" ? shortName(name) : "An agent (not paired)", applications: listed(applications.map(shortName)) };
      if (event.kind === "live.starting") {
        running.set(clip, { ...shown, until: now() + (typeof seconds === "number" && Number.isFinite(seconds) ? seconds * 1_000 : 0) + LIVE_OVERDUE_MS });
        return true;
      }
      const was = running.delete(clip);
      if (event["watched"] !== true) return was;
      over = [...over, { ...shown, until: now() + LIVE_SAID_AFTER_MS }];
      return true;
    },
    says() {
      tidy();
      const all = [...[...running.values()].map((one) => `${one.agent} is watching ${one.applications}.`), ...over.map((one) => `${one.agent} watched ${one.applications}.`)];
      if (all.length === 0) return undefined;
      const rest = all.length - LIVE_LINES;
      return {
        lines: rest > 0 ? [...all.slice(0, LIVE_LINES), `And ${String(rest)} more.`] : all,
        display: [...running.values()][0]?.display,
        recheckAt: Math.min(...[...running.values(), ...over].map((one) => one.until)),
      };
    },
    running() {
      tidy();
      return [...running.values()].map(({ clip, display }) => ({ clip, display }));
    },
  };
}

/**
 * The mark's words, a line each: who watches first, then who sends input, then
 * how to stop them. Where only the past is said there is nothing to stop.
 */
export function markLines(live: LiveSays | undefined, input: { readonly agent: string; readonly waits?: MarkWaits } | undefined, keysYams = true, chipShown = true): string[] {
  if (live === undefined) return input === undefined ? [] : [overlayWords(input.agent, input.waits, keysYams, chipShown)];
  const lines = [...live.lines, ...(input === undefined ? [] : [inputLine(input.agent, input.waits)])];
  if (live.display === undefined && input === undefined) return lines;
  const stops = stopLine(keysYams, chipShown);
  return lines.length === 1 ? [`${lines[0]!} ${stops}`] : [...lines, stops];
}

/** The mark's window as the capture helper looks for it: the number in Electron's "window:<id>:0". */
export function markWindowId(source: string): number | undefined {
  const id = Number(/^window:(\d+):/.exec(source)?.[1]);
  return Number.isSafeInteger(id) && id > 0 ? id : undefined;
}

/** What an act the mark names waits for before it goes ahead: the person's hands, or another program's input (W5-419, W4-51). */
export type MarkWaits = "hands" | "program";
/** What the mark says: who, and whether it waits; or that it comes down, since the act it waited for sent nothing. */
export type MarkSays = { readonly agent: string; readonly waits?: MarkWaits } | "hide";

/**
 * What the mark says as the broker's events come (W5-1046). An act a person
 * allowed waits out their hands (W5-419): the chip said "claude-code: waits
 * for your hands" while the mark said "claude-code (not paired) is using this
 * screen". It says the act waits from the session's pause — a batch that
 * starts while the session is paused, or the row that says an allowed act
 * waits — for as long as the pause lasts, and "is using this screen" once the
 * pause ends or the input is sent. A waiting act that ran out, or that the
 * person took back, sent nothing: the mark comes down. Undefined: the mark is
 * left as it is.
 */
export function markTracker(now: () => number = Date.now): { see(event: { readonly kind: string; readonly [key: string]: unknown }): MarkSays | undefined } {
  const paused = new Map<string, { until: number; waits: MarkWaits }>();
  let current: { session: string | undefined; agent: string; waits: MarkWaits | undefined } | undefined;
  const pauseOf = (session: string | undefined): MarkWaits | undefined => {
    const pause = session === undefined ? undefined : paused.get(session);
    return pause !== undefined && pause.until > now() ? pause.waits : undefined;
  };
  const says = (): MarkSays => (current?.waits === undefined ? { agent: current?.agent ?? "An agent" } : { agent: current.agent, waits: current.waits });
  return {
    see(event) {
      const session = typeof event["session"] === "string" ? event["session"] : undefined;
      if (event.kind === "access.stopped") {
        paused.clear();
        current = undefined;
        return undefined;
      }
      const agent = overlayAgent(event);
      if (agent !== undefined) {
        current = { session, agent, waits: event.kind === "input.starting" && agent !== "You" ? pauseOf(session) : undefined };
        return says();
      }
      if (event.kind !== "display.person" || session === undefined) return undefined;
      const until = typeof event["pausedUntil"] === "string" ? Date.parse(event["pausedUntil"]) : Number.NaN;
      const waits: MarkWaits = event["by"] === "another-program" ? "program" : "hands";
      if (Number.isNaN(until)) paused.delete(session);
      else paused.set(session, { until, waits });
      const allowed = event["allowed"];
      if (allowed !== null && typeof allowed === "object" && pauseOf(session) !== undefined) {
        current = { session, agent: overlayAgent({ ...(allowed as Record<string, unknown>), kind: "input.starting" }) ?? "An agent", waits: pauseOf(session) };
        return says();
      }
      if (current === undefined || current.session !== session || current.waits === undefined) return undefined;
      if (event["notRun"] !== undefined) {
        current = undefined;
        return "hide";
      }
      current = { ...current, waits: pauseOf(session) };
      return says();
    },
  };
}

/** What showing the mark needs of its window: Electron's BrowserWindow, or a stand-in in a test. */
export type MarkWindow = {
  isDestroyed(): boolean;
  isVisible(): boolean;
  loadURL(url: string): Promise<void>;
  showInactive(): void;
  setIgnoreMouseEvents(ignore: boolean): void;
};

/**
 * Loads the mark's words into its window and shows it without taking the
 * keyboard: loaded again only when the words change, so a batch every second
 * does not redraw it. `shown` is told when it appears, and `up` each time,
 * once these words are on the screen: a live clip waits for that.
 */
export function markShower(window: MarkWindow): (words: string, shown: () => void, up?: () => void) => void {
  let says: string | undefined;
  let loaded: Promise<void> = Promise.resolve();
  return (words, shown, up) => {
    // A batch while the words load waits for the same load: shown before its page had loaded, the mark took every click (W4-48).
    if (says !== words) loaded = window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(overlayPage(words))}`);
    says = words;
    void loaded.then(() => {
      if (window.isDestroyed()) return;
      const appearing = !window.isVisible();
      if (appearing) window.showInactive();
      // Click-through once shown and loaded, each time: on X11 a window shown or loaded since has the whole screen as its input shape (W4-48).
      window.setIgnoreMouseEvents(true);
      if (appearing) shown();
      if (says === words) up?.();
    }, () => undefined);
  };
}

/** What placing the mark needs of its window: Electron's BrowserWindow, or a stand-in in a test. */
export type MarkPlacing = {
  getBounds(): MarkBounds;
  setBounds(bounds: MarkBounds): void;
};

/**
 * Gives the mark's new window the bounds it was asked for (W5-181). Chromium
 * fits a window it creates into the work area of its display, and on X11
 * makes one of a display's own size a pixel smaller each way, so that no
 * window manager takes it for full screen; it fits no later setBounds. On X11
 * the mark is a row or a column larger than the monitor it covers
 * (markBounds), so over a display no larger than that monitor it was cut:
 * - in two monitors side by side on one output (3840×1080), the mark asked
 *   for 1920×1081 at 1920,-1 was 1920×1080, with or without a window
 *   manager, and the monitor's bottom row had no border until the mark moved
 *   to the other monitor and back, with setBounds;
 * - on one monitor to an output, 1280×800, it was 1279×799 at -1,-1 at every
 *   show, since nothing moved it: the two right columns and the two bottom
 *   rows had no border (wave 4's verification).
 * Set again only where it differs: on X11 each resize undoes the
 * click-through (W5-66).
 */
export function placeNewMark(window: MarkPlacing, asked: MarkBounds): void {
  const now = window.getBounds();
  if (now.x !== asked.x || now.y !== asked.y || now.width !== asked.width || now.height !== asked.height) window.setBounds(asked);
}

/** What keeping the mark click-through needs of its window: its own events, as Electron's BrowserWindow gives them. */
export type MarkWindowEvents = {
  on(event: "move" | "resize" | "show", listener: () => void): unknown;
  isDestroyed(): boolean;
  setIgnoreMouseEvents(ignore: boolean): void;
};

/**
 * Keeps the mark click-through on X11 (W5-66). Electron's own handling of a
 * move, a resize or a show, a moment after it, gives the window the whole of
 * itself as its input shape again, undoing the click-through set with it. A
 * mark moved to another monitor while shown took every click there for the
 * ten seconds it stayed: a person's went to the mark, and an agent's was
 * refused, "Something else is at that point", then "a window no agent may
 * use". So after each of those events the mark is made click-through
 * again: a task later, once Electron has handled the event, and then at
 * 10, 25, 50 and 250 ms and a second, for the server's answer to a resize
 * that leaves the window where it was, which comes later still with no
 * event of its own (a monitor taken away under a mark at the origin): an
 * agent's click in that moment is refused, "Something else is at that
 * point", and nothing is sent. Elsewhere click-through holds through them.
 */
export const CLICK_THROUGH_AGAIN_MS: readonly number[] = [0, 10, 25, 50, 250, 1000];
export function keepClickThrough(
  window: MarkWindowEvents,
  platform: NodeJS.Platform,
  later: (run: () => void) => void = (run) => {
    for (const ms of CLICK_THROUGH_AGAIN_MS) setTimeout(run, ms);
  },
): void {
  if (platform !== "linux") return;
  for (const event of ["move", "resize", "show"] as const) {
    window.on(event, () =>
      later(() => {
        if (!window.isDestroyed()) window.setIgnoreMouseEvents(true);
      }),
    );
  }
}

/** A rectangle in the desktop's coordinates, as Electron gives a display's bounds. */
export type MarkBounds = { readonly x: number; readonly y: number; readonly width: number; readonly height: number };

/**
 * Where the mark's window goes over a display. On X11, Electron makes a window
 * click-through with an input shape of one pixel at its top-left, so on Linux
 * the mark starts a pixel above and left of the display, and that pixel is off
 * it: at the display's own corner it took a person's click, and refused an
 * agent's (W4-82). The helper samples only what is on the screen of it.
 *
 * And off every other display (W4-114): with one up and to the left, the pixel
 * above and left was that display's bottom-right corner, and took a person's
 * click there. So the mark starts a pixel above, or a pixel left, where that
 * pixel is on no display. With a display on each of the three sides of the
 * corner none is, and it starts above and left, as it did: another display's
 * corner, never this one's.
 *
 * Of those, the one whose extra row and column are on no display either
 * (W5-167): with a monitor beside the drawn one — the other half of an output
 * that holds two, or another output — a column to the left was drawn down
 * that monitor's edge.
 *
 * Judged against the driver's monitors where the broker sent them (W5-67),
 * since on X11 Electron's displays are outputs and one output can hold two
 * monitors: with one up and to the left of the other on a single output,
 * every pixel round the drawn one's corner was on that output, and the mark
 * took the pixel on the other monitor's corner. The input pixel is then off
 * every monitor, and so is the extra row or column where a corner allows;
 * of those, the corner off Electron's displays as well.
 */
export function markBounds(display: MarkBounds, platform: NodeJS.Platform, displays: readonly MarkBounds[] = [display], monitors: readonly MarkBounds[] = []): MarkBounds {
  if (platform !== "linux") return display;
  const driver = monitors.length > 0 ? monitors : displays;
  const onOne = (boxes: readonly MarkBounds[], x: number, y: number): boolean => boxes.some((one) => x >= one.x && y >= one.y && x < one.x + one.width && y < one.y + one.height);
  // Whether any box has a pixel in the columns x0..x1 and the rows y0..y1.
  const meets = (boxes: readonly MarkBounds[], x0: number, y0: number, x1: number, y1: number): boolean =>
    boxes.some((one) => one.x <= x1 && x0 < one.x + one.width && one.y <= y1 && y0 < one.y + one.height);
  // Whether the extra column or row a corner adds has a pixel on one of the boxes.
  const edgeOn = (boxes: readonly MarkBounds[], [dx, dy]: readonly [number, number]): boolean =>
    (dx !== 0 && meets(boxes, display.x - 1, display.y - dy, display.x - 1, display.y + display.height - 1)) || (dy !== 0 && meets(boxes, display.x - dx, display.y - 1, display.x + display.width - 1, display.y - 1));
  const off = ([[1, 1], [0, 1], [1, 0]] as const).filter(([dx, dy]) => !onOne(driver, display.x - dx, display.y - dy));
  // In this order of weight: the border on a monitor, the input pixel on one of Electron's displays, the border on one. The first corner wins a tie.
  const cost = (corner: readonly [number, number]): number =>
    (edgeOn(driver, corner) ? 4 : 0) + (onOne(displays, display.x - corner[0], display.y - corner[1]) ? 2 : 0) + (edgeOn(displays, corner) ? 1 : 0);
  const [left, up] = off.reduce<readonly [number, number] | undefined>((best, one) => (best === undefined || cost(one) < cost(best) ? one : best), undefined) ?? [1, 1];
  return { x: display.x - left, y: display.y - up, width: display.width + left, height: display.height + up };
}

const escape = (text: string): string => text.replace(/[&<>"']/g, (one) => `&#${String(one.charCodeAt(0))};`);

/**
 * The mark's page: a border round the display and the words at its top, with
 * no script, so the window needs no preload and runs nothing. The words sit on
 * an opaque plate, never on what is behind the window, so they read over any
 * screen; white on #c2410c is 5.2:1 (AA). It was #d9480f, 4.3:1 (W4-67).
 */
export function overlayPage(words: string): string {
  return [
    "<!doctype html><html><head><meta charset=\"utf-8\">",
    `<title>${OVERLAY_TITLE}</title>`,
    "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'\">",
    "<style>html,body{margin:0;height:100%;background:transparent;overflow:hidden;font:600 14px system-ui,sans-serif}",
    "body{box-sizing:border-box;border:4px solid #c2410c}",
    "p{position:absolute;top:0;left:50%;transform:translateX(-50%);width:max-content;max-width:90%;box-sizing:border-box;text-align:center;overflow-wrap:anywhere;margin:0;padding:6px 14px;background:#c2410c;color:#fff;border-radius:0 0 8px 8px}</style>",
    `</head><body><p>${words.split("\n").map(escape).join("<br>")}</p></body></html>`,
  ].join("");
}
