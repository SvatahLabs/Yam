import { z } from "zod";

/**
 * Wire shapes for the `display` surface (computer-control design §10–§12,
 * CA-K01): a point, an input batch and its outcomes, and a frame.
 *
 * They live here, beside the other surface shapes, so the catalogue, the
 * adapter and every generated client read one definition, and so they are
 * published under `packages/schema/json/` like the rest (HLD §7).
 *
 * A point is whole display or frame units, finite and not negative, and the
 * driver checks it against the display before anything is sent: an X server
 * confines the pointer to the screen, so a point past the edge would otherwise
 * land on the edge, which is not where it was aimed.
 */

/** One coordinate: whole units, finite, never negative. Fractions, `NaN` and `Infinity` are refused. */
const coordinateSchema = z.number().int().nonnegative().max(1_000_000);

/**
 * A point in the batch's frame (the default), or in display space when it says
 * so and names the display (design §11.1).
 */
export const displayPointSchema = z.union([
  z.object({ x: coordinateSchema, y: coordinateSchema, space: z.literal("display"), display: z.string().min(1) }).strict(),
  z.object({ x: coordinateSchema, y: coordinateSchema }).strict(),
]);
export type DisplayPoint = z.infer<typeof displayPointSchema>;

export const INPUT_MODIFIERS = ["shift", "ctrl", "alt", "super"] as const;
export const inputModifierSchema = z.enum(INPUT_MODIFIERS);
export type InputModifier = z.infer<typeof inputModifierSchema>;

export const pointerButtonSchema = z.enum(["left", "right", "middle"]);
export type PointerButton = z.infer<typeof pointerButtonSchema>;

/** The longest a `hold` or a `wait` may last by default (design §12.1): a longer one is a request for a person. */
export const INPUT_HOLD_MAX_MS = 10_000;
/** Events in one call (design §12.1). */
export const INPUT_EVENTS_MAX = 50;
/** The longest text one `type` event carries. */
export const INPUT_TEXT_MAX = 10_000;

const modifiersSchema = z.array(inputModifierSchema).max(4).optional();
const durationSchema = z.number().int().nonnegative().max(INPUT_HOLD_MAX_MS);
const keysSchema = z.string().min(1).max(200);

/** One event of an input batch (design §12.1). */
export const inputEventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("move"), at: displayPointSchema }).strict(),
  z
    .object({
      type: z.literal("click"),
      at: displayPointSchema.optional(),
      button: pointerButtonSchema.optional(),
      count: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional(),
      modifiers: modifiersSchema,
    })
    .strict(),
  z.object({ type: z.literal("down"), button: pointerButtonSchema.optional(), at: displayPointSchema.optional() }).strict(),
  z.object({ type: z.literal("up"), button: pointerButtonSchema.optional(), at: displayPointSchema.optional() }).strict(),
  z
    .object({
      type: z.literal("drag"),
      from: displayPointSchema,
      to: displayPointSchema,
      button: z.literal("left").optional(),
      modifiers: modifiersSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal("scroll"),
      at: displayPointSchema.optional(),
      direction: z.enum(["up", "down", "left", "right"]),
      amount: z.number().int().positive().max(100),
      modifiers: modifiersSchema,
    })
    .strict(),
  z.object({ type: z.literal("type"), text: z.string().min(1).max(INPUT_TEXT_MAX) }).strict(),
  z.object({ type: z.literal("key"), keys: keysSchema, repeat: z.number().int().positive().max(100).optional() }).strict(),
  z.object({ type: z.literal("keyDown"), key: keysSchema }).strict(),
  z.object({ type: z.literal("keyUp"), key: keysSchema }).strict(),
  z.object({ type: z.literal("hold"), keys: keysSchema, durationMs: durationSchema }).strict(),
  z.object({ type: z.literal("wait"), durationMs: durationSchema }).strict(),
]);
export type InputEvent = z.infer<typeof inputEventSchema>;
export type InputEventType = InputEvent["type"];

