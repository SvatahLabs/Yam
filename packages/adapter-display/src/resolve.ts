/**
 * Resolved first, then run (computer-control design §12.1).
 *
 * Before any event is injected the whole batch is resolved: every point
 * mapped from its frame to the display and checked to be on it, the
 * application the frame recorded at each point kept beside it for the
 * staleness check at injection (§11.3), every key name parsed, and what each
 * event needs beyond pointing and typing — `input.system` for a reserved
 * chord, `clipboard.read` for a paste chord and a middle click (which pastes
 * on X11 and in some Mac applications), `clipboard.write` for copy and cut —
 * checked against the guard set. If anything is wrong, nothing is sent: the
 * first event that is wrong is refused and every other is `not-run`.
 */
import type { DisplayPoint as WirePoint, InputEvent, InputModifier, InputOutcome } from "@svatah/yam-schema";
import { applicationOf, inFrame, monitorCalled, onMonitor, toDisplay, toFrame, windowAt, type FrameRecord } from "./frames.js";
import { MODIFIER_KEYSYMS, UnknownKey, chordNeeds, keysymOf, modifierOf, parseChord, parseKeys } from "./keys.js";
import { PRODUCT } from "./product.js";
import type { GuardSet } from "./scope.js";
import type { InputHit, InputPlan, InputRun, PlannedApplication } from "@svatah/yam-surface";
import type { DisplayDriver, DriverBatch, DriverEvent, Expectation, HitTest } from "./driver.js";
import type { DisplayPoint, Monitor, WindowInfo } from "./types.js";

export interface ResolveContext {
  readonly monitors: readonly Monitor[];
  /** The frame the batch's points are in: the one it names, or the latest. */
  readonly frame?: FrameRecord;
  readonly guard: GuardSet;
  /** Compare the window under a point, not only its application (design §11.3). */
  readonly strict?: boolean;
  /**
   * The one monitor the session holds (W5-300), `monitors` being it alone:
   * a point anywhere else is refused, saying which monitor that is.
   */
  readonly holds?: string;
  /** The frame's points the platform's own hit test looks through another program's window at, and to what (`lookThrough`; W5-20). */
  readonly through?: ReadonlyMap<string, WindowInfo>;
  /**
   * The session's platform (`darwin`, `linux`, `win32`): which chords its
   * system keeps for itself (`chordNeeds`), so the plan the decision point
   * judges and the batch the driver posts say the same. Left out, every
   * platform's are.
   */
  readonly platform?: string;
  /** The name a refusal's sentence says; "Yam" when left out (`productName`). */
  readonly product?: string;
}

/** A display point as `through` keys it. */
const pointKey = (point: DisplayPoint): string => `${String(point.x)},${String(point.y)}`;

/** The window of a frame's table at a display point: the one the hit test looks through to there (W5-20), or the topmost. */
function frameWindowAt(ctx: Pick<ResolveContext, "frame" | "through">, at: DisplayPoint): WindowInfo | undefined {
  return ctx.through?.get(pointKey(at)) ?? (ctx.frame === undefined ? undefined : windowAt(ctx.frame.windows, at));
}

/**
 * The window table now as a frame reads it (W5-570), for a driver whose
 * listing has no shapes and whose capture reads each from its pixels (macOS:
 * `shapesFromCapture`). A window the frame shaped keeps that shape while its
 * box is the one the frame had. A window above the applications over a
 * quarter of a monitor or more, whose shape no frame read — Notification
 * Center's, come since the screenshot with a banner in it — is left out: it
 * may paint nothing at a point, and the helper's hit test, where the batch is
 * sent, says what is there (§12.4). Read as listed, the Dock's window over the
 * whole display was the window at every point, and every first point into a
 * frame was refused stale.
 */
export function asFramed(now: readonly WindowInfo[], framed: readonly WindowInfo[], monitors: readonly Monitor[]): WindowInfo[] {
  const sameBox = (a: WindowInfo["bounds"], b: WindowInfo["bounds"]): boolean => a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
  const covered = (box: WindowInfo["bounds"], monitor: Monitor): number => {
    const width = Math.min(box.x + box.width, monitor.bounds.x + monitor.bounds.width) - Math.max(box.x, monitor.bounds.x);
    const height = Math.min(box.y + box.height, monitor.bounds.y + monitor.bounds.height) - Math.max(box.y, monitor.bounds.y);
    return width > 0 && height > 0 ? width * height : 0;
  };
  return now.flatMap((row) => {
    if (row.shape !== undefined) return [row];
    const was = framed.find((one) => one.id === row.id && sameBox(one.bounds, row.bounds));
    if (was?.shape !== undefined) return [{ ...row, shape: was.shape }];
    if (was === undefined && row.overrideRedirect && monitors.some((monitor) => covered(row.bounds, monitor) * 4 >= monitor.bounds.width * monitor.bounds.height)) return [];
    return [row];
  });
}

const sameProcess = (a: WindowInfo["owner"], b: WindowInfo["owner"]): boolean => a !== undefined && b !== undefined && a.pid === b.pid && a.start === b.start;

/**
 * Where a driver's table cannot say a window takes no input (macOS: W5-20,
 * the owner, 2026-11-01: "Look through such windows"), the frame's points it
 * looks through: each point of the batch whose topmost window in the frame
 * belongs to another program than the window the platform's own hit test
 * names there now, mapped to that window — only when it is in the frame's
 * table under the topmost one at that point, the same window and the same
 * process, as the topmost of that process's windows there. A hit test that
 * cannot answer, fails, or names anything else maps nothing: the point stays
 * on the topmost window, refused there unless its program is allowed. Asked
 * when the batch is planned and again when it is sent, where the helper's
 * guard then checks the hit at each event, as it always has (§12.4). The
 * frame's table is not changed: the overlay stays masked (§11.4).
 */
