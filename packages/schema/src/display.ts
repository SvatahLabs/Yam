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
    code: z.string().optional(),
    /** Why it did not succeed, in a person's words. */
    reason: z.string().optional(),
    /**
     * What would change the answer, as a refusal's `next` says it (design
     * §7.3): `screenshot` when the screen changed under the point, or there is
     * no screenshot to point into yet — a refusal that offers a fresh one
     * (CC-08).
     */
    next: z.object({ kind: z.enum(["screenshot"]) }).strict().optional(),
    /** What the refusal is about, so a view offers the right fix (design §7.3): `{ kind: "frame" }` for a stale point. */
    details: z.record(z.unknown()).optional(),
  })
  .strict();
export type InputOutcome = z.infer<typeof inputOutcomeSchema>;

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