/** What one event came to (design §12.1): run in order, stop at the first failure, answer every event. */
export const inputOutcomeSchema = z
  .object({
    index: z.number().int().nonnegative(),
    type: z.string().min(1),
    status: z.enum(["succeeded", "failed", "refused", "not-run"]),
    /** The application that received it, as the platform names it. */
    application: z.string().optional(),
    /** Characters typed before a `type` stopped part-way. */
    typed: z.number().int().nonnegative().optional(),
    /**
     * A drop (W5-710), on a `drag` and on an `up` that let go after the
     * pointer moved with the button down: always `unknown`. `succeeded` there
     * says the press, the moves and the release were sent. Whether the window
     * under the end point took the drop is its application's to decide, and no
     * platform tells Yam; a screenshot after it shows what came of it.
     */
    drop: z.literal("unknown").optional(),
    code: z.string().optional(),
    /** Why it did not succeed, in a person's words. */
    reason: z.string().optional(),
    /**
     * What would change the answer, as a refusal's `next` says it (design
     * §7.3): `screenshot` when the screen changed under the point, or there is
     * no screenshot to point into yet — a refusal that offers a fresh one
     * (CC-08); `wait-for-release` when a person at the computer is using its
     * keyboard or pointer, and agent input waits for them to stop (CC-16).
     */
    next: z.object({ kind: z.enum(["screenshot", "wait-for-release"]) }).strict().optional(),
    /** What the refusal is about, so a view offers the right fix (design §7.3): `{ kind: "frame" }` for a stale point, `{ kind: "person", until }` for a person's hand. */
    details: z.record(z.unknown()).optional(),
  })
  .strict();
export type InputOutcome = z.infer<typeof inputOutcomeSchema>;

const samePoint = (a: DisplayPoint | undefined, b: DisplayPoint | undefined): boolean => a !== undefined && b !== undefined && a.x === b.x && a.y === b.y;

/**
 * Whether the pointer moved after the button a batch leaves held went down
 * (W5-111): a `move` or a `drag` after the batch's last `down`, or, with the
 * button held from the last call and pressed again by none of its events,
 * anywhere in it, or in a call before it (`before`). A surface keeps it beside
 * the held button, for the call that lets it go.
 */
export function movedWhileHeld(events: readonly InputEvent[], before: boolean | undefined): boolean {
  let pressing = before !== undefined;
  let moved = before === true;
  for (const event of events) {
    if (event.type === "down") {
      pressing = true;
      moved = false;
    } else if (event.type === "up") {
      pressing = false;
      moved = false;
    } else if (pressing && (event.type === "move" || event.type === "drag" || ((event.type === "click" || event.type === "scroll") && event.at !== undefined))) {
      moved = true;
    }
  }
  return moved;
}

/**
 * The events of a batch that let go of a drag (W5-710, W5-780; design §12.1),
 * one decision for every surface that runs `input`, the display's and a
 * page's: every `drag`, and an `up` after the pointer moved while its button
 * was down — in the batch, or held from the last call (`before`, as
 * `movedWhileHeld` keeps it) — or an `up` that moves to a point of its own
 * first. Whether anything took the drop is not known on any platform, nor in
 * a page, so each surface says `drop: "unknown"` beside each that succeeded
 * (`withDrops`).
 */
export function dropsIn(events: readonly InputEvent[], before: boolean | undefined): ReadonlySet<number> {
  const drops = new Set<number>();
  let pressing = before !== undefined;
  let moved = before === true;
  let pressedAt: DisplayPoint | undefined;
  events.forEach((event, index) => {
    if (event.type === "drag") {
      drops.add(index);
    } else if (event.type === "down") {
      pressing = true;
      moved = false;
      pressedAt = event.at;
    } else if (event.type === "up") {
      if (pressing && (moved || (event.at !== undefined && !samePoint(event.at, pressedAt)))) drops.add(index);
      pressing = false;
      moved = false;
    } else if (pressing && (event.type === "move" || ((event.type === "click" || event.type === "scroll") && event.at !== undefined))) {
      moved = true;
    }
  });
  return drops;
}