export async function lookThrough(
  events: readonly InputEvent[],
  ctx: Pick<ResolveContext, "monitors" | "frame">,
  driver: Pick<DisplayDriver, "hitTest" | "looksThrough">,
): Promise<ReadonlyMap<string, WindowInfo> | undefined> {
  const frame = ctx.frame;
  if (driver.looksThrough !== true || frame === undefined) return undefined;
  const points: WirePoint[] = events.flatMap((event) => (event.type === "drag" ? [event.from, event.to] : "at" in event && event.at !== undefined ? [event.at] : []));
  const through = new Map<string, WindowInfo>();
  const asked = new Set<string>();
  for (const point of points) {
    const placed = placePoint(point, ctx);
    if ("refused" in placed) continue;
    const key = pointKey(placed.at);
    if (asked.has(key)) continue;
    asked.add(key);
    const top = windowAt(frame.windows, placed.at);
    if (top?.owner === undefined) continue;
    const named = (await driver.hitTest(placed.at).catch(() => undefined))?.window;
    if (named?.owner === undefined || named.owner.pid === top.owner.pid) continue;
    const below = frame.windows.slice(0, frame.windows.indexOf(top)).filter((one) => sameProcess(one.owner, named.owner));
    const under = windowAt(below, placed.at);
    if (under !== undefined && under.id === named.id) through.set(key, under);
  }
  return through.size === 0 ? undefined : through;
}

export interface Refusal {
  readonly index: number;
  readonly code: "INVALID_ARGUMENT" | "PERMISSION_REQUIRED" | "STALE_REFERENCE" | "RATE_LIMITED";
  readonly message: string;
  readonly next?: { readonly kind: "screenshot" };
  readonly details?: Readonly<Record<string, unknown>>;
}

export type Resolved = { readonly batch: DriverBatch } | { readonly refused: Refusal };

class Refused extends Error {
  constructor(readonly refusal: Omit<Refusal, "index">) {
    super(refusal.message);
  }
}

const modifiers = (names: readonly InputModifier[] | undefined): string[] => (names ?? []).map((one) => MODIFIER_KEYSYMS[one]);

function needs(guard: GuardSet, permissions: ReadonlyArray<"input.system" | "clipboard.read" | "clipboard.write">, what: string): void {
  const missing = permissions.filter((one) => (one === "input.system" ? guard.system !== true : one === "clipboard.read" ? guard.clipboardRead !== true : guard.clipboardWrite !== true));
  if (missing.length === 0) return;
  const words: Record<string, string> = {
    "input.system": "press keys the system or the window manager uses for itself",
    "clipboard.read": "read the clipboard",
    "clipboard.write": "change the clipboard",
  };
  throw new Refused({
    code: "PERMISSION_REQUIRED",
    message: `${what} needs permission to ${missing.map((one) => words[one]).join(" and ")}. Nothing was sent.`,
    details: { kind: "grant", permissions: missing },
  });
}

function keysOf(text: string, product: string | undefined): string[][] {
  try {
    return parseKeys(text).map((chord) => [...chord]);
  } catch (error) {
    if (error instanceof UnknownKey) throw new Refused({ code: "INVALID_ARGUMENT", message: new UnknownKey(error.key, error.suggestions, product).message, details: { key: error.key, suggestions: error.suggestions } });
    throw error;
  }
}

function oneKey(text: string, product: string | undefined): string {
  try {
    const chord = parseChord(text);
    if (chord.length !== 1) throw new Refused({ code: "INVALID_ARGUMENT", message: `"${text}" is a chord; press and release one key at a time. Nothing was sent.` });
    return chord[0]!;
  } catch (error) {
    if (error instanceof UnknownKey) throw new Refused({ code: "INVALID_ARGUMENT", message: new UnknownKey(error.key, error.suggestions, product).message, details: { key: error.key, suggestions: error.suggestions } });
    throw error;
  }
}

/**
 * The modifiers a batch holds down with `keyDown`, in the order pressed, joined to a chord: a chord's
 * other keys can come from an earlier event. `ctrl+alt+t` is the same chord whether one `key` event
 * presses it or `keyDown ctrl`, `keyDown alt` and `key t` do, and it needs the same permission.
 */
function withHeld(held: readonly string[], chord: readonly string[]): string[] {
  return [...held.filter((one) => !chord.includes(one)), ...chord];
}
/**
 * A chord the computer keeps for itself (`input.system`, `chordNeeds`): the
 * driver posts it where the operating system acts on it — on macOS the HID
 * event tap, never the pid that has the keyboard, which keeps Command-Space
 * from Spotlight (YB-29) — and judges it by no window, as it reaches none.
 * Only the session's platform's: Command-R on macOS is an application's key,
 * which goes to the window with the keyboard and is judged there.
 */
const isSystem = (chord: readonly string[], platform: string | undefined): boolean => chordNeeds(chord, platform).includes("input.system");
const heldWords = (held: readonly string[]): string => held.map((one) => modifierOf(one) ?? one).join("+");
const asked = (text: string, held: readonly string[]): string => (held.length === 0 ? `"${text}"` : `"${text}" with ${heldWords(held)} held down`);

