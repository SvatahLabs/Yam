/**
 * Resolved first, then run (computer-control design §12.1).
 *
 * Before any event is injected the whole batch is resolved: every point
 * mapped from its frame to the display and checked to be on it, the
 * application the frame recorded at each point kept beside it for the
 * staleness check at injection (§11.3), every key name parsed, and what each
 * event needs beyond pointing and typing — `input.system` for a reserved
 * chord, `clipboard.read` for a paste chord and the X11 middle click,
 * `clipboard.write` for copy and cut — checked against the guard set. If
 * anything is wrong, nothing is sent: the first event that is wrong is
 * refused and every other is `not-run`.
 */
import type { DisplayPoint as WirePoint, InputEvent, InputModifier, InputOutcome, InputResult } from "@svatah/yam-schema";
import { inFrame, onMonitor, toDisplay, toFrame, windowAt, type FrameRecord } from "./frames.js";
import { MODIFIER_KEYSYMS, UnknownKey, chordNeeds, keysymOf, modifierOf, parseChord, parseKeys } from "./keys.js";
import type { GuardSet } from "./scope.js";
import type { DisplayDriver, DriverBatch, DriverEvent, Expectation } from "./driver.js";
import type { DisplayPoint, Monitor } from "./types.js";

export interface ResolveContext {
  readonly monitors: readonly Monitor[];
  /** The frame the batch's points are in: the one it names, or the latest. */
  readonly frame?: FrameRecord;
  readonly guard: GuardSet;
  /** Compare the window under a point, not only its application (design §11.3). */
  readonly strict?: boolean;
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

function keysOf(text: string): string[][] {
  try {
    return parseKeys(text).map((chord) => [...chord]);
  } catch (error) {
    if (error instanceof UnknownKey) throw new Refused({ code: "INVALID_ARGUMENT", message: error.message, details: { key: error.key, suggestions: error.suggestions } });
    throw error;
  }
}

function oneKey(text: string): string {
  try {
    const chord = parseChord(text);
    if (chord.length !== 1) throw new Refused({ code: "INVALID_ARGUMENT", message: `"${text}" is a chord; press and release one key at a time. Nothing was sent.` });
    return chord[0]!;
  } catch (error) {
    if (error instanceof UnknownKey) throw new Refused({ code: "INVALID_ARGUMENT", message: error.message, details: { key: error.key, suggestions: error.suggestions } });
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
const heldWords = (held: readonly string[]): string => held.map((one) => modifierOf(one) ?? one).join("+");
const asked = (text: string, held: readonly string[]): string => (held.length === 0 ? `"${text}"` : `"${text}" with ${heldWords(held)} held down`);

/** The display point a wire point means, and what the frame recorded there. */
function place(point: WirePoint, ctx: ResolveContext): { at: DisplayPoint; expect?: Expectation } {
  if ("space" in point) {
    const monitor = point.display === "primary" ? ctx.monitors[0] : ctx.monitors.find((one) => one.id === point.display);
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
  const monitor = ctx.monitors.find((one) => one.id === record.frame.display) ?? ctx.monitors[0];
  if (monitor === undefined || !onMonitor(monitor, at)) {
    throw new Refused({ code: "INVALID_ARGUMENT", message: `(${String(point.x)}, ${String(point.y)}) is not on the display any more. Take a new screenshot. Nothing was sent.`, next: { kind: "screenshot" } });
  }
  const there = windowAt(record.windows, at);
  const owner = there?.owner;
  const expect: Expectation = {
    ...(owner === undefined ? {} : { owner: { pid: owner.pid, ...(owner.start === undefined ? {} : { start: owner.start }) } }),
    ...(ctx.strict === true ? { window: there?.id ?? "root" } : {}),
  };
  return { at, expect };
}

function resolveOne(event: InputEvent, ctx: ResolveContext, held: string[]): DriverEvent {
  switch (event.type) {
    case "move": {
      const { at, expect } = place(event.at, ctx);
      return { type: "move", at, ...(expect === undefined ? {} : { expect }) };
    }
    case "click": {
      const button = event.button ?? "left";
      if (button === "middle") needs(ctx.guard, ["clipboard.read"], "A middle click, which pastes on Linux,");
      const placed = event.at === undefined ? undefined : place(event.at, ctx);
      return { type: "click", button, count: event.count ?? 1, modifiers: modifiers(event.modifiers), ...(placed === undefined ? {} : { at: placed.at, ...(placed.expect === undefined ? {} : { expect: placed.expect }) }) };
    }
    case "down":
    case "up": {
      const button = event.button ?? "left";
      if (button === "middle") needs(ctx.guard, ["clipboard.read"], "A middle click, which pastes on Linux,");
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
      if (held.length > 0) for (const ch of new Set(event.text)) needs(ctx.guard, chordNeeds(withHeld(held, [ch === " " ? "space" : ch])), asked(event.text, held));
      return { type: "type", text: event.text };
    case "key": {
      const chords = keysOf(event.keys);
      for (const chord of chords) needs(ctx.guard, chordNeeds(withHeld(held, chord)), asked(event.keys, held));
      return { type: "key", chords, repeat: event.repeat ?? 1 };
    }
    case "keyDown": {
      const keysym = oneKey(event.key);
      needs(ctx.guard, chordNeeds(withHeld(held, [keysym])), asked(event.key, held));
      if (modifierOf(keysym) !== undefined && !held.includes(keysym)) held.push(keysym);
      return { type: "keyDown", keysym };
    }
    case "keyUp": {
      const keysym = oneKey(event.key);
      const at = held.indexOf(keysym);
      if (at !== -1) held.splice(at, 1);
      return { type: "keyUp", keysym };
    }
    case "hold": {
      const chord = keysOf(event.keys);
      if (chord.length !== 1) throw new Refused({ code: "INVALID_ARGUMENT", message: `Hold one chord at a time; "${event.keys}" is a sequence. Nothing was sent.` });
      needs(ctx.guard, chordNeeds(withHeld(held, chord[0]!)), asked(event.keys, held));
      return { type: "hold", keysyms: chord[0]!, durationMs: event.durationMs };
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
  ctx: ResolveContext & { readonly rate?: EventRate },
  signal?: AbortSignal,
): Promise<InputResult> {
  if (ctx.rate !== undefined && !ctx.rate.take(events.length)) {
    const refusal: Refusal = { index: 0, code: "RATE_LIMITED", message: `More than ${String(EVENTS_PER_SECOND)} events in a second. Wait a moment and send the rest. Nothing was sent.` };
    return { outcomes: refusedOutcomes(events, refusal), verified: false };
  }
  const resolved = resolveBatch(events, ctx);
  if ("refused" in resolved) return { outcomes: refusedOutcomes(events, resolved.refused), verified: false };
  const outcomes = await driver.run(resolved.batch, signal);
  const pointer = await driver.pointer().catch(() => undefined);
  const cursor = pointer === undefined ? undefined : ctx.frame === undefined ? pointer : toFrame(ctx.frame.frame, pointer);
  return { outcomes, verified: false, ...(cursor === undefined ? {} : { cursor }) };
}

/** A key name a person typed, as the table reads it; for a test of the aliases. */
export function keyNamed(name: string): string {
  return keysymOf(name);
}