/** The outcomes, each of `drops` that succeeded with `drop: "unknown"` beside it (W5-710, W5-780). */
export function withDrops<T extends InputOutcome>(outcomes: readonly T[], drops: ReadonlySet<number>): T[] {
  return outcomes.map((one) => (one.status === "succeeded" && drops.has(one.index) ? { ...one, drop: "unknown" as const } : one));
}

/** Why a region of a frame is opaque (design §11.4). Names nothing of what was there. */
export const maskReasonSchema = z.enum(["not shared", "secure field", "changed during capture"]);
export type MaskReason = z.infer<typeof maskReasonSchema>;

/** `[x, y, width, height]` in frame pixels. */
const frameBoxSchema = z.tuple([
  z.number().int().nonnegative(),
  z.number().int().nonnegative(),
  z.number().int().nonnegative(),
  z.number().int().nonnegative(),
]);

/**
 * A frame (design §11.1): the image an agent was given and where it sits on the
 * display. `toDisplay(p) = origin + p × scale`, rounded; frames are immutable.
 */
export const frameSchema = z
  .object({
    id: z.string().min(1),
    display: z.string().min(1),
    /** Display units, the frame's top-left. */
    origin: z.object({ x: z.number().int(), y: z.number().int() }).strict(),
    /** Display units per frame pixel. */
    scale: z.number().positive(),
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    takenAt: z.string().min(1),
    masked: z.array(z.object({ box: frameBoxSchema, reason: maskReasonSchema }).strict()),
  })
  .strict();
export type Frame = z.infer<typeof frameSchema>;

/** The batch a display session runs (design §12.1). */
export const inputRequestSchema = z
  .object({
    /** The frame every point is in, unless a point says otherwise. */
    frame: z.string().min(1).optional(),
    events: z.array(inputEventSchema).min(1).max(INPUT_EVENTS_MAX),
    /** A fresh frame after the batch settles (design §12.5). */
    screenshot: z.boolean().optional(),
  })
  .strict();
export type InputRequest = z.infer<typeof inputRequestSchema>;

export const inputResultSchema = z
  .object({
    outcomes: z.array(inputOutcomeSchema),
    /** The pointer after the batch, in the batch's frame space. */
    cursor: z.object({ x: z.number().int(), y: z.number().int() }).strict().optional(),
    /** Dispatch is not proof of an outcome (SF-11). */
    verified: z.literal(false),
    frame: frameSchema.optional(),
    /**
     * A mouse button the batch's `down` left down for the next call (CA-K11;
     * design §12.1). It is let go where it went down after `letGoAfterMs` with
     * no call, and at once on a stop, a refusal or a disconnect.
     */
    held: z.object({ button: pointerButtonSchema, letGoAfterMs: z.number().int().positive() }).strict().optional(),
  })
  .strict();
export type InputResult = z.infer<typeof inputResultSchema>;

/** What a frame-carrying screenshot is asked for (design §11.2, §14.1). */
export const frameRequestSchema = z
  .object({
    display: z.string().min(1).optional(),
    /** `[x, y, width, height]` in display units. */
    region: frameBoxSchema.optional(),
    maxLongEdge: z.number().int().positive().optional(),
    maxPixels: z.number().int().positive().optional(),
  })
  .strict();
export type FrameRequest = z.infer<typeof frameRequestSchema>;

/** The most text one clipboard write carries, and one read answers (CA-D06). */
export const CLIPBOARD_TEXT_MAX = 100_000;

/**
 * The clipboard of a display session (design §14.1; CC-10, CA-D06): its text
 * read, or replaced, and read back. Reading needs `clipboard.read` and writing
 * `clipboard.write`, granted apart: a person may let an agent copy into the
 * clipboard without letting it see what they copied.
 */