/** The display point a wire point means, and what the frame recorded there. */
/** A point off the one monitor a session holds (W5-300), in the words that say which. */
function offHeld(holds: string, point: DisplayPoint): Refused {
  return new Refused({
    code: "INVALID_ARGUMENT",
    message: `This session holds the display ${holds} alone, and (${String(point.x)}, ${String(point.y)}) is not on it. Point into a screenshot of this session. Nothing was sent.`,
    next: { kind: "screenshot" },
    details: { kind: "monitor", display: holds },
  });
}

/**
 * A pointer event that names no point acts where the display's one pointer
 * is (W5-510): in a session that holds one monitor, refused when that is off
 * it, before anyone is asked and before anything is sent, saying where it is.
 * A point earlier in the batch puts the pointer where `place` held it, on the
 * monitor, so only the pointer act before any point is asked about.
 */
export async function pointerOffHeld(events: readonly InputEvent[], ctx: Pick<ResolveContext, "monitors" | "holds" | "product">, pointer: (() => Promise<DisplayPoint>) | undefined): Promise<Refusal | undefined> {
  if (ctx.holds === undefined) return undefined;
  for (const [index, event] of events.entries()) {
    if (!POINTER_EVENTS.has(event.type)) continue;
    if (event.type === "drag" || ("at" in event && event.at !== undefined)) return undefined;
    const at = await pointer?.().catch(() => undefined);
    const monitor = ctx.monitors.find((one) => one.id === ctx.holds);
    if (at !== undefined && monitor !== undefined && onMonitor(monitor, at)) return undefined;
    const where = at === undefined ? `${ctx.product ?? PRODUCT} cannot tell where the pointer is` : `the pointer is at (${String(at.x)}, ${String(at.y)}), which is not on it`;
    return {
      index,
      code: "INVALID_ARGUMENT",
      message: `This session holds the display ${ctx.holds} alone, and ${where}. Point into a screenshot of this session, or move the pointer onto it first. Nothing was sent.`,
      next: { kind: "screenshot" },
      details: { kind: "monitor", display: ctx.holds },
    };
  }
  return undefined;
}

function place(point: WirePoint, ctx: ResolveContext): { at: DisplayPoint; expect?: Expectation } {
  if ("space" in point) {
    const monitor = monitorCalled(ctx.monitors, point.display);
    if (ctx.holds !== undefined && (monitor === undefined || !onMonitor(monitor, point))) throw offHeld(ctx.holds, point);
    if (monitor === undefined) throw new Refused({ code: "INVALID_ARGUMENT", message: `There is no display called ${point.display} here. Nothing was sent.` });
    if (!onMonitor(monitor, point)) throw new Refused({ code: "INVALID_ARGUMENT", message: `(${String(point.x)}, ${String(point.y)}) is not on the display. Nothing was sent.` });
    return { at: { x: point.x, y: point.y } };
  }
  const record = ctx.frame;
  if (record === undefined) {
    throw new Refused({ code: "STALE_REFERENCE", message: "There is no screenshot to point into yet. Take a screenshot, then point into it. Nothing was sent.", next: { kind: "screenshot" }, details: { kind: "frame" } });
  }
  if (!inFrame(record.frame, point)) {
    throw new Refused({ code: "INVALID_ARGUMENT", message: `(${String(point.x)}, ${String(point.y)}) is not inside the ${String(record.frame.width)}×${String(record.frame.height)} screenshot. Nothing was sent.` });
  }
  const at = toDisplay(record.frame, point);
  const monitor = monitorCalled(ctx.monitors, record.frame.display) ?? ctx.monitors[0];
  if (ctx.holds !== undefined && (monitor === undefined || !onMonitor(monitor, at))) throw offHeld(ctx.holds, at);
  if (monitor === undefined || !onMonitor(monitor, at)) {
    throw new Refused({ code: "INVALID_ARGUMENT", message: `(${String(point.x)}, ${String(point.y)}) is not on the display any more. Take a new screenshot. Nothing was sent.`, next: { kind: "screenshot" } });
  }
  const there = frameWindowAt(ctx, at);
  const owner = there?.owner;
  const expect: Expectation = {
    ...(owner === undefined ? {} : { owner: { pid: owner.pid, ...(owner.start === undefined ? {} : { start: owner.start }) } }),
    ...(ctx.strict === true ? { window: there?.id ?? "root" } : {}),
  };
  return { at, expect };
}

/**
 * One point of a frame, or of the display, in display units (CA-D06): placed
 * as a batch's points are, for the operations that name a place without
 * sending anything there — `window` and `point`.
 */
export function placePoint(point: WirePoint, ctx: Pick<ResolveContext, "monitors" | "frame">): { readonly at: DisplayPoint } | { readonly refused: Omit<Refusal, "index"> } {
  try {
    return { at: place(point, { ...ctx, guard: EVERYTHING }).at };
  } catch (error) {
    if (error instanceof Refused) return { refused: error.refusal };
    throw error;
  }
}

function resolveOne(event: InputEvent, ctx: ResolveContext, held: string[]): DriverEvent {
  switch (event.type) {
    case "move": {
      const { at, expect } = place(event.at, ctx);
      return { type: "move", at, ...(expect === undefined ? {} : { expect }) };
    }
    case "click": {
      const button = event.button ?? "left";
      if (button === "middle") needs(ctx.guard, ["clipboard.read"], "A middle click, which pastes in some applications,");
      const placed = event.at === undefined ? undefined : place(event.at, ctx);
      return { type: "click", button, count: event.count ?? 1, modifiers: modifiers(event.modifiers), ...(placed === undefined ? {} : { at: placed.at, ...(placed.expect === undefined ? {} : { expect: placed.expect }) }) };
    }
    case "down":
    case "up": {
      const button = event.button ?? "left";
      if (button === "middle") needs(ctx.guard, ["clipboard.read"], "A middle click, which pastes in some applications,");
      const placed = event.at === undefined ? undefined : place(event.at, ctx);
      return { type: event.type, button, ...(placed === undefined ? {} : { at: placed.at, ...(placed.expect === undefined ? {} : { expect: placed.expect }) }) };
    }
    case "drag": {
      const from = place(event.from, ctx);
      const to = place(event.to, ctx);
      return { type: "drag", button: "left", from: from.at, to: to.at, modifiers: modifiers(event.modifiers), ...(from.expect === undefined ? {} : { expect: from.expect }), ...(to.expect === undefined ? {} : { expectEnd: to.expect }) };
    }
    case "scroll": {
      const placed = event.at === undefined ? undefined : place(event.at, ctx);
      return { type: "scroll", direction: event.direction, amount: event.amount, modifiers: modifiers(event.modifiers), ...(placed === undefined ? {} : { at: placed.at, ...(placed.expect === undefined ? {} : { expect: placed.expect }) }) };
    }
    case "type":
      // Typed with modifiers held down, each character is a chord: ctrl held and "v" typed is a paste.
      if (held.length > 0) for (const ch of new Set(event.text)) needs(ctx.guard, chordNeeds(withHeld(held, [ch === " " ? "space" : ch]), ctx.platform), asked(event.text, held));
      return { type: "type", text: event.text };
    case "key": {
      const chords = keysOf(event.keys, ctx.product);
      for (const chord of chords) needs(ctx.guard, chordNeeds(withHeld(held, chord), ctx.platform), asked(event.keys, held));
      // Which of them the computer keeps for itself: posted where the system acts on them (YB-29).
      const system = chords.map((chord) => isSystem(withHeld(held, chord), ctx.platform));
      return { type: "key", chords, repeat: event.repeat ?? 1, ...(system.includes(true) ? { system } : {}) };
    }
    case "keyDown": {
      const keysym = oneKey(event.key, ctx.product);
      needs(ctx.guard, chordNeeds(withHeld(held, [keysym]), ctx.platform), asked(event.key, held));
      const system = isSystem(withHeld(held, [keysym]), ctx.platform);
      if (modifierOf(keysym) !== undefined && !held.includes(keysym)) held.push(keysym);
      return { type: "keyDown", keysym, ...(system ? { system: true as const } : {}) };
    }
    case "keyUp": {
      const keysym = oneKey(event.key, ctx.product);
      const at = held.indexOf(keysym);
      if (at !== -1) held.splice(at, 1);
      return { type: "keyUp", keysym };
    }
    case "hold": {
      const chord = keysOf(event.keys, ctx.product);
      if (chord.length !== 1) throw new Refused({ code: "INVALID_ARGUMENT", message: `Hold one chord at a time; "${event.keys}" is a sequence. Nothing was sent.` });
      needs(ctx.guard, chordNeeds(withHeld(held, chord[0]!), ctx.platform), asked(event.keys, held));
      return { type: "hold", keysyms: chord[0]!, durationMs: event.durationMs, ...(isSystem(withHeld(held, chord[0]!), ctx.platform) ? { system: true as const } : {}) };
    }
    case "wait":
      return { type: "wait", durationMs: event.durationMs };
  }
}

/** Resolve a batch, or refuse it before anything is sent. */
export function resolveBatch(events: readonly InputEvent[], ctx: ResolveContext): Resolved {
  const resolved: DriverEvent[] = [];
  // What keyDown holds through the batch, so a chord spelt across events is judged as the chord it is.
  const held: string[] = [];
  for (const [index, event] of events.entries()) {
    try {
      resolved.push(resolveOne(event, ctx, held));
    } catch (error) {
      if (error instanceof Refused) return { refused: { index, ...error.refusal } };
      throw error;
    }
  }
  return { batch: { events: resolved, guard: ctx.guard, typingDelayMs: TYPING_DELAY_MS } };
}

/** Every permission a batch could need beyond pointing and typing, all given: for planning, which asks rather than refuses. */
const EVERYTHING: GuardSet = { view: { all: true }, pointer: { all: true }, keyboard: { all: true }, excluded: {}, system: true, clipboardRead: true, clipboardWrite: true };

/** What one event needs beyond pointing and typing, as `resolveOne` would refuse it without. */
function needsOf(event: InputEvent, held: string[], platform: string | undefined): Array<"input.system" | "clipboard.read" | "clipboard.write"> {
  const out = new Set<"input.system" | "clipboard.read" | "clipboard.write">();
  const add = (chord: readonly string[]): void => {
    for (const one of chordNeeds(withHeld(held, chord), platform)) out.add(one);
  };
  switch (event.type) {
    case "click":
    case "down":
    case "up":
      if ((event.button ?? "left") === "middle") out.add("clipboard.read");
      break;
    case "type":
      if (held.length > 0) for (const ch of new Set(event.text)) add([ch === " " ? "space" : ch]);
      break;
    case "key":
      for (const chord of parseKeys(event.keys)) add(chord);
      break;
    case "keyDown": {
      const keysym = parseChord(event.key)[0]!;
      add([keysym]);
      if (modifierOf(keysym) !== undefined && !held.includes(keysym)) held.push(keysym);
      break;
    }
    case "keyUp": {
      const keysym = parseChord(event.key)[0]!;
      const at = held.indexOf(keysym);
      if (at !== -1) held.splice(at, 1);
      break;
    }
    case "hold":
      add(parseKeys(event.keys)[0] ?? []);
      break;
    default:
      break;
  }
  return [...out];
}