export const clipboardRequestSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("read") }).strict(),
  z.object({ action: z.literal("write"), text: z.string().max(CLIPBOARD_TEXT_MAX) }).strict(),
]);
export type ClipboardRequest = z.infer<typeof clipboardRequestSchema>;

export const clipboardResultSchema = z
  .object({
    action: z.enum(["read", "write"]),
    /** A read: the text on the clipboard, absent when it holds none (`empty`), or something that is not text. */
    text: z.string().optional(),
    empty: z.boolean().optional(),
    /** Characters read, or written. */
    length: z.number().int().nonnegative(),
    /** A write: what the clipboard read back afterwards was the text written. */
    verified: z.boolean(),
    /** A write: how long the text stays, in a person's words (X11: while Yam's helper holds it). */
    kept: z.string().optional(),
  })
  .strict();
export type ClipboardResult = z.infer<typeof clipboardResultSchema>;

/** What may be done to a window (design §14.1; CC-11, CA-D06). */
export const WINDOW_ACTIONS = ["focus", "move", "resize", "minimize", "maximize", "restore", "close"] as const;
export const windowActionSchema = z.enum(WINDOW_ACTIONS);
export type WindowAction = z.infer<typeof windowActionSchema>;

/**
 * One window, changed and read back (CA-D06): named by its id as the display
 * snapshot gives it, or as the window under a point of a frame. `to` (a move)
 * and `size` (a resize) are in the frame's pixels, as input's points are —
 * the frame named, or the latest.
 */
export const windowRequestSchema = z
  .object({
    action: windowActionSchema,
    window: z.string().min(1).max(64).optional(),
    at: displayPointSchema.optional(),
    frame: z.string().min(1).optional(),
    to: z.object({ x: z.number().int().min(-1_000_000).max(1_000_000), y: z.number().int().min(-1_000_000).max(1_000_000) }).strict().optional(),
    size: z.object({ width: z.number().int().positive().max(1_000_000), height: z.number().int().positive().max(1_000_000) }).strict().optional(),
  })
  .strict();
export type WindowRequest = z.infer<typeof windowRequestSchema>;

export const windowStateSchema = z.enum(["normal", "minimized", "maximized", "closed"]);
export type WindowState = z.infer<typeof windowStateSchema>;

export const windowResultSchema = z
  .object({
    action: windowActionSchema,
    window: z.string().min(1),
    application: z.string().optional(),
    /** Where it is after the change, in the frame's pixels; absent once closed or minimised. */
    bounds: z.object({ x: z.number().int(), y: z.number().int(), width: z.number().int(), height: z.number().int() }).strict().optional(),
    state: windowStateSchema,
    /** The change was read back from the window system, and took. */
    verified: z.literal(true),
  })
  .strict();
export type WindowResult = z.infer<typeof windowResultSchema>;

/**
 * What is at a point of a frame (design §14.1, §15; CA-D06): the application,
 * its window and the element there — each only where `screen.view` shows that
 * window; anything else is `shared: false`, and names nothing.
 */
export const pointRequestSchema = z.object({ at: displayPointSchema, frame: z.string().min(1).optional() }).strict();
export type PointRequest = z.infer<typeof pointRequestSchema>;

export const pointResultSchema = z
  .object({
    shared: z.boolean(),
    application: z.string().optional(),
    window: z.object({ id: z.string().min(1), title: z.string().optional() }).strict().optional(),
    element: z.object({ role: z.string().min(1), name: z.string().optional(), description: z.string().optional() }).strict().optional(),
    /**
     * The nearest element at or above `element` that a click or a press acts
     * on (W4-71; CC-12): on a button's label, the button. It is `element`'s
     * own role and name where that is itself actionable, and absent where
     * nothing at or above it is.
     */
    actionable: z.object({ role: z.string().min(1), name: z.string().optional(), description: z.string().optional() }).strict().optional(),
    /** Why no element is named, where none is: the platform's accessibility was not there to ask, in a person's words. */
    noElement: z.string().optional(),
  })
  .strict();
export type PointResult = z.infer<typeof pointResultSchema>;