/** Who owns what a batch would touch, as the plan names it: an index into its applications, or nobody. */
export interface PlanContext extends Omit<ResolveContext, "guard"> {
  /** The window with the keyboard now: where key events before any pointer event go. */
  readonly focused?: WindowInfo;
  /** What is under a display point now: for a pointer event that names no point, where the pointer is. */
  readonly under?: (point: DisplayPoint) => Promise<WindowInfo | undefined>;
  /** Where the pointer is now, in display units. */
  readonly pointer?: () => Promise<DisplayPoint>;
  /** The window table now, as a frame records one: what the batch's first point into an old frame is checked against (W5-492). */
  readonly table?: () => Promise<readonly WindowInfo[]>;
  /** Where a button held from the last call went down (CA-K11): a release over another window drops there (W5-10). */
  readonly pressedAt?: DisplayPoint;
  /** The pointer moved, in an earlier call, while that button was held: its release drops, even over the window pressed (W5-111). */
  readonly pressedMoved?: boolean;
  /**
   * Ask the platform's hit test, at each pointer event's point, for a window
   * of another program above the applications there now (W5-571): a driver
   * whose window list has no shapes (macOS), where Notification Center's
   * window over the whole display says nothing of where a banner is.
   */
  readonly overlays?: boolean;
  /** Whether another program holds the pointer now, the driver's words if it does (W5-1418). Left out where the driver cannot tell. */
  readonly pointerHeld?: () => Promise<string | undefined>;
}

/** The events the driver refuses while another program holds the pointer (W5-1418), as its helper checks each point it sends. */
const HELD_POINTER_CHECKED: ReadonlySet<string> = new Set(["move", "click", "down", "drag", "scroll"]);

const samePoint = (a: DisplayPoint | undefined, b: DisplayPoint | undefined): boolean => a !== undefined && b !== undefined && a.x === b.x && a.y === b.y;

/**
 * What a batch would do, resolved before anything is sent (design §12.1), for
 * the decision point: the application under every point — from the frame the
 * batch points into, as the driver will check it — the application with the
 * keyboard for each key event (the focused one before any pointer event; the
 * one a pointer event lands on after it), what each event needs beyond
 * pointing and typing, and the text it types. A batch that would be refused
 * before anything is sent — no screenshot to point into, a point off the
 * frame, an unknown key — is answered refused here too, before anything is
 * asked.
 */
export async function planBatch(events: readonly InputEvent[], ctx: PlanContext): Promise<Omit<InputPlan, "display">> {
  const resolved = resolveBatch(events, { ...ctx, guard: EVERYTHING });
  if ("refused" in resolved) {
    const { index, code, message, next, details } = resolved.refused;
    return { ...(ctx.frame === undefined ? {} : { frame: ctx.frame.frame.id }), applications: [], events: [], refused: { index, code, message, ...(next === undefined ? {} : { next }), ...(details === undefined ? {} : { details }) } };
  }
  // A pointer act where the pointer is, off the one monitor the session holds: refused before anyone is asked (W5-510).
  const off = await pointerOffHeld(events, ctx, ctx.pointer);
  if (off !== undefined) {
    const { index, code, message, next, details } = off;
    return { ...(ctx.frame === undefined ? {} : { frame: ctx.frame.frame.id }), applications: [], events: [], refused: { index, code, message, ...(next === undefined ? {} : { next }), ...(details === undefined ? {} : { details }) } };
  }
  /*
   * A pointer another program holds (W5-1418), refused before anyone is
   * asked: while gnome-shell held the pointer, a plain click was refused as it
   * was sent, but a shift-click raised a request for GNOME Shell, whose window
   * had the keyboard its modifiers go to, about an act that could not run. The
   * batch's first event only, with no button of the agent's held: an Escape
   * before a later one may close the menu that holds the pointer, which the
   * helper then judges as it sends it.
   */
  const lead = events[0];
  if (lead !== undefined && HELD_POINTER_CHECKED.has(lead.type) && ctx.pressedAt === undefined && ctx.pointerHeld !== undefined) {
    const held = await ctx.pointerHeld().catch(() => undefined);
    if (held !== undefined) {
      return { ...(ctx.frame === undefined ? {} : { frame: ctx.frame.frame.id }), applications: [], events: [], refused: { index: 0, code: "HELD_BY_ANOTHER_PROGRAM", message: held, details: { event: 0, outcome: "HELD_BY_ANOTHER_PROGRAM" } } };
    }
  }
  /*
   * A point into an old frame, refused as stale before anything is asked
   * (W5-492): the helper compares what the frame recorded at a point with
   * what is there as it injects (CC-08), so a request named what the frame
   * showed — on GNOME, "gjs-console" — and the person was asked about a batch
   * the helper then refused. The batch's first event is checked here as the
   * helper will check it; a later one is the helper's alone, since the events
   * before it may change what is there. By the window table, as the frame
   * recorded it — no hit test, which macOS's may not answer (W5-20) — and not
   * where the frame looks through a window that takes no input there
   * (`through`): that point is the helper's alone.
   */
  const first = resolved.batch.events[0];
  const firstAt = first === undefined ? undefined : first.type === "drag" ? { at: first.from, expect: first.expect } : "at" in first && first.at !== undefined ? { at: first.at, expect: "expect" in first ? first.expect : undefined } : undefined;
  if (ctx.frame !== undefined && ctx.table !== undefined && firstAt?.expect !== undefined && ctx.through?.get(pointKey(firstAt.at)) === undefined) {
    const table = await ctx.table().catch(() => undefined);
    const now = table === undefined ? null : windowAt(table, firstAt.at);
    const was = firstAt.expect.owner === undefined ? undefined : `${String(firstAt.expect.owner.pid)}@${firstAt.expect.owner.start ?? "?"}`;
    const differs = now !== null && (firstAt.expect.window !== undefined ? (now?.id ?? "root") !== firstAt.expect.window : applicationOf(now) !== was);
    if (differs) {
      return {
        frame: ctx.frame.frame.id,
        applications: [],
        events: [],
        refused: { index: 0, code: "STALE_REFERENCE", message: "Something else is at that point than in the screenshot. Take a new screenshot and point into it. Nothing was sent.", next: { kind: "screenshot" }, details: { kind: "frame" } },
      };
    }
  }
  const applications: PlannedApplication[] = [];
  const indexOf = (window: WindowInfo | undefined): number | null => {
    const owner = window?.owner;
    if (owner === undefined) return null;
    const known = applications.findIndex((one) => one.pid === owner.pid && one.start === owner.start);
    // The desktop, by a window of it the batch touches: what a person calls it, the words alone (W5-412).
    if (known !== -1) {
      if (window?.desktop === true && applications[known]!.desktop !== true) applications[known] = { ...applications[known]!, desktop: true };
      return known;
    }
    applications.push({
      pid: owner.pid,
      ...(owner.start === undefined ? {} : { start: owner.start }),
      ...(owner.executable === undefined ? {} : { executable: owner.executable }),
      ...(owner.name === undefined ? {} : { name: owner.name }),
      ...(owner.script === undefined ? {} : { script: owner.script }),
      ...(owner.fingerprint === undefined ? {} : { fingerprint: owner.fingerprint }),
      ...(owner.ancestors === undefined ? {} : { ancestors: owner.ancestors }),
      ...(window?.desktop === true ? { desktop: true as const } : {}),
    });
    return applications.length - 1;
  };
  /*
   * Where the pointer will be: an event that names no point lands where the
   * events before it in the batch left the pointer, as `lookUnder` finds it,
   * and only before any of them, where it is now. Planned from where it is
   * now, `down` here, `move` there, `up` was a release where the pointer had
   * been, and a drop onto the window under the move went unseen (W5-10).
   */
  let cursor: DisplayPoint | undefined;
  const whereIs = async (point: DisplayPoint | undefined): Promise<DisplayPoint | undefined> => point ?? cursor ?? (await ctx.pointer?.());
  const windowUnder = async (point: DisplayPoint | undefined): Promise<WindowInfo | undefined> => {
    const there = await whereIs(point);
    if (there === undefined) return undefined;
    if (ctx.frame === undefined) return await ctx.under?.(there);
    const framed = frameWindowAt(ctx, there);
    // Outside the frame's region a shown window's shape was not read, and its box may be clear there: what is there now.
    return framed?.shapeUnread === true ? ((await ctx.under?.(there)) ?? framed) : framed;
  };
  /*
   * The window a button went down on, where, and whether the pointer moved
   * since. A release over another window — another application's, another
   * window of the same one, or nothing Yam can name — drops what was dragged
   * there (W5-10). So does one over the window pressed once the pointer moved
   * between them: a `move` or a `drag` in between, or the press and the
   * release at different points (W5-111, the owner, 2026-11-01: "Count it as
   * typing (Recommended)"): a terminal takes a drop of its own selection onto
   * its prompt and types it. Held from the last call: the window under where
   * it went down, and moved when the surface says the pointer moved while it
   * was held, or it is not where it went down now.
   */
  const windowKey = (window: WindowInfo | undefined): string => window?.id ?? "root";
  let pressed: { key: string; at: DisplayPoint | undefined; moved: boolean } | undefined =
    ctx.pressedAt === undefined
      ? undefined
      : {
          key: windowKey(await windowUnder(ctx.pressedAt)),
          at: ctx.pressedAt,
          moved: ctx.pressedMoved === true || (await ctx.pointer?.().then((now) => !samePoint(now, ctx.pressedAt), () => false)) === true,
        };
  /*
   * What is over each point now, by the platform's hit test (W5-571): a
   * window of another program above the applications — on macOS a
   * notification's banner, come since the screenshot or in it — and the
   * application under it there (W5-565), from the window table now as the
   * frame reads it, its windows above the applications left out. Asked once
   * a point.
   */
  const overlayTable = ctx.overlays === true ? await ctx.table?.().catch(() => undefined) : undefined;
  const looked = new Map<string, InputPlan["events"][number]["over"] | null>();
  const overAt = async (point: DisplayPoint | undefined): Promise<InputPlan["events"][number]["over"]> => {
    if (ctx.overlays !== true || point === undefined || ctx.under === undefined) return undefined;
    const key = pointKey(point);
    if (looked.has(key)) return looked.get(key) ?? undefined;
    const now = await ctx.under(point).catch(() => undefined);
    let found: InputPlan["events"][number]["over"];
    if (now?.owner !== undefined && now.overrideRedirect) {
      const above = applicationOf(now);
      const below = windowAt((overlayTable ?? ctx.frame?.windows ?? []).filter((one) => !one.overrideRedirect && one.owner !== undefined && applicationOf(one) !== above), point);
      found = { application: indexOf(now)!, beneath: below === undefined ? null : indexOf(below) };
    }
    looked.set(key, found ?? null);
    return found;
  };
  let keyboard: number | null = indexOf(ctx.focused);
  const held: string[] = [];
  const planned: Array<InputPlan["events"][number]> = [];
  for (const [index, event] of events.entries()) {
    const driven = resolved.batch.events[index]!;
    const needs = needsOf(event, held, ctx.platform);
    const base = { index, type: event.type, needs };
    switch (driven.type) {
      case "move":
      case "click":
      case "down":
      case "up":
      case "scroll": {
        const there = await whereIs(driven.at);
        const window = await windowUnder(driven.at);
        const pointer = indexOf(window);
        const modifiers = "modifiers" in driven && driven.modifiers.length > 0;
        const drop = driven.type === "up" && pressed !== undefined && (pressed.key !== windowKey(window) || pressed.moved || (there !== undefined && pressed.at !== undefined && !samePoint(there, pressed.at)));
        const over = await overAt(there);
        // Where it lands on the display, for the mark on the display being driven (PA-19; W4-69).
        planned.push({ ...base, pointer, ...(modifiers ? { keyboard } : {}), ...(driven.at === undefined ? {} : { at: driven.at }), ...(drop ? { drop: true as const } : {}), ...(over === undefined ? {} : { over }) });
        // A click gives the window it lands on the keyboard, with a window manager; without one the keyboard follows the pointer.
        if (driven.type !== "move" && driven.type !== "scroll") keyboard = pointer;
        if (driven.type === "down") pressed = { key: windowKey(window), at: there, moved: false };
        else if (driven.type === "up") pressed = undefined;
        // A move while the button is down drags; so does any event that takes the pointer elsewhere (W5-111).
        else if (pressed !== undefined && (driven.type === "move" || (there !== undefined && pressed.at !== undefined && !samePoint(there, pressed.at)))) pressed.moved = true;
        if (driven.at !== undefined) cursor = driven.at;
        break;
      }
      case "drag": {
        const start = await windowUnder(driven.from);
        const end = await windowUnder(driven.to);
        const from = indexOf(start);
        const to = indexOf(end);
        planned.push({ ...base, pointer: from, ...(driven.modifiers.length > 0 ? { keyboard } : {}), at: driven.from });
        /*
         * Both ends are checked (§12.1): the end as an event of its own, so the request names what it drops onto, and
         * whether it drops: onto another window (W5-10), or anywhere it ends but where it began (W5-111).
         */
        const drops = windowKey(start) !== windowKey(end) || !samePoint(driven.from, driven.to);
        const overFrom = await overAt(driven.from);
        const overTo = await overAt(driven.to);
        if (overFrom !== undefined) planned[planned.length - 1] = { ...planned[planned.length - 1]!, over: overFrom };
        planned.push({ ...base, pointer: to, at: driven.to, ...(drops ? { drop: true as const } : {}), ...(overTo === undefined ? {} : { over: overTo }) });
        keyboard = to;
        cursor = driven.to;
        if (pressed !== undefined) pressed.moved = true;
        break;
      }
      case "type":
        planned.push({ ...base, keyboard, text: driven.text });
        break;
      case "key":
        planned.push({ ...base, keyboard, keys: (event as Extract<InputEvent, { type: "key" }>).keys });
        break;
      case "keyDown":
      case "keyUp":
      case "hold":
        planned.push({ ...base, keyboard, keys: "key" in event ? event.key : (event as Extract<InputEvent, { type: "hold" }>).keys });
        break;
      case "wait":
        planned.push(base);
        break;
    }
  }
  return { ...(ctx.frame === undefined ? {} : { frame: ctx.frame.frame.id }), applications, events: planned };
}

/** Typing is paced (design §12.1). */
export const TYPING_DELAY_MS = 8;
/** Events a second, across calls (design §12.1). */
export const EVENTS_PER_SECOND = 50;

/** At most fifty events in any second (design §12.1). */
export class EventRate {
  private readonly sent: number[] = [];
  constructor(private readonly now: () => number = Date.now, private readonly limit = EVENTS_PER_SECOND) {}

  /** Whether `count` more events may go now; counts them when they may. */
  take(count: number): boolean {
    const now = this.now();
    while (this.sent.length > 0 && now - this.sent[0]! >= 1000) this.sent.shift();
    if (this.sent.length + count > this.limit) return false;
    for (let i = 0; i < count; i += 1) this.sent.push(now);
    return true;
  }
}

/** The outcomes of a batch refused before anything was sent. */
export function refusedOutcomes(events: readonly InputEvent[], refusal: Refusal): InputOutcome[] {
  return events.map((event, index) =>
    index === refusal.index
      ? { index, type: event.type, status: "refused", code: refusal.code, reason: refusal.message, ...(refusal.next === undefined ? {} : { next: refusal.next }), ...(refusal.details === undefined ? {} : { details: refusal.details }) }
      : { index, type: event.type, status: "not-run" },
  );
}

/**
 * Resolve and run one batch on a driver (design §12.1): what a display
 * session's `input` will do in wave 3b, behind the decision point. Answers
 * one outcome per event and where the pointer is after it, in the frame.
 */
export async function runInput(
  driver: DisplayDriver,
  events: readonly InputEvent[],
  ctx: ResolveContext & { readonly rate?: EventRate; readonly holdMs?: number; readonly person?: boolean },
  signal?: AbortSignal,
): Promise<InputRun> {
  if (ctx.rate !== undefined && !ctx.rate.take(events.length)) {
    const refusal: Refusal = { index: 0, code: "RATE_LIMITED", message: `More than ${String(EVENTS_PER_SECOND)} events in a second. Wait a moment and send the rest. Nothing was sent.` };
    return { outcomes: refusedOutcomes(events, refusal), verified: false };
  }
  // Asked again where it is sent (W5-20): what the hit test looks through now, not when the batch was planned.
  const through = await lookThrough(events, ctx, driver);
  const resolved = resolveBatch(events, through === undefined ? ctx : { ...ctx, through });
  if ("refused" in resolved) return { outcomes: refusedOutcomes(events, resolved.refused), verified: false };
  // And again at the send, where the pointer is now (W5-510).
  const off = await pointerOffHeld(events, ctx, async () => await driver.pointer());
  if (off !== undefined) return { outcomes: refusedOutcomes(events, off), verified: false };
  const looked = await lookUnder(driver, resolved.batch.events);
  // A button the batch's `down` leaves down stays down for the next call, bounded (CA-K11; design §12.1).
  const batch = { ...resolved.batch, ...(ctx.holdMs === undefined ? {} : { hold: { idleMs: ctx.holdMs } }), ...(ctx.person === true ? { person: true } : {}) };
  const outcomes = await driver.run(batch, signal);
  const pointer = await driver.pointer().catch(() => undefined);
  const cursor = pointer === undefined ? undefined : ctx.frame === undefined ? pointer : toFrame(ctx.frame.frame, pointer);
  return { outcomes, verified: false, ...(cursor === undefined ? {} : { cursor }), hits: hitsOf(outcomes, looked, ctx.frame?.frame.id) };
}

/** What was under one event before the batch ran: its point and the hit-test there, or the window with the keyboard. */
interface Looked {
  readonly point?: DisplayPoint;
  readonly hit?: HitTest;
  readonly keyboard?: WindowInfo;
}

const POINTER_EVENTS = new Set(["move", "click", "down", "up", "drag", "scroll"]);

/**
 * Hit-test every pointer event's point before the batch runs (design §15;
 * CC-13, CC-21), as the batch was resolved: a point an event names, or, for
 * one that names none, where the pointer will be after the events before it.
 * Before and not after: an event may change what is under the next one — a
 * click opens a menu — and the evidence is of what the agent pointed at. A
 * key event's is the window with the keyboard, before any click moves it.
 * A control the batch's own move reveals is recorded as its window (W4-103):
 * the batch runs whole in the helper, on X11 inside the server grab, where
 * an accessibility lookup may never be answered, so the press is not looked up
 * once the pointer is there, as a web session's is (W3B-63). Design §15 says
 * so, and that moving in one call and pressing in the next records it.
 */
/** The events whose element is recorded: what a press or a release acts on (W3B-63). */
const PRESSES: ReadonlySet<string> = new Set(["click", "down", "up", "drag"]);

async function lookUnder(driver: DisplayDriver, events: readonly DriverEvent[]): Promise<Looked[]> {
  let pointer = await driver.pointer().catch(() => undefined);
  let keyboard = await driver.focused().catch(() => undefined);
  const out: Looked[] = [];
  for (const event of events) {
    if (!POINTER_EVENTS.has(event.type)) {
      out.push(keyboard === undefined ? {} : { keyboard });
      continue;
    }
    const point = event.type === "drag" ? event.from : "at" in event && event.at !== undefined ? event.at : pointer;
    if (event.type === "drag") pointer = event.to;
    else if (point !== undefined) pointer = point;
    if (point === undefined) {
      out.push({});
      continue;
    }
    let hit = await driver.hitTest(point).catch(() => undefined);
    /*
     * A press's element, where the hit test names only the window (W3B-63's
     * X11 half): the X11 helper speaks to the X server alone, so the element
     * is asked of the driver's accessibility (AT-SPI on X11, `elementAt`),
     * here, before the batch and outside its server grab, as the macOS
     * driver's hit test asks AX. A move is not looked up: what it passes over
     * is not what it acts on, and each lookup costs the bus's round trips.
     */
    if (PRESSES.has(event.type) && hit?.window !== undefined && hit.element === undefined && hit.decoration !== true && driver.elementAt !== undefined) {
      const found = await driver.elementAt(point, hit.window).catch(() => undefined);
      if (found?.element !== undefined) hit = { ...hit, element: found.element, ...(found.actionable === undefined ? {} : { actionable: found.actionable }) };
    }
    // A click gives its window the keyboard, as the batch's plan assumes (`planBatch`).
    if ((event.type === "click" || event.type === "down" || event.type === "up") && hit?.window !== undefined) keyboard = hit.window;
    out.push({ point, ...(hit === undefined ? {} : { hit }) });
  }
  return out;
}

/**
 * The evidence beside each outcome (design §15). An event that reached an
 * application has its application, its window and the element there; one
 * that was refused or never ran keeps only the frame and the point the agent
 * sent — the window under it may be one the agent may not see, and nothing of
 * it is kept (§10.1, §11.4).
 */
function hitsOf(outcomes: readonly InputOutcome[], looked: readonly Looked[], frame: string | undefined): InputHit[] {
  return outcomes.map((outcome) => {
    const one = looked[outcome.index] ?? {};
    const base = { index: outcome.index, ...(frame === undefined ? {} : { frame }), ...(one.point === undefined ? {} : { point: { x: one.point.x, y: one.point.y } }) };
    if (outcome.status !== "succeeded") return base;
    const window = one.hit?.window ?? one.keyboard;
    const application = outcome.application !== undefined && outcome.application !== "" ? outcome.application : window?.owner?.name;
    return {
      ...base,
      ...(application === undefined ? {} : { application }),
      ...(window === undefined ? {} : { window: window.id }),
      ...(one.hit?.element === undefined ? {} : { element: one.hit.element }),
    };
  });
}

/** A key name a person typed, as the table reads it; for a test of the aliases. */
export function keyNamed(name: string): string {
  return keysymOf(name);
}
